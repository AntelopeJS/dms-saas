import { randomUUID } from "node:crypto";
import { HTTPResult } from "@antelopejs/interface-api";
import { assert } from "@antelopejs/interface-api-util";
import { Logging } from "@antelopejs/interface-core/logging";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { runTenantLifecycleOperation } from "@antelopejs/interface-dms/tenant-lifecycle";
import { recomputeTenantBillingState } from "../../billing-state";
import { isAllowedRedirectUrl } from "../../config";
import {
  type Plan,
  TenantBillingInfoModel,
  type TenantSubscription,
  type TenantSubscriptionModel,
  TrialConsumptionModel,
} from "../../db";
import Stripe from "stripe";
import { getStripeClient } from "../../stripe/client";
import type { CustomerBillingProfile } from "../../stripe/customer-billing";
import {
  createTenantCheckoutCustomer,
  createWorkspaceCheckoutSession,
  deleteStripeCustomerIfExists,
  isDefinitiveStripeRejection,
  UnusableCheckoutSessionError,
  type WorkspaceCheckoutSession,
} from "../../stripe/workspace-checkout";
import { hashEmail } from "../../utils";
import { isComplimentarySubscription } from "@antelopejs/interface-dms-saas/billing";
import {
  TrialIdentityModel,
  trialIdentityId,
} from "../../workspaces/db/trial-identity.model";
import {
  type ChangePlanBody,
  type ChangePlanResult,
  HTTP_BAD_REQUEST,
  HTTP_CONFLICT,
  type PlanChangeRequest,
  planQuantity,
  startsPaidCheckout,
  UNCHANGED_RESULT_BASE,
} from "./tenant-plan-ops";
import {
  releaseAbandonedCheckout,
  withCheckoutCancelMarker,
} from "./tenant-plan-checkout-recovery";
import { isString } from "../../utils/primitive-guards";
import type { JsonValue } from "@antelopejs/interface-dms-saas/json";

const HTTP_UNPROCESSABLE = 422;
const HTTP_SERVICE_UNAVAILABLE = 503;
const PENDING_PAYMENT_STATUS = "pending_payment" as const;
const PLACEHOLDER_PLAN_ID: string | null = null;
const CHECKOUT_KIND = "checkout" as const;
const LOG_PREFIX = "[dms-saas:checkout]";

interface CheckoutRedirectInput {
  successUrl: string;
  cancelUrl: string;
}

/** What one checkout attempt created before Stripe answered. */
interface CheckoutAttempt {
  operationId: string;
  tenantId: string;
  subscriptionId: string;
  createdCustomerId: string | null;
  reservedTrialIdentityId: string | null;
}

interface TrialGrant {
  days: number;
  reservedIdentityId: string | null;
}

interface AdmittedCheckout extends CheckoutAttempt {
  subscription: TenantSubscription;
}

/** Everything a checkout session is opened with, besides the attempt itself. */
interface CheckoutSessionTarget {
  stripePriceId: string;
  existingCustomerId: string | null;
  redirect: CheckoutRedirectInput;
}

const NO_TRIAL: TrialGrant = { days: 0, reservedIdentityId: null };

function asNonEmptyString(value: JsonValue | undefined): string | null {
  return isString(value) && value.trim().length > 0 ? value.trim() : null;
}

async function validateCheckoutRedirectInput(
  body: ChangePlanBody,
): Promise<CheckoutRedirectInput> {
  const successUrl = asNonEmptyString(body.successUrl);
  const cancelUrl = asNonEmptyString(body.cancelUrl);
  assert(
    successUrl && (await isAllowedRedirectUrl(successUrl)),
    HTTP_BAD_REQUEST,
    "saas.errors.billing.invalid_return_url",
  );
  assert(
    cancelUrl && (await isAllowedRedirectUrl(cancelUrl)),
    HTTP_BAD_REQUEST,
    "saas.errors.billing.invalid_return_url",
  );
  return { successUrl, cancelUrl };
}

/**
 * Whether the owner's checkout of `plan` would start with a trial: the plan
 * offers one and this owner never had one, here or in another workspace.
 * Read-only, for the review step; the checkout itself reserves the trial.
 */
export async function isCheckoutTrialAvailable(
  plan: Plan,
  ownerEmail: string,
): Promise<boolean> {
  if (!plan.trialDays || plan.trialDays <= 0) return false;
  const emailHash = hashEmail(ownerEmail);
  if (await GetModel(TrialConsumptionModel).existsForIdentity(emailHash, null))
    return false;
  const identity = await GetModel(TrialIdentityModel).get(
    trialIdentityId("email", emailHash),
  );
  return !identity?.tenantId;
}

/**
 * Whether choosing `plan` would start a trial. Only a Checkout opens one: a
 * change on a live Stripe subscription keeps whatever trial it already has.
 *
 * @param plan Plan offered in the comparison
 * @param subscription The workspace's subscription, if any
 * @param ownerEmail E-mail of the owner who would choose it
 */
export async function isTrialOfferedOnChange(
  plan: Plan,
  subscription: TenantSubscription | undefined,
  ownerEmail: string,
): Promise<boolean> {
  if (!startsPaidCheckout(plan, subscription)) return false;
  return isCheckoutTrialAvailable(plan, ownerEmail);
}

async function resolveCheckoutTrial(
  request: PlanChangeRequest,
): Promise<TrialGrant> {
  const { newPlan, user, tenantId } = request;
  if (!(await isCheckoutTrialAvailable(newPlan, user.email))) return NO_TRIAL;
  const id = trialIdentityId("email", hashEmail(user.email));
  if (!(await GetModel(TrialIdentityModel).reserve(id, tenantId)))
    return NO_TRIAL;
  return { days: newPlan.trialDays, reservedIdentityId: id };
}

async function initializeCheckoutSubscription(
  request: PlanChangeRequest,
): Promise<TenantSubscription> {
  if (request.subscription) return request.subscription;
  const model = request.tenantSubscriptionModel;
  try {
    await model.insert({
      _id: request.tenantId,
      planId: PLACEHOLDER_PLAN_ID,
      status: PENDING_PAYMENT_STATUS,
      isComplimentary: false,
      paidUsagePeriods: [],
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      stripeCheckoutSessionId: null,
      createdBy: request.user._id,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  } catch (error) {
    if (!(await model.get(request.tenantId))) throw error;
  }
  const subscription = await model.get(request.tenantId);
  if (!subscription)
    throw new Error(
      "Checkout subscription acknowledgement requires reconciliation",
    );
  return subscription;
}

async function attachCheckoutSession(
  checkout: WorkspaceCheckoutSession,
  subscription: TenantSubscription,
  model: TenantSubscriptionModel,
  operationId: string,
): Promise<void> {
  await model.updateDuringTransition(subscription._id, operationId, {
    isComplimentary: isComplimentarySubscription(subscription),
    stripeCustomerId: checkout.customerId,
    stripeCheckoutSessionId: checkout.sessionId,
    updatedAt: new Date(),
  });
}

/** Gives back the trial an attempt reserved and that no session can use. */
async function releaseReservedTrial(attempt: CheckoutAttempt): Promise<void> {
  if (!attempt.reservedTrialIdentityId) return;
  await GetModel(TrialIdentityModel)
    .releaseUnused(attempt.reservedTrialIdentityId, attempt.tenantId)
    .catch((releaseError: unknown) =>
      Logging.Warn(
        `${LOG_PREFIX} failed to release the trial reserved by checkout ${attempt.operationId}`,
        releaseError,
      ),
    );
}

/**
 * Undoes one attempt once Stripe provably holds nothing payable: the
 * admission, the trial it reserved and the customer it created all go, so the
 * owner can simply try again. Cleanup of the customer is best effort — an
 * unused customer bills nobody.
 */
async function rollbackCheckoutAttempt(
  attempt: CheckoutAttempt,
  model: TenantSubscriptionModel,
): Promise<void> {
  await model.completeTransition(
    attempt.subscriptionId,
    attempt.operationId,
    {},
  );
  await releaseReservedTrial(attempt);
  if (attempt.createdCustomerId) {
    await deleteStripeCustomerIfExists(attempt.createdCustomerId).catch(
      (cleanupError: unknown) =>
        Logging.Warn(
          `${LOG_PREFIX} failed to delete unused Stripe customer ${attempt.createdCustomerId}`,
          cleanupError,
        ),
    );
  }
}

async function admitCheckout(
  request: PlanChangeRequest,
): Promise<AdmittedCheckout> {
  const model = request.tenantSubscriptionModel;
  const subscription = await releaseAbandonedCheckout(
    await initializeCheckoutSubscription(request),
    model,
  );
  assert(
    !subscription.domainTransition,
    HTTP_CONFLICT,
    subscription.domainTransition?.kind === CHECKOUT_KIND
      ? "saas.errors.plan.checkout_in_progress"
      : "saas.errors.plan.change_in_progress",
  );
  const operationId = randomUUID();
  await model.beginTransition(subscription, {
    operationId,
    kind: CHECKOUT_KIND,
    targetPlanId: request.newPlan._id,
    requestedAt: new Date(),
  });
  return {
    subscription,
    operationId,
    tenantId: request.tenantId,
    subscriptionId: subscription._id,
    createdCustomerId: null,
    reservedTrialIdentityId: null,
  };
}

/** The billing identity the workspace saved, as a Stripe customer carries it. */
async function savedBillingProfile(
  request: PlanChangeRequest,
): Promise<CustomerBillingProfile | null> {
  const info = await GetModel(
    TenantBillingInfoModel,
    request.tenantId,
  ).findOne();
  if (!info?.customerType) return null;
  return {
    customerType: info.customerType,
    companyName: info.companyName,
    fallbackName: request.user.name,
    billingEmail: info.billingEmail,
    vatNumber: info.vatNumber,
    address: info.address ?? undefined,
  };
}

/**
 * The customer is created here rather than inside the session call so a
 * refused session leaves no customer behind that nothing points to.
 */
async function openCheckoutSession(
  request: PlanChangeRequest,
  attempt: CheckoutAttempt,
  target: CheckoutSessionTarget,
): Promise<WorkspaceCheckoutSession> {
  const { existingCustomerId, redirect } = target;
  const trial = await resolveCheckoutTrial(request);
  attempt.reservedTrialIdentityId = trial.reservedIdentityId;
  const customerId =
    existingCustomerId ??
    (await createTenantCheckoutCustomer({
      operationId: attempt.operationId,
      tenantId: request.tenantId,
      ownerEmail: request.user.email,
      ownerLanguage: request.user.language,
      billing: await savedBillingProfile(request),
    }));
  if (!existingCustomerId) attempt.createdCustomerId = customerId;
  return createWorkspaceCheckoutSession({
    operationId: attempt.operationId,
    tenantId: request.tenantId,
    ownerEmail: request.user.email,
    ownerLanguage: request.user.language,
    stripePriceId: target.stripePriceId,
    quantity: await planQuantity(request.tenantId, request.newPlan),
    trialDays: trial.days,
    successUrl: redirect.successUrl,
    cancelUrl: withCheckoutCancelMarker(
      redirect.cancelUrl,
      attempt.operationId,
    ),
    planId: request.newPlan._id,
    existingCustomerId: customerId,
    reservedTrialIdentityId: trial.reservedIdentityId,
  });
}

async function createAdmittedCheckout(
  request: PlanChangeRequest,
): Promise<ChangePlanResult> {
  const { tenantId, newPlan, body, tenantSubscriptionModel } = request;
  const redirect = await validateCheckoutRedirectInput(body);
  const stripePriceId = newPlan.paymentProviderRefs?.stripePriceId;
  assert(stripePriceId, HTTP_BAD_REQUEST, "saas.errors.plan.no_stripe_price");
  const { subscription, ...attempt } = await admitCheckout(request);
  const checkout = await openCheckoutSession(request, attempt, {
    stripePriceId,
    existingCustomerId: subscription.stripeCustomerId ?? null,
    redirect,
  }).catch(async (error: unknown) => {
    Logging.Error(
      `${LOG_PREFIX} Stripe Checkout failed for tenant ${attempt.tenantId}`,
      error,
    );
    const isUnusableSession = error instanceof UnusableCheckoutSessionError;
    const isRejection =
      error instanceof Stripe.errors.StripeError &&
      isDefinitiveStripeRejection(error);
    if (!isRejection && !isUnusableSession) {
      await releaseReservedTrial(attempt);
      throw new HTTPResult(
        HTTP_SERVICE_UNAVAILABLE,
        "saas.errors.billing.checkout_unavailable",
      );
    }
    if (isUnusableSession) {
      await getStripeClient().checkout.sessions.expire(error.sessionId);
    }
    await rollbackCheckoutAttempt(attempt, tenantSubscriptionModel);
    throw new HTTPResult(
      HTTP_UNPROCESSABLE,
      "saas.errors.billing.checkout_rejected",
    );
  });
  await attachCheckoutSession(
    checkout,
    subscription,
    tenantSubscriptionModel,
    attempt.operationId,
  );
  await recomputeTenantBillingState(tenantId);
  return {
    ...UNCHANGED_RESULT_BASE,
    planId: newPlan._id,
    checkoutUrl: checkout.url,
  };
}

/**
 * Admit checkout before provider effects and retain intent until terminal
 * session evidence.
 *
 * The checkout intent is admitted as a subscription transition before any
 * Stripe call, and only the completion or expiry of the session it recorded
 * may clear it. Two paths clear it earlier, both only once Stripe provably
 * holds no session a customer could pay: a failure Stripe itself refused, and
 * an admission whose request never recorded its session. When Stripe does not
 * answer, a session may exist, but nobody ever got its link: the admission
 * stays and the trial is given back. Expiry itself comes
 * from Stripe, from its webhook, or from the owner giving up on the session
 * (`tenant-plan-checkout-recovery.ts`).
 */
export async function startPaidCheckout(
  request: PlanChangeRequest,
): Promise<ChangePlanResult> {
  return runTenantLifecycleOperation(request.tenantId, () =>
    createAdmittedCheckout(request),
  );
}
