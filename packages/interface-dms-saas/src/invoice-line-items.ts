import { RegisteringProxy } from "@antelopejs/interface-core";

/**
 * A single usage line a provider wants on the renewal invoice.
 *
 * `amountCents` is the total for the line in the invoice currency, as an
 * integer number of cents. It may be negative: a plan's included credit is
 * expressed as a negative line that reduces the invoice's amount due.
 *
 * `key` identifies the metric within the provider and is the unit of
 * idempotency: the same `key` is never injected twice on the same invoice,
 * however many times the Stripe webhook is replayed. Keep it stable across
 * cycles (`vcpu-minutes`, `egress-bytes`) — never derive it from a timestamp.
 *
 * `quantity` and `unit` are recorded as Stripe metadata for auditability;
 * the amount charged is always `amountCents`, never a re-multiplication.
 *
 * A line of 0 is dropped. A line is invalid, and left out, when `key` or
 * `description` is blank, `key` contains `:`, `amountCents` is not a safe
 * integer, or the key prefixed with its provider id exceeds 150 characters.
 */
export interface InvoiceLineItem {
  key: string;
  description: string;
  amountCents: number;
  quantity?: number;
  unit?: string;
  metadata?: Record<string, string>;
}

/**
 * The billing window a resolver is asked to bill for. Only renewal invoices
 * (`subscription_cycle`) reach a provider, never a first or one-off invoice.
 *
 * `periodStart` (inclusive) and `periodEnd` (exclusive) are the boundaries of
 * the cycle that just closed, taken from the Stripe invoice's usage period — not
 * the upcoming cycle the plan line covers.
 * For workspaces with paid usage coverage, these boundaries are clipped to
 * the invoiced subscription's paid period. Complimentary and grace usage is
 * excluded; providers are not invoked for an empty covered window.
 *
 * `isPreview` is set when dms-saas prices the upcoming invoice rather than
 * billing a closed cycle: `periodEnd` is then the time of the request, the
 * lines are only quoted to Stripe and never invoiced, and `invoiceId` is a
 * synthetic `upcoming_` identifier that names no Stripe invoice.
 */
export interface InvoiceLineItemsContext {
  tenantId: string;
  invoiceId: string;
  currency: string;
  periodStart: Date;
  periodEnd: Date;
  isPreview?: boolean;
}

/** The provider can bill the window now: these are its lines. */
export interface InvoiceLineItemsReady {
  status: "ready";
  lines: InvoiceLineItem[];
}

/**
 * The provider cannot bill the window yet but expects to: the data it reads
 * is still being produced. The invoice stays a suspended draft and the
 * provider is asked again later, for 48 hours after dms-saas took the invoice:
 * it is then finalized without this provider's lines (see
 * {@link InvoiceUsageGap}).
 */
export interface InvoiceLineItemsNotReady {
  status: "not_ready";
  reason: string;
}

/** What a provider answers for a window: its lines, or that it cannot bill yet. */
export type InvoiceLineItemsResolution =
  | InvoiceLineItemsReady
  | InvoiceLineItemsNotReady;

/**
 * Returns the lines to bill, or an explicit resolution. A bare array means
 * `ready`. A thrown error is a transient failure, retried like `not_ready`.
 */
export type InvoiceLineItemsResolver = (
  context: InvoiceLineItemsContext,
) =>
  | Promise<InvoiceLineItem[] | InvoiceLineItemsResolution>
  | InvoiceLineItem[]
  | InvoiceLineItemsResolution;

/** Reason reported for a resolver answer that is not a resolution. */
export const INVALID_RESOLUTION_REASON = "invalid_resolution";

/**
 * Reads what a resolver returned as an explicit resolution. Anything that is
 * neither an array nor a well-formed resolution is `not_ready`: an empty bill
 * must be stated, never inferred from a malformed answer.
 */
export function normalizeInvoiceLineItemsResolution(
  value: InvoiceLineItem[] | InvoiceLineItemsResolution,
): InvoiceLineItemsResolution {
  if (Array.isArray(value)) return { status: "ready", lines: value };
  if (value?.status === "ready" && Array.isArray(value.lines))
    return { status: "ready", lines: value.lines };
  if (value?.status === "not_ready")
    return { status: "not_ready", reason: String(value.reason) };
  return { status: "not_ready", reason: INVALID_RESOLUTION_REASON };
}

/**
 * A cycle invoice finalized without every line it should carry: a provider
 * still not ready at the deadline, lines Stripe refused, or a draft changed
 * outside dms-saas. The missing usage is never billed; the gap is reported so
 * the system that left it gets fixed. dms-saas also logs it at error level, as
 * `invoice finalized with missing usage`.
 *
 * Each reason starts with a stable code (`provider_not_ready`,
 * `before_finalize`, `managed_lines_unexpected_or_changed`, ...). Most codes are
 * followed by `:` and a detail.
 */
export interface InvoiceUsageGap {
  tenantId: string;
  invoiceId: string;
  periodStart: Date;
  periodEnd: Date;
  reasons: string[];
}

/** What {@link RegisterInvoiceLineItemsProvider} registers. */
export interface InvoiceLineItemsProvider {
  /** Unique across modules, without `:`. It prefixes the keys of the lines. */
  id: string;
  resolve: InvoiceLineItemsResolver;
  /** Told of every invoice it was asked to bill that was finalized with a gap. */
  onUsageGap?: (gap: InvoiceUsageGap) => void;
}

/** Joins a provider id and the key of a line. Neither may contain it. */
export const LINE_KEY_SEPARATOR = ":";
const MAX_LINE_KEY_LENGTH = 150;

/** Why a line is left out. {@link InvoiceLineItem} says what makes one `invalid`. */
export type SkippedLineItemReason =
  | "already_invoiced"
  | "duplicate_key"
  | "zero_amount"
  | "invalid";

/** A line to add, with its provider-prefixed key. The key of `item` is trimmed. */
export interface PreparedInvoiceLineItem {
  lineKey: string;
  item: InvoiceLineItem;
}

/** A line left out, by its provider-prefixed key. */
export interface SkippedInvoiceLineItem {
  lineKey: string;
  reason: SkippedLineItemReason;
}

/** One provider's lines, sorted by {@link selectInvoiceLineItemsToCreate}. */
export interface InvoiceLineItemSelection {
  accepted: PreparedInvoiceLineItem[];
  skipped: SkippedInvoiceLineItem[];
}

interface RejectionRule {
  reason: SkippedLineItemReason;
  isViolated: (item: InvoiceLineItem) => boolean;
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

/**
 * Whether a text field holds a non-blank string. The resolver's array is
 * returned unparsed, so the field can hold a non-string at runtime.
 */
function hasFilledText(
  item: InvoiceLineItem,
  field: "key" | "description",
): boolean {
  return isText(item[field]) && item[field].trim().length > 0;
}

const REJECTION_RULES: readonly RejectionRule[] = [
  { reason: "invalid", isViolated: (item) => !hasFilledText(item, "key") },
  {
    reason: "invalid",
    isViolated: (item) => item.key.includes(LINE_KEY_SEPARATOR),
  },
  {
    reason: "invalid",
    isViolated: (item) => !hasFilledText(item, "description"),
  },
  {
    reason: "invalid",
    isViolated: (item) => !Number.isSafeInteger(item.amountCents),
  },
  { reason: "zero_amount", isViolated: (item) => item.amountCents === 0 },
];

/** The provider-prefixed key of a line. Neither part is validated. */
export function buildInvoiceLineKey(providerId: string, key: string): string {
  return `${providerId}${LINE_KEY_SEPARATOR}${key}`;
}

/** The item's key as a line key fragment, naming a non-string key too. */
function toLineKeyFragment(item: InvoiceLineItem): string {
  return isText(item.key) ? item.key.trim() : String(item.key);
}

function findRejectionReason(
  item: InvoiceLineItem,
): SkippedLineItemReason | null {
  return REJECTION_RULES.find((rule) => rule.isViolated(item))?.reason ?? null;
}

function findOversizedKeyRejection(
  lineKey: string,
): SkippedLineItemReason | null {
  return lineKey.length > MAX_LINE_KEY_LENGTH ? "invalid" : null;
}

function resolveDuplicateReason(
  lineKey: string,
  alreadyInjectedKeys: ReadonlySet<string>,
  selectedKeys: ReadonlySet<string>,
): SkippedLineItemReason | null {
  if (alreadyInjectedKeys.has(lineKey)) return "already_invoiced";
  if (selectedKeys.has(lineKey)) return "duplicate_key";
  return null;
}

/**
 * Turn one provider's returned lines into the set of Stripe invoice items to
 * create, dropping everything that must not reach Stripe: lines already
 * injected on this invoice by a previous delivery of the webhook, keys the
 * provider returned twice in the same batch, zero amounts, and structurally
 * unusable lines. Returns the rejections so the caller can report them.
 *
 * It calls nothing, so two concurrent callers can accept the same line.
 *
 * @param alreadyInjectedKeys Provider-prefixed keys already on the invoice
 */
export function selectInvoiceLineItemsToCreate(
  providerId: string,
  items: readonly InvoiceLineItem[],
  alreadyInjectedKeys: ReadonlySet<string>,
): InvoiceLineItemSelection {
  const accepted: PreparedInvoiceLineItem[] = [];
  const skipped: SkippedInvoiceLineItem[] = [];
  const selectedKeys = new Set<string>();

  for (const item of items) {
    const lineKey = buildInvoiceLineKey(providerId, toLineKeyFragment(item));
    const rejection =
      findRejectionReason(item) ?? findOversizedKeyRejection(lineKey);
    if (rejection) {
      skipped.push({ lineKey, reason: rejection });
      continue;
    }
    const duplicate = resolveDuplicateReason(
      lineKey,
      alreadyInjectedKeys,
      selectedKeys,
    );
    if (duplicate) {
      skipped.push({ lineKey, reason: duplicate });
      continue;
    }
    selectedKeys.add(lineKey);
    accepted.push({ lineKey, item: { ...item, key: item.key.trim() } });
  }

  return { accepted, skipped };
}

export namespace internal {
  export const RegisterInvoiceLineItemsProvider = new RegisteringProxy<
    (providerId: string, provider: InvoiceLineItemsProvider) => void
  >();
}

/**
 * Register a provider of invoice line items.
 *
 * dms-saas calls every registered provider when Stripe creates a cycle
 * renewal invoice, while that invoice is still a draft, and pushes whatever
 * they return as Stripe invoice items before finalization. dms-saas never
 * interprets the lines: what a metric is, how it is measured and how it is
 * priced belong entirely to the provider.
 *
 * Semantics:
 * - Providers run in registration order. On a closing invoice, the draft is
 *   first suspended (`auto_advance=false`) and the lines are injected by a
 *   durable task: a provider that throws or answers `not_ready` is asked
 *   again later. The invoice is always finalized: with every provider's
 *   lines once they are on it, or after 48 hours with the lines available,
 *   reporting the gap to `onUsageGap`.
 * - Injection is idempotent per (invoice, provider, line key): a replayed
 *   webhook, a redelivery or a concurrent worker never duplicates a line.
 * - `id` namespaces the line keys, so two providers may use the same metric
 *   name. Neither `id` nor a line key may contain `:`, which joins them.
 * - An `id` must be unique across modules. Registering one that is already
 *   taken replaces the previous provider, whose usage lines then stop being
 *   invoiced. The clash is reported at error level only once dms-saas is
 *   attached: earlier registrations are held in a buffer keyed by `id`, so the
 *   replaced one is already gone by the time dms-saas sees anything.
 * - Resolvers run inside the Stripe webhook request or the recovery worker:
 *   read pre-aggregated rollups rather than computing usage on the fly, and
 *   return the same lines every time for a closed window.
 * - The registration is held until dms-saas attaches, replayed when dms-saas
 *   is reloaded, and dropped when the registering module is unloaded.
 * - Call during your module's `construct()`, and call
 *   `UnregisterInvoiceLineItemsProvider` in its `stop()`.
 *
 * @throws When `id` contains `:`
 */
export function RegisterInvoiceLineItemsProvider(
  provider: InvoiceLineItemsProvider,
): void {
  if (provider.id.includes(LINE_KEY_SEPARATOR)) {
    throw new Error(
      `An invoice line items provider id cannot contain '${LINE_KEY_SEPARATOR}' (got '${provider.id}').`,
    );
  }
  internal.RegisterInvoiceLineItemsProvider.register(provider.id, provider);
}

/**
 * Remove a previously registered provider. Unknown ids are ignored.
 */
export function UnregisterInvoiceLineItemsProvider(providerId: string): void {
  internal.RegisterInvoiceLineItemsProvider.unregister(providerId);
}
