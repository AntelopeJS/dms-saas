import { assert } from "@antelopejs/interface-api-util";
import { GetClientBaseUrl } from "@antelopejs/interface-dms/client-base-url";
import {
  DEFAULT_REGISTRATION_PAYMENT_METHOD_POLICY,
  type DmsSaasConfig,
  REGISTRATION_PAYMENT_METHOD_POLICIES,
  type RegistrationPaymentMethodPolicy,
} from "../types";
import { isStripeConfigured } from "../stripe/client";
import { isDevMode } from "./dev-mode";

const REDIRECT_PROTOCOLS = ["http:", "https:"];
const LOOPBACK_HOSTNAMES = ["localhost", "127.0.0.1", "::1", "[::1]"];
const HTTP_BAD_REQUEST = 400;
const ADMISSION_MODES = ["open", "invitation-only"];
const DEFAULT_UPCOMING_INVOICE_PREVIEW_CACHE_TTL_SECONDS = 3600;
const MS_PER_SECOND = 1000;
const DEFAULT_REPORTING_CURRENCY = "EUR";
const DEFAULT_BILLING_EMAIL_ENRICHER_TIMEOUT_MS = 2000;

let runtimeConfig: DmsSaasConfig | null = null;

function assertValidAdmissionMode(config: DmsSaasConfig): void {
  if (
    config.admissionMode !== undefined &&
    !ADMISSION_MODES.includes(config.admissionMode)
  ) {
    throw new Error(
      "Invalid dms-saas admissionMode: expected open or invitation-only",
    );
  }
}

function assertValidRegistrationPaymentMethod(config: DmsSaasConfig): void {
  const policy = config.registration?.paymentMethod;
  if (
    policy !== undefined &&
    !REGISTRATION_PAYMENT_METHOD_POLICIES.includes(policy)
  ) {
    throw new Error(
      "Invalid dms-saas registration.paymentMethod: expected required, optional or none",
    );
  }
}

function assertValidUpcomingInvoicePreviewCacheTtl(
  config: DmsSaasConfig,
): void {
  const ttl = config.upcomingInvoicePreviewCacheTtlSeconds;
  if (ttl === undefined || (Number.isFinite(ttl) && ttl >= 0)) return;
  throw new Error(
    "Invalid dms-saas upcomingInvoicePreviewCacheTtlSeconds: expected a non-negative number",
  );
}

function assertValidBillingEmailEnricherTimeout(config: DmsSaasConfig): void {
  const timeout = config.billingEmails?.enricherTimeoutMs;
  if (timeout === undefined || (Number.isFinite(timeout) && timeout > 0))
    return;
  throw new Error(
    "Invalid dms-saas billingEmails.enricherTimeoutMs: expected a positive number",
  );
}

export function setRuntimeConfig(config: DmsSaasConfig): void {
  assertValidAdmissionMode(config);
  assertValidRegistrationPaymentMethod(config);
  assertValidUpcomingInvoicePreviewCacheTtl(config);
  assertValidBillingEmailEnricherTimeout(config);
  runtimeConfig = config;
}

/** Whether the billing notifications are also e-mailed; off unless configured on. */
export function areBillingEmailsEnabled(): boolean {
  return runtimeConfig?.billingEmails?.enabled === true;
}

/** How long a billing e-mail waits for each enricher's block. */
export function getBillingEmailEnricherTimeoutMs(): number {
  return (
    runtimeConfig?.billingEmails?.enricherTimeoutMs ??
    DEFAULT_BILLING_EMAIL_ENRICHER_TIMEOUT_MS
  );
}

/**
 * Whether public registration asks for a card; invitation sign-up never does.
 *
 * Without a usable Stripe key (missing or a placeholder) no card could be
 * confirmed, so registration takes none whatever the configured policy:
 * every registration lands on the free plan, which needs no Stripe object.
 * The screens read this effective policy, so they never ask Stripe for a
 * SetupIntent it cannot create.
 */
export function getRegistrationPaymentMethodPolicy(): RegistrationPaymentMethodPolicy {
  if (!isStripeConfigured()) return "none";
  return (
    runtimeConfig?.registration?.paymentMethod ??
    DEFAULT_REGISTRATION_PAYMENT_METHOD_POLICY
  );
}

/** The card setup intent only exists for a registration that may take a card. */
export function assertRegistrationCardAccepted(): void {
  assert(
    getRegistrationPaymentMethodPolicy() !== "none",
    HTTP_BAD_REQUEST,
    "saas.errors.registration.payment_method_disabled",
  );
}

/**
 * The card a registration may go on with under the configured policy.
 *
 * A card sent while the policy is `none` is dropped rather than refused: the
 * deployment promised no Stripe call, and the visitor loses nothing by it.
 *
 * @param paymentMethodId Card confirmed by the visitor, if any
 * @returns The card to provision with, or undefined for a card-less workspace
 * @throws 400 when the policy requires a card and none was sent
 */
export function resolveRegistrationPaymentMethodId(
  paymentMethodId: string | undefined,
): string | undefined {
  const policy = getRegistrationPaymentMethodPolicy();
  if (policy === "none") return undefined;
  assert(
    policy === "optional" || paymentMethodId,
    HTTP_BAD_REQUEST,
    "saas.errors.registration.payment_method_required",
  );
  return paymentMethodId || undefined;
}

/** Whether the module schedules its jobs at start; on unless configured off. */
export function areScheduledJobsEnabled(): boolean {
  return runtimeConfig?.scheduledJobs !== false;
}

export function getDefaultPlanSlug(): string | undefined {
  return runtimeConfig?.defaultPlanSlug;
}

/** Upcoming invoice preview cache lifetime; zero disables the cache. */
export function getUpcomingInvoicePreviewCacheTtlMs(): number {
  const seconds =
    runtimeConfig?.upcomingInvoicePreviewCacheTtlSeconds ??
    DEFAULT_UPCOMING_INVOICE_PREVIEW_CACHE_TTL_SECONDS;
  return seconds * MS_PER_SECOND;
}

/** Activation instant of draft discovery, or null when discovery is off. */
export function getInvoiceDiscoverySince(): Date | null {
  const raw = runtimeConfig?.invoiceLineRecoveryDiscoverySince;
  if (!raw) return null;
  const since = new Date(raw);
  return Number.isNaN(since.getTime()) ? null : since;
}

/** Providers a cycle invoice waits for even before they register. */
export function getRequiredInvoiceLineProviders(): string[] {
  return runtimeConfig?.invoiceLineRequiredProviders ?? [];
}

/** Uppercase ISO 4217 code the back office reports recurring revenue in. */
export function getReportingCurrency(): string {
  return (
    runtimeConfig?.reportingCurrency ?? DEFAULT_REPORTING_CURRENCY
  ).toUpperCase();
}

/** The configured hosts, else the host of the dashboard the DMS serves. */
export async function getAllowedRedirectHosts(): Promise<string[]> {
  const configured = runtimeConfig?.allowedRedirectHosts;
  if (configured) return configured;
  const clientBaseUrl = await GetClientBaseUrl();
  return clientBaseUrl ? [new URL(clientBaseUrl).host] : [];
}

/** Public registration is independent of invitation acceptance and account recovery. */
export function assertAdmissionOpen(isPlatformOwner = false): void {
  const HTTP_FORBIDDEN = 403;
  assert(
    isPlatformOwner || runtimeConfig?.admissionMode !== "invitation-only",
    HTTP_FORBIDDEN,
    "saas.errors.registration_closed",
  );
}

function parseRedirectUrl(rawUrl: string): URL | undefined {
  try {
    const parsed = new URL(rawUrl);
    return REDIRECT_PROTOCOLS.includes(parsed.protocol) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function isLoopbackUrl(url: URL): boolean {
  return LOOPBACK_HOSTNAMES.includes(url.hostname);
}

/**
 * Validates an outbound redirect target (Stripe checkout success/cancel
 * URLs, billing portal return URL).
 *
 * Only http(s) URLs pass. In a development runtime, loopback hosts are
 * accepted without configuration; everything else must match
 * {@link getAllowedRedirectHosts} by URL.host.
 */
export async function isAllowedRedirectUrl(rawUrl: string): Promise<boolean> {
  const parsed = parseRedirectUrl(rawUrl);
  if (!parsed) return false;
  if (isDevMode() && isLoopbackUrl(parsed)) return true;
  return (await getAllowedRedirectHosts()).includes(parsed.host);
}
