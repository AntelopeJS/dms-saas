import { RegisterHtmlTemplate } from "@antelopejs/interface-dms/html-render";
import type { BillingEmailBlock } from "@antelopejs/interface-dms-saas/billing-emails";
import type { BillingEmailRecipientKind } from "./db";

/** The props of `frontend-vue/app/emails/EmailSaasBillingNotice.vue`. */
export interface BillingEmailProps {
  subjectLine: string;
  /** The in-app notification's title: a `$` translation key or a text. */
  title: string;
  description: string;
  params: Record<string, string | number>;
  workspaceName: string;
  actionUrl: string | null;
  blocks: BillingEmailBlock[];
  recipientKind: BillingEmailRecipientKind;
}

export const BillingEmailTemplate = RegisterHtmlTemplate<BillingEmailProps>(
  "EmailSaasBillingNotice",
);
