export interface DmsSaasStripeConfig {
  secretKey: string;
  webhookSecret: string;
  publishableKey: string;
  /**
   * How long a Stripe read a page renders (billing status, next invoice, VAT
   * check) waits, in milliseconds, before the page renders without it.
   * Defaults to 4000. Writes keep the Stripe SDK's own timeout.
   */
  readTimeoutMs?: number;
  /** How many times such a read is retried on a network failure. Defaults to 0. */
  readMaxNetworkRetries?: number;
}

/**
 * Bundled public screens, each keyed by its page slug. A screen left out —
 * or set to `true` — is served by dms-saas; `false` frees the slug for the
 * consumer's own page.
 */
interface DmsSaasPublicScreensConfig {
  register?: boolean;
  /** The public plan catalogue on `/pricing`, linked from sign-in. */
  pricing?: boolean;
}

export type PublicScreenId = keyof DmsSaasPublicScreensConfig;

/**
 * Whether public registration asks for a card: `required` always does,
 * `optional` lets the visitor skip it, `none` never shows the card step and
 * never calls Stripe. A registration without a card lands on the free plan.
 */
export const REGISTRATION_PAYMENT_METHOD_POLICIES = [
  "required",
  "optional",
  "none",
] as const;

export type RegistrationPaymentMethodPolicy =
  (typeof REGISTRATION_PAYMENT_METHOD_POLICIES)[number];

/** Policy applied when the deployment configures none. */
export const DEFAULT_REGISTRATION_PAYMENT_METHOD_POLICY: RegistrationPaymentMethodPolicy =
  "required";

/** Public registration flow settings. */
interface DmsSaasRegistrationConfig {
  /**
   * Whether registration asks for a card. Defaults to `required`; `optional`
   * lets the visitor skip the card step, `none` never shows it and never
   * calls Stripe.
   */
  paymentMethod?: RegistrationPaymentMethodPolicy;
}

export interface DmsSaasConfig {
  /**
   * The Stripe account billing runs on. Without it, or with a placeholder
   * secret key, Stripe is not configured: registration takes no card and
   * every workspace stays on the free plan.
   */
  stripe?: DmsSaasStripeConfig;
  /** Fail closed for deferred changes if this inventory policy is unavailable. */
  requiredPlanChangePolicy?: string;
  /**
   * Whether the module schedules its ten jobs when it starts. Defaults to
   * `true`; `false` leaves every job unscheduled, so the host runs them.
   */
  scheduledJobs?: boolean;
  /** Deployment-wide admission policy. Defaults to open; invitations remain available. */
  admissionMode?: "open" | "invitation-only";
  /** Public registration flow settings. Invitation sign-up ignores them. */
  registration?: DmsSaasRegistrationConfig;
  /**
   * Opt out of the reference screens this module ships, to replace them with
   * your own pages. Every screen is registered by default.
   */
  publicScreens?: DmsSaasPublicScreensConfig;
  /**
   * Hosts allowed as `return_url` for the Stripe billing portal and other
   * outbound redirects. Values are matched against URL.host; only http(s)
   * URLs are considered. Defaults to the host of the DMS `clientBaseUrl`;
   * setting it replaces that default. In a development runtime, loopback
   * hosts are accepted automatically and need no entry here.
   */
  allowedRedirectHosts?: string[];
  /**
   * Slug of the free plan every workspace falls back to, so none is ever left
   * without a plan. Defaults to the lowest-ordered active free plan open to
   * individuals. A slug that names a retired plan gives the plan it was
   * retired to; one naming no such plan is ignored with a warning.
   */
  defaultPlanSlug?: string;
  /**
   * How long a workspace's upcoming invoice preview is served from cache, in
   * seconds. Defaults to one hour; `0` prices every request with Stripe. Plan,
   * billing identity and invoice changes invalidate it sooner.
   */
  upcomingInvoicePreviewCacheTtlSeconds?: number;
  /**
   * ISO 4217 code the back office reports recurring revenue in. Amounts in
   * other currencies are shown apart, never converted. Defaults to `EUR`.
   */
  reportingCurrency?: string;
  /**
   * ISO instant from which cycle renewal drafts of managed subscriptions may
   * be discovered and taken over when their invoice.created never registered
   * a line injection task. Unset disables discovery: an older draft carries
   * no proof it belongs to this workflow.
   */
  invoiceLineRecoveryDiscoverySince?: string;
  /**
   * Invoice line providers every cycle invoice must wait for, even when one is
   * not registered yet as the invoice is created (module still loading).
   */
  invoiceLineRequiredProviders?: string[];
  /**
   * E-mails the billing notifications to the owners of the workspace and its
   * billing contact. Off unless set: it needs an `@antelopejs/interface-email`
   * implementation loaded in the project.
   */
  billingEmails?: DmsSaasBillingEmailsConfig;
}

interface DmsSaasBillingEmailsConfig {
  enabled?: boolean;
  /**
   * How long an enricher may take before its e-mail leaves without its block.
   * Defaults to 2000.
   */
  enricherTimeoutMs?: number;
}
