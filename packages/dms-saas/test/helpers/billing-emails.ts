import { randomUUID } from "node:crypto";
import {
  ImplementInterface,
  ReleaseOwner,
  RunWithResponsibleModule,
} from "@antelopejs/interface-core";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import * as clientBaseUrl from "@antelopejs/interface-dms/client-base-url";
import * as htmlRender from "@antelopejs/interface-dms/html-render";
import * as billingEmailsInterface from "@antelopejs/interface-dms-saas/billing-emails";
import * as email from "@antelopejs/interface-email";
import { fromPartial } from "@total-typescript/shoehorn";
import type Stripe from "stripe";
import { beforeEach, vi } from "vitest";
import {
  type BillingEmailDelivery,
  BillingEmailDeliveryModel,
} from "../../src/billing-emails";
import { setRuntimeConfig } from "../../src/config";
import { TenantBillingInfoModel, TenantSubscriptionModel } from "../../src/db";
import * as billingEmailsImplementation from "../../src/implementations/dms-saas/billing-emails";
import { addTenantMember, createUser } from "./dms";
import { useMongoDatabase } from "./mongo";
import { implementNotifications } from "./notifications";
import { SUITE_STRIPE_KEYS, useSuiteStripe } from "./stripe";
import { insertTenant } from "./workspaces";

export const CONSOLE_URL = "https://console.example.test";
const ENRICHER_TIMEOUT_MS = 50;

export const send = vi.fn<typeof email.Send>();
export const generateHtml = vi.fn<typeof htmlRender.GenerateHtml>();
const MAIL_MODULE = "mail";

/** Loads the mail module: the calls made while it was gone reach it now. */
export function loadMailModule(): void {
  RunWithResponsibleModule(MAIL_MODULE, () =>
    ImplementInterface(email, {
      Send: send,
      SendBatch: vi.fn(),
      SendTemplate: vi.fn(),
      GetCapabilities: vi.fn(),
    }),
  );
}

/** Destroys the mail module, as a reload or a crash of it does. */
export function destroyMailModule(): void {
  ReleaseOwner(MAIL_MODULE);
}

loadMailModule();
ImplementInterface(htmlRender, {
  GenerateHtml: generateHtml,
  GetHtmlTemplate: vi.fn(),
  GetAllHtmlTemplates: vi.fn(),
  internal: {
    RegisterHtmlTemplate: {
      register: () => undefined,
      unregister: () => undefined,
    },
  },
});
ImplementInterface(clientBaseUrl, {
  GetClientBaseUrl: async () => CONSOLE_URL,
});
ImplementInterface(billingEmailsInterface, billingEmailsImplementation);

/** The fields of an invoice event the handlers read. */
interface InvoiceEvent {
  id: string;
  data: { object: Stripe.Invoice };
}

export interface Workspace {
  tenantId: string;
  owner: User;
}

export async function seedWorkspace(
  options: { billingEmail?: string | null; ownerLanguage?: string } = {},
): Promise<Workspace> {
  const tenantId = randomUUID();
  await insertTenant(tenantId);
  const owner = await createUser({ language: options.ownerLanguage ?? "en" });
  await addTenantMember(tenantId, owner, true);
  await addTenantMember(tenantId, await createUser());
  if (options.billingEmail !== undefined) {
    await GetModel(TenantBillingInfoModel, tenantId).insert({
      _id: tenantId,
      billingEmail: options.billingEmail,
      updatedAt: new Date(),
    });
  }
  return { tenantId, owner };
}

/** The addresses mailed, in order. */
export function mailedTo(): unknown[] {
  return send.mock.calls.map(([params]) => params.to);
}

/** The props of every rendered e-mail, in order. */
export function renderedProps(): unknown[] {
  return generateHtml.mock.calls.map(([, props]) => props);
}

export const REFUSED = {
  success: false,
  status: "rejected",
  error: { code: "refused", message: "mailbox unavailable" },
} as const;

export async function deliveriesOf(
  tenantId: string,
): Promise<BillingEmailDelivery[]> {
  return GetModel(BillingEmailDeliveryModel).getBy("tenantId", tenantId);
}

export function enableBillingEmails(enabled = true): void {
  setRuntimeConfig({
    stripe: SUITE_STRIPE_KEYS,
    billingEmails: { enabled, enricherTimeoutMs: ENRICHER_TIMEOUT_MS },
  });
}

export async function billedWorkspace(
  status: "active" | "past_due" | "suspended",
): Promise<Workspace & { customerId: string }> {
  const workspace = await seedWorkspace();
  const customerId = `cus_${randomUUID()}`;
  await GetModel(TenantSubscriptionModel, workspace.tenantId).insert({
    _id: workspace.tenantId,
    planId: "paid",
    status,
    stripeCustomerId: customerId,
  });
  return { ...workspace, customerId };
}

const PAID_AT = 1_790_000_000;

export function invoice(
  customerId: string,
  status: "open" | "paid",
  currency = "eur",
): InvoiceEvent {
  return {
    id: `evt_${randomUUID()}`,
    data: {
      object: fromPartial<Stripe.Invoice>({
        id: `in_${randomUUID()}`,
        number: "INV-7",
        customer: customerId,
        status,
        amount_due: 1200,
        amount_paid: status === "paid" ? 1200 : 0,
        currency,
        billing_reason: "subscription_cycle",
        lines: { object: "list", data: [], has_more: false, url: "" },
        status_transitions: status === "paid" ? { paid_at: PAID_AT } : {},
      }),
    },
  };
}

export function paymentFailedEvent(customerId: string): Stripe.Event {
  return fromPartial<Stripe.InvoicePaymentFailedEvent>({
    ...invoice(customerId, "open"),
    type: "invoice.payment_failed",
  });
}

/**
 * Runs a billing e-mail suite on its database and Stripe keys, with the mail
 * module and the renderer mocked and the option on before each test.
 */
export function useBillingEmailSuite(): ReturnType<
  typeof implementNotifications
> {
  useMongoDatabase();
  useSuiteStripe();
  const notifications = implementNotifications();
  beforeEach(() => {
    send.mockReset().mockResolvedValue({ success: true, status: "sent" });
    generateHtml.mockReset().mockResolvedValue("<html></html>");
    notifications.sendToUsers.mockClear();
    enableBillingEmails();
  });
  return notifications;
}
