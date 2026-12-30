import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import type Stripe from "stripe";
import { beforeEach, describe, expect, it } from "vitest";
import { InvoiceModel, TenantSubscriptionModel } from "../src/db";
import { dispatchStripeWebhookEvent } from "../src/stripe/webhook-dispatch";
import { addTenantMember, createUser } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { implementNotificationCore } from "./helpers/notification-core";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
useSuiteStripe();
implementNotificationCore();

const ISSUED_AT = 1_780_000_000;

let tenantId: string;
let customerId: string;
let invoiceId: string;

beforeEach(async () => {
  tenantId = randomUUID();
  customerId = `cus_${randomUUID()}`;
  invoiceId = `in_${randomUUID()}`;
  await addTenantMember(tenantId, await createUser(), true);
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    planId: "paid",
    status: "active",
    stripeCustomerId: customerId,
    stripeSubscriptionId: "sub_live",
  });
});

/** Delivers an event carrying the invoice as it was when Stripe emitted it. */
async function deliver(
  type: Stripe.Event["type"],
  invoice: Partial<Stripe.Invoice>,
): Promise<void> {
  await dispatchStripeWebhookEvent(
    fromAny<Stripe.Event, unknown>({
      id: `evt_${randomUUID()}`,
      type,
      created: ISSUED_AT,
      data: {
        object: fromPartial<Stripe.Invoice>({
          id: invoiceId,
          customer: customerId,
          created: ISSUED_AT,
          amount_due: 2900,
          amount_paid: 0,
          subtotal: 2900,
          total: 2900,
          currency: "eur",
          status: "open",
          lines: { data: [], has_more: false },
          status_transitions: {},
          parent: { subscription_details: { subscription: "sub_live" } },
          ...invoice,
        }),
      },
    }),
  );
}

function deliverPaid(): Promise<void> {
  return deliver("invoice.paid", { status: "paid", amount_paid: 2900 });
}

async function mirrored() {
  const invoices = GetModel(InvoiceModel, tenantId);
  const subscriptions = GetModel(TenantSubscriptionModel, tenantId);
  return {
    invoice: await invoices.findOneByStripeInvoice(invoiceId),
    workspaceStatus: (await subscriptions.findOne())?.status,
  };
}

describe("an invoice nobody pays any more", () => {
  it("is mirrored with the date Stripe voided it", async () => {
    await deliver("invoice.voided", {
      status: "void",
      status_transitions: {
        finalized_at: null,
        marked_uncollectible_at: null,
        paid_at: null,
        voided_at: ISSUED_AT + 100,
      },
    });

    await expect(mirrored()).resolves.toMatchObject({
      invoice: {
        status: "void",
        voidedAt: new Date((ISSUED_AT + 100) * 1000),
      },
    });
  });

  it("stops counting as open once it is written off", async () => {
    await deliver("invoice.finalized", {});
    await deliver("invoice.marked_uncollectible", { status: "uncollectible" });

    await expect(mirrored()).resolves.toMatchObject({
      invoice: { status: "uncollectible" },
    });
  });
});

describe("invoice events Stripe delivers late", () => {
  it("keeps an invoice paid when its finalization arrives after its payment", async () => {
    await deliverPaid();
    await deliver("invoice.finalized", {});

    await expect(mirrored()).resolves.toMatchObject({
      invoice: { status: "paid", amountPaid: 2900 },
    });
  });

  it("keeps a paying workspace active when an earlier failure arrives after the payment", async () => {
    await deliverPaid();
    await deliver("invoice.payment_failed", {});

    await expect(mirrored()).resolves.toMatchObject({
      invoice: { status: "paid" },
      workspaceStatus: "active",
    });
  });
});
