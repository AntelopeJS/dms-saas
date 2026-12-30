import type { ScheduledTask } from "node-cron";
import { recomputeAllTenantBillingStates } from "../billing-state";
import { reconcileInvoiceLineInjections } from "../invoice-line-items";
import { recomputeAllSegments } from "../utils";
import { scheduleAutoSuspendPastDue } from "./auto-suspend-past-due";
import { scheduleCleanupStripeWebhookEvents } from "./cleanup-stripe-webhook-events";
import { scheduleExpireFreeWorkspaces } from "./expire-free-workspaces";
import { scheduleHardDeleteCancelled } from "./hard-delete-cancelled";
import { scheduleNotifyFreeWorkspacesEndingSoon } from "./notify-free-workspaces-ending-soon";
import { scheduleReconcileGuardedDowngrades } from "./reconcile-guarded-downgrades";
import { scheduleReconcileWorkspaceLifecycle } from "./reconcile-workspace-lifecycle";
import { scheduleCron } from "./schedule";

export function registerSaasCrons(): ScheduledTask[] {
  return [
    scheduleAutoSuspendPastDue(),
    scheduleExpireFreeWorkspaces(),
    scheduleNotifyFreeWorkspacesEndingSoon(),
    scheduleHardDeleteCancelled(),
    scheduleCleanupStripeWebhookEvents(),
    scheduleCron("recompute-segments", "*/15 * * * *", recomputeAllSegments),
    scheduleCron(
      "recompute-billing-state",
      "*/15 * * * *",
      recomputeAllTenantBillingStates,
    ),
    scheduleReconcileWorkspaceLifecycle(),
    scheduleReconcileGuardedDowngrades(),
    scheduleCron(
      "reconcile-invoice-line-injections",
      "*/5 * * * *",
      reconcileInvoiceLineInjections,
    ),
  ];
}
