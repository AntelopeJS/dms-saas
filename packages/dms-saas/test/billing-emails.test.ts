import { randomUUID } from "node:crypto";
import { ImplementInterface } from "@antelopejs/interface-core";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { type User, UserModel } from "@antelopejs/interface-dms/auth/db";
import * as clientBaseUrl from "@antelopejs/interface-dms/client-base-url";
import * as htmlRender from "@antelopejs/interface-dms/html-render";
import * as billingEmailsInterface from "@antelopejs/interface-dms-saas/billing-emails";
import {
  BILLING_EMAIL_SUBJECTS,
  type BillingEmailBlock,
  type BillingEmailLocale,
  RegisterBillingEmailEnricher,
} from "@antelopejs/interface-dms-saas/billing-emails";
import * as email from "@antelopejs/interface-email";
import { fromPartial } from "@total-typescript/shoehorn";
import type Stripe from "stripe";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  BILLING_EMAIL_MAX_ATTEMPTS,
  type BillingEmailDelivery,
  BillingEmailDeliveryModel,
  deliverBillingEmails,
  type BillingEmailEvent,
  retryBillingEmails,
} from "../src/billing-emails";
import type { BillingEmailProps } from "../src/billing-emails/template";
import { setRuntimeConfig } from "../src/config";
import { TenantBillingInfoModel, TenantSubscriptionModel } from "../src/db";
import * as billingEmailsImplementation from "../src/implementations/dms-saas/billing-emails";
import {
  notifyTenantOwners,
  paymentFailedSubject,
  workspaceSuspendedSubject,
} from "../src/notifications";
import {
  handleInvoicePaid,
  handleInvoicePaymentFailed,
} from "../src/stripe/webhook-handlers";
import { dispatchStripeWebhookEvent } from "../src/stripe/webhook-dispatch";
import { formatAmount } from "../src/stripe/webhook-shared";
import { billingEmailSubjectLine } from "../src/billing-emails/subject-lines";
import { addTenantMember, createUser } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { implementNotifications } from "./helpers/notifications";
import { SUITE_STRIPE_KEYS, useSuiteStripe } from "./helpers/stripe";
import { insertTenant } from "./helpers/workspaces";

useMongoDatabase();
useSuiteStripe();
const { sendToUsers } = implementNotifications();

const CONSOLE_URL = "https://console.example.test";
const SLOW_ENRICHER_MS = 1000;
const ENRICHER_TIMEOUT_MS = 50;
const LOCALES: BillingEmailLocale[] = ["en", "fr"];

const send = vi.fn<typeof email.Send>();
const generateHtml = vi.fn<typeof htmlRender.GenerateHtml>();
ImplementInterface(email, {
  Send: send,
  SendBatch: vi.fn(),
  SendTemplate: vi.fn(),
  GetCapabilities: vi.fn(),
});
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

interface Workspace {
  tenantId: string;
  owner: User;
}

async function seedWorkspace(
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

function paymentFailed(
  workspace: Workspace,
  eventId = randomUUID(),
): BillingEmailEvent {
  return {
    tenantId: workspace.tenantId,
    subjectId: paymentFailedSubject.id,
    eventId,
    title: "$saas.notifications.payload.payment_failed.title",
    description: "$saas.notifications.payload.payment_failed.description",
    params: { invoice: "INV-1", amount: "€12.00" },
  };
}

/** The addresses mailed, in order. */
function mailedTo(): unknown[] {
  return send.mock.calls.map(([params]) => params.to);
}

/** The props of every rendered e-mail, in order. */
function renderedProps(): unknown[] {
  return generateHtml.mock.calls.map(([, props]) => props);
}

const REFUSED = {
  success: false,
  status: "rejected",
  error: { code: "refused", message: "mailbox unavailable" },
} as const;

async function deliveriesOf(tenantId: string): Promise<BillingEmailDelivery[]> {
  return GetModel(BillingEmailDeliveryModel).getBy("tenantId", tenantId);
}

function enableBillingEmails(enabled = true): void {
  setRuntimeConfig({
    stripe: SUITE_STRIPE_KEYS,
    billingEmails: { enabled, enricherTimeoutMs: ENRICHER_TIMEOUT_MS },
  });
}

beforeEach(() => {
  send.mockReset().mockResolvedValue({ success: true, status: "sent" });
  generateHtml.mockReset().mockResolvedValue("<html></html>");
  sendToUsers.mockClear();
  enableBillingEmails();
});

describe("billing e-mail recipients", () => {
  it("mails each owner and the billing contact once, however often the event is delivered", async () => {
    const workspace = await seedWorkspace({
      billingEmail: "billing@example.test",
    });
    const event = paymentFailed(workspace);

    expect(await deliverBillingEmails(event)).toEqual(["sent", "sent"]);
    expect(await deliverBillingEmails(event)).toEqual([
      "duplicate",
      "duplicate",
    ]);

    expect(mailedTo()).toEqual([workspace.owner.email, "billing@example.test"]);
  });

  it("mails a billing contact that is an owner's address once, as the owner", async () => {
    const owner = randomUUID();
    const workspace = await seedWorkspace({
      billingEmail: ` ${owner.toUpperCase()}@EXAMPLE.TEST `,
    });
    await GetModel(UserModel).update(workspace.owner._id, {
      email: `${owner}@example.test`,
    });

    await deliverBillingEmails(paymentFailed(workspace));

    expect(mailedTo()).toEqual([`${owner}@example.test`]);
    expect(renderedProps()).toMatchObject([{ recipientKind: "owner" }]);
  });

  it("writes each e-mail in its recipient's language, the billing contact in the owner's", async () => {
    const workspace = await seedWorkspace({
      billingEmail: "billing@example.test",
      ownerLanguage: "fr-BE",
    });

    await deliverBillingEmails(paymentFailed(workspace));

    expect(generateHtml.mock.calls.map(([, , language]) => language)).toEqual([
      "fr",
      "fr",
    ]);
    expect(send.mock.calls[0]?.[0].subject).toBe(
      `Échec du paiement pour ${workspace.tenantId}`,
    );
  });
});

describe("billing e-mail content", () => {
  it("names the workspace in a written subject line for every subject, in both languages", () => {
    for (const subject of BILLING_EMAIL_SUBJECTS) {
      for (const locale of LOCALES) {
        const line = billingEmailSubjectLine(subject, locale, "Acme");
        expect(line).not.toBe(subject);
        expect(line).toContain("Acme");
      }
    }
  });

  it("hands the template the notification's texts, the workspace and a link to its billing page", async () => {
    const workspace = await seedWorkspace();

    await deliverBillingEmails(paymentFailed(workspace));

    const expected: BillingEmailProps[] = [
      {
        subjectLine: `Payment failed for ${workspace.tenantId}`,
        title: "$saas.notifications.payload.payment_failed.title",
        description: "$saas.notifications.payload.payment_failed.description",
        params: { invoice: "INV-1", amount: "€12.00" },
        workspaceName: workspace.tenantId,
        actionUrl: `${CONSOLE_URL}/settings/workspace/billing`,
        blocks: [],
        recipientKind: "owner",
      },
    ];
    expect(renderedProps()).toEqual(expected);
  });

  it("adds the blocks of the enrichers of the subject, in name order, without those that fail or are late", async () => {
    const workspace = await seedWorkspace();
    const asked = vi.fn();
    const registrations = [
      RegisterBillingEmailEnricher({
        name: "test.zeta",
        subjects: ["saas.payment_failed"],
        enrich: (context) => {
          asked(context);
          return { paragraphs: [`${context.locale}: 3 apps asleep`] };
        },
      }),
      RegisterBillingEmailEnricher({
        name: "test.alpha",
        subjects: ["saas.payment_failed"],
        enrich: () => ({ title: "Database", paragraphs: ["kept stopped", ""] }),
      }),
      RegisterBillingEmailEnricher({
        name: "test.broken",
        subjects: ["saas.payment_failed"],
        enrich: () => {
          throw new Error("down");
        },
      }),
      RegisterBillingEmailEnricher({
        name: "test.slow",
        subjects: ["saas.payment_failed"],
        enrich: () =>
          new Promise((resolve) =>
            setTimeout(
              () => resolve({ paragraphs: ["late"] }),
              SLOW_ENRICHER_MS,
            ),
          ),
      }),
      RegisterBillingEmailEnricher({
        name: "test.other",
        subjects: ["saas.workspace_suspended"],
        enrich: () => ({ paragraphs: ["not this event"] }),
      }),
    ];
    onTestFinished(() => {
      for (const registration of registrations) registration.unregister();
    });
    const event = paymentFailed(workspace);

    await deliverBillingEmails(event);

    const blocks: BillingEmailBlock[] = [
      { title: "Database", paragraphs: ["kept stopped"] },
      { paragraphs: ["en: 3 apps asleep"] },
    ];
    expect(renderedProps()).toMatchObject([{ blocks }]);
    expect(asked).toHaveBeenCalledWith({
      tenantId: workspace.tenantId,
      subject: "saas.payment_failed",
      eventId: event.eventId,
      locale: "en",
      params: event.params,
    });
  });
});

describe("billing e-mail delivery", () => {
  it("refuses an enricher name that does not follow the naming rule", () => {
    expect(() =>
      RegisterBillingEmailEnricher({
        name: "Cloud Lines",
        subjects: ["saas.payment_failed"],
        enrich: () => null,
      }),
    ).toThrow("Invalid billing e-mail enricher name");
  });

  it("keeps a claim whose send succeeded, under a key that holds no address", async () => {
    const workspace = await seedWorkspace();
    const event = paymentFailed(workspace);

    await deliverBillingEmails(event);

    const rows = await GetModel(BillingEmailDeliveryModel)
      .table.filter((row) => row.key("eventId").eq(event.eventId))
      .run();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      tenantId: workspace.tenantId,
      subject: "saas.payment_failed",
      recipientKind: "owner",
      userId: workspace.owner._id,
      status: "sent",
    });
    expect(JSON.stringify(rows[0])).not.toContain(workspace.owner.email);
  });

  it("sends nothing while the billingEmails option is off", async () => {
    enableBillingEmails(false);
    const workspace = await seedWorkspace({
      billingEmail: "billing@example.test",
    });

    expect(await deliverBillingEmails(paymentFailed(workspace))).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it("sends nothing for a subject it does not cover", async () => {
    const workspace = await seedWorkspace();

    expect(
      await deliverBillingEmails({
        ...paymentFailed(workspace),
        subjectId: "saas.seat_overage",
      }),
    ).toEqual([]);
  });

  it("refuses an enricher timeout that is not a positive number at start", () => {
    expect(() =>
      setRuntimeConfig({
        stripe: SUITE_STRIPE_KEYS,
        billingEmails: { enabled: true, enricherTimeoutMs: 0 },
      }),
    ).toThrow("billingEmails.enricherTimeoutMs");
  });
});

describe("billing notifications", () => {
  it("name their workspace, and a keyed one about a covered subject is mailed", async () => {
    const workspace = await seedWorkspace();

    await notifyTenantOwners(workspace.tenantId, workspaceSuspendedSubject, {
      eventId: randomUUID(),
      icon: "i-ph-prohibit",
      title: "$saas.notifications.payload.workspace_suspended_unpaid.title",
      description:
        "$saas.notifications.payload.workspace_suspended_unpaid.description",
    });

    expect(sendToUsers.mock.calls[0]?.[1].tenantId).toBe(workspace.tenantId);
    await vi.waitFor(() => expect(mailedTo()).toEqual([workspace.owner.email]));
  });

  it("are not mailed without an event key", async () => {
    const workspace = await seedWorkspace();

    await notifyTenantOwners(workspace.tenantId, workspaceSuspendedSubject, {
      icon: "i-ph-prohibit",
      title: "$saas.notifications.payload.workspace_suspended_unpaid.title",
      description:
        "$saas.notifications.payload.workspace_suspended_unpaid.description",
    });

    const rows = await GetModel(BillingEmailDeliveryModel)
      .table.filter((row) => row.key("tenantId").eq(workspace.tenantId))
      .run();
    expect(rows).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });
});

async function billedWorkspace(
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

function invoice(customerId: string, status: "open" | "paid"): InvoiceEvent {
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
        currency: "eur",
        billing_reason: "subscription_cycle",
        lines: { object: "list", data: [], has_more: false, url: "" },
        status_transitions: status === "paid" ? { paid_at: PAID_AT } : {},
      }),
    },
  };
}

function paymentFailedEvent(customerId: string): Stripe.Event {
  return fromPartial<Stripe.InvoicePaymentFailedEvent>({
    ...invoice(customerId, "open"),
    type: "invoice.payment_failed",
  });
}

describe("billing webhooks", () => {
  it("key a redelivered invoice.payment_failed on its Stripe event, so it is mailed once", async () => {
    const workspace = await billedWorkspace("active");
    const event = fromPartial<Stripe.InvoicePaymentFailedEvent>({
      ...invoice(workspace.customerId, "open"),
      type: "invoice.payment_failed",
    });

    await handleInvoicePaymentFailed(event);
    await handleInvoicePaymentFailed(event);

    const keys = sendToUsers.mock.calls.map(([, , , key]) => key);
    expect(keys).toEqual([
      `saas:payment-failed:${event.id}`,
      `saas:payment-failed:${event.id}`,
    ]);
    await vi.waitFor(() => expect(mailedTo()).toEqual([workspace.owner.email]));
  });

  it("tell the owners when a payment lifts a suspension", async () => {
    const workspace = await billedWorkspace("suspended");
    const event = fromPartial<Stripe.InvoicePaidEvent>({
      ...invoice(workspace.customerId, "paid"),
      type: "invoice.paid",
    });

    await handleInvoicePaid(event);

    expect(sendToUsers).toHaveBeenCalledTimes(1);
    const [userIds, data, , key] = sendToUsers.mock.calls[0] ?? [];
    expect(userIds).toEqual([workspace.owner._id]);
    expect(key).toBe(`saas:payment-reactivated:${event.id}`);
    expect(data).toMatchObject({
      title: "$saas.notifications.payload.payment_reactivated.title",
      params: { invoice: "INV-7", amount: formatAmount(1200, "eur") },
      tenantId: workspace.tenantId,
    });
  });

  it("tell nobody when a paid invoice leaves an active workspace as it is", async () => {
    const workspace = await billedWorkspace("active");

    await handleInvoicePaid(
      fromPartial<Stripe.InvoicePaidEvent>({
        ...invoice(workspace.customerId, "paid"),
        type: "invoice.paid",
      }),
    );

    expect(sendToUsers).not.toHaveBeenCalled();
  });
});

describe("billing e-mail retry", () => {
  it("mail an invoice.payment_failed whose send failed on the retry cron's next run, once", async () => {
    const workspace = await billedWorkspace("active");
    send.mockResolvedValueOnce(REFUSED);

    await dispatchStripeWebhookEvent(paymentFailedEvent(workspace.customerId));
    await vi.waitFor(async () =>
      expect(await deliveriesOf(workspace.tenantId)).toMatchObject([
        { status: "failed", attempts: 1 },
      ]),
    );
    await retryBillingEmails();
    await retryBillingEmails();

    expect(mailedTo()).toEqual([workspace.owner.email, workspace.owner.email]);
    expect(await deliveriesOf(workspace.tenantId)).toMatchObject([
      { status: "sent", attempts: 2 },
    ]);
  });

  it("give an e-mail up once its attempts are spent", async () => {
    const workspace = await billedWorkspace("active");
    send.mockResolvedValue(REFUSED);

    await dispatchStripeWebhookEvent(paymentFailedEvent(workspace.customerId));
    await vi.waitFor(async () =>
      expect(await deliveriesOf(workspace.tenantId)).toMatchObject([
        { status: "failed" },
      ]),
    );
    for (let run = 0; run < BILLING_EMAIL_MAX_ATTEMPTS; run += 1)
      await retryBillingEmails();

    expect(send).toHaveBeenCalledTimes(BILLING_EMAIL_MAX_ATTEMPTS);
    expect(await deliveriesOf(workspace.tenantId)).toMatchObject([
      { status: "abandoned", attempts: BILLING_EMAIL_MAX_ATTEMPTS },
    ]);
  });

  it("retry an attempt that never answered only once its claim lapsed", async () => {
    const workspace = await billedWorkspace("active");
    send.mockReturnValueOnce(new Promise(() => undefined));

    await dispatchStripeWebhookEvent(paymentFailedEvent(workspace.customerId));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await retryBillingEmails();
    expect(send).toHaveBeenCalledTimes(1);

    const [claim] = await deliveriesOf(workspace.tenantId);
    await GetModel(BillingEmailDeliveryModel).update(claim?._id ?? "", {
      claimExpiresAt: new Date(Date.now() - 1),
    });
    await retryBillingEmails();

    expect(mailedTo()).toEqual([workspace.owner.email, workspace.owner.email]);
    expect(await deliveriesOf(workspace.tenantId)).toMatchObject([
      { status: "sent", attempts: 2 },
    ]);
  });

  it("give up an e-mail whose recipient left the workspace", async () => {
    const workspace = await billedWorkspace("active");
    send.mockResolvedValueOnce(REFUSED);

    await dispatchStripeWebhookEvent(paymentFailedEvent(workspace.customerId));
    await vi.waitFor(async () =>
      expect(await deliveriesOf(workspace.tenantId)).toMatchObject([
        { status: "failed" },
      ]),
    );
    await GetModel(UserModel).update(workspace.owner._id, {
      email: `${randomUUID()}@example.test`,
    });
    await retryBillingEmails();

    expect(send).toHaveBeenCalledTimes(1);
    expect(await deliveriesOf(workspace.tenantId)).toMatchObject([
      { status: "abandoned" },
    ]);
  });
});
