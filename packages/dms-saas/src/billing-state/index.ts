import { Logging } from "@antelopejs/interface-core/logging";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { TenantModel } from "@antelopejs/interface-dms/db";
import {
  type BillingState,
  TenantBillingStateModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../db";
import {
  loadPlatformOwners,
  type PlatformOwnerDirectory,
} from "../plans/seat-capacity";
import {
  type DirectoryDepartures,
  loadWorkspaceDirectoryFields,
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
  await publishBillingState(tenantId, departures);
}

async function publishBillingState(
  tenantId: string,
  departures: DirectoryDepartures,
  platformOwners?: PlatformOwnerDirectory,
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
      platformOwners,
    );
    if (
      await model.upsertForTenant(tenantId, billingState, existing, directory)
    ) {
      if (existing)
        await emitBillingTransitions({
          tenantId,
          previous: existing,
          billingState,
          directory,
        });
      return;
    }
  }
  throw new Error(
    "Billing recomputation conflicted with a concurrent publication",
  );
}

/**
 * Publishes every workspace's billing state and directory row. A failure is
 * logged and isolated to its workspace, so one stuck workspace does not stop
 * the others; the next run tries it again.
 */
export async function recomputeAllTenantBillingStates(): Promise<void> {
  const [tenants, platformOwners] = await Promise.all([
    GetModel(TenantModel).table.pluck("_id").run(),
    loadPlatformOwners(),
  ]);
  for (const tenant of tenants) {
    if (!tenant._id) continue;
    try {
      await publishBillingState(tenant._id, {}, platformOwners);
    } catch (error) {
      Logging.Error(
        `[dms-saas] failed to recompute the billing state of tenant ${tenant._id}`,
        error,
      );
    }
  }
}

/** The billing strips of the dashboard layout: past due, trial ending. */
export function registerBillingLayoutBanners(): void {
  registerPastDueBanners();
  registerTrialEndingBanners();
}
