import { HTTPResult } from "@antelopejs/interface-api";
import { assert } from "@antelopejs/interface-api-util";
import { runTenantLifecycleOperation } from "@antelopejs/interface-dms/tenant-lifecycle";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { recomputeTenantBillingState } from "../../billing-state";
import {
  type Plan,
  type PaidUsagePeriod,
  type SubscriptionTransition,
  PlanModel,
  type TenantSubscription,
  TenantSubscriptionModel,
  type TenantSubscriptionStatus,
} from "../../db";
import {
  clearPendingPlanChange,
  finalizeImmediateChange,
  newChangeIntent,
  type PendingPlanChange,
  recordPlanChange,
  scheduleDeferredPlanChange,
} from "../../plan-changes";
import {
  countOccupiedSeats,
  ensurePlanStripeRefs,
  fitsWithinSeatLimit,
  type TenantPlanFeature,
  type TenantPlanView,
} from "../../plans";
import Stripe from "stripe";
import { getStripeClient } from "../../stripe/client";
import {
  discardPendingUpdate,
  readPendingChallengeSecret,
} from "../../stripe/pending-update";
import { isDefinitiveStripeRejection } from "../../stripe/workspace-checkout";
import { liveStripeSubscriptionId } from "../../workspaces/first-payment";
import { isPlanOfferedTo } from "../../plans/plan-audience";
import { PlanChangeIncompatibleError } from "../../plan-changes/guarded-free";

export const HTTP_NOT_FOUND = 404;
export const HTTP_BAD_REQUEST = 400;
const HTTP_PAYMENT_REQUIRED = 402;
export const HTTP_CONFLICT = 409;
export const PAST_DUE_STATUS: TenantSubscriptionStatus = "past_due";
const ACTIVE_STATUS = "active" as const;
const SEAT_BILLING_MODE = "seat";
const FLAT_QUANTITY = 1;
/**
 * An immediate change the owner pays for only lands on Stripe once its invoice
 * is paid: a card that needs 3D Secure leaves it pending for the owner to
 * authenticate, where `error_if_incomplete` would refuse it as declined.
 */
const PAID_UPGRADE_PAYMENT_BEHAVIOR = "pending_if_incomplete" as const;

/** Preserve structured inventory incompatibilities at the HTTP boundary. */
export async function planChangeResponse<T>(
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof PlanChangeIncompatibleError) {
      throw new HTTPResult(HTTP_CONFLICT, {
        code: "saas.errors.plan.incompatible",
        incompatibilities: error.incompatibilities.map((item) => ({
          ...item,
        })),
      });
    }
    throw error;
  }
}

export interface ChangePlanBody {
  planId: string;
  successUrl?: string;
  cancelUrl?: string;
  /**
   * Stripe seconds the owner's reviewed preview was priced at, so the
   * prorated charge matches the amount the confirm button named.
   */
  prorationDate?: number;
}

/** How an immediate change bills the difference with the plan it leaves. */
interface ImmediateChangeBilling {
  /**
   * `create_prorations` adds the difference to the next invoice (operator
   * changes); `always_invoice` charges it at once (an owner's upgrade).
   */
  prorationBehavior: "create_prorations" | "always_invoice";
  prorationDate?: number;
}

/** Operator changes: the difference waits for the next invoice. */
const DEFERRED_PRORATION_BILLING: ImmediateChangeBilling = {
  prorationBehavior: "create_prorations",
};

interface StripePlanChange {
  tenantId: string;
  subscription: TenantSubscription;
  newPlan: Plan;
  billing: ImmediateChangeBilling;
}

/** The update of a Stripe subscription a plan change comes down to. */
interface StripePlanUpdate {
  stripeSubscriptionId: string;
  params: Stripe.SubscriptionUpdateParams;
}

/** The payment the owner must authenticate before an upgrade applies. */
interface UpgradeAuthentication {
  clientSecret: string;
}

export interface ChangePlanResult {
  changed: boolean;
  scheduled: boolean;
  planId: string;
  effectiveAt: Date | null;
  checkoutUrl: string | null;
  /** Set when the upgrade waits on a 3D Secure challenge. */
  authentication: UpgradeAuthentication | null;
}

/** A plan of the comparison, with what the owner needs to choose it. */
export interface OfferedPlanView extends TenantPlanView {
  description: string;
  billingMode: Plan["billingMode"];
  /** Seat cap of the plan; negative (-1) for no cap. */
  maxMembers: number;
  trialDays: number;
  /**
   * Whether choosing the plan now starts its trial: only a first paid
   * subscription opened through Checkout does, for an owner who never had one.
   */
  isTrialOffered: boolean;
  audience: Plan["audience"];
  /**
   * Whether the plan is sold to the workspace's customer type; true while the
   * type is not known yet. The plan change refuses the others.
   */
  isOfferedToCustomerType: boolean;
}

/** Seats the workspace holds: members and pending invitations each take one. */
interface SeatsInUse {
  members: number;
  pendingInvites: number;
  occupied: number;
}

export interface CurrentPlanResult {
  current: Plan | null;
  seats: SeatsInUse;
  available: OfferedPlanView[];
  features: TenantPlanFeature[];
  status: string | null;
  freeUntil: Date | null;
  isComplimentary: boolean;
  isPlanChangeLocked: boolean;
  canRecoverComplimentary: boolean;
  /** A cancelled workspace whose owner may choose a plan again to reopen it. */
  canResubscribe: boolean;
  paidUsageStartedAt: Date | null;
  paidUsagePeriods: PaidUsagePeriod[] | null;
  currentPeriodEnd: Date | null;
  pendingPlan: PendingPlanChange | null;
}

export interface PlanChangeRequest {
  tenantId: string;
  user: User;
  newPlan: Plan;
  body: ChangePlanBody;
  subscription: TenantSubscription | undefined;
  tenantSubscriptionModel: TenantSubscriptionModel;
}

export const UNCHANGED_RESULT_BASE = {
  changed: false,
  scheduled: false,
  effectiveAt: null,
  checkoutUrl: null,
  authentication: null,
} as const;

/**
 * The plan exists, is on sale and is billed on a Stripe price that matches
 * it: what any path that selects a plan, or prices one, starts from. Whatever
 * wrote the plan, it is billed on a price that matches it. A priced plan with
 * no Stripe price must not be selectable: `isPaidPlan` keys off the Stripe
 * ref, so an unsynced paid plan would be parked as a free downgrade and land
 * active without ever being billed.
 */
export async function loadSellablePlan(
  planModel: PlanModel,
  planId: string,
): Promise<Plan> {
  const storedPlan = await planModel.get(planId);
  assert(
    storedPlan && !storedPlan.isDeleted && storedPlan.isActive,
    HTTP_BAD_REQUEST,
    "saas.errors.plan.invalid",
  );
  const newPlan = await ensurePlanStripeRefs(storedPlan, planModel);
  assert(
    newPlan.price <= 0 || !!newPlan.paymentProviderRefs?.stripePriceId,
    HTTP_BAD_REQUEST,
    "saas.errors.plan.not_synced_with_stripe",
  );
  return newPlan;
}

/**
 * An owner chooses among the public plans, and keeps the hidden one an
 * operator gave the workspace. Any other hidden plan answers as one off sale.
 */
export function assertPlanOpenToOwner(
  plan: Plan,
  currentPlanId: string | null | undefined,
): void {
  assert(
    plan.isPublic || plan._id === currentPlanId,
    HTTP_BAD_REQUEST,
    "saas.errors.plan.invalid",
  );
}

/** A plan reserved to one customer type is not sold to the other. */
export function assertPlanAudience(
  plan: Plan,
  customerType: string | null | undefined,
): void {
  assert(
    customerType,
    HTTP_BAD_REQUEST,
    "saas.errors.plan.customer_type_unknown",
  );
  assert(
    isPlanOfferedTo(plan, customerType),
    HTTP_BAD_REQUEST,
    "saas.errors.plan.not_available_for_customer_type",
  );
}

/**
 * Guards every path that selects a plan, self-serve or platform-owner acting
 * on the tenant's behalf, so no caller can reach a deleted, mistargeted or
 * unbilled plan.
 */
export async function loadAndValidateTargetPlan(
  planModel: PlanModel,
  planId: string,
  customerType: string | null | undefined,
): Promise<Plan> {
  const plan = await loadSellablePlan(planModel, planId);
  assertPlanAudience(plan, customerType);
  return plan;
}

/**
 * A plan change must never strand more occupied seats than the target plan
 * allows; 402 rather than 400 because freeing seats or paying more are both
 * valid ways out.
 */
export async function assertSeatLimit(
  tenantId: string,
  plan: Plan,
): Promise<void> {
  const occupiedSeats = await countOccupiedSeats(tenantId);
  assert(
    fitsWithinSeatLimit(plan.maxMembers, occupiedSeats),
    HTTP_PAYMENT_REQUIRED,
    "saas.errors.plan.downgrade_exceeds_seat_limit",
  );
}

/**
 * What the subscription item is billed for on the new plan: a seat plan
 * bills the occupied seats, a flat plan one unit — set with the price, or a
 * move from a seat plan would keep billing the flat price once per seat.
 */
export async function planQuantity(
  tenantId: string,
  plan: Plan,
): Promise<number> {
  if (plan.billingMode !== SEAT_BILLING_MODE) return FLAT_QUANTITY;
  return countOccupiedSeats(tenantId);
}

/**
 * A pending update accepts no `automatic_tax`; the subscription has carried
 * it since it was created, so only the deferred path restates it.
 */
function toChargeParams(
  billing: ImmediateChangeBilling,
): Stripe.SubscriptionUpdateParams {
  if (billing.prorationBehavior !== "always_invoice") {
    return {
      proration_behavior: billing.prorationBehavior,
      automatic_tax: { enabled: true },
    };
  }
  return {
    proration_behavior: billing.prorationBehavior,
    proration_date: billing.prorationDate,
    payment_behavior: PAID_UPGRADE_PAYMENT_BEHAVIOR,
  };
}

/**
 * What the change asks of Stripe, read before anything is admitted: a failure
 * here leaves the workspace as it was.
 */
async function prepareStripePlanChange(
  change: StripePlanChange,
): Promise<StripePlanUpdate | null> {
  const { tenantId, subscription, newPlan, billing } = change;
  if (!subscription.stripeSubscriptionId) return null;
  const stripePriceId = newPlan.paymentProviderRefs?.stripePriceId;
  assert(stripePriceId, HTTP_BAD_REQUEST, "saas.errors.plan.no_stripe_price");
  const stripe = getStripeClient();
  const stripeSubscription = await stripe.subscriptions.retrieve(
    subscription.stripeSubscriptionId,
  );
  const itemId = stripeSubscription.items.data[0]?.id;
  assert(itemId, HTTP_BAD_REQUEST, "saas.errors.stripe.subscription_no_item");
  const quantity = await planQuantity(tenantId, newPlan);
  return {
    stripeSubscriptionId: subscription.stripeSubscriptionId,
    params: {
      items: [{ id: itemId, price: stripePriceId, quantity }],
      ...toChargeParams(billing),
    },
  };
}

/**
 * Paid means "billable through Stripe", keyed on the synced price ref: a
 * priced plan that was never synced must not be treated as payable.
 */
export function isPaidPlan(plan: Plan): boolean {
  return !!plan.paymentProviderRefs?.stripePriceId;
}

/**
 * A paid target without a live Stripe subscription goes through Checkout,
 * a cancelled workspace's included: the subscription Stripe ended is not one.
 */
export function startsPaidCheckout(
  newPlan: Plan,
  subscription: TenantSubscription | undefined,
): boolean {
  return isPaidPlan(newPlan) && !liveStripeSubscriptionId(subscription);
}

/**
 * Creates the first subscription of a workspace on a free plan. When a
 * concurrent writer created it first, that row stands and the result reports
 * it unchanged.
 */
export async function insertFreeSubscription(
  user: User,
  newPlanId: string,
  tenantId: string,
  tenantSubscriptionModel: TenantSubscriptionModel,
): Promise<ChangePlanResult> {
  const existing = await runTenantLifecycleOperation(tenantId, async () => {
    try {
      await tenantSubscriptionModel.insert([
        {
          _id: tenantId,
          planId: newPlanId,
          status: ACTIVE_STATUS,
          isComplimentary: false,
          paidUsagePeriods: [],
          stripeCustomerId: null,
          stripeSubscriptionId: null,
          stripeCheckoutSessionId: null,
          createdBy: user._id,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]);
      return undefined;
    } catch (error) {
      const winner = await tenantSubscriptionModel.get(tenantId);
      if (!winner) throw error;
      return winner;
    }
  });
  if (existing) {
    return { ...UNCHANGED_RESULT_BASE, planId: existing.planId ?? "" };
  }
  await recomputeTenantBillingState(tenantId);
  return {
    ...UNCHANGED_RESULT_BASE,
    changed: true,
    planId: newPlanId,
  };
}

export async function scheduleDowngrade(
  tenantId: string,
  subscription: TenantSubscription,
  newPlan: Plan,
): Promise<ChangePlanResult> {
  const effectiveAt = await scheduleDeferredPlanChange({
    tenantId,
    subscription,
    targetPlan: newPlan,
  });
  await recomputeTenantBillingState(tenantId);
  return {
    ...UNCHANGED_RESULT_BASE,
    scheduled: true,
    planId: newPlan._id,
    effectiveAt,
  };
}

export async function dropPendingChange(
  tenantId: string,
  subscription: TenantSubscription,
): Promise<ChangePlanResult> {
  await clearPendingPlanChange(tenantId, subscription);
  await recomputeTenantBillingState(tenantId);
  return {
    ...UNCHANGED_RESULT_BASE,
    changed: true,
    planId: subscription.planId ?? "",
  };
}

/** Where an immediate change is admitted and recorded. */
interface ImmediateChangeAdmission {
  tenantId: string;
  intent: SubscriptionTransition;
  model: TenantSubscriptionModel;
}

/**
 * Returns the updated Stripe subscription. One still carrying a
 * `pending_update` has not moved: its invoice awaits payment, so the
 * workspace keeps its plan until that payment lands.
 */
async function sendImmediateChange(
  change: StripePlanChange,
  update: StripePlanUpdate | null,
  admission: ImmediateChangeAdmission,
): Promise<Stripe.Subscription | null> {
  const { tenantId, intent, model } = admission;
  await clearPendingPlanChange(
    tenantId,
    change.subscription,
    intent.operationId,
  );
  const updated =
    update &&
    (await getStripeClient().subscriptions.update(
      update.stripeSubscriptionId,
      update.params,
      { idempotencyKey: `change-plan:${intent.operationId}` },
    ));
  if (updated?.pending_update) return updated;
  await recordPlanChange(
    change.subscription,
    change.newPlan,
    intent.operationId,
    model,
  );
  return updated;
}

/**
 * The immediate, prorated plan change: drops any parked downgrade, syncs
 * Stripe, then recomputes the derived billing state. The platform back-office
 * calls this for manual upgrades so both paths share one set of rules.
 */
export async function applyImmediateChange(
  tenantId: string,
  subscription: TenantSubscription,
  newPlan: Plan,
  tenantSubscriptionModel: TenantSubscriptionModel,
  operatorIntent?: SubscriptionTransition,
): Promise<ChangePlanResult> {
  const intent = operatorIntent ?? newChangeIntent(newPlan);
  const change: StripePlanChange = {
    tenantId,
    subscription,
    newPlan,
    billing: DEFERRED_PRORATION_BILLING,
  };
  const update = await prepareStripePlanChange(change);
  await tenantSubscriptionModel.beginTransition(subscription, intent);
  await sendImmediateChange(change, update, {
    tenantId,
    intent,
    model: tenantSubscriptionModel,
  });
  await finalizeImmediateChange(tenantId, subscription, newPlan);
  if (!operatorIntent)
    await tenantSubscriptionModel.completeTransition(
      subscription._id,
      intent.operationId,
      {},
    );
  return { ...UNCHANGED_RESULT_BASE, changed: true, planId: newPlan._id };
}

/**
 * The challenge of an upgrade Stripe left pending. Anything but a payment
 * waiting on authentication is a declined card: the update is dropped, so the
 * plan stays as it was and no unpaid invoice lingers.
 */
async function requestUpgradeAuthentication(
  stripeSubscription: Stripe.Subscription,
): Promise<UpgradeAuthentication> {
  const clientSecret = await readPendingChallengeSecret(stripeSubscription);
  if (clientSecret) return { clientSecret };
  await discardPendingUpdate(stripeSubscription);
  throw new HTTPResult(
    HTTP_PAYMENT_REQUIRED,
    "saas.errors.plan.upgrade_payment_declined",
  );
}

/**
 * The owner's own upgrade: the prorated difference is charged at once on the
 * card on file, at the date the reviewed preview was priced, and a declined
 * card leaves the plan as it was. A card that asks for 3D Secure returns the
 * challenge instead; the plan applies once the owner passes it.
 *
 * The change stays open only when Stripe may have taken it without saying so.
 */
export async function applyOwnerUpgrade(
  tenantId: string,
  subscription: TenantSubscription,
  newPlan: Plan,
  tenantSubscriptionModel: TenantSubscriptionModel,
  prorationDate: number | undefined,
): Promise<ChangePlanResult> {
  const intent = newChangeIntent(newPlan);
  const admission = { tenantId, intent, model: tenantSubscriptionModel };
  const change: StripePlanChange = {
    tenantId,
    subscription,
    newPlan,
    billing: { prorationBehavior: "always_invoice", prorationDate },
  };
  const release = () =>
    tenantSubscriptionModel.completeTransition(
      subscription._id,
      intent.operationId,
      {},
    );
  const update = await prepareStripePlanChange(change);
  await tenantSubscriptionModel.beginTransition(subscription, intent);
  const updated = await sendImmediateChange(change, update, admission).catch(
    async (error: unknown) => {
      const isDeclined = error instanceof Stripe.errors.StripeCardError;
      const isRefused =
        error instanceof Stripe.errors.StripeError &&
        isDefinitiveStripeRejection(error);
      if (!isDeclined && !isRefused) throw error;
      await release();
      if (!isDeclined) throw error;
      throw new HTTPResult(
        HTTP_PAYMENT_REQUIRED,
        "saas.errors.plan.upgrade_payment_declined",
      );
    },
  );
  if (updated?.pending_update) {
    await release();
    return {
      ...UNCHANGED_RESULT_BASE,
      planId: newPlan._id,
      authentication: await requestUpgradeAuthentication(updated),
    };
  }
  await finalizeImmediateChange(tenantId, subscription, newPlan).finally(
    release,
  );
  return { ...UNCHANGED_RESULT_BASE, changed: true, planId: newPlan._id };
}
