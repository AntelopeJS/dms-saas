import type {
  BillingEmailLocale,
  BillingEmailSubject,
} from "@antelopejs/interface-dms-saas/billing-emails";

const WORKSPACE_PLACEHOLDER = "{workspace}";

type SubjectLine = Record<BillingEmailLocale, string>;

/**
 * The subject line of each billing e-mail. The backend sets it, as the DMS
 * does for its own e-mails; the body is written in the locale catalogs.
 */
const SUBJECT_LINES = new Map<BillingEmailSubject, SubjectLine>([
  [
    "saas.trial_ending_soon",
    {
      en: "The trial of {workspace} ends soon",
      fr: "L'essai de {workspace} se termine bientôt",
    },
  ],
  [
    "saas.trial_ended_blocked",
    {
      en: "The trial of {workspace} has ended",
      fr: "L'essai de {workspace} est terminé",
    },
  ],
  [
    "saas.free_workspace_ending_soon",
    {
      en: "The complimentary access of {workspace} ends soon",
      fr: "L'accès offert de {workspace} se termine bientôt",
    },
  ],
  [
    "saas.free_workspace_expired",
    {
      en: "The complimentary access of {workspace} has expired",
      fr: "L'accès offert de {workspace} a expiré",
    },
  ],
  [
    "saas.payment_failed",
    {
      en: "Payment failed for {workspace}",
      fr: "Échec du paiement pour {workspace}",
    },
  ],
  [
    "saas.workspace_suspended",
    {
      en: "{workspace} is suspended",
      fr: "L'espace de travail {workspace} est suspendu",
    },
  ],
  [
    "saas.workspace_reactivated",
    {
      en: "{workspace} is active again",
      fr: "L'espace de travail {workspace} est de nouveau actif",
    },
  ],
  [
    "saas.subscription_cancelled",
    {
      en: "The subscription of {workspace} is cancelled",
      fr: "L'abonnement de {workspace} est résilié",
    },
  ],
  [
    "saas.plan_migrated",
    {
      en: "The plan of {workspace} has changed",
      fr: "L'offre de {workspace} a changé",
    },
  ],
]);

/** The language of an account (`fr`, `fr-BE`), read as a billing e-mail locale. */
export function billingEmailLocale(
  language: string | null | undefined,
): BillingEmailLocale {
  return language?.toLowerCase().startsWith("fr") ? "fr" : "en";
}

/** The subject line in `locale`, naming the workspace; the subject's id when none is written. */
export function billingEmailSubjectLine(
  subject: BillingEmailSubject,
  locale: BillingEmailLocale,
  workspaceName: string,
): string {
  const line = SUBJECT_LINES.get(subject)?.[locale] ?? subject;
  return line.replace(WORKSPACE_PLACEHOLDER, () => workspaceName);
}
