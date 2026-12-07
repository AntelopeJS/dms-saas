import { Logging } from "@antelopejs/interface-core/logging";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { TenantMemberModel } from "@antelopejs/interface-dms/db";
import { UserModel } from "@antelopejs/interface-dms/auth/db";
import { Notification } from "@antelopejs/interface-dms/notifications";
import type { NotificationSubjectInfo } from "./subjects";
import { queueBillingEmails } from "../billing-emails/send";
import { rejectionReasons } from "../utils/rejection-reasons";

export interface SaasNotificationPayload {
  icon: string;
  title: string;
  description: string;
  linkTo?: string;
  /** Values interpolated into `title` and `description` when they are i18n keys. */
  params?: Record<string, string | number>;
  /** Stable domain event identity; retries must preserve the notification payload. */
  eventId?: string;
}

/** The workspace a send is about, handed to the DMS as `SendOptions.tenantId`. */
interface SendScope {
  tenantId?: string;
}

function buildNotification(
  subject: NotificationSubjectInfo,
  payload: SaasNotificationPayload,
) {
  const builder = Notification()
    .icon(payload.icon)
    .title(payload.title)
    .description(payload.description)
    .subject(subject);
  if (payload.linkTo) builder.linkTo(payload.linkTo);
  if (payload.params) builder.params(payload.params);
  return builder.build();
}

async function sendIdempotently(
  recipients: string[],
  subject: NotificationSubjectInfo,
  payload: SaasNotificationPayload,
  eventId: string,
  scope: SendScope,
): Promise<void> {
  if (recipients.length === 0) return;
  await buildNotification(subject, payload).toUsersIdempotently(
    recipients,
    eventId,
    scope,
  );
}

async function sendOne(
  userId: string,
  subject: NotificationSubjectInfo,
  payload: SaasNotificationPayload,
  scope: SendScope,
): Promise<void> {
  await buildNotification(subject, payload).toUser(userId, scope);
}

async function sendAll(
  recipients: string[],
  subject: NotificationSubjectInfo,
  payload: SaasNotificationPayload,
  scope: SendScope,
): Promise<void> {
  const results = await Promise.allSettled(
    recipients.map((userId) => sendOne(userId, subject, payload, scope)),
  );
  const failures = rejectionReasons(results);
  if (failures.length > 0) {
    Logging.Error(
      `[dms-saas:notifications] ${failures.length} delivery attempt(s) failed`,
      new AggregateError(failures),
    );
  }
}

type RecipientResolver = () => Promise<string[]>;

/**
 * A keyed send about a workspace is also handed to the billing e-mails, which
 * mail the subjects they cover once per event, whoever received it in-app.
 *
 * @returns How many recipients the notification was addressed to.
 */
async function deliverNotification(
  resolveRecipients: RecipientResolver,
  subject: NotificationSubjectInfo,
  payload: SaasNotificationPayload,
  scope: SendScope = {},
): Promise<number> {
  if (payload.eventId !== undefined) {
    const recipients = await resolveRecipients();
    await sendIdempotently(
      recipients,
      subject,
      payload,
      payload.eventId,
      scope,
    );
    if (scope.tenantId !== undefined) {
      queueBillingEmails({
        tenantId: scope.tenantId,
        subjectId: subject.id,
        eventId: payload.eventId,
        title: payload.title,
        description: payload.description,
        params: payload.params,
        linkTo: payload.linkTo,
      });
    }
    return recipients.length;
  }
  try {
    const recipients = await resolveRecipients();
    await sendAll(recipients, subject, payload, scope);
    return recipients.length;
  } catch (error) {
    Logging.Error(
      "[dms-saas:notifications] recipient resolution failed",
      error,
    );
    return 0;
  }
}

export async function resolveTenantMemberRecipients(
  tenantId: string,
): Promise<string[]> {
  const memberModel = GetModel(TenantMemberModel, tenantId);
  const members = await memberModel.table.pluck("userId").run();
  return members.map((m) => m.userId);
}

export async function resolveTenantOwners(tenantId: string): Promise<string[]> {
  const memberModel = GetModel(TenantMemberModel, tenantId);
  const owners = await memberModel.listOwners();
  return owners.map((m) => m.userId);
}

/**
 * Eventful delivery rejects failures so domain work can retry until persisted.
 * Core deduplicates durable recipient rows; realtime publication is best-effort
 * and may be missed after a crash between persistence and publication.
 */
export async function notifyTenantMembers(
  tenantId: string,
  subject: NotificationSubjectInfo,
  payload: SaasNotificationPayload,
): Promise<void> {
  await deliverNotification(
    () => resolveTenantMemberRecipients(tenantId),
    subject,
    payload,
    { tenantId },
  );
}

/**
 * Delivers to owners with the same durable-event contract as
 * notifyTenantMembers.
 *
 * @returns How many owners the notification was addressed to
 */
export async function notifyTenantOwners(
  tenantId: string,
  subject: NotificationSubjectInfo,
  payload: SaasNotificationPayload,
): Promise<number> {
  return deliverNotification(
    () => resolveTenantOwners(tenantId),
    subject,
    payload,
    { tenantId },
  );
}

export async function resolvePlatformOwners(
  excludeUserId?: string,
): Promise<string[]> {
  const userModel = GetModel(UserModel);
  const rows = await userModel.table
    .filter((user) => user.key("owner").eq(true))
    .run();
  const ids: string[] = [];
  for (const row of rows) {
    const user = UserModel.fromDatabase(row);
    if (user && user._id !== excludeUserId) ids.push(user._id);
  }
  return ids;
}

export async function notifyAllPlatformOwners(
  subject: NotificationSubjectInfo,
  payload: SaasNotificationPayload,
  excludeUserId?: string,
): Promise<void> {
  await deliverNotification(
    () => resolvePlatformOwners(excludeUserId),
    subject,
    payload,
  );
}

/** Delivers to one user, as `notifyTenantMembers` does to a workspace. */
export async function notifyUser(
  userId: string,
  subject: NotificationSubjectInfo,
  payload: SaasNotificationPayload,
): Promise<void> {
  await deliverNotification(async () => [userId], subject, payload);
}

/**
 * Awaits a delivery whose failure must not fail its caller, and logs it. A
 * Stripe webhook handler that rejects is marked for reconciliation and never
 * runs again, so a failed notification would only turn a handled event into
 * one an operator has to look at.
 */
export async function deliverBestEffort(
  delivery: Promise<unknown>,
): Promise<void> {
  try {
    await delivery;
  } catch (error) {
    Logging.Error("[dms-saas:notifications] delivery failed", error);
  }
}
