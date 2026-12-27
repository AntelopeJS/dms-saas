import { randomUUID } from "node:crypto";
import { assert } from "@antelopejs/interface-api-util";
import { Logging } from "@antelopejs/interface-core/logging";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { UserInviteModel } from "@antelopejs/interface-dms/db";
import { emitAutomationEvent } from "../automation/events";
import { recomputeTenantBillingState } from "../billing-state";
import { cancelInvitation } from "./invitations";
import { assertNoOpenChange } from "./open-change";
import type { TenantSubscription, TenantSubscriptionStatus } from "../db";
import { DEFAULT_DATA_RETENTION_DAYS, TenantSubscriptionModel } from "../db";
import {
  notifyTenantOwners,
  subscriptionCancelledSubject,
} from "../notifications";
import { getStripeClient } from "../stripe";
import { loadBillingSettings } from "../operator-billing/billing-settings-store";
import { MS_PER_DAY } from "../utils/time";

const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;

const CANCELLED_STATUS: TenantSubscriptionStatus = "cancelled";

const NOTIF_ICON = "i-ph-trash";
const NOTIF_TITLE =
  "$saas.notifications.payload.workspace_deletion_requested.title";
const NOTIF_DESC =
  "$saas.notifications.payload.workspace_deletion_requested.description";

export interface WorkspaceDeletionResult {
  status: TenantSubscriptionStatus;
  retentionDays: number;
}

/** Share the durable deletion identity across rollback and retention replays. */
export function getWorkspaceDeletionOperationId(
  tenantId: string,
  subscription: Pick<TenantSubscription, "_id" | "deletionStartedAt">,
): string {
  if (!subscription.deletionStartedAt)
    throw new Error("Subscription deletion has not been admitted");
  return JSON.stringify([
    "retention-delete",
    tenantId,
    subscription._id,
    subscription.deletionStartedAt.toISOString(),
  ]);
}

export async function resolveDataRetentionDays(): Promise<number> {
  const settings = await loadBillingSettings();
  return settings.dataRetentionDaysAfterCancellation;
}

/**
 * Admit cancellation before Stripe; ambiguity retains intent and blocks
 * retention. A scheduled plan change ends with the subscription that carried it.
 *
 * @param tenantId The workspace deleted
 * @param ownerId The owner deleting it, named on the restricted screen
 */
export async function requestWorkspaceDeletion(
  tenantId: string,
  ownerId: string,
): Promise<WorkspaceDeletionResult> {
  const subscriptionModel = GetModel(TenantSubscriptionModel, tenantId);
  const subscription = await subscriptionModel.findOne();
  assert(
    subscription,
    HTTP_NOT_FOUND,
    "saas.errors.workspace.no_active_subscription",
  );
  assert(
    subscription.status !== CANCELLED_STATUS,
    HTTP_CONFLICT,
    "saas.errors.workspace.is_cancelled",
  );
  assertNoOpenChange(subscription);
  const operationId = randomUUID();
  await subscriptionModel.beginTransition(subscription, {
    operationId,
    kind: "cancel",
    targetPlanId: null,
    requestedAt: new Date(),
  });
  if (subscription.stripeSubscriptionId) {
    await getStripeClient().subscriptions.cancel(
      subscription.stripeSubscriptionId,
      undefined,
      { idempotencyKey: `workspace-delete:${operationId}` },
    );
  }
  const now = new Date();
  await subscriptionModel.completeTransition(subscription._id, operationId, {
    status: CANCELLED_STATUS,
    pendingPlanId: null,
    pendingPlanChangeAt: null,
    deletionRequestedAt: now,
    deletionRequestedBy: ownerId,
    updatedAt: now,
  });
  const retentionDays = await runAfterCancellation(tenantId, operationId);
  emitAutomationEvent("saas.workspace-deletion-requested", {
    tenantId,
    deliveryId: `workspace-deletion-requested:${operationId}`,
    at: now.toISOString(),
    requestedBy: ownerId,
    planId: subscription.planId,
    hadStripeSubscription: !!subscription.stripeSubscriptionId,
    retentionDays,
    deletesAfter: new Date(
      now.getTime() + retentionDays * MS_PER_DAY,
    ).toISOString(),
  });
  emitAutomationEvent("saas.subscription-cancelled", {
    tenantId,
    deliveryId: `workspace-deletion:${operationId}`,
    source: "workspace_deletion",
    stripeSubscriptionId: subscription.stripeSubscriptionId ?? null,
    at: now.toISOString(),
  });
  return { status: CANCELLED_STATUS, retentionDays };
}

/**
 * Everything here runs after the cancelled marker is written, so the deletion
 * is already committed: a failure must not answer an error the caller would
 * retry into `is_cancelled`, leaving the UI stranded on a deleted workspace.
 * The billing state is re-derived every 15 minutes by its own cron, and the
 * retention figure only feeds the confirmation message.
 */
async function runAfterCancellation(
  tenantId: string,
  operationId: string,
): Promise<number> {
  await bestEffort(tenantId, "recompute billing state", () =>
    recomputeTenantBillingState(tenantId),
  );
  await bestEffort(tenantId, "cancel pending invitations", () =>
    cancelPendingInvitations(tenantId),
  );
  await bestEffort(tenantId, "notify owners", async () => {
    await notifyTenantOwners(tenantId, subscriptionCancelledSubject, {
      eventId: `saas:workspace-deletion:${operationId}`,
      icon: NOTIF_ICON,
      title: NOTIF_TITLE,
      description: NOTIF_DESC,
    });
  });
  return resolveDataRetentionDays().catch(() => DEFAULT_DATA_RETENTION_DAYS);
}

/**
 * An invitation accepted after the deletion would only lead to the
 * access-restricted screen, so the deletion withdraws them, as the
 * confirmation dialog announces.
 */
async function cancelPendingInvitations(tenantId: string): Promise<void> {
  const invites = await GetModel(UserInviteModel, tenantId).getAll();
  for (const invite of invites) await cancelInvitation(tenantId, invite);
}

async function bestEffort(
  tenantId: string,
  step: string,
  work: () => Promise<void>,
): Promise<void> {
  try {
    await work();
  } catch (error) {
    Logging.Error(
      `[dms-saas:workspace-deletion] ${step} failed for tenant ${tenantId}`,
      error,
    );
  }
}
