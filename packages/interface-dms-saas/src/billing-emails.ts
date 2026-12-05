import { RegisteringProxy } from "@antelopejs/interface-core";

const ENRICHER_NAME_PATTERN = /^[a-z][a-z0-9._-]{2,63}$/;

/**
 * The notification subjects dms-saas also e-mails, when its `billingEmails`
 * option is on, to the owners of the workspace and to its billing contact.
 * They are the ids of the in-app subjects, so an enricher and the in-app feed
 * name an event the same way.
 */
export const BILLING_EMAIL_SUBJECTS = [
  "saas.trial_ending_soon",
  "saas.trial_ended_blocked",
  "saas.free_workspace_ending_soon",
  "saas.free_workspace_expired",
  "saas.payment_failed",
  "saas.workspace_suspended",
  "saas.workspace_reactivated",
  "saas.subscription_cancelled",
  "saas.plan_migrated",
] as const;

/** A notification subject dms-saas e-mails. */
export type BillingEmailSubject = (typeof BILLING_EMAIL_SUBJECTS)[number];

/** Whether `value` names a subject dms-saas e-mails. */
export function isBillingEmailSubject(
  value: string,
): value is BillingEmailSubject {
  return BILLING_EMAIL_SUBJECTS.some((subject) => subject === value);
}

/** The languages a billing e-mail is written in. */
export type BillingEmailLocale = "en" | "fr";

/** What an enricher is asked to add a block for. */
export interface BillingEmailContext {
  tenantId: string;
  subject: BillingEmailSubject;
  /**
   * The event the e-mail is about, equal on every replay of that event: the
   * Stripe event id, an operation id or a cron intent. An enricher that reads
   * live state reads it once per language, not once per replay.
   */
  eventId: string;
  /** The language of the e-mails the block goes into. */
  locale: BillingEmailLocale;
  /** The values the in-app notification interpolates, as it holds them. */
  params: Readonly<Record<string, string | number>>;
}

/**
 * Text an enricher adds to a billing e-mail, under its own heading when it
 * gives one. The e-mail escapes it: it is plain text, never HTML.
 */
export interface BillingEmailBlock {
  title?: string;
  paragraphs: string[];
}

/**
 * Adds a block to the billing e-mails of the subjects it lists. It answers
 * `null` to add nothing. An enricher that throws, or that has not answered
 * within the module's `billingEmails.enricherTimeoutMs`, is left out of that
 * e-mail, which leaves without its block.
 */
export interface BillingEmailEnricher {
  name: string;
  subjects: readonly BillingEmailSubject[];
  enrich(
    context: BillingEmailContext,
  ): Promise<BillingEmailBlock | null> | BillingEmailBlock | null;
}

/** Handle used to unregister a billing e-mail enricher. */
export interface BillingEmailEnricherRegistration {
  unregister(): void;
}

/** Internal registration proxy wired to the dms-saas billing e-mails. */
export namespace internal {
  export const RegisterBillingEmailEnricher = new RegisteringProxy<
    (name: string, enricher: BillingEmailEnricher) => void
  >();
}

/** Removes a billing e-mail enricher by name; an unknown name is ignored. */
export function UnregisterBillingEmailEnricher(name: string): void {
  internal.RegisterBillingEmailEnricher.unregister(name);
}

/**
 * Registers an enricher: the blocks it returns go into the e-mail dms-saas
 * sends for an event, in name order, so the recipients get one e-mail per
 * event with every module's lines in it. A later registration under the same
 * name replaces the earlier one.
 */
export function RegisterBillingEmailEnricher(
  enricher: BillingEmailEnricher,
): BillingEmailEnricherRegistration {
  if (!ENRICHER_NAME_PATTERN.test(enricher.name)) {
    throw new Error("Invalid billing e-mail enricher name");
  }
  internal.RegisterBillingEmailEnricher.register(enricher.name, enricher);
  return {
    unregister: () => UnregisterBillingEmailEnricher(enricher.name),
  };
}
