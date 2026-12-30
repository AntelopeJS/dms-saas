import { GetModel } from "@antelopejs/interface-database-decorators";
import { fromPartial } from "@total-typescript/shoehorn";
import type Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BILLING_SETTINGS_SINGLETON_ID,
  BillingSettingsModel,
  TenantSubscriptionModel,
} from "../src/db";
import { SaasBillingSelfRefundController } from "../src/routes/tenant/billing-self-refund";
import { handleSubscriptionDeleted } from "../src/stripe/webhook-handlers";
import { requestWorkspaceDeletion } from "../src/workspaces/deletion";
import { implementAutomationCatalog } from "./helpers/automation";
import { useDmsAuth } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { implementNotificationCore } from "./helpers/notification-core";
import { type RefundLedger, useRefundLedger } from "./helpers/refund-ledger";
import { useSuiteStripe } from "./helpers/stripe";
import {
  createOwnedWorkspace,
  type OwnedWorkspace,
} from "./helpers/workspaces";

useMongoDatabase();
useDmsAuth();
const stripe = useSuiteStripe();
implementNotificationCore();
implementAutomationCatalog();

const DAY_SECONDS = 86_400;
const DAY_MS = DAY_SECONDS * 1000;
const NOW_MS = Date.now();
const SUBSCRIPTION = "sub_first";

/** A line for the days `from` to `to`, counted from now. */
function line(amount: number, from: number, to: number, proration = false) {
  const start = Math.floor(NOW_MS / 1000);
  return {
    amount,
    period: {
      start: start + from * DAY_SECONDS,
      end: start + to * DAY_SECONDS,
    },
    parent: { subscription_item_details: { proration } },
  };
}

interface InvoiceFixture {
  paid?: number;
  /** The customer's balance before the invoice and after it. */
  balance?: [before: number, after: number];
  subscription?: string;
}

function invoice(
  id: string,
  daysAgo: number,
  lines: object[],
  { paid, balance = [0, 0], subscription = SUBSCRIPTION }: InvoiceFixture = {},
): Stripe.Invoice {
  const fixture = fromPartial<Stripe.Invoice>({
    id,
    created: Math.floor(NOW_MS / 1000) - daysAgo * DAY_SECONDS,
    currency: "eur",
    starting_balance: balance[0],
    ending_balance: balance[1],
    parent: { subscription_details: { subscription } },
    lines: { data: lines, has_more: false },
  });
  fixture.total = fixture.lines.data.reduce(
    (sum, { amount }) => sum + amount,
    0,
  );
  fixture.amount_paid = paid ?? Math.max(0, fixture.total);
  return fixture;
}

/** 30.00 paid 15 days ago for 30 days: 15.00 of it is unused. */
const FIRST = invoice("in_first", 15, [line(3000, -15, 15)]);
/** 6.00 credited 3 days ago for the 18 days left, of which 5.00 is unused. */
const SEATS_REMOVED = invoice("in_fewer_seats", 3, [line(-600, -3, 15, true)], {
  balance: [0, -600],
});

/** The same 6.00, of which 2.40 is for time over by now. */
const SEATS_REMOVED_IN_TWO = invoice("in_fewer_seats", 3, [
  line(-240, -3, 0, true),
  line(-360, -3, 15, true),
]);

const controller = new SaasBillingSelfRefundController();
let workspace: OwnedWorkspace;
let ledger: RefundLedger;

async function setMode(mode: "full" | "prorated"): Promise<void> {
  await GetModel(BillingSettingsModel).update(BILLING_SETTINGS_SINGLETON_ID, {
    moneyBackGuaranteeMode: mode,
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW_MS });
  await GetModel(BillingSettingsModel).delete(BILLING_SETTINGS_SINGLETON_ID);
  await GetModel(BillingSettingsModel).insert({
    _id: BILLING_SETTINGS_SINGLETON_ID,
    autoProrataOnCancelEnabled: true,
    moneyBackGuaranteeEnabled: true,
    moneyBackGuaranteeWindowDays: 30,
    moneyBackGuaranteeMode: "prorated",
    dataRetentionDaysAfterCancellation: 90,
  });
  workspace = await createOwnedWorkspace();
  await GetModel(TenantSubscriptionModel, workspace.tenantId).insert({
    _id: workspace.tenantId,
    planId: "paid",
    status: "active",
    stripeCustomerId: `cus_${workspace.tenantId}`,
    stripeSubscriptionId: SUBSCRIPTION,
    refundRequestedAt: null,
  });
  ledger = useRefundLedger(stripe, [SEATS_REMOVED, FIRST]);
});

afterEach(() => vi.useRealTimers());

function claimGuarantee() {
  return controller.requestSelfRefund(
    workspace.owner,
    GetModel(BillingSettingsModel),
    workspace.request,
  );
}

async function cancelByDeletion(): Promise<void> {
  await requestWorkspaceDeletion(workspace.tenantId, workspace.owner._id);
  await reportCancellation();
}

/** Stripe reports the end of the subscription, as its webhook does. */
async function reportCancellation(): Promise<void> {
  const { start, end } = FIRST.lines.data[0]?.period ?? { start: 0, end: 0 };
  await handleSubscriptionDeleted(
    fromPartial<Stripe.CustomerSubscriptionDeletedEvent>({
      id: `evt_${workspace.tenantId}`,
      type: "customer.subscription.deleted",
      data: {
        object: {
          id: SUBSCRIPTION,
          customer: `cus_${workspace.tenantId}`,
          start_date: start,
          ended_at: ledger.endedAt,
          items: {
            data: [{ current_period_start: start, current_period_end: end }],
          },
        },
      },
    }),
  );
}

/** Two days after the cancellation, 30.00 is paid for 30 days. */
async function subscribeAgain(): Promise<void> {
  vi.setSystemTime(NOW_MS + 2 * DAY_MS);
  await GetModel(TenantSubscriptionModel, workspace.tenantId).update(
    workspace.tenantId,
    { status: "active", stripeSubscriptionId: "sub_again" },
  );
  ledger.endedAt = null;
  ledger.invoices = [
    invoice("in_again", -2, [line(3000, 2, 32)], { subscription: "sub_again" }),
    ...ledger.invoices,
  ];
}

describe("a credit the customer's balance still holds", () => {
  it("is read from every line of an invoice Stripe sends in pages", async () => {
    const credit = invoice("in_fewer_seats", 3, [line(-100, -3, 15, true)]);
    credit.total = -600;
    credit.lines.has_more = true;
    vi.spyOn(stripe.write.invoices, "listLineItems").mockReturnValue(
      fromPartial({
        autoPagingToArray: async () => SEATS_REMOVED_IN_TWO.lines.data,
      }),
    );
    ledger.invoices = [credit, FIRST];

    await claimGuarantee();

    expect(ledger.credited()).toEqual({ in_first: 1200 });
  });

  it("is left out of the amount the owner is offered", async () => {
    const eligibility = await controller.getRefundEligibility(
      workspace.owner,
      GetModel(BillingSettingsModel),
      workspace.request,
    );

    expect(eligibility).toMatchObject({ refundAmount: 1000 });
  });

  it("does not lower the refund of a later subscription", async () => {
    await cancelByDeletion();
    await subscribeAgain();

    await claimGuarantee();

    expect(ledger.credited()).toMatchObject({ in_again: 3000 });
  });

  it.each([
    { mode: "prorated", due: { in_first: 1500, in_again: 1600 } },
    { mode: "full", due: { in_first: 3000, in_again: 2100 } },
  ] as const)(
    "lowers the refund of the later subscription it came from, with a $mode guarantee",
    async ({ mode, due }) => {
      await setMode(mode);
      ledger.invoices = [FIRST];
      await cancelByDeletion();
      await subscribeAgain();
      const seatsRemoved = invoice("in_fewer", -5, [line(-900, 5, 32, true)], {
        balance: [0, -900],
        subscription: "sub_again",
      });
      ledger.invoices = [seatsRemoved, ...ledger.invoices];
      vi.setSystemTime(NOW_MS + 8 * DAY_MS);

      await claimGuarantee();

      expect(ledger.credited()).toEqual(due);
    },
  );
});

/** 16.00 for two days, one of them used. The credit paid 6.00 of it. */
const EXTRA = invoice("in_extra", 1, [line(1600, -1, 1)], {
  paid: 1000,
  balance: [-600, 0],
});

describe("a credit spent on a later invoice", () => {
  it("stays held back when that invoice billed time already used", async () => {
    const usage = invoice("in_usage", 1, [line(600, -15, -1)], {
      paid: 0,
      balance: [-600, 0],
    });
    ledger.invoices = [usage, SEATS_REMOVED, FIRST];

    await claimGuarantee();

    expect(ledger.credited()).toEqual({ in_first: 1000 });
  });
});

describe("a credit that gave no payment back", () => {
  it("does not lower the guarantee when Stripe credited an invoice nobody paid", async () => {
    const credited = line(-600, -3, 15, true);
    const unpaid = invoice("in_credit", 3, [
      {
        ...credited,
        parent: {
          subscription_item_details: {
            proration: true,
            proration_details: { credited_items: { invoice: "in_open" } },
          },
        },
      },
    ]);
    ledger.invoices = [unpaid, FIRST];

    await claimGuarantee();

    expect(ledger.credited()).toEqual({ in_first: 1500 });
  });

  it("lowers the guarantee only by the part money had paid", async () => {
    const halfGift = invoice("in_first", 15, [line(3000, -15, 15)], {
      paid: 1500,
      balance: [-1500, 0],
    });
    ledger.invoices = [SEATS_REMOVED, halfGift];

    await claimGuarantee();

    expect(ledger.credited()).toEqual({ in_first: 500 });
  });

  it("leaves a gift out of what an invoice spent, and counts the refunded seats first", async () => {
    const extra = invoice("in_extra", 1, [line(1600, -1, 1)], {
      paid: 800,
      balance: [-1600, -800],
    });
    ledger.invoices = [extra, SEATS_REMOVED, FIRST];

    await claimGuarantee();

    expect(ledger.credited()).toEqual({ in_first: 1000, in_extra: 700 });
  });
});

interface RefundCase {
  name: string;
  invoices: Stripe.Invoice[];
  /** What is due by invoice, for the unused time and in full. */
  prorated: Record<string, number>;
  full: Record<string, number>;
}

const GIFT_LINE = line(-600, 0, 10);
const GIFTED_CYCLE = line(3000, -20, 10);

const REFUND_CASES: RefundCase[] = [
  {
    name: "a credit spent on a later invoice",
    invoices: [EXTRA, SEATS_REMOVED, FIRST],
    prorated: { in_first: 1000, in_extra: 800 },
    full: { in_first: 3000, in_extra: 1000 },
  },
  {
    name: "a credit spent on an invoice that took no money",
    invoices: [
      invoice("in_extra", 1, [line(600, -1, 1)], {
        paid: 0,
        balance: [-600, 0],
      }),
      SEATS_REMOVED,
      FIRST,
    ],
    prorated: { in_first: 1300 },
    full: { in_first: 3000 },
  },
  {
    name: "a gift on the balance",
    invoices: [invoice("in_gift", 3, [line(-600, -3, 15)]), FIRST],
    prorated: { in_first: 1500 },
    full: { in_first: 3000 },
  },
  {
    name: "a gift line after the cycle it lowers",
    invoices: [invoice("in_first", 20, [GIFTED_CYCLE, GIFT_LINE])],
    prorated: { in_first: 800 },
    full: { in_first: 2400 },
  },
  {
    name: "a gift line before the cycle it lowers",
    invoices: [invoice("in_first", 20, [GIFT_LINE, GIFTED_CYCLE])],
    prorated: { in_first: 800 },
    full: { in_first: 2400 },
  },
  {
    name: "a credit of a cycle a gift had paid",
    invoices: [
      EXTRA,
      SEATS_REMOVED,
      invoice("in_first", 15, [line(3000, -15, 15)], {
        paid: 0,
        balance: [-3000, 0],
      }),
    ],
    prorated: { in_extra: 500 },
    full: { in_extra: 1000 },
  },
  {
    name: "an upgrade in the middle of the cycle",
    invoices: [
      invoice("in_upgrade", 5, [line(-2000, -5, 15, true), line(4000, -5, 15)]),
      FIRST,
    ],
    prorated: { in_first: 1500, in_upgrade: 1500 },
    full: { in_first: 3000, in_upgrade: 2000 },
  },
  {
    name: "a renewal that also credits seats of the cycle before",
    invoices: [
      invoice("in_renewal", 10, [
        line(-300, -20, -10, true),
        line(3000, -10, 20),
      ]),
    ],
    prorated: { in_renewal: 2000 },
    full: { in_renewal: 2700 },
  },
  {
    name: "a credit still on the balance",
    invoices: [SEATS_REMOVED, FIRST],
    prorated: { in_first: 1000 },
    full: { in_first: 2400 },
  },
];

describe.each(REFUND_CASES)("$name", ({ invoices, ...due }) => {
  beforeEach(() => {
    ledger.invoices = invoices;
  });

  describe.each(["prorated", "full"] as const)(
    "with a %s guarantee",
    (mode) => {
      beforeEach(() => setMode(mode));

      it("is refunded once by a claim, also when its answer is lost and the cancellation follows", async () => {
        const last = Object.keys(due[mode]).at(-1) ?? "";
        ledger.failures.set(last, "lost");
        await expect(claimGuarantee()).rejects.toThrow("lost");
        ledger.failures.clear();
        expect(ledger.credited()).toEqual(due[mode]);

        await reportCancellation();
        await claimGuarantee();

        expect(ledger.credited()).toEqual(due[mode]);
      });

      it("is refunded once when the claim follows the cancellation", async () => {
        await cancelByDeletion();
        expect(ledger.credited()).toEqual(due.prorated);

        await claimGuarantee();

        expect(ledger.credited()).toEqual(due[mode]);
      });

      it("is refunded once when the claim failed halfway, the cancellation followed and the claim was made again", async () => {
        const last = Object.keys(due[mode]).at(-1) ?? "";
        ledger.failures.set(last, "unreached");
        await expect(claimGuarantee()).rejects.toThrow("unreached");
        ledger.failures.clear();
        await reportCancellation();

        await claimGuarantee();

        expect(ledger.credited()).toEqual(due[mode]);
      });
    },
  );
});
