import { GetModel } from "@antelopejs/interface-database-decorators";
import { runTenantLifecycleOperation } from "@antelopejs/interface-dms/tenant-lifecycle";
import type Stripe from "stripe";
import { emitAutomationEvent } from "../automation/events";
import { recomputeTenantBillingState } from "../billing-state";
import type {
  SubscriptionTransition,
  TenantSubscription,
  TenantSubscriptionStatus,
} from "../db";
import { TenantSubscriptionModel, TrialConsumptionModel } from "../db";
import { hashEmail, stripeSecondsToDate as optionalStripeDate } from "../utils";
import { activatePaidUsage } from "../workspaces/complimentary";
import { getStripeClient } from "./client";
import { readSubscriptionPeriodDates } from "./payload-shapes";
import { DELETION_REQUEST_CLEARED } from "../workspaces/deletion-request";
import { pauseStripeCollection } from "../workspaces/suspension";
import { ACTIVE_STATUS, asCustomerId, TRIALING_STATUS } from "./webhook-shared";
import { releaseCheckoutTrialReservation } from "./workspace-checkout";
import { isString } from "../utils/primitive-guards";

/**
 * Checkout attaches the collected card to the subscription only; the customer
 * keeps no `invoice_settings.default_payment_method`, which is what the
 * billing page's payment-method card (and any future off-subscription
 * invoice) reads. Promote the subscription's card to customer default.
 *
 * A failure propagates on purpose: the whole handler is idempotent, so
 * Stripe's redelivery retries the promotion. Swallowing it would leave the
 * card invisible for good on a transient error.
 */
async function promoteSubscriptionPaymentMethod(
  subscription: Stripe.Subscription,
): Promise<void> {
  const customerId = asCustomerId(subscription.customer);
  const paymentMethodId = isString(subscription.default_payment_method)
    ? subscription.default_payment_method
    : (subscription.default_payment_method?.id ?? null);
  if (!customerId || !paymentMethodId) return;
  const stripe = getStripeClient();
  await stripe.customers.update(customerId, {
    invoice_settings: { default_payment_method: paymentMethodId },
  });
}

interface CheckoutContext {
  eventId: string;
  session: Stripe.Checkout.Session;
  tenantId: string;
  subscriptionId: string;
  targetPlanId: string | null;
}

/** The operation id the completion runs under; null when it already completed. */
async function admitCheckoutCompletion(
  context: CheckoutContext,
  existing: TenantSubscription,
): Promise<string | null> {
  if (existing.completedCheckoutSessionId === context.session.id) return null;
  if (existing.stripeCheckoutSessionId !== context.session.id)
    throw new Error("Checkout session is not current");
  if (existing.deletionStartedAt)
    throw new Error("Workspace deletion has started");
  const pending = existing.domainTransition;
  if (
    pending &&
    (pending.kind !== "checkout" ||
      pending.operationId !== context.session.metadata?.operationId ||
      pending.targetPlanId !== context.targetPlanId)
  )
    throw new Error("Checkout completion requires reconciliation");
  const intent = {
    operationId:
      pending?.operationId ?? `checkout-complete:${context.session.id}`,
    kind: "change_plan" as const,
    targetPlanId: context.targetPlanId,
    requestedAt: pending?.requestedAt ?? new Date(),
  };
  const outcome = await GetModel(
    TenantSubscriptionModel,
    context.tenantId,
  ).mutateRevision(existing, { domainTransition: intent });
  if (outcome !== "applied")
    throw new Error(`Checkout completion ${outcome}; reconciliation required`);
  existing.domainTransition = intent;
  return intent.operationId;
}

function resolveCheckoutContext(
  event: Stripe.CheckoutSessionCompletedEvent,
): CheckoutContext | null {
  const session = event.data.object;
  if (session.mode !== "subscription") return null;
  const tenantId = isString(session.metadata?.tenantId)
    ? session.metadata.tenantId
    : null;
  const subscriptionId = isString(session.subscription)
    ? session.subscription
    : (session.subscription?.id ?? null);
  if (!tenantId || !subscriptionId) return null;
  const targetPlanId = isString(session.metadata?.planId)
    ? session.metadata.planId
    : null;
  return { eventId: event.id, session, tenantId, subscriptionId, targetPlanId };
}

/**
 * Seeds the renewal date immediately: waiting for the first
 * `customer.subscription.updated` would leave the plan card without its "next
 * renewal" line exactly when the customer just paid.
 */
async function mirrorCheckoutSubscription(
  context: CheckoutContext,
  subscription: Stripe.Subscription,
  existing: TenantSubscription,
  operationId: string,
  status: TenantSubscriptionStatus,
): Promise<void> {
  const patch: Partial<TenantSubscription> = {
    ...activatePaidUsage(
      existing,
      context.subscriptionId,
      optionalStripeDate(subscription.start_date) ?? new Date(),
    ),
    status,
    stripeSubscriptionId: context.subscriptionId,
    ...DELETION_REQUEST_CLEARED,
    ...readSubscriptionPeriodDates(subscription),
    updatedAt: new Date(),
  };
  if (context.targetPlanId) patch.planId = context.targetPlanId;
  const model = GetModel(TenantSubscriptionModel, context.tenantId);
  await model.updateDuringTransition(existing._id, operationId, patch);
  await recomputeTenantBillingState(context.tenantId);
}

/**
 * A checkout paid on a workspace an operator suspended leaves it closed, with
 * the new subscription recorded and its collection paused as the suspension
 * pauses it, so nothing more is charged until the reactivation resumes it.
 */
async function completeCheckout(context: CheckoutContext): Promise<void> {
  const existing = await GetModel(
    TenantSubscriptionModel,
    context.tenantId,
  ).findOne();
  const previousTransition = existing?.domainTransition;
  if (!existing) return;
  const operationId = await admitCheckoutCompletion(context, existing);
  if (operationId === null) return;
  const subscription = await retrieveActivatedCheckout(
    context,
    existing,
    operationId,
    previousTransition,
  );
  const status: TenantSubscriptionStatus =
    subscription.status === "trialing" ? TRIALING_STATUS : ACTIVE_STATUS;

  await mirrorCheckoutSubscription(
    context,
    subscription,
    existing,
    operationId,
    status,
  );
  await promoteSubscriptionPaymentMethod(subscription);
  if (existing.operatorSuspendedAt)
    await pauseStripeCollection(context.subscriptionId, operationId);

  const planId = context.targetPlanId ?? existing.planId;
  const trialConsumptionRecorded =
    subscription.status === "trialing" &&
    (await recordCheckoutTrialConsumption(
      context.session,
      existing.createdBy,
      planId,
    ));

  await GetModel(TenantSubscriptionModel, context.tenantId).completeTransition(
    existing._id,
    operationId,
    { completedCheckoutSessionId: context.session.id },
  );
  emitAutomationEvent("saas.subscription-started", {
    tenantId: context.tenantId,
    deliveryId: context.eventId,
    source: "checkout",
    planId,
    status,
    stripeSubscriptionId: context.subscriptionId,
    trialConsumptionRecorded,
    at: new Date().toISOString(),
  });
}

/**
 * When the subscription has not activated, no provider mutation occurred: the
 * checkout intent is restored for a later activation callback.
 */
async function retrieveActivatedCheckout(
  context: CheckoutContext,
  existing: TenantSubscription,
  operationId: string,
  previousTransition: SubscriptionTransition | null | undefined,
): Promise<Stripe.Subscription> {
  const subscription = await getStripeClient().subscriptions.retrieve(
    context.subscriptionId,
  );
  if (
    subscription.status === ACTIVE_STATUS ||
    subscription.status === TRIALING_STATUS
  )
    return subscription;
  await GetModel(
    TenantSubscriptionModel,
    context.tenantId,
  ).updateDuringTransition(existing._id, operationId, {
    domainTransition: previousTransition ?? null,
  });
  throw new Error("Checkout subscription has not activated");
}

/** Admit one completion executor; uncertain callbacks retain subscription intent. */
export async function handleCheckoutSessionCompleted(
  event: Stripe.CheckoutSessionCompletedEvent,
): Promise<void> {
  const context = resolveCheckoutContext(event);
  if (!context) return;
  await runTenantLifecycleOperation(context.tenantId, () =>
    completeCheckout(context),
  );
}

/** Only an expired, recorded session can relinquish its checkout admission. */
export async function handleCheckoutSessionExpired(
  event: Stripe.CheckoutSessionExpiredEvent,
): Promise<void> {
  const session = event.data.object;
  const tenantId = session.metadata?.tenantId;
  if (!tenantId || session.status !== "expired") return;
  const model = GetModel(TenantSubscriptionModel, tenantId);
  const current = await model.findOne();
  if (
    current?.stripeCheckoutSessionId !== session.id ||
    current.domainTransition?.kind !== "checkout"
  )
    return;
  if (current.domainTransition.operationId !== session.metadata?.operationId)
    throw new Error("Checkout expiration identity mismatch");
  const outcome = await model.mutateRevision(current, {
    domainTransition: null,
    stripeCheckoutSessionId: null,
  });
  if (outcome !== "applied")
    throw new Error(`Checkout expiration ${outcome}; reconciliation required`);
  await releaseCheckoutTrialReservation(session, tenantId);
}

/**
 * Webhooks can be redelivered, and the register flow may already have recorded
 * this identity, so it only inserts when nothing exists yet.
 */
async function recordCheckoutTrialConsumption(
  session: Stripe.Checkout.Session,
  createdBy: string | null,
  planId: string | null,
): Promise<boolean> {
  const email = session.customer_details?.email;
  if (!email || !createdBy || !planId) return false;
  const emailHash = hashEmail(email);
  const trialConsumptionModel = GetModel(TrialConsumptionModel);
  if (await trialConsumptionModel.existsForIdentity(emailHash, null)) {
    return true;
  }
  await trialConsumptionModel.insert([
    {
      userId: createdBy,
      emailHash,
      paymentFingerprint: null,
      planId,
      consumedAt: new Date(),
    },
  ]);
  return true;
}
