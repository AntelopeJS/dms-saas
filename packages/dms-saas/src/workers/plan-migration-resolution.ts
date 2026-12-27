import { assert } from "@antelopejs/interface-api-util";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { runTenantLifecycleOperation } from "@antelopejs/interface-dms/tenant-lifecycle";
import type {
  PlanMigration,
  PlanMigrationTenantOutcome,
  TenantSubscription,
} from "../db";
import {
  PlanMigrationModel,
  TenantSubscriptionModel,
  isPlanMigrationExecuting,
} from "../db";
import {
  isUncertainOutcome,
  settledOutcomes,
  withTenantOutcome,
} from "../plans/migration-outcomes";
import { toPendingPatch } from "../plan-changes/pending-target";
import { publishMigrationChange } from "../plans/migration-realtime";
import {
  applyPermissionCleanup,
  migrationOperationId,
  migrationProgress,
  settledMigrationStatus,
} from "./plan-migration";

const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;

/** How an operator settles a workspace whose move left Stripe uncertain. */
export type UncertainResolution = "moved" | "not_moved";

/** An operator settling a workspace of a migration, and who they are. */
export interface WorkspaceResolution {
  migrationId: string;
  tenantId: string;
  resolution: UncertainResolution;
  operatorId: string;
}

/** An operator closing a migration with workspaces left behind. */
export interface MigrationReconciliation {
  migrationId: string;
  operatorId: string;
  note: string;
}

async function loadSettledJob(migrationId: string): Promise<PlanMigration> {
  const job = await GetModel(PlanMigrationModel).get(migrationId);
  assert(job, HTTP_NOT_FOUND, "saas.errors.migration.not_found");
  assert(
    !isPlanMigrationExecuting(job.status),
    HTTP_CONFLICT,
    "saas.errors.migration.still_running",
  );
  return job;
}

function uncertainOutcome(
  job: PlanMigration,
  tenantId: string,
): PlanMigrationTenantOutcome {
  const outcome = job.tenantOutcomes.find((row) => row.tenantId === tenantId);
  assert(
    outcome && isUncertainOutcome(outcome),
    HTTP_CONFLICT,
    "saas.errors.migration.workspace_not_uncertain",
  );
  return outcome;
}

async function loadSubscription(tenantId: string): Promise<TenantSubscription> {
  const subscription = await GetModel(
    TenantSubscriptionModel,
    tenantId,
  ).findOne();
  assert(
    subscription,
    HTTP_NOT_FOUND,
    "saas.errors.migration.subscription_missing",
  );
  return subscription;
}

/** The operation id the workspace's last attempt ran under. */
function attemptOperationId(
  job: PlanMigration,
  outcome: PlanMigrationTenantOutcome,
): string {
  return migrationOperationId(job._id, outcome.tenantId, outcome.attempt);
}

/**
 * Whether the migration only redirects the workspace's scheduled change: it
 * is on neither plan, and stays on its own until the renewal.
 */
function isOnlyScheduled(
  job: PlanMigration,
  subscription: TenantSubscription,
): boolean {
  const migrated = [job.fromPlanId, job.toPlanId];
  return (
    !migrated.includes(subscription.planId ?? "") &&
    migrated.includes(subscription.pendingPlanId ?? "")
  );
}

/**
 * Stripe shows the target plan: the DMS follows. The workspace takes the
 * frozen target plan and its permissions, and its pending intent is cleared.
 * One only scheduled to join the retired plan keeps its plan: its scheduled
 * change takes the target, or ends when it is already on it.
 */
async function markMoved(
  job: PlanMigration,
  outcome: PlanMigrationTenantOutcome,
  subscription: TenantSubscription,
): Promise<void> {
  const target = job.snapshot?.target;
  assert(target, HTTP_BAD_REQUEST, "saas.errors.migration.snapshot_missing");
  const model = GetModel(TenantSubscriptionModel, outcome.tenantId);
  const operationId = attemptOperationId(job, outcome);
  const isPending = subscription.domainTransition?.operationId === operationId;
  if (isPending && isOnlyScheduled(job, subscription)) {
    await model.completeTransition(
      subscription._id,
      operationId,
      toPendingPatch(target.planId, subscription.pendingPlanChangeAt ?? null),
    );
    return;
  }
  if (isPending) {
    const patch: Partial<TenantSubscription> = {
      planId: target.planId,
      updatedAt: new Date(),
    };
    if (subscription.pendingPlanId === job.fromPlanId)
      Object.assign(patch, toPendingPatch(null, null));
    await model.completeTransition(subscription._id, operationId, patch);
  } else {
    assert(
      subscription.planId === target.planId,
      HTTP_CONFLICT,
      "saas.errors.migration.workspace_changed",
    );
  }
  await applyPermissionCleanup(outcome.tenantId, target.permissions);
}

/**
 * Stripe still shows the source plan, or the scheduled switch to it: nothing
 * moved. The pending intent is released, so a retry can run under a new operation.
 * A workspace that chose another plan before the migration reached it did not
 * move either.
 */
async function markNotMoved(
  job: PlanMigration,
  outcome: PlanMigrationTenantOutcome,
  subscription: TenantSubscription,
): Promise<void> {
  const operationId = attemptOperationId(job, outcome);
  const isPending = subscription.domainTransition?.operationId === operationId;
  const isOnSource =
    subscription.planId === job.fromPlanId ||
    subscription.pendingPlanId === job.fromPlanId;
  const choseAnotherPlan = !isPending && subscription.planId !== job.toPlanId;
  assert(
    isOnSource || choseAnotherPlan,
    HTTP_CONFLICT,
    "saas.errors.migration.workspace_changed",
  );
  if (!isPending) return;
  await GetModel(TenantSubscriptionModel, outcome.tenantId).completeTransition(
    subscription._id,
    operationId,
    {},
  );
}

const RESOLUTION_EFFECTS: Record<UncertainResolution, typeof markMoved> = {
  moved: markMoved,
  not_moved: markNotMoved,
};

const RESOLVED_STATUS: Record<
  UncertainResolution,
  PlanMigrationTenantOutcome["status"]
> = {
  moved: "succeeded",
  not_moved: "failed",
};

async function persistSettled(
  job: PlanMigration,
  outcomes: PlanMigrationTenantOutcome[],
  patch: Partial<PlanMigration> = {},
): Promise<void> {
  const isApplied = await GetModel(PlanMigrationModel).updateSettled(job, {
    ...migrationProgress(outcomes),
    status: settledMigrationStatus(outcomes),
    ...patch,
  });
  assert(isApplied, HTTP_CONFLICT, "saas.errors.migration.changed");
  void publishMigrationChange(job._id);
}

/**
 * Settles one workspace an interrupted or ambiguous move left uncertain, as
 * the operator read it in Stripe: moved (the DMS takes the target plan) or
 * not moved (its intent is released and it can be retried).
 *
 * @param input Migration, workspace, what Stripe shows, and the operator
 */
export async function resolveUncertainWorkspace(
  input: WorkspaceResolution,
): Promise<void> {
  const job = await loadSettledJob(input.migrationId);
  const outcome = uncertainOutcome(job, input.tenantId);
  await runTenantLifecycleOperation(input.tenantId, async () => {
    const subscription = await loadSubscription(input.tenantId);
    await RESOLUTION_EFFECTS[input.resolution](job, outcome, subscription);
  });
  await persistSettled(
    job,
    withTenantOutcome(settledOutcomes(job), {
      ...outcome,
      status: RESOLVED_STATUS[input.resolution],
      resolvedBy: input.operatorId,
    }),
  );
}

/**
 * Closes a migration whose remaining workspaces stay on the source plan,
 * with a note for the audit log. Refused while a workspace is uncertain.
 *
 * @param input Migration, the operator and their note
 */
export async function reconcileMigration(
  input: MigrationReconciliation,
): Promise<void> {
  const job = await loadSettledJob(input.migrationId);
  const settled = settledOutcomes(job);
  assert(
    !settled.some(isUncertainOutcome),
    HTTP_CONFLICT,
    "saas.errors.migration.uncertain_workspaces",
  );
  const outcomes = settled.map((row) =>
    row.status === "failed" ? { ...row, status: "kept" as const } : row,
  );
  await persistSettled(job, outcomes, {
    reconciledAt: new Date(),
    reconciledBy: input.operatorId,
    reconciliationNote: input.note,
  });
}
