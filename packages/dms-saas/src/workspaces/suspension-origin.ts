import { Logging } from "@antelopejs/interface-core/logging";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { type TenantSubscription, TenantSubscriptionModel } from "../db";
import { OperatorActionModel } from "../operator-actions/db/operator-action.model";
import type { OperatorAction } from "../operator-actions/db/operator-action.table";
import type {
  OperatorActionStatus,
  WorkspaceOperatorAction,
} from "../operator-actions/types";
import { getRowInstance } from "../utils/row-instance";

const SUSPEND_ACTION: WorkspaceOperatorAction = "workspace.suspend";

/**
 * The outcomes after which each action decided the access of the workspace. An
 * unfinished suspension counts, because it closes access before it calls Stripe.
 */
const DECIDING_OUTCOMES: Partial<
  Record<WorkspaceOperatorAction, readonly OperatorActionStatus[]>
> = {
  [SUSPEND_ACTION]: ["succeeded", "running", "reconciliation_required"],
  "workspace.unsuspend": ["succeeded"],
  "workspace.complimentary_grant": ["succeeded"],
};

/** A suspension by an operator or an automation, as the journal holds it. */
interface OperatorSuspension {
  since: Date | null;
  by: string | null;
}

/** Newest first; actions of the same date in the order of their ids. */
function byRecency(left: OperatorAction, right: OperatorAction): number {
  return (
    +right.createdAt - +left.createdAt || left._id.localeCompare(right._id)
  );
}

/** The suspension the journal ends on, unless a later action opened the workspace. */
async function lastJournaledSuspension(
  tenantId: string,
): Promise<OperatorSuspension | undefined> {
  const actions: OperatorAction[] = await GetModel(OperatorActionModel)
    .table.getAll(tenantId, "tenantId")
    .run();
  const decision = actions
    .sort(byRecency)
    .find((action) =>
      DECIDING_OUTCOMES[action.action]?.includes(action.status),
    );
  if (decision?.action !== SUSPEND_ACTION) return undefined;
  return {
    since: decision.effectiveAt ?? decision.createdAt,
    by: decision.actorEmail,
  };
}

/** Who made the journaled suspension that `operatorSuspendedAt` dates from. */
async function suspensionActorAt(
  tenantId: string,
  since: Date,
): Promise<string | null> {
  const action: OperatorAction | null = await GetModel(OperatorActionModel)
    .table.getAll(tenantId, "tenantId")
    .filter((row) =>
      row
        .key("action")
        .eq(SUSPEND_ACTION)
        .and(
          row.key("createdAt").eq(since).or(row.key("effectiveAt").eq(since)),
        ),
    )
    .orderBy("_id", "asc")
    .nth(0)
    .default(null)
    .run();
  return action?.actorEmail ?? null;
}

/**
 * Who suspended a suspended workspace, and since when; undefined when the
 * unpaid-invoice rule did. A row without `operatorSuspendedAt` is answered by
 * the operator journal.
 */
export async function loadOperatorSuspension(
  tenantId: string,
  subscription: TenantSubscription,
): Promise<OperatorSuspension | undefined> {
  const since = subscription.operatorSuspendedAt;
  if (since === undefined) return lastJournaledSuspension(tenantId);
  if (since === null) return undefined;
  return { since, by: await suspensionActorAt(tenantId, since) };
}

async function recordOrigin(subscription: TenantSubscription): Promise<void> {
  const tenantId = getRowInstance(subscription);
  const suspension = await lastJournaledSuspension(tenantId);
  if (!suspension?.since) return;
  await GetModel(TenantSubscriptionModel, tenantId).mutateRevision(
    subscription,
    { operatorSuspendedAt: suspension.since },
  );
}

/**
 * Records who suspended each workspace whose row was suspended before
 * `operatorSuspendedAt` existed. The operator journal answers: when its last
 * decision on the workspace is a suspension, an operator holds it. Every other
 * row was suspended for an unpaid invoice and stays as it is.
 *
 * Rows a current version suspended hold the field, null included, so a later
 * start leaves them alone. A row that changes meanwhile is read again at the
 * next start.
 */
export async function recordSuspensionOrigins(): Promise<void> {
  const suspended = await GetModel(
    TenantSubscriptionModel,
    CROSS_INSTANCE,
  ).findByStatus("suspended");
  for (const subscription of suspended) {
    if (subscription.operatorSuspendedAt !== undefined) continue;
    await recordOrigin(subscription).catch((error: unknown) => {
      Logging.Error(
        `[dms-saas:suspension] origin of ${subscription._id} not recorded`,
        error,
      );
    });
  }
}
