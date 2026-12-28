import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BILLING_SETTINGS_SINGLETON_ID,
  BillingSettingsModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../src/db";
import { registerAutomationNodes } from "../src/automation";
import { defaultBillingRules } from "../src/operator-billing/billing-settings-store";
import { handleSubscriptionDeleted } from "../src/stripe/webhook-handlers";
import { implementAutomationCatalog } from "./helpers/automation";
import { useMongoDatabase } from "./helpers/mongo";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
const stripe = useSuiteStripe();
implementAutomationCatalog();
await registerAutomationNodes();

const SUBSCRIPTION_ID = "sub_deleted";
let customerId: string;

/** A workspace billed on the subscription, with the row fields `row` overrides. */
async function subscribe(row: Partial<TenantSubscription> = {}) {
  const tenantId = randomUUID();
  customerId = `cus_${randomUUID()}`;
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    planId: "paid",
    status: "active",
    stripeCustomerId: customerId,
    stripeSubscriptionId: SUBSCRIPTION_ID,
    ...row,
  });
}

const SUBSCRIPTION_START = 1_800_000_000;
const DAY = 86_400;
const PERIOD_END = SUBSCRIPTION_START + 30 * DAY;

/** The subscription ends `days` into its 30-day period. */
function deletionAfter(days: number): Stripe.CustomerSubscriptionDeletedEvent {
  return fromPartial<Stripe.CustomerSubscriptionDeletedEvent>({
    type: "customer.subscription.deleted",
    data: {
      object: {
        id: SUBSCRIPTION_ID,
        customer: customerId,
        start_date: SUBSCRIPTION_START,
        ended_at: SUBSCRIPTION_START + days * DAY,
        items: {
          data: [
            {
              current_period_start: SUBSCRIPTION_START,
              current_period_end: PERIOD_END,
            },
          ],
        },
      },
    },
  });
}

/**
 * A line of `amount` for the days `from` to `to` of the period. Stripe flags
 * the credits it computes from the subscription as prorations, and no other.
 */
function line(amount: number, from: number, to: number, proration = false) {
  return {
    amount,
    parent: { subscription_item_details: { proration } },
    period: {
      start: SUBSCRIPTION_START + from * DAY,
      end: SUBSCRIPTION_START + to * DAY,
    },
  };
}

/** A paid invoice of `lines`; one that credits more than it bills takes no money. */
function paidInvoice(id: string, lines: ReturnType<typeof line>[]) {
  const total = lines.reduce((sum, { amount }) => sum + amount, 0);
  return {
    id,
    total,
    amount_paid: Math.max(0, total),
    post_payment_credit_notes_amount: 0,
    starting_balance: 0,
    ending_balance: 0,
    lines: { data: lines, has_more: false },
  };
}

/** The same invoice, `cents` of it paid from the customer's balance. */
function paidWithBalance(
  cents: number,
  invoice: ReturnType<typeof paidInvoice>,
) {
  return {
    ...invoice,
    amount_paid: invoice.total - cents,
    starting_balance: -cents,
  };
}

/** Stripe holding `invoices`, newest first, and the credit notes it is asked for. */
function holdInvoices(
  invoices: ReturnType<typeof paidInvoice>[] = [
    paidInvoice("in_paid", [line(3000, 0, 30)]),
  ],
) {
  const notes: Stripe.CreditNoteCreateParams[] = [];
  vi.spyOn(stripe.write.invoices, "list").mockReturnValue(
    fromAny({
      data: invoices,
      async *[Symbol.asyncIterator]() {
        yield* invoices;
      },
    }),
  );
  vi.spyOn(stripe.write.creditNotes, "list").mockImplementation((params) =>
    fromAny(
      Promise.resolve({
        data: notes.filter(({ invoice }) => invoice === params?.invoice),
      }),
    ),
  );
  const create = vi
    .spyOn(stripe.write.creditNotes, "create")
    .mockImplementation(async (params) => {
      notes.push(params);
      return fromPartial({});
    });
  const refunds = () =>
    notes.map(({ invoice, refund_amount }) => [invoice, refund_amount]);
  return { create, refunds };
}

async function refundUnusedTimeOnCancellation() {
  await GetModel(BillingSettingsModel).delete(BILLING_SETTINGS_SINGLETON_ID);
  await GetModel(BillingSettingsModel).insert({
    ...defaultBillingRules(),
    _id: BILLING_SETTINGS_SINGLETON_ID,
    autoProrataOnCancelEnabled: true,
  });
}

/** A 30.00 plan, upgraded to 60.00 after 10 days. */
const upgradedCycle = () => [
  paidInvoice("in_upgrade", [line(-2000, 10, 30, true), line(4000, 10, 30)]),
  paidInvoice("in_cycle", [line(3000, 0, 30)]),
  paidInvoice("in_previous", [line(3000, -30, 0)]),
];

describe("automatic prorated refund on cancellation", () => {
  beforeEach(refundUnusedTimeOnCancellation);

  it("is skipped for the subscription the money-back refund already settled", async () => {
    const { create } = holdInvoices();
    await subscribe({
      refundRequestedAt: new Date((SUBSCRIPTION_START + 3600) * 1000),
    });

    await handleSubscriptionDeleted(deletionAfter(1));

    expect(create).not.toHaveBeenCalled();
  });

  it("refunds nothing of a cycle the customer never paid", async () => {
    const { create } = holdInvoices([
      paidInvoice("in_previous", [line(3000, -30, 0)]),
    ]);
    await subscribe();

    await handleSubscriptionDeleted(deletionAfter(1));

    expect(create).not.toHaveBeenCalled();
  });

  it("still applies to a subscription started after an earlier refund", async () => {
    const { create } = holdInvoices();
    await subscribe({
      refundRequestedAt: new Date((SUBSCRIPTION_START - 86_400) * 1000),
    });

    await handleSubscriptionDeleted(deletionAfter(1));

    expect(create).toHaveBeenCalledOnce();
  });
});

describe("automatic prorated refund over several invoices", () => {
  beforeEach(async () => {
    await refundUnusedTimeOnCancellation();
    await subscribe();
  });

  it("refunds the unused time of every invoice that billed it", async () => {
    const { refunds } = holdInvoices(upgradedCycle());

    await handleSubscriptionDeleted(deletionAfter(20));

    expect(refunds()).toEqual([
      ["in_upgrade", 1000],
      ["in_cycle", 1000],
    ]);
  });

  it("refunds the invoices left when a delivery failed halfway, and none twice", async () => {
    const { create, refunds } = holdInvoices(upgradedCycle());
    const refund = create.getMockImplementation();
    create.mockImplementation((params, options) =>
      params?.invoice === "in_cycle"
        ? Promise.reject(new Error("Stripe is unreachable"))
        : fromAny(refund?.(params, options)),
    );
    await expect(handleSubscriptionDeleted(deletionAfter(20))).rejects.toThrow(
      "Stripe is unreachable",
    );

    create.mockImplementation((params, options) =>
      fromAny(refund?.(params, options)),
    );
    await handleSubscriptionDeleted(deletionAfter(20));
    await handleSubscriptionDeleted(deletionAfter(20));

    expect(refunds()).toEqual([
      ["in_upgrade", 1000],
      ["in_cycle", 1000],
    ]);
  });

  it("holds back what the customer's balance was credited for that time", async () => {
    const { refunds } = holdInvoices([
      paidInvoice("in_fewer_seats", [line(-600, 10, 30, true)]),
      paidInvoice("in_cycle", [line(3000, 0, 30)]),
    ]);

    await handleSubscriptionDeleted(deletionAfter(20));

    expect(refunds()).toEqual([["in_cycle", 700]]);
  });

  it("refunds no more than an earlier credit note left on the invoice", async () => {
    const { refunds } = holdInvoices([
      {
        ...paidInvoice("in_cycle", [line(3000, 0, 30)]),
        post_payment_credit_notes_amount: 2500,
      },
    ]);

    await handleSubscriptionDeleted(deletionAfter(20));

    expect(refunds()).toEqual([["in_cycle", 500]]);
  });

  it("gives back the unused part of a credit on the later invoice it paid", async () => {
    const { refunds } = holdInvoices([
      paidWithBalance(600, paidInvoice("in_extra", [line(1600, 14, 16)])),
      paidInvoice("in_fewer_seats", [line(-600, 12, 30, true)]),
      paidInvoice("in_cycle", [line(3000, 0, 30)]),
    ]);

    await handleSubscriptionDeleted(deletionAfter(15));

    expect(refunds()).toEqual([
      ["in_extra", 800],
      ["in_cycle", 1000],
    ]);
  });

  it("gives back on the credited invoice what a later one took no money for", async () => {
    const { refunds } = holdInvoices([
      paidWithBalance(600, paidInvoice("in_extra", [line(600, 14, 16)])),
      paidInvoice("in_fewer_seats", [line(-600, 12, 30, true)]),
      paidInvoice("in_cycle", [line(3000, 0, 30)]),
    ]);

    await handleSubscriptionDeleted(deletionAfter(15));

    expect(refunds()).toEqual([["in_cycle", 1300]]);
  });

  it("holds nothing back for a gift credited to the customer's balance", async () => {
    const { refunds } = holdInvoices([
      paidInvoice("in_gift", [line(-600, 12, 30)]),
      paidInvoice("in_cycle", [line(3000, 0, 30)]),
    ]);

    await handleSubscriptionDeleted(deletionAfter(15));

    expect(refunds()).toEqual([["in_cycle", 1500]]);
  });

  it("gives back the unused part of the money paid beside a gift line", async () => {
    const { refunds } = holdInvoices([
      paidInvoice("in_cycle", [line(3000, 0, 30), line(-600, 20, 30)]),
    ]);

    await handleSubscriptionDeleted(deletionAfter(20));

    expect(refunds()).toEqual([["in_cycle", 800]]);
  });

  it("gives back no credit of a cycle a gift had paid", async () => {
    const { refunds } = holdInvoices([
      paidWithBalance(600, paidInvoice("in_extra", [line(1600, 14, 16)])),
      paidInvoice("in_fewer_seats", [line(-600, 12, 30, true)]),
      paidWithBalance(3000, paidInvoice("in_cycle", [line(3000, 0, 30)])),
    ]);

    await handleSubscriptionDeleted(deletionAfter(15));

    expect(refunds()).toEqual([["in_extra", 500]]);
  });
});
