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

/** The last journaled action that closed or opened the workspace. */
async function lastAccessDecision(
  tenantId: string,
): Promise<OperatorAction | undefined> {
  const actions = await GetModel(OperatorActionModel)
    .table.getAll(tenantId, "tenantId")
    .orderBy("createdAt", "desc")
    .run();
  return actions.find((action) =>
    DECIDING_OUTCOMES[action.action]?.includes(action.status),
  );
}

async function recordOrigin(subscription: TenantSubscription): Promise<void> {
  const tenantId = getRowInstance(subscription);
  const decision = await lastAccessDecision(tenantId);
  if (decision?.action !== SUSPEND_ACTION) return;
  await GetModel(TenantSubscriptionModel, tenantId).mutateRevision(
    subscription,
    { operatorSuspendedAt: decision.effectiveAt ?? decision.createdAt },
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
