import { createHash } from "node:crypto";
import { isProviderQueueFullError } from "@antelopejs/interface-core";
import { Logging } from "@antelopejs/interface-core/logging";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { GetClientBaseUrl } from "@antelopejs/interface-dms/client-base-url";
import { TenantModel } from "@antelopejs/interface-dms/db";
import { GenerateHtml } from "@antelopejs/interface-dms/html-render";
import {
  type BillingEmailBlock,
  type BillingEmailLocale,
  type BillingEmailSubject,
  isBillingEmailSubject,
} from "@antelopejs/interface-dms-saas/billing-emails";
import { GetCapabilities, Send } from "@antelopejs/interface-email";
import {
  areBillingEmailsEnabled,
  getBillingEmailEnricherTimeoutMs,
} from "../config/runtime";
import { type BillingEmailDelivery, BillingEmailDeliveryModel } from "./db";
import { collectBillingEmailBlocks, withTimeout } from "./enrichers";
import {
  type BillingEmailRecipient,
  normalizedAddress,
  resolveBillingEmailRecipients,
} from "./recipients";
import { billingEmailSubjectLine } from "./subject-lines";
import { type BillingEmailProps, BillingEmailTemplate } from "./template";

const LOG_PREFIX = "[dms-saas:billing-emails]";
const BILLING_PATH = "/settings/workspace/billing";
const MAIL_MODULE_ANSWER_MS = 1000;

/** A billing notification that was just stored in-app, under its event key. */
export interface BillingEmailEvent {
  tenantId: string;
  subjectId: string;
  eventId: string;
  title: string;
  description: string;
  params?: Record<string, string | number>;
  linkTo?: string;
}

/** What one billing e-mail did: left, already left on an earlier run, or failed. */
export type BillingEmailOutcome = "sent" | "duplicate" | "failed";

function deliveryKey(
  tenantId: string,
  eventId: string,
  recipient: BillingEmailRecipient,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([tenantId, eventId, normalizedAddress(recipient.address)]),
    )
    .digest("hex");
}

async function actionUrl(linkTo: string | undefined): Promise<string | null> {
  const baseUrl = await GetClientBaseUrl();
  return baseUrl ? `${baseUrl}${linkTo ?? BILLING_PATH}` : null;
}

/** Each language's blocks, asked of the enrichers once per language. */
function blocksByLocale(
  event: BillingEmailEvent,
  subject: BillingEmailSubject,
): (locale: BillingEmailLocale) => Promise<BillingEmailBlock[]> {
  const cache = new Map<BillingEmailLocale, Promise<BillingEmailBlock[]>>();
  return (locale) => {
    let blocks = cache.get(locale);
    if (!blocks) {
      blocks = collectBillingEmailBlocks(
        {
          tenantId: event.tenantId,
          subject,
          eventId: event.eventId,
          locale,
          params: event.params ?? {},
        },
        getBillingEmailEnricherTimeoutMs(),
      );
      cache.set(locale, blocks);
    }
    return blocks;
  };
}

/**
 * Whether a mail module is there to answer. A call made while none is loaded
 * is kept and replayed once one is, so each send made in the meantime would
 * leave as one more e-mail. A replayed `GetCapabilities` sends nothing.
 */
async function isMailModuleLoaded(): Promise<boolean> {
  const answered = GetCapabilities().then(
    () => true,
    (error: unknown) => !isProviderQueueFullError(error),
  );
  return withTimeout(answered, MAIL_MODULE_ANSWER_MS).catch(() => false);
}

async function sendOne(
  recipient: BillingEmailRecipient,
  props: BillingEmailProps,
): Promise<void> {
  const html = await GenerateHtml(
    BillingEmailTemplate,
    props,
    recipient.locale,
  );
  if (!(await isMailModuleLoaded())) throw new Error("no mail module answers");
  const result = await Send({
    to: recipient.address,
    subject: props.subjectLine,
    html,
  });
  if (!result.success) {
    throw new Error(result.error?.message ?? "the mail module refused it");
  }
}

/** What every e-mail of one event shares. */
interface BillingEmailContext {
  event: BillingEmailEvent;
  subject: BillingEmailSubject;
  workspaceName: string;
  actionUrl: string | null;
  blocksFor: (locale: BillingEmailLocale) => Promise<BillingEmailBlock[]>;
}

async function contextOf(
  event: BillingEmailEvent,
  subject: BillingEmailSubject,
): Promise<BillingEmailContext | null> {
  const tenant = await GetModel(TenantModel).get(event.tenantId);
  if (!tenant) return null;
  return {
    event,
    subject,
    workspaceName: tenant.name,
    actionUrl: await actionUrl(event.linkTo),
    blocksFor: blocksByLocale(event, subject),
  };
}

/** Sends one claimed e-mail and records how it went. */
async function attempt(
  context: BillingEmailContext,
  recipient: BillingEmailRecipient,
  claim: BillingEmailDelivery,
): Promise<"sent" | "failed"> {
  const { event, subject } = context;
  const deliveries = GetModel(BillingEmailDeliveryModel);
  try {
    await sendOne(recipient, {
      subjectLine: billingEmailSubjectLine(
        subject,
        recipient.locale,
        context.workspaceName,
      ),
      title: event.title,
      description: event.description,
      params: event.params ?? {},
      workspaceName: context.workspaceName,
      actionUrl: context.actionUrl,
      blocks: await context.blocksFor(recipient.locale),
      recipientKind: recipient.kind,
    });
  } catch (error) {
    Logging.Error(
      `${LOG_PREFIX} ${subject} to the ${recipient.kind} of ${event.tenantId} failed (attempt ${claim.attempts})`,
      error,
    );
    await deliveries.markFailed(claim).catch((recordError: unknown) => {
      Logging.Error(
        `${LOG_PREFIX} a failed e-mail was not recorded`,
        recordError,
      );
    });
    return "failed";
  }
  await deliveries.markSent(claim).catch((recordError: unknown) => {
    Logging.Error(`${LOG_PREFIX} a sent e-mail was not recorded`, recordError);
  });
  return "sent";
}

/**
 * E-mails a billing notification to the owners of its workspace and to its
 * billing contact, once per event and address: each address is claimed under
 * a key made of the workspace, the event and the address before the first one
 * is sent, so a replayed webhook, a cron that runs again or a second instance
 * finds the claim and sends nothing. The claim keeps the notification: a send
 * that fails, or whose process dies before it is recorded, is sent again by
 * {@link retryBillingEmails}, up to {@link BILLING_EMAIL_MAX_ATTEMPTS}
 * attempts. A process that dies after the mail module accepted the e-mail and
 * before its record mails that address a second time.
 *
 * @returns The outcome for each recipient, in order
 */
export async function deliverBillingEmails(
  event: BillingEmailEvent,
): Promise<BillingEmailOutcome[]> {
  if (!areBillingEmailsEnabled() || !isBillingEmailSubject(event.subjectId))
    return [];
  const context = await contextOf(event, event.subjectId);
  if (!context) return [];
  const recipients = await resolveBillingEmailRecipients(event.tenantId);
  const deliveries = GetModel(BillingEmailDeliveryModel);
  const claims: Array<BillingEmailDelivery | null> = [];
  for (const recipient of recipients) {
    const claim = await deliveries.tryClaim({
      _id: deliveryKey(event.tenantId, event.eventId, recipient),
      tenantId: event.tenantId,
      eventId: event.eventId,
      subject: context.subject,
      recipientKind: recipient.kind,
      userId: recipient.userId,
      title: event.title,
      description: event.description,
      params: event.params ?? {},
      linkTo: event.linkTo ?? null,
    });
    claims.push(claim);
  }
  const outcomes: BillingEmailOutcome[] = [];
  for (const [index, recipient] of recipients.entries()) {
    const claim = claims[index];
    outcomes.push(
      claim ? await attempt(context, recipient, claim) : "duplicate",
    );
  }
  return outcomes;
}

async function retry(delivery: BillingEmailDelivery): Promise<void> {
  const deliveries = GetModel(BillingEmailDeliveryModel);
  const claim = await deliveries.claimRetry(delivery);
  if (!claim) return;
  const event: BillingEmailEvent = {
    tenantId: claim.tenantId,
    subjectId: claim.subject,
    eventId: claim.eventId,
    title: claim.title,
    description: claim.description,
    params: claim.params,
    linkTo: claim.linkTo ?? undefined,
  };
  const context = isBillingEmailSubject(claim.subject)
    ? await contextOf(event, claim.subject)
    : null;
  const recipient =
    context &&
    (await resolveBillingEmailRecipients(claim.tenantId)).find(
      (candidate) =>
        deliveryKey(claim.tenantId, claim.eventId, candidate) === claim._id,
    );
  if (!context || !recipient) {
    await deliveries.abandon(claim);
    return;
  }
  await attempt(context, recipient, claim);
}

/**
 * Sends again each billing e-mail whose send failed or whose attempt died,
 * to the address it was claimed for while the workspace still has it. The
 * reconcile cron runs it every five minutes. While no mail module is loaded
 * it leaves the e-mails as they are, so they keep their attempts.
 */
export async function retryBillingEmails(): Promise<void> {
  if (!areBillingEmailsEnabled()) return;
  const pending = await GetModel(BillingEmailDeliveryModel).findRetryable();
  for (const delivery of pending) {
    if (!(await isMailModuleLoaded())) return;
    await retry(delivery).catch((error: unknown) => {
      Logging.Error(
        `${LOG_PREFIX} the retry of ${delivery.subject} to the ${delivery.recipientKind} of ${delivery.tenantId} needs a look`,
        error,
      );
    });
  }
}

/**
 * The same, without holding the webhook, cron or request that stored the
 * notification: rendering and a mail server can take long, and the
 * notification is already stored.
 */
export function queueBillingEmails(event: BillingEmailEvent): void {
  if (!areBillingEmailsEnabled()) return;
  void deliverBillingEmails(event).catch((error: unknown) => {
    Logging.Error(
      `${LOG_PREFIX} ${event.subjectId} of ${event.tenantId} needs a look`,
      error,
    );
  });
}
