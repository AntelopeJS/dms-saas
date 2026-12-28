import { Logging } from "@antelopejs/interface-core/logging";
import Stripe from "stripe";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { TrialIdentityModel } from "../workspaces/db/trial-identity.model";
import { SUBSCRIPTION_BILLING_MODE } from "./billing-mode";
import {
  type CustomerBillingProfile,
  resolveCustomerName,
  toStripeAddress,
  toStripeTaxId,
} from "./customer-billing";
import {
  rememberCustomerLocale,
  toStripePreferredLocales,
} from "./customer-locale";
import { getStripeClient } from "./client";
import { hashEmail } from "../utils/email-hash";
import { isNumber } from "../utils/primitive-guards";

const MISSING_RESOURCE_CODE = "resource_missing";
const INVALID_TAX_ID_CODE = "tax_id_invalid";
const HTTP_CLIENT_ERROR_MIN = 400;
const HTTP_SERVER_ERROR_MIN = 500;
const MANAGED_PAYMENTS_PARAM = "managed_payments";
const LOG_PREFIX = "[dms-saas:checkout]";
const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;

/**
 * How long a Checkout session stays payable. Stripe keeps a session open for
 * 24 hours by default, and a pending checkout blocks every other plan change
 * of its workspace for as long as it is open, so sessions are opened with the
 * shortest lifetime Stripe accepts: 30 minutes.
 */
export const CHECKOUT_SESSION_LIFETIME_MS = 30 * MS_PER_MINUTE;

/**
 * Stripe measures the minimum lifetime from the moment it receives the
 * request, after this clock read it and after the network delay, so the
 * requested expiry carries a margin that keeps it above the minimum.
 */
const CHECKOUT_EXPIRY_MARGIN_MS = MS_PER_MINUTE;

/**
 * Session metadata key naming the trial identity a checkout reserved, so
 * whatever releases a session nobody paid can release its trial too.
 */
const TRIAL_IDENTITY_METADATA_KEY = "trialIdentityId";

/**
 * Session metadata key naming the hashed e-mail whose trial the session uses.
 * It is the owner's own, where the session carries the billing e-mail.
 */
const TRIAL_EMAIL_METADATA_KEY = "trialEmailHash";

/**
 * Stripe Managed Payments (Stripe as merchant of record) applies to every
 * Checkout Session of an account that enabled it, unless the session opts
 * out. dms-saas is its own merchant of record: it collects tax ids, runs
 * Stripe Tax, injects invoice items and issues credit notes, none of which a
 * Managed Payments session allows. Every session therefore opts out
 * explicitly.
 */
const MANAGED_PAYMENTS_OPT_OUT: Stripe.Checkout.SessionCreateParams.ManagedPayments =
  { enabled: false };

export interface WorkspaceCheckoutSessionInput {
  operationId?: string;
  tenantId: string;
  ownerEmail: string;
  /** The owner's language, the one Stripe words a new customer's documents in. */
  ownerLanguage?: string;
  stripePriceId: string;
  /** Units billed at the price: the occupied seats of a per-seat plan, else 1. */
  quantity: number;
  trialDays?: number;
  successUrl: string;
  cancelUrl: string;
  planId?: string;
  existingCustomerId?: string;
  reservedTrialIdentityId?: string | null;
}

export interface WorkspaceCheckoutSession {
  sessionId: string;
  url: string;
  customerId: string;
}

/**
 * Raised when Stripe accepts a session but returns no redirect URL. It carries
 * the session id so a caller's rollback can reach the session it never got to
 * record; any customer this call created is already cleaned up.
 */
export class UnusableCheckoutSessionError extends Error {
  constructor(readonly sessionId: string) {
    super("Stripe Checkout did not return a redirect URL");
    this.name = "UnusableCheckoutSessionError";
  }
}

export interface TenantCheckoutCustomerInput {
  operationId?: string;
  tenantId: string;
  ownerEmail: string;
  ownerLanguage?: string;
  /** The billing identity the workspace saved, if any. */
  billing?: CustomerBillingProfile | null;
}

/**
 * Creates the customer with the tax ID of its billing identity. A number Stripe
 * finds malformed is left out, so that it never keeps the owner from paying:
 * Checkout then asks for one itself.
 */
async function createCustomerWithTaxId(
  params: Stripe.CustomerCreateParams,
  taxId: Stripe.TaxIdCreateParams,
  idempotencyKey: string | undefined,
): Promise<Stripe.Customer> {
  const { customers } = getStripeClient();
  try {
    return await customers.create(
      { ...params, tax_id_data: [taxId] },
      idempotencyKey ? { idempotencyKey } : undefined,
    );
  } catch (error) {
    if (!(
      error instanceof Stripe.errors.StripeInvalidRequestError &&
      error.code === INVALID_TAX_ID_CODE
    ))
      throw error;
    Logging.Warn(
      `${LOG_PREFIX} Stripe refused the saved VAT number; creating the customer without it`,
      error,
    );
    return customers.create(
      params,
      idempotencyKey
        ? { idempotencyKey: `${idempotencyKey}:no-tax-id` }
        : undefined,
    );
  }
}

/**
 * Creates the Stripe Customer a tenant's Checkout session will bill, carrying
 * over the billing identity the workspace saved: the `customer.updated`
 * webhook mirrors the customer back, so whatever is missing here would be
 * lost from the workspace once Checkout updates the customer.
 *
 * Callers that must clean up after a failed session creation should call this
 * first and pass the id back as `existingCustomerId`, so the customer is never
 * created behind their back.
 */
export async function createTenantCheckoutCustomer(
  input: TenantCheckoutCustomerInput,
): Promise<string> {
  const { billing } = input;
  const params: Stripe.CustomerCreateParams = {
    email: billing?.billingEmail ?? input.ownerEmail,
    name: billing ? resolveCustomerName(billing) : undefined,
    address: toStripeAddress(billing?.address),
    preferred_locales: toStripePreferredLocales(input.ownerLanguage),
    metadata: { tenantId: input.tenantId },
  };
  const idempotencyKey = input.operationId
    ? `checkout-customer:${input.operationId}`
    : undefined;
  const taxId = billing ? toStripeTaxId(billing) : null;
  const customer = taxId
    ? await createCustomerWithTaxId(params, taxId, idempotencyKey)
    : await getStripeClient().customers.create(
        params,
        idempotencyKey ? { idempotencyKey } : undefined,
      );
  rememberCustomerLocale(customer.id, input.ownerLanguage);
  return customer.id;
}

/**
 * Stripe answered with a 4xx: it validated and refused the request, so the
 * call had no effect and the caller can safely undo its own bookkeeping. A
 * 5xx or a network failure proves nothing either way.
 */
export function isDefinitiveStripeRejection(
  error: Stripe.errors.StripeError,
): boolean {
  const status = error.statusCode;
  return (
    isNumber(status) &&
    status >= HTTP_CLIENT_ERROR_MIN &&
    status < HTTP_SERVER_ERROR_MIN
  );
}

/**
 * Removes a Stripe Customer, treating one that is already gone as success:
 * rollbacks retry this, and a retry must not wedge on a customer a previous
 * attempt already deleted.
 */
export async function deleteStripeCustomerIfExists(
  customerId: string,
): Promise<void> {
  const stripe = getStripeClient();
  const customer = await stripe.customers
    .retrieve(customerId)
    .catch((error: unknown) => {
      if (
        error instanceof Stripe.errors.StripeInvalidRequestError &&
        error.code === MISSING_RESOURCE_CODE
      ) {
        return null;
      }
      throw error;
    });
  if (!customer || customer.deleted) return;
  await stripe.customers.del(customerId);
}

async function resolveCheckoutCustomerId(
  input: WorkspaceCheckoutSessionInput,
): Promise<string> {
  if (input.existingCustomerId) return input.existingCustomerId;
  return createTenantCheckoutCustomer({
    operationId: input.operationId,
    tenantId: input.tenantId,
    ownerEmail: input.ownerEmail,
    ownerLanguage: input.ownerLanguage,
  });
}

function checkoutSessionExpiry(): number {
  const expiresAt =
    Date.now() + CHECKOUT_SESSION_LIFETIME_MS + CHECKOUT_EXPIRY_MARGIN_MS;
  return Math.floor(expiresAt / MS_PER_SECOND);
}

/**
 * Hands back the trial a checkout reserved once its session provably expired
 * unpaid, so the owner's next checkout is offered the trial again. Best
 * effort: a reservation left behind only withholds a trial, it bills nobody.
 */
export async function releaseCheckoutTrialReservation(
  session: Stripe.Checkout.Session,
  tenantId: string,
): Promise<void> {
  const identityId = session.metadata?.[TRIAL_IDENTITY_METADATA_KEY];
  if (!identityId) return;
  await GetModel(TrialIdentityModel)
    .releaseUnused(identityId, tenantId)
    .catch((error: unknown) =>
      Logging.Warn(
        `${LOG_PREFIX} failed to release the trial reserved by checkout session ${session.id}`,
        error,
      ),
    );
}

/**
 * The hashed e-mail whose trial a completed session used. A session opened
 * before the module recorded it falls back to the e-mail Checkout reports.
 */
export function checkoutTrialEmailHash(
  session: Stripe.Checkout.Session,
): string | null {
  const recorded = session.metadata?.[TRIAL_EMAIL_METADATA_KEY];
  if (recorded) return recorded;
  const email = session.customer_details?.email;
  return email ? hashEmail(email) : null;
}

function buildCheckoutSubscriptionData(
  metadata: Record<string, string>,
  trialDays: number | undefined,
): Stripe.Checkout.SessionCreateParams.SubscriptionData {
  const subscriptionData: Stripe.Checkout.SessionCreateParams.SubscriptionData =
    {
      metadata,
      billing_mode: SUBSCRIPTION_BILLING_MODE,
    };
  if (trialDays && trialDays > 0) {
    subscriptionData.trial_period_days = trialDays;
  }
  return subscriptionData;
}

/**
 * Opens the session with Managed Payments turned off. An account that never
 * enrolled in Managed Payments may reject the parameter itself; such an
 * account has nothing to opt out of, so the session is opened without it.
 * Stripe stores no idempotent result for a request it rejected during
 * validation, so the retry may reuse the idempotency key.
 */
async function createSessionOptingOutOfManagedPayments(
  params: Stripe.Checkout.SessionCreateParams,
  options: Stripe.RequestOptions | undefined,
): Promise<Stripe.Checkout.Session> {
  const sessions = getStripeClient().checkout.sessions;
  const optedOut: Stripe.Checkout.SessionCreateParams = {
    ...params,
    managed_payments: MANAGED_PAYMENTS_OPT_OUT,
  };
  try {
    return await sessions.create(optedOut, options);
  } catch (error) {
    if (!(
      error instanceof Stripe.errors.StripeInvalidRequestError &&
      (error.param ?? "").startsWith(MANAGED_PAYMENTS_PARAM)
    )) {
      throw error;
    }
    Logging.Warn(
      `${LOG_PREFIX} Stripe rejected the Managed Payments opt-out; opening the session without it`,
      error,
    );
    return sessions.create(params, options);
  }
}

/**
 * Open a Stripe Checkout Session in `subscription` mode pointing at the
 * requested price. If `existingCustomerId` is provided, that Customer is
 * reused; otherwise a new Customer is created for the tenant. The session
 * metadata carries `tenantId` (and `planId` when supplied) so the completion
 * webhook can apply the upgrade to the right subscription record.
 *
 * The tenant subscription should be persisted in `pending_payment` (or kept
 * on its current plan) until the `checkout.session.completed` webhook fires.
 *
 * A session without a URL is expired here so a session nobody can redirect to
 * cannot be completed out of band, and the customer this call created is
 * dropped: callers that brought their own keep it, since it is not ours to
 * delete. The session id still travels with the error so a caller's rollback
 * can retry the expiry.
 */
export async function createWorkspaceCheckoutSession(
  input: WorkspaceCheckoutSessionInput,
): Promise<WorkspaceCheckoutSession> {
  const stripe = getStripeClient();
  const customerId = await resolveCheckoutCustomerId(input);

  const sessionMetadata: Stripe.Metadata = { tenantId: input.tenantId };
  if (input.planId) sessionMetadata.planId = input.planId;
  if (input.operationId) sessionMetadata.operationId = input.operationId;
  if (input.reservedTrialIdentityId) {
    sessionMetadata[TRIAL_IDENTITY_METADATA_KEY] =
      input.reservedTrialIdentityId;
    sessionMetadata[TRIAL_EMAIL_METADATA_KEY] = hashEmail(input.ownerEmail);
  }

  const session = await createSessionOptingOutOfManagedPayments(
    {
      mode: "subscription",
      customer: customerId,
      line_items: [{ price: input.stripePriceId, quantity: input.quantity }],
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      subscription_data: buildCheckoutSubscriptionData(
        sessionMetadata,
        input.trialDays,
      ),
      metadata: sessionMetadata,
      automatic_tax: { enabled: true },
      tax_id_collection: { enabled: true },
      billing_address_collection: "required",
      customer_update: { address: "auto", name: "auto" },
      expires_at: checkoutSessionExpiry(),
    },
    input.operationId
      ? { idempotencyKey: `checkout-session:${input.operationId}` }
      : undefined,
  );

  if (!session.url) {
    if (input.operationId) throw new UnusableCheckoutSessionError(session.id);
    await stripe.checkout.sessions.expire(session.id).catch(() => {});
    if (!input.existingCustomerId) {
      await deleteStripeCustomerIfExists(customerId).catch((error: unknown) =>
        Logging.Warn(
          `[dms-saas] failed to delete Stripe customer ${customerId} after unusable checkout session`,
          error,
        ),
      );
    }
    throw new UnusableCheckoutSessionError(session.id);
  }

  return {
    sessionId: session.id,
    url: session.url,
    customerId,
  };
}
