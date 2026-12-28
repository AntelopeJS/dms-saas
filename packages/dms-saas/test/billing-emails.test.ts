import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { UserModel } from "@antelopejs/interface-dms/auth/db";
import {
  BILLING_EMAIL_SUBJECTS,
  type BillingEmailBlock,
  type BillingEmailLocale,
  RegisterBillingEmailEnricher,
} from "@antelopejs/interface-dms-saas/billing-emails";
import { fromPartial } from "@total-typescript/shoehorn";
import type Stripe from "stripe";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  BillingEmailDeliveryModel,
  deliverBillingEmails,
  type BillingEmailEvent,
} from "../src/billing-emails";
import { billingEmailSubjectLine } from "../src/billing-emails/subject-lines";
import type { BillingEmailProps } from "../src/billing-emails/template";
import { setRuntimeConfig } from "../src/config";
import {
  notifyTenantOwners,
  paymentFailedSubject,
  workspaceSuspendedSubject,
} from "../src/notifications";
import { handleInvoicePaymentFailed } from "../src/stripe/webhook-handlers";
import { handleInvoicePaid } from "../src/stripe/webhook-invoice-paid";
import {
  billedWorkspace,
  CONSOLE_URL,
  enableBillingEmails,
  generateHtml,
  invoice,
  mailedTo,
  renderedProps,
  seedWorkspace,
  send,
  useBillingEmailSuite,
  type Workspace,
} from "./helpers/billing-emails";
import { SUITE_STRIPE_KEYS } from "./helpers/stripe";

const { sendToUsers } = useBillingEmailSuite();

const SLOW_ENRICHER_MS = 1000;
const LOCALES: BillingEmailLocale[] = ["en", "fr"];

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

  it("names the workspace as it is written, dollar signs included", () => {
    expect(
      billingEmailSubjectLine("saas.payment_failed", "en", "Big $$ Deals"),
    ).toBe("Payment failed for Big $$ Deals");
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

  it.each([
    ["eur", "12.00 EUR"],
    ["jpy", "1200 JPY"],
  ])(
    "tell the owners when a payment in %s lifts a suspension",
    async (currency, amount) => {
      const workspace = await billedWorkspace("suspended");
      const event = fromPartial<Stripe.InvoicePaidEvent>({
        ...invoice(workspace.customerId, "paid", currency),
        type: "invoice.paid",
      });

      await handleInvoicePaid(event);

      expect(sendToUsers).toHaveBeenCalledTimes(1);
      const [userIds, data, , key] = sendToUsers.mock.calls[0] ?? [];
      expect(userIds).toEqual([workspace.owner._id]);
      expect(key).toBe(`saas:payment-reactivated:${event.id}`);
      expect(data).toMatchObject({
        title: "$saas.notifications.payload.payment_reactivated.title",
        params: { invoice: "INV-7", amount },
        tenantId: workspace.tenantId,
      });
    },
  );

  it("tell the owners once when a payment that lifted a suspension is redelivered", async () => {
    const workspace = await billedWorkspace("suspended");
    const event = fromPartial<Stripe.InvoicePaidEvent>({
      ...invoice(workspace.customerId, "paid"),
      type: "invoice.paid",
    });

    await handleInvoicePaid(event);
    await handleInvoicePaid(event);

    const keys = sendToUsers.mock.calls.map(([, , , key]) => key);
    expect(keys).toEqual([`saas:payment-reactivated:${event.id}`]);
    await vi.waitFor(() => expect(mailedTo()).toContain(workspace.owner.email));
    const rows = await GetModel(BillingEmailDeliveryModel)
      .table.filter((row) => row.key("tenantId").eq(workspace.tenantId))
      .run();
    expect(rows).toEqual([
      expect.objectContaining({ subject: "saas.workspace_reactivated" }),
    ]);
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
