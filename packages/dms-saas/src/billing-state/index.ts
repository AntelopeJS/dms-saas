import { isDeepStrictEqual } from "node:util";
import { Logging } from "@antelopejs/interface-core/logging";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { TenantModel } from "@antelopejs/interface-dms/db";
import {
  type BillingState,
  type TenantBillingState,
  TenantBillingStateModel,
  type TenantSubscription,
  TenantSubscriptionModel,
  type WorkspaceDirectoryFields,
} from "../db";
import {
  buildWorkspaceDirectoryFields,
  type DirectoryDepartures,
  loadDirectorySources,
  loadPaidWorkspaces,
  loadWorkspaceDirectoryFields,
  shouldLookUpPaidInvoice,
} from "./directory";

import { registerPastDueBanners } from "./past-due-banner";
import { emitBillingTransitions } from "./transitions";
import { registerTrialEndingBanners } from "./trial-ending-banner";

export * from "./directory";
export * from "./past-due-banner";
export * from "./recovery";
export * from "./trial-ending-banner";

const ACTIVE_STATUS = "active";
const FREE_STATE: BillingState = "free";
const PUBLICATION_ATTEMPTS = 3;
/** How many workspaces the periodic pass publishes at once. */
const PASS_CONCURRENCY = 8;

/** A billing state and directory row derived against the publication they replace. */
interface DerivedPublication {
  tenantId: string;
  existing: TenantBillingState | undefined;
  billingState: BillingState;
  directory: WorkspaceDirectoryFields;
}

export function deriveBillingState(
  subscription: TenantSubscription | undefined,
): BillingState {
  if (!subscription) return FREE_STATE;
  if (
    subscription.status === ACTIVE_STATUS &&
    !subscription.stripeSubscriptionId
  ) {
    return FREE_STATE;
  }
  return subscription.status;
}

/**
 * Publishes the tenant's billing state and its workspace directory row (plan,
 * seats, MRR, renewal, owner), derived from the records as they are now.
 *
 * @param tenantId The workspace
 * @param departures Members and invitee being removed, not deleted yet
 */
export async function recomputeTenantBillingState(
  tenantId: string,
  departures: DirectoryDepartures = {},
): Promise<void> {
  const model = GetModel(TenantBillingStateModel);
  for (let attempt = 0; attempt < PUBLICATION_ATTEMPTS; attempt++) {
    const existing = await model.findByTenant(tenantId);
    if (existing?.deletedAt) return;
    const subscription = await GetModel(
      TenantSubscriptionModel,
      tenantId,
    ).findOne();
    if (subscription?.deletionStartedAt) return;
    const billingState = deriveBillingState(subscription);
    const directory = await loadWorkspaceDirectoryFields(
      tenantId,
      { billingState, subscription, existing },
      departures,
    );
    if (await publish({ tenantId, existing, billingState, directory })) return;
  }
  throw new Error(
    "Billing recomputation conflicted with a concurrent publication",
  );
}

/** Publishes unless another publication replaced `existing`, then answers false. */
async function publish(publication: DerivedPublication): Promise<boolean> {
  const { tenantId, existing, billingState, directory } = publication;
  const isPublished = await GetModel(TenantBillingStateModel).upsertForTenant(
    tenantId,
    billingState,
    existing,
    directory,
  );
  if (isPublished && existing)
    await emitBillingTransitions({
      tenantId,
      previous: existing,
      billingState,
      directory,
    });
  return isPublished;
}

/** Whether the row already holds what publishing would write. */
function isUpToDate(publication: DerivedPublication): boolean {
  const { existing, billingState, directory } = publication;
  if (!existing) return false;
  const stored = new Map<string, unknown>(Object.entries(existing));
  return Object.entries({ ...directory, billingState, deletedAt: null }).every(
    ([field, value]) => isDeepStrictEqual(stored.get(field), value),
  );
}

/** Runs one workspace's part of the pass: a failure is logged, and answers undefined. */
async function isolateFailure<T>(
  tenantId: string,
  run: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await run();
  } catch (error) {
    Logging.Error(
      `[dms-saas] failed to recompute the billing state of tenant ${tenantId}`,
      error,
    );
    return undefined;
  }
}

/**
 * Derives what every live workspace should publish, in a fixed number of
 * queries. The published rows are read before anything they are derived from:
 * a source that changes meanwhile is then published over a newer revision, and
 * the publication derived here from the older source is refused.
 */
async function derivePublications(): Promise<DerivedPublication[]> {
  const [tenants, rows] = await Promise.all([
    GetModel(TenantModel).table.pluck("_id").run(),
    GetModel(TenantBillingStateModel).getAll(),
  ]);
  if (tenants.length === 0) return [];
  const published = new Map(rows.map((row) => [row._id, row]));
  const sourcesOf = await loadDirectorySources();
  const workspaces = tenants.flatMap(({ _id: tenantId }) => {
    const existing = published.get(tenantId);
    const sources = sourcesOf(tenantId);
    if (existing?.deletedAt || sources.subscription?.deletionStartedAt)
      return [];
    const billingState = deriveBillingState(sources.subscription);
    return [{ tenantId, existing, billingState, sources }];
  });
  const paid = workspaces.some(({ billingState, existing }) =>
    shouldLookUpPaidInvoice(billingState, existing),
  )
    ? await loadPaidWorkspaces()
    : undefined;
  const derived = await Promise.all(
    workspaces.map(({ tenantId, existing, billingState, sources }) =>
      isolateFailure(tenantId, async () => ({
        tenantId,
        existing,
        billingState,
        directory: buildWorkspaceDirectoryFields({
          ...sources,
          billingState,
          existing,
          hasPaidInvoice: paid?.has(tenantId) ?? false,
        }),
      })),
    ),
  );
  return derived.filter((publication) => publication !== undefined);
}

/**
 * Publishes every workspace whose billing state or directory row is out of
 * date. A failure is logged and isolated to its workspace, so one stuck
 * workspace does not stop the others; the next run tries it again.
 */
export async function recomputeAllTenantBillingStates(): Promise<void> {
  const publications = await derivePublications();
  const outdated = publications.filter(
    (publication) => !isUpToDate(publication),
  );
  for (let i = 0; i < outdated.length; i += PASS_CONCURRENCY) {
    await Promise.all(
      outdated.slice(i, i + PASS_CONCURRENCY).map((publication) =>
        isolateFailure(publication.tenantId, async () => {
          if (!(await publish(publication)))
            await recomputeTenantBillingState(publication.tenantId);
        }),
      ),
    );
  }
}

/** The billing strips of the dashboard layout: past due, trial ending. */
export function registerBillingLayoutBanners(): void {
  registerPastDueBanners();
  registerTrialEndingBanners();
}
