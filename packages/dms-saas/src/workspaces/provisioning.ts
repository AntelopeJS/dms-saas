import { assert } from "@antelopejs/interface-api-util";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { TenantModel } from "@antelopejs/interface-dms/db";
import { applyTenantOwnership } from "@antelopejs/interface-dms/tenant-ownership";
import { runTenantLifecycleOperation } from "@antelopejs/interface-dms/tenant-lifecycle";
import { UserModel } from "@antelopejs/interface-dms/auth/db";
import { recomputeTenantBillingState } from "../billing-state";
import type { PaidUsagePeriod, Plan, TenantSubscriptionStatus } from "../db";
import {
  PlanModel,
  TenantBillingInfoModel,
  TenantSubscriptionModel,
  TrialConsumptionModel,
} from "../db";
import { emitTenantBeingProvisioned } from "../hooks/tenant-provisioning";
import {
  beginWorkspaceCreation,
  cancelWorkspaceCreated,
  deliverWorkspaceCreated,
  prepareWorkspaceCreated,
} from "../operator-actions/lifecycle-outbox";
import { loadBillablePlan } from "../plans/stripe-sync";
import {
  getStripeClient,
  readStripeId,
  NO_SUBSCRIPTION_PERIOD,
  readSubscriptionPeriodDates,
  type SubscriptionPeriodDates,
  reconcileStripeTaxId,
  rememberCustomerLocale,
  toStripeAddress,
  toStripePreferredLocales,
  toTenantBillingAddress,
} from "../stripe";
import { hashEmail, insertOrUpdateById, stripeSecondsToDate } from "../utils";
import { createDefaultMemberRole } from "./default-member-role";
import { resolveDefaultPlan } from "./default-plan";
import { isFreePlan } from "./free-plan";
import { recordLegalAcceptance } from "./legal-acceptance";
import { buildSubscriptionCreateParams } from "./subscription-create-params";
import {
  beginProvisioningAttempt,
  recordProvisioningState,
  reserveTrialIdentities,
} from "./provisioning-state";
import { isPlanOfferedTo } from "../plans/plan-audience";
import Stripe from "stripe";
import { isDefinitiveStripeRejection } from "../stripe/workspace-checkout";
export { rollbackWorkspaceProvisioning } from "./provisioning-rollback";

const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const ACTIVE_STATUS: TenantSubscriptionStatus = "active";
const TRIALING_STATUS: TenantSubscriptionStatus = "trialing";
const PENDING_PAYMENT_STATUS: TenantSubscriptionStatus = "pending_payment";

export type {
  CardDetails,
  ProvisionedWorkspace,
  WorkspaceAddressInput,
  WorkspaceBillingProfile,
  WorkspaceCustomerType,
  WorkspaceProvisioningHandles,
  WorkspaceProvisioningInput,
} from "./provisioning-types";
import type {
  CardDetails,
  ProvisionedWorkspace,
  WorkspaceCustomerType,
  WorkspaceProvisioningHandles,
  WorkspaceProvisioningInput,
  WorkspaceProvisioningPayload,
} from "./provisioning-types";

interface CreatedSubscription extends SubscriptionPeriodDates {
  /** Null for a workspace on a local free subscription, card or not. */
  stripeSubscriptionId: string | null;
  /** Null exactly when `stripeSubscriptionId` is. */
  startedAt: Date | null;
  isTrialing: boolean;
  /**
   * The first invoice, left unpaid at creation and settled last. Null when the
   * subscription owes nothing now (a trial), so there is nothing to charge.
   */
  latestInvoiceId: string | null;
}

interface ProvisionedBilling {
  stripeCustomerId: string | null;
  subscription: CreatedSubscription;
}

interface SubscriptionCreationInput {
  stripeCustomerId: string;
  plan: Plan;
  userId: string;
  email: string;
  cardFingerprint: string | null;
  handles: WorkspaceProvisioningHandles;
}

interface TenantRecordsInput {
  tenantId: string;
  userId: string;
  payload: WorkspaceProvisioningPayload;
  stripeCustomerId: string | null;
  cardFingerprint: string | null;
  subscription: CreatedSubscription;
  billingEmail: string;
}

export async function ensurePlanIsAvailableForCustomer(
  planId: string,
  customerType: WorkspaceCustomerType,
): Promise<Plan> {
  const plan = await GetModel(PlanModel).get(planId);
  assert(
    plan && !plan.isDeleted && plan.isActive && plan.isPublic,
    HTTP_NOT_FOUND,
    "saas.errors.plan.not_available",
  );
  assert(
    isPlanOfferedTo(plan, customerType),
    HTTP_BAD_REQUEST,
    "saas.errors.plan.not_available_for_customer_type",
  );
  return plan;
}

const NO_CARD: CardDetails = { fingerprint: null, billingAddress: undefined };

const LOCAL_SUBSCRIPTION: CreatedSubscription = {
  stripeSubscriptionId: null,
  startedAt: null,
  isTrialing: false,
  ...NO_SUBSCRIPTION_PERIOD,
  latestInvoiceId: null,
};

/**
 * A workspace without a card stays entirely local: the upgrade checkout
 * creates the Stripe customer the day one is needed.
 */
const CARDLESS_BILLING: ProvisionedBilling = {
  stripeCustomerId: null,
  subscription: LOCAL_SUBSCRIPTION,
};

/**
 * A free plan that was never linked to a Stripe price has nothing to
 * subscribe to on Stripe: its workspaces hold a local free subscription, and
 * the upgrade checkout opens the Stripe one on the customer created here.
 */
function isBilledOffStripe(plan: Plan): boolean {
  return isFreePlan(plan) && !plan.paymentProviderRefs?.stripePriceId;
}

/**
 * Read once by the caller: the inherited billing address and the trial
 * identity need it before provisioning starts. Without a card there is
 * nothing to read, and Stripe is not called.
 */
export async function resolveCardDetails(
  paymentMethodId: string | undefined,
): Promise<CardDetails> {
  if (!paymentMethodId) return NO_CARD;
  const stripe = getStripeClient();
  const paymentMethod = await stripe.paymentMethods.retrieve(paymentMethodId);
  const address = paymentMethod.billing_details?.address;
  return {
    fingerprint: paymentMethod.card?.fingerprint ?? null,
    billingAddress: address
      ? {
          line1: address.line1 ?? undefined,
          line2: address.line2 ?? undefined,
          postalCode: address.postal_code ?? undefined,
          city: address.city ?? undefined,
          state: address.state ?? undefined,
          country: address.country ?? undefined,
        }
      : undefined,
  };
}

/**
 * The free plan a registration lands on: plan choice belongs to the upgrade
 * flow, so signing up only ever opens the catalogue's default free plan.
 *
 * @returns The default plan (see {@link resolveDefaultPlan})
 * @throws 409 when the catalogue offers no such plan
 */
export async function resolveRegistrationPlan(): Promise<Plan> {
  const freePlan = await resolveDefaultPlan();
  assert(freePlan, HTTP_CONFLICT, "saas.errors.plan.no_free_plan");
  return freePlan;
}

/**
 * Runs a Stripe step of a creation. What Stripe refused had no effect, so the
 * creation can be undone; a failure whose outcome is unknown keeps it.
 */
async function undoableWhenRefused<T>(
  handles: WorkspaceProvisioningHandles,
  step: () => Promise<T>,
): Promise<T> {
  try {
    return await step();
  } catch (error) {
    if (
      error instanceof Stripe.errors.StripeError &&
      isDefinitiveStripeRejection(error)
    )
      handles.mustPreserveWorkspace = false;
    throw error;
  }
}

/**
 * Creates the Stripe customer. Without a VAT number its metadata has no
 * `vatNumber` key, as Stripe expects. Its id is recorded before the follow-up
 * calls: a failed attach (declined or already attached card) must still let
 * the rollback delete the customer and its PII.
 */
async function createStripeCustomer(
  input: WorkspaceProvisioningInput,
  paymentMethodId: string,
): Promise<string> {
  const { stripeCustomerProfile: profile, handles } = input;
  const stripe = getStripeClient();
  const metadata: Stripe.Metadata = {
    customerType: profile.customerType,
  };
  if (profile.vatNumber) metadata.vatNumber = profile.vatNumber;
  handles.mustPreserveWorkspace = true;
  const customer = await stripe.customers.create(
    {
      email: profile.email,
      name:
        profile.customerType === "business"
          ? profile.companyName
          : profile.fallbackName,
      address: toStripeAddress(profile.address),
      preferred_locales: toStripePreferredLocales(input.ownerLanguage),
      metadata: { ...metadata, provisioningAttempt: handles.tenantId ?? "" },
    },
    { idempotencyKey: `provisioning-customer:${handles.tenantId}` },
  );
  rememberCustomerLocale(customer.id, input.ownerLanguage);
  handles.stripeCustomerId = customer.id;
  await recordProvisioningState(handles);
  await stripe.paymentMethods.attach(paymentMethodId, {
    customer: customer.id,
  });
  await stripe.customers.update(customer.id, {
    invoice_settings: { default_payment_method: paymentMethodId },
  });
  await reconcileStripeTaxId(customer.id, {
    customerType: profile.customerType,
    vatNumber: profile.vatNumber,
    address: profile.address,
  });
  handles.mustPreserveWorkspace = false;
  return customer.id;
}

async function resolveTrialGrant(
  trialDays: number,
  emailHash: string,
  cardFingerprint: string | null,
  handles: WorkspaceProvisioningHandles,
): Promise<boolean> {
  if (trialDays <= 0) return false;
  const alreadyConsumed = await GetModel(
    TrialConsumptionModel,
  ).existsForIdentity(emailHash, cardFingerprint);
  return (
    !alreadyConsumed &&
    reserveTrialIdentities(handles, emailHash, cardFingerprint)
  );
}

async function recordTrialConsumption(
  userId: string,
  emailHash: string,
  cardFingerprint: string | null,
  planId: string,
): Promise<string> {
  const inserted = await GetModel(TrialConsumptionModel).insert([
    {
      userId,
      emailHash,
      paymentFingerprint: cardFingerprint,
      planId,
      consumedAt: new Date(),
    },
  ]);
  return inserted[0];
}

/**
 * Creates the Stripe subscription, tracking the trial consumption row so
 * `rollbackWorkspaceProvisioning` releases it: a failed provisioning must not
 * burn a legitimate user's trial.
 */
async function createSubscription(
  input: SubscriptionCreationInput,
): Promise<CreatedSubscription> {
  const { plan, handles } = input;
  assert(
    plan.paymentProviderRefs?.stripePriceId,
    HTTP_BAD_REQUEST,
    "saas.errors.plan.not_synced_with_stripe",
  );
  const emailHash = hashEmail(input.email);
  const grantTrial = await resolveTrialGrant(
    plan.trialDays,
    emailHash,
    input.cardFingerprint,
    handles,
  );
  handles.mustPreserveWorkspace = true;
  const subscription = await getStripeClient().subscriptions.create(
    buildSubscriptionCreateParams(
      input.stripeCustomerId,
      plan.paymentProviderRefs.stripePriceId,
      plan,
      grantTrial,
    ),
    { idempotencyKey: `provisioning-subscription:${handles.tenantId}` },
  );
  handles.stripeSubscriptionId = subscription.id;
  await recordProvisioningState(handles);
  if (grantTrial) {
    handles.trialConsumptionId = await recordTrialConsumption(
      input.userId,
      emailHash,
      input.cardFingerprint,
      plan._id,
    );
    await recordProvisioningState(handles);
  }
  handles.mustPreserveWorkspace = false;
  return {
    stripeSubscriptionId: subscription.id,
    startedAt: stripeSecondsToDate(subscription.start_date) ?? new Date(),
    isTrialing: grantTrial,
    ...readSubscriptionPeriodDates(subscription),
    latestInvoiceId: readStripeId(subscription.latest_invoice),
  };
}

/**
 * Charge the first invoice — last. It runs only once the workspace, its records
 * and every listener have succeeded. The durable creation intent recovers
 * delivery if the process dies after payment. A trial
 * owes nothing now, so there is nothing to settle; the card was set up
 * off-session (a SetupIntent confirmed on the client), so the charge needs no
 * further interaction.
 *
 * A timeout may hide a successful charge, so only a definitive decline
 * (`StripeCardError`) permits rollback.
 */
async function settleSubscriptionPayment(
  subscription: CreatedSubscription,
  tenantId: string,
  handles: WorkspaceProvisioningHandles,
): Promise<void> {
  const invoiceId = subscription.isTrialing
    ? null
    : subscription.latestInvoiceId;
  handles.mustPreserveWorkspace = true;
  await recordProvisioningState(handles, "awaiting_payment");
  await prepareWorkspaceCreated(tenantId, invoiceId);
  if (!invoiceId) return;
  try {
    const invoice = await getStripeClient().invoices.retrieve(invoiceId);
    if (invoice.status === "paid") return;
    await getStripeClient().invoices.pay(
      invoiceId,
      { off_session: true },
      {
        idempotencyKey: `workspace-created:${tenantId}`,
      },
    );
  } catch (error) {
    if (
      error instanceof Error &&
      "type" in error &&
      error.type === "StripeCardError"
    ) {
      await cancelWorkspaceCreated(tenantId);
      handles.mustPreserveWorkspace = false;
    }
    throw error;
  }
}

/**
 * Coverage opens at the Stripe subscription's own start, which no renewal
 * window precedes, so every renewal bills its whole window.
 */
function initialPaidUsagePeriods(
  subscription: CreatedSubscription,
): PaidUsagePeriod[] {
  const { stripeSubscriptionId, startedAt } = subscription;
  if (!stripeSubscriptionId || !startedAt) return [];
  return [{ stripeSubscriptionId, start: startedAt, end: null }];
}

/** The status a new subscription starts in. */
function initialStatus(
  payload: WorkspaceProvisioningPayload,
  subscription: CreatedSubscription,
): TenantSubscriptionStatus {
  if (payload.awaitsFirstPayment) return PENDING_PAYMENT_STATUS;
  return subscription.isTrialing ? TRIALING_STATUS : ACTIVE_STATUS;
}

/**
 * Both rows are keyed by the tenant id, like every other writer of them. A
 * change of the default plan, or a first read of the billing page, may cover
 * the workspace between its creation and this insert; the paid subscription then replaces that free row rather than
 * sitting beside it or failing a creation the customer already paid for.
 */
async function insertTenantRecords(input: TenantRecordsInput): Promise<void> {
  const { tenantId, payload, subscription } = input;
  const subscriptionPatch = {
    planId: payload.planId,
    status: initialStatus(payload, subscription),
    isComplimentary: false,
    paidUsagePeriods: initialPaidUsagePeriods(subscription),
    stripeCustomerId: input.stripeCustomerId,
    stripeSubscriptionId: subscription.stripeSubscriptionId,
    currentPeriodStart: subscription.currentPeriodStart,
    currentPeriodEnd: subscription.currentPeriodEnd,
    cardFingerprint: input.cardFingerprint,
    createdBy: input.userId,
    updatedAt: new Date(),
  };
  await insertOrUpdateById(
    GetModel(TenantSubscriptionModel, tenantId),
    tenantId,
    { ...subscriptionPatch, _id: tenantId, createdAt: new Date() },
    subscriptionPatch,
  );
  const billingInfo = {
    customerType: payload.customerType,
    companyName: payload.companyName ?? null,
    vatNumber: payload.vatNumber ?? null,
    billingEmail: input.billingEmail,
    address: toTenantBillingAddress(payload.address),
    updatedAt: new Date(),
  };
  await insertOrUpdateById(
    GetModel(TenantBillingInfoModel, tenantId),
    tenantId,
    { ...billingInfo, _id: tenantId },
    billingInfo,
  );
  await recomputeTenantBillingState(tenantId);
}

async function createOwnedTenant(
  input: WorkspaceProvisioningInput,
): Promise<string> {
  const { userId, handles } = input;
  const tenantId = handles.tenantId;
  if (!tenantId)
    throw new Error("Provisioning intent must precede tenant creation");
  return runTenantLifecycleOperation(tenantId, async () => {
    await beginWorkspaceCreation(tenantId);
    const tenantModel = GetModel(TenantModel);
    try {
      await tenantModel.insert([
        {
          _id: tenantId,
          name: input.payload.workspaceName,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]);
    } catch (error) {
      if (!(await tenantModel.get(tenantId))) throw error;
    }
    await applyTenantOwnership(GetModel(UserModel), userId, tenantId, {
      roleIds: [],
      isTenantOwner: true,
    });
    await createDefaultMemberRole(tenantId, input.ownerLanguage);
    return tenantId;
  });
}

/**
 * Record the provisioning attempt before provider effects; ambiguous attempts
 * are preserved for reconciliation. Nothing can be charged without a card, so
 * only a free plan goes on without one, or a workspace whose first payment
 * goes through Checkout; this is checked before any durable state is written.
 */
export async function provisionWorkspace(
  input: WorkspaceProvisioningInput,
): Promise<ProvisionedWorkspace> {
  const plan = await loadBillablePlan(input.payload.planId);
  assert(plan, HTTP_NOT_FOUND, "saas.errors.plan.not_available");
  assert(
    input.payload.paymentMethodId ||
      isFreePlan(plan) ||
      input.payload.awaitsFirstPayment,
    HTTP_BAD_REQUEST,
    "saas.errors.workspace.payment_method_required",
  );
  await beginProvisioningAttempt(input, plan);
  try {
    const provisioned = await runProvisioning(input);
    await recordProvisioningState(input.handles, "committed");
    return provisioned;
  } catch (error) {
    await recordProvisioningState(
      input.handles,
      "reconciliation_required",
    ).catch(() => {});
    throw error;
  }
}

async function provisionStripeBilling(
  input: WorkspaceProvisioningInput,
  plan: Plan,
  paymentMethodId: string,
): Promise<ProvisionedBilling> {
  const { stripeCustomerProfile, handles } = input;
  const stripeCustomerId = await undoableWhenRefused(handles, () =>
    createStripeCustomer(input, paymentMethodId),
  );
  if (isBilledOffStripe(plan)) {
    return { stripeCustomerId, subscription: LOCAL_SUBSCRIPTION };
  }
  const subscription = await undoableWhenRefused(handles, () =>
    createSubscription({
      stripeCustomerId,
      plan,
      userId: input.userId,
      email: stripeCustomerProfile.email,
      cardFingerprint: input.card.fingerprint,
      handles,
    }),
  );
  return { stripeCustomerId, subscription };
}

/**
 * Hands the complete but unbilled workspace to the listeners with data to
 * write for it, inside what the caller's rollback undoes: a failing listener
 * takes the tenant, subscription and Stripe customer with it, and no refund is
 * owed since the card is not charged yet.
 */
async function runProvisioning(
  input: WorkspaceProvisioningInput,
): Promise<ProvisionedWorkspace> {
  const { userId, payload, stripeCustomerProfile, card, handles } = input;
  const plan = await GetModel(PlanModel).get(payload.planId);
  assert(plan, HTTP_NOT_FOUND, "saas.errors.plan.not_available");
  const { stripeCustomerId, subscription } = payload.paymentMethodId
    ? await provisionStripeBilling(input, plan, payload.paymentMethodId)
    : CARDLESS_BILLING;

  const tenantId = await createOwnedTenant(input);
  await runTenantLifecycleOperation(tenantId, () =>
    insertTenantRecords({
      tenantId,
      userId,
      payload,
      stripeCustomerId,
      cardFingerprint: card.fingerprint,
      subscription,
      billingEmail: stripeCustomerProfile.email,
    }),
  );
  if (payload.legalAcceptance) {
    await recordLegalAcceptance(tenantId, userId, payload.legalAcceptance);
  }

  await emitTenantBeingProvisioned({
    tenantId,
    userId,
    extras: payload.extras,
  });

  await settleSubscriptionPayment(subscription, tenantId, handles);
  await deliverWorkspaceCreated(tenantId);

  return { tenantId, isTrialing: subscription.isTrialing };
}
