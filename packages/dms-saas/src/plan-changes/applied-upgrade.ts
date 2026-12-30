import { GetModel } from "@antelopejs/interface-database-decorators";
import type Stripe from "stripe";
import {
  type Plan,
  PlanModel,
  SubscriptionBusyError,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../db";
import { countOccupiedSeats } from "../plans/seat-capacity";
import { readStripeId } from "../stripe/payload-shapes";
import {
  findTenantByCustomerId,
  readReportedSubscription,
} from "../stripe/webhook-shared";
import {
  finalizeImmediateChange,
  newChangeIntent,
  recordPlanChange,
} from "./immediate";

/** The price Stripe bills a subscription on. */
export function billedPriceId(
  stripeSubscription: Stripe.Subscription,
): string | null {
  return stripeSubscription.items.data[0]?.price?.id ?? null;
}

/**
 * Records the plan Stripe applied once an owner's upgrade invoice was paid,
 * from the confirm call after the 3D Secure challenge or from the
 * `customer.subscription.pending_update_applied` webhook, whichever lands first.
 *
 * Stripe already bills the plan, so work that fails once it is recorded closes
 * the change all the same: nothing about it is unknown.
 */
async function recordAppliedUpgrade(
  tenantId: string,
  subscription: TenantSubscription,
  plan: Plan,
  model: TenantSubscriptionModel,
): Promise<void> {
  const intent = newChangeIntent(plan);
  await model.beginTransition(subscription, intent);
  await recordPlanChange(subscription, plan, intent.operationId, model);
  await finalizeImmediateChange(tenantId, subscription, plan).finally(() =>
    model.completeTransition(subscription._id, intent.operationId, {}),
  );
}

/** The confirm call and the webhook may race; the loser finds the plan set. */
export async function recordUnlessAlreadyApplied(
  tenantId: string,
  subscription: TenantSubscription,
  plan: Plan,
  model: TenantSubscriptionModel,
): Promise<void> {
  await recordAppliedUpgrade(tenantId, subscription, plan, model).catch(
    async (error: unknown) => {
      if (!(error instanceof SubscriptionBusyError)) throw error;
      const current = await model.findOne();
      if (current?.planId !== plan._id) throw error;
    },
  );
}

export async function findPlanByPrice(
  priceId: string | null,
): Promise<Plan | null> {
  if (!priceId) return null;
  const plans = await GetModel(PlanModel).findNotDeleted();
  return (
    plans.find((plan) => plan.paymentProviderRefs?.stripePriceId === priceId) ??
    null
  );
}

/** Whether Stripe bills the seats the workspace occupies on `plan`. */
async function billsOccupiedSeats(
  tenantId: string,
  plan: Plan,
  stripeSubscription: Stripe.Subscription,
): Promise<boolean> {
  if (plan.billingMode !== "seat") return true;
  const billed = stripeSubscription.items.data[0]?.quantity;
  return billed === (await countOccupiedSeats(tenantId));
}

/**
 * Stripe applied a paid upgrade the confirm call may never have reported, or
 * may have recorded without bringing the billed seats up to date.
 */
export async function handleSubscriptionPendingUpdateApplied(
  event: Stripe.CustomerSubscriptionPendingUpdateAppliedEvent,
): Promise<void> {
  const stripeSubscription = await readReportedSubscription(event);
  if (!stripeSubscription) return;
  const customerId = readStripeId(stripeSubscription.customer);
  if (!customerId) return;
  const tenant = await findTenantByCustomerId(customerId);
  if (!tenant) return;
  const model = GetModel(TenantSubscriptionModel, tenant._id);
  const subscription = await model.findOne();
  if (subscription?.stripeSubscriptionId !== stripeSubscription.id) return;
  const plan = await findPlanByPrice(billedPriceId(stripeSubscription));
  if (!plan) return;
  if (
    plan._id === subscription.planId &&
    (await billsOccupiedSeats(tenant._id, plan, stripeSubscription))
  )
    return;
  await recordUnlessAlreadyApplied(tenant._id, subscription, plan, model);
}
