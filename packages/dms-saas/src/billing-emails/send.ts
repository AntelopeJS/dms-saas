import { createHash } from "node:crypto";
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
import { Send } from "@antelopejs/interface-email";
import {
  areBillingEmailsEnabled,
  getBillingEmailEnricherTimeoutMs,
} from "../config/runtime";
import { BillingEmailDeliveryModel } from "./db";
import { collectBillingEmailBlocks } from "./enrichers";
import {
  type BillingEmailRecipient,
  normalizedAddress,
  resolveBillingEmailRecipients,
} from "./recipients";
import { billingEmailSubjectLine } from "./subject-lines";
import { type BillingEmailProps, BillingEmailTemplate } from "./template";

const LOG_PREFIX = "[dms-saas:billing-emails]";
const BILLING_PATH = "/settings/workspace/billing";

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

async function sendOne(
  recipient: BillingEmailRecipient,
  props: BillingEmailProps,
): Promise<void> {
  const html = await GenerateHtml(
    BillingEmailTemplate,
    props,
    recipient.locale,
  );
  const result = await Send({
    to: recipient.address,
    subject: props.subjectLine,
    html,
  });
  if (!result.success) {
    throw new Error(result.error?.message ?? "the mail module refused it");
  }
}

/**
 * E-mails a billing notification to the owners of its workspace and to its
 * billing contact, once per event and address: each address is claimed under
 * a key made of the workspace, the event and the address before anything is
 * sent, so a replayed webhook, a cron that runs again or a second instance
 * finds the claim and sends nothing. A send that fails drops its claim, so the
 * next replay of the event tries again. A process that dies between the send
 * and its record leaves the claim in place: that address is not mailed twice,
 * at the cost of never knowing whether it was mailed once.
 *
 * @returns The outcome for each recipient, in order
 */
export async function deliverBillingEmails(
  event: BillingEmailEvent,
): Promise<BillingEmailOutcome[]> {
  if (!areBillingEmailsEnabled() || !isBillingEmailSubject(event.subjectId))
    return [];
  const subject = event.subjectId;
  const tenant = await GetModel(TenantModel).get(event.tenantId);
  if (!tenant) return [];
  const recipients = await resolveBillingEmailRecipients(event.tenantId);
  const blocksFor = blocksByLocale(event, subject);
  const link = await actionUrl(event.linkTo);
  const deliveries = GetModel(BillingEmailDeliveryModel);
  const outcomes: BillingEmailOutcome[] = [];
  for (const recipient of recipients) {
    const id = deliveryKey(event.tenantId, event.eventId, recipient);
    const claimed = await deliveries.tryClaim({
      _id: id,
      tenantId: event.tenantId,
      eventId: event.eventId,
      subject,
      recipientKind: recipient.kind,
      userId: recipient.userId,
    });
    if (!claimed) {
      outcomes.push("duplicate");
      continue;
    }
    try {
      await sendOne(recipient, {
        subjectLine: billingEmailSubjectLine(
          subject,
          recipient.locale,
          tenant.name,
        ),
        title: event.title,
        description: event.description,
        params: event.params ?? {},
        workspaceName: tenant.name,
        actionUrl: link,
        blocks: await blocksFor(recipient.locale),
        recipientKind: recipient.kind,
      });
    } catch (error) {
      Logging.Error(
        `${LOG_PREFIX} ${subject} to the ${recipient.kind} of ${event.tenantId} failed`,
        error,
      );
      await deliveries.release(id).catch((recordError: unknown) => {
        Logging.Error(
          `${LOG_PREFIX} a failed claim was not dropped`,
          recordError,
        );
      });
      outcomes.push("failed");
      continue;
    }
    await deliveries.markSent(id).catch((recordError: unknown) => {
      Logging.Error(
        `${LOG_PREFIX} a sent e-mail was not recorded`,
        recordError,
      );
    });
    outcomes.push("sent");
  }
  return outcomes;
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
