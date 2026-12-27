import type Stripe from "stripe";
import { assert } from "@antelopejs/interface-api-util";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { recomputeTenantBillingState } from "../billing-state";
import {
  PlanModel,
  type SubscriptionTransition,
  type TenantSubscription,
  TenantSubscriptionModel,
  type TenantSubscriptionStatus,
} from "../db";
import {
  notifyTenantOwners,
  workspaceReactivatedSubject,
  workspaceSuspendedSubject,
} from "../notifications";
import { dispatchWorkspaceLifecycle } from "../operator-actions/lifecycle-outbox";
import { getStripeClient } from "../stripe/client";
import { assertNoOpenChange } from "./open-change";

const HTTP_NOT_FOUND = 404;
const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;

const ACTIVE_STATUS: TenantSubscriptionStatus = "active";
const SUSPENDED_STATUS: TenantSubscriptionStatus = "suspended";
const CANCELLED_STATUS: TenantSubscriptionStatus = "cancelled";
const TRIALING_STATUS: TenantSubscriptionStatus = "trialing";
const PENDING_PAYMENT_STATUS: TenantSubscriptionStatus = "pending_payment";
/** What a reactivation may leave a workspace in. */
const REACTIVATED_STATUSES: ReadonlySet<TenantSubscriptionStatus> = new Set([
  ACTIVE_STATUS,
  TRIALING_STATUS,
  PENDING_PAYMENT_STATUS,
]);

const PAUSE_BEHAVIOR = "void" as const;
const SUSPEND_ICON = "i-ph-prohibit";
const REACTIVATE_ICON = "i-ph-play";

const NOTIF_SUSPEND_TITLE =
  "$saas.notifications.payload.workspace_suspended_admin.title";
const NOTIF_SUSPEND_DESC =
  "$saas.notifications.payload.workspace_suspended_admin.description";
const NOTIF_REACTIVATE_TITLE =
  "$saas.notifications.payload.workspace_reactivated.title";
const NOTIF_REACTIVATE_DESC =
  "$saas.notifications.payload.workspace_reactivated.description";

export interface WorkspaceSuspensionEffectInput {
  tenantId: string;
  operationId: string;
  requestedAt: Date;
  attemptCount: number;
}

export interface WorkspaceSuspensionEffectResult {
  status: TenantSubscriptionStatus;
  effectiveAt: Date;
}

/** Stops charging the subscription until the reactivation resumes it. */
export async function pauseStripeCollection(
  stripeSubscriptionId: string,
  operationId: string,
): Promise<void> {
  await getStripeClient().subscriptions.update(
    stripeSubscriptionId,
    { pause_collection: { behavior: PAUSE_BEHAVIOR } },
    { idempotencyKey: `operator-suspend:${operationId}` },
  );
}

async function resumeStripeCollection(
  stripeSubscriptionId: string,
  operationId: string,
): Promise<Stripe.Subscription> {
  return getStripeClient().subscriptions.update(
    stripeSubscriptionId,
    { pause_collection: null },
    { idempotencyKey: `operator-unsuspend:${operationId}` },
  );
}

async function ensureTenantSubscription(
  tenantId: string,
): Promise<TenantSubscription> {
  const sub = await GetModel(TenantSubscriptionModel, tenantId).findOne();
  assert(sub, HTTP_NOT_FOUND, "saas.errors.workspace.no_active_subscription");
  return sub;
}

/** An unpaid-invoice suspension is no obstacle: this one takes it over. */
function assertCanSuspend(
  input: WorkspaceSuspensionEffectInput,
  sub: TenantSubscription,
): void {
  assert(
    sub.status !== CANCELLED_STATUS,
    HTTP_BAD_REQUEST,
    "saas.errors.workspace.is_cancelled",
  );
  assert(
    !sub.operatorSuspendedAt || input.attemptCount > 1,
    HTTP_CONFLICT,
    "saas.errors.workspace.already_suspended",
  );
  assertNoOpenChange(sub, input.operationId);
}

async function closeWorkspaceAccess(
  input: WorkspaceSuspensionEffectInput,
  sub: TenantSubscription,
): Promise<void> {
  if (sub.operatorSuspendedAt) {
    await recomputeTenantBillingState(input.tenantId);
    return;
  }
  await GetModel(
    TenantSubscriptionModel,
    input.tenantId,
  ).updateDuringTransition(sub._id, input.operationId, {
    status: SUSPENDED_STATUS,
    operatorSuspendedAt: input.requestedAt,
    updatedAt: new Date(),
  });
  await recomputeTenantBillingState(input.tenantId);
}

async function notifySuspended(
  tenantId: string,
  operationId: string,
): Promise<void> {
  await notifyTenantOwners(tenantId, workspaceSuspendedSubject, {
    eventId: `operator-suspended:${operationId}`,
    icon: SUSPEND_ICON,
    title: NOTIF_SUSPEND_TITLE,
    description: NOTIF_SUSPEND_DESC,
  });
}

async function notifyReactivated(
  tenantId: string,
  operationId: string,
): Promise<void> {
  await notifyTenantOwners(tenantId, workspaceReactivatedSubject, {
    eventId: `operator-reactivated:${operationId}`,
    icon: REACTIVATE_ICON,
    title: NOTIF_REACTIVATE_TITLE,
    description: NOTIF_REACTIVATE_DESC,
  });
}

export async function applyWorkspaceSuspension(
  input: WorkspaceSuspensionEffectInput,
): Promise<WorkspaceSuspensionEffectResult> {
  const sub = await ensureTenantSubscription(input.tenantId);
  assertCanSuspend(input, sub);
  await GetModel(TenantSubscriptionModel, input.tenantId).beginTransition(sub, {
    operationId: input.operationId,
    kind: "suspend",
    targetPlanId: null,
    requestedAt: input.requestedAt,
  });
  await closeWorkspaceAccess(input, sub);
  if (sub.stripeSubscriptionId) {
    await pauseStripeCollection(sub.stripeSubscriptionId, input.operationId);
  }
  await dispatchWorkspaceLifecycle({
    tenantId: input.tenantId,
    operationId: input.operationId,
    transition: "suspended",
    requestedAt: input.requestedAt,
  });
  await notifySuspended(input.tenantId, input.operationId);
  return { status: SUSPENDED_STATUS, effectiveAt: new Date() };
}

function reactivationIntent(
  input: WorkspaceSuspensionEffectInput,
): SubscriptionTransition {
  return {
    operationId: input.operationId,
    kind: "reactivate",
    targetPlanId: null,
    requestedAt: input.requestedAt,
  };
}

/**
 * What a suspended workspace goes back to: its trial while Stripe still runs
 * it, and the wait for its first payment when it is on a paid plan that no
 * subscription bills. Active in every other case.
 *
 * @param sub The suspended subscription
 * @param resumed Its Stripe subscription once resumed, when it has one
 */
async function statusAfterSuspension(
  sub: TenantSubscription,
  resumed: Stripe.Subscription | null,
): Promise<TenantSubscriptionStatus> {
  if (resumed)
    return resumed.status === TRIALING_STATUS ? TRIALING_STATUS : ACTIVE_STATUS;
  if (sub.isComplimentary || !sub.planId) return ACTIVE_STATUS;
  const plan = await GetModel(PlanModel).get(sub.planId);
  return plan?.paymentProviderRefs?.stripePriceId
    ? PENDING_PAYMENT_STATUS
    : ACTIVE_STATUS;
}

async function openWorkspaceAccess(
  tenantId: string,
  sub: TenantSubscription,
  status: TenantSubscriptionStatus,
  operationId: string,
): Promise<void> {
  if (sub.status !== status) {
    await GetModel(TenantSubscriptionModel, tenantId).updateDuringTransition(
      sub._id,
      operationId,
      {
        status,
        operatorSuspendedAt: null,
        updatedAt: new Date(),
      },
    );
  }
  await recomputeTenantBillingState(tenantId);
}

/**
 * Lifts the suspension a cancellation followed. The workspace stays cancelled,
 * with no access to restore and nothing for Stripe to resume; its owner may
 * choose a plan again.
 */
async function liftSuspensionOfCancelled(
  input: WorkspaceSuspensionEffectInput,
  sub: TenantSubscription,
): Promise<WorkspaceSuspensionEffectResult> {
  const model = GetModel(TenantSubscriptionModel, input.tenantId);
  await model.beginTransition(sub, reactivationIntent(input));
  await model.updateDuringTransition(sub._id, input.operationId, {
    operatorSuspendedAt: null,
  });
  return { status: CANCELLED_STATUS, effectiveAt: new Date() };
}

/** Whether an operator still holds a cancelled workspace closed. */
function isCancelledUnderSuspension(sub: TenantSubscription): boolean {
  return sub.status === CANCELLED_STATUS && !!sub.operatorSuspendedAt;
}

/**
 * Reopens a suspended workspace, whoever suspended it. The only way back in
 * for one an operator or an automation suspended.
 */
export async function applyWorkspaceReactivation(
  input: WorkspaceSuspensionEffectInput,
): Promise<WorkspaceSuspensionEffectResult> {
  const sub = await ensureTenantSubscription(input.tenantId);
  if (isCancelledUnderSuspension(sub))
    return liftSuspensionOfCancelled(input, sub);
  const alreadyApplied =
    REACTIVATED_STATUSES.has(sub.status) && input.attemptCount > 1;
  assert(
    sub.status === SUSPENDED_STATUS || alreadyApplied,
    HTTP_CONFLICT,
    "saas.errors.workspace.not_suspended",
  );
  await GetModel(TenantSubscriptionModel, input.tenantId).beginTransition(
    sub,
    reactivationIntent(input),
  );
  await dispatchWorkspaceLifecycle({
    tenantId: input.tenantId,
    operationId: input.operationId,
    transition: "reactivation_requested",
    requestedAt: input.requestedAt,
  });
  const resumed = sub.stripeSubscriptionId
    ? await resumeStripeCollection(sub.stripeSubscriptionId, input.operationId)
    : null;
  const status = alreadyApplied
    ? sub.status
    : await statusAfterSuspension(sub, resumed);
  await openWorkspaceAccess(input.tenantId, sub, status, input.operationId);
  await notifyReactivated(input.tenantId, input.operationId);
  return { status, effectiveAt: new Date() };
}

/** Where a requested suspension or reactivation would take a workspace. */
export interface SuspensionTransitionCheck {
  /** The status the workspace has now. */
  status: TenantSubscriptionStatus;
  changed: boolean;
}

/**
 * Checks a suspension (`suspended` true) or a reactivation before any write:
 * refuses what the operator commands refuse, and reports `changed: false`
 * when the workspace already is in the requested state.
 */
export async function checkSuspensionTransition(
  tenantId: string,
  suspended: boolean,
): Promise<SuspensionTransitionCheck> {
  const subscription = await ensureTenantSubscription(tenantId);
  const { status } = subscription;
  if (suspended) {
    assert(
      status !== CANCELLED_STATUS,
      HTTP_BAD_REQUEST,
      "saas.errors.workspace.is_cancelled",
    );
    return { status, changed: !subscription.operatorSuspendedAt };
  }
  if (isCancelledUnderSuspension(subscription))
    return { status, changed: true };
  assert(
    status === SUSPENDED_STATUS || REACTIVATED_STATUSES.has(status),
    HTTP_CONFLICT,
    "saas.errors.workspace.not_suspended",
  );
  return { status, changed: status === SUSPENDED_STATUS };
}
