import {
  NotificationCategory,
  NotificationSubject,
} from "@antelopejs/interface-dms/notifications";

export type NotificationSubjectInfo = ReturnType<typeof NotificationSubject>;

const SaasCategory = NotificationCategory("saas", {
  labelKey: "saas.notifications.category.label",
  descriptionKey: "saas.notifications.category.description",
  icon: "i-ph-buildings",
  togglePermission: "default",
});

export const planMigratedSubject = NotificationSubject("saas.plan_migrated", {
  category: SaasCategory,
  labelKey: "saas.notifications.subjects.plan_migrated",
  togglePermission: "default",
});
export const trialEndingSoonSubject = NotificationSubject(
  "saas.trial_ending_soon",
  {
    category: SaasCategory,
    labelKey: "saas.notifications.subjects.trial_ending_soon",
    togglePermission: "default",
  },
);
export const trialEndedBlockedSubject = NotificationSubject(
  "saas.trial_ended_blocked",
  {
    category: SaasCategory,
    labelKey: "saas.notifications.subjects.trial_ended_blocked",
    togglePermission: "forbidden",
  },
);
export const paymentFailedSubject = NotificationSubject("saas.payment_failed", {
  category: SaasCategory,
  labelKey: "saas.notifications.subjects.payment_failed",
  togglePermission: "forbidden",
});
export const workspaceSuspendedSubject = NotificationSubject(
  "saas.workspace_suspended",
  {
    category: SaasCategory,
    labelKey: "saas.notifications.subjects.workspace_suspended",
    togglePermission: "forbidden",
  },
);
export const freeWorkspaceExpiredSubject = NotificationSubject(
  "saas.free_workspace_expired",
  {
    category: SaasCategory,
    labelKey: "saas.notifications.subjects.free_workspace_expired",
    togglePermission: "forbidden",
  },
);
export const freeWorkspaceEndingSoonSubject = NotificationSubject(
  "saas.free_workspace_ending_soon",
  {
    category: SaasCategory,
    labelKey: "saas.notifications.subjects.free_workspace_ending_soon",
    togglePermission: "default",
  },
);
export const subscriptionCancelledSubject = NotificationSubject(
  "saas.subscription_cancelled",
  {
    category: SaasCategory,
    labelKey: "saas.notifications.subjects.subscription_cancelled",
    togglePermission: "forbidden",
  },
);
export const creditNoteIssuedSubject = NotificationSubject(
  "saas.credit_note_issued",
  {
    category: SaasCategory,
    labelKey: "saas.notifications.subjects.credit_note_issued",
    togglePermission: "default",
  },
);
export const refundProcessedSubject = NotificationSubject(
  "saas.refund_processed",
  {
    category: SaasCategory,
    labelKey: "saas.notifications.subjects.refund_processed",
    togglePermission: "default",
  },
);
export const platformOwnerAddedSubject = NotificationSubject(
  "saas.platform_owner_added",
  {
    category: SaasCategory,
    labelKey: "saas.notifications.subjects.platform_owner_added",
    togglePermission: "default",
  },
);
export const platformOwnerRemovedSubject = NotificationSubject(
  "saas.platform_owner_removed",
  {
    category: SaasCategory,
    labelKey: "saas.notifications.subjects.platform_owner_removed",
    togglePermission: "default",
  },
);
export const workspaceReactivatedSubject = NotificationSubject(
  "saas.workspace_reactivated",
  {
    category: SaasCategory,
    labelKey: "saas.notifications.subjects.workspace_reactivated",
    togglePermission: "default",
  },
);
export const seatOverageSubject = NotificationSubject("saas.seat_overage", {
  category: SaasCategory,
  labelKey: "saas.notifications.subjects.seat_overage",
  togglePermission: "default",
});
export const complimentaryAccessGrantedSubject = NotificationSubject(
  "saas.complimentary_access_granted",
  {
    category: SaasCategory,
    labelKey: "saas.notifications.subjects.complimentary_access_granted",
    togglePermission: "default",
  },
);
/** To the operator who created a workspace whose owner e-mail did not leave. */
export const invitationEmailFailedSubject = NotificationSubject(
  "saas.invitation_email_failed",
  {
    category: SaasCategory,
    labelKey: "saas.notifications.subjects.invitation_email_failed",
    togglePermission: "forbidden",
  },
);
export const automationNotificationSubject = NotificationSubject(
  "saas.automation",
  {
    category: SaasCategory,
    labelKey: "saas.notifications.subjects.automation",
    togglePermission: "default",
  },
);
