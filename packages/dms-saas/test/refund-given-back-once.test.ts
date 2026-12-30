import { setTimeout } from "node:timers/promises";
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
import { defined } from "./helpers/defined";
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
const HOUR_MS = 3_600_000;
const CYCLE_DAYS = 30;
/** Longer than a claim takes when nothing holds it back. */
const CLAIM_HEAD_START_MS = 500;
const NOW_MS = Date.now();
const NOW_SECONDS = Math.floor(NOW_MS / 1000);

/** An invoice paid `daysAgo` for a cycle of 30 days from then on. */
function paid(id: string, daysAgo: number, amount: number): Stripe.Invoice {
  const created = NOW_SECONDS - daysAgo * DAY_SECONDS;
  return fromPartial<Stripe.Invoice>({
    id,
    created,
    amount_paid: amount,
    total: amount,
    starting_balance: 0,
    ending_balance: 0,
    currency: "eur",
    lines: {
      data: [
        {
          amount,
          period: { start: created, end: created + CYCLE_DAYS * DAY_SECONDS },
        },
      ],
      has_more: false,
    },
  });
}

const controller = new SaasBillingSelfRefundController();
let workspace: OwnedWorkspace;
let ledger: RefundLedger;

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
    stripeSubscriptionId: `sub_${workspace.tenantId}`,
    refundRequestedAt: null,
  });
  ledger = useRefundLedger(stripe, [paid("in_first", 15, 3000)]);
});

afterEach(() => vi.useRealTimers());

function claimGuarantee() {
  return controller.requestSelfRefund(
    workspace.owner,
    GetModel(BillingSettingsModel),
    workspace.request,
  );
}

function pass(hours: number): void {
  vi.setSystemTime(Date.now() + hours * HOUR_MS);
}

/** Stripe reports the end of the subscription, as its webhook does. */
function reportCancellation(): Promise<void> {
  const start = ledger.invoices.at(-1)?.lines.data[0]?.period.start;
  const end = ledger.invoices[0]?.lines.data[0]?.period.end;
  return handleSubscriptionDeleted(
    fromPartial<Stripe.CustomerSubscriptionDeletedEvent>({
      id: `evt_${workspace.tenantId}`,
      type: "customer.subscription.deleted",
      data: {
        object: {
          id: `sub_${workspace.tenantId}`,
          customer: `cus_${workspace.tenantId}`,
          start_date: start,
          ended_at: ledger.endedAt,
          items: {
            data: [
              {
                current_period_start: start,
                current_period_end: end,
              },
            ],
          },
        },
      },
    }),
  );
}

describe("the unused time of a cancelled workspace, with refunds on cancellation on", () => {
  it("is given back once when the owner deletes the workspace, then claims the guarantee", async () => {
    await requestWorkspaceDeletion(workspace.tenantId, workspace.owner._id);
    await reportCancellation();
    expect(ledger.credited()).toEqual({ in_first: 1500 });
    pass(1);

    await claimGuarantee();

    expect(ledger.credited()).toEqual({ in_first: 1500 });
  });

  it("is given back once on every invoice, when the guarantee follows the cancellation", async () => {
    ledger.invoices = [paid("in_upgrade", 5, 6000), paid("in_first", 10, 2900)];
    await requestWorkspaceDeletion(workspace.tenantId, workspace.owner._id);
    await reportCancellation();
    expect(ledger.credited()).toEqual({ in_first: 1933, in_upgrade: 5000 });
    pass(1);

    await claimGuarantee();

    expect(ledger.credited()).toEqual({ in_first: 1933, in_upgrade: 5000 });
  });

  it("offers nothing more once the cancellation gave it back", async () => {
    await requestWorkspaceDeletion(workspace.tenantId, workspace.owner._id);
    await reportCancellation();

    const eligibility = await controller.getRefundEligibility(
      workspace.owner,
      GetModel(BillingSettingsModel),
      workspace.request,
    );

    expect(eligibility).toMatchObject({ refundAmount: 0, paymentsCount: 0 });
  });

  it("is given back once when the owner subscribes again, then claims the guarantee", async () => {
    await requestWorkspaceDeletion(workspace.tenantId, workspace.owner._id);
    await reportCancellation();
    await GetModel(TenantSubscriptionModel, workspace.tenantId).update(
      workspace.tenantId,
      { status: "active", stripeSubscriptionId: "sub_again" },
    );
    ledger.endedAt = null;
    ledger.invoices = [paid("in_again", 0, 3000), ...ledger.invoices];

    await claimGuarantee();

    expect(ledger.credited()).toEqual({ in_first: 1500, in_again: 3000 });
  });

  it("is given back once when the claim arrives while Stripe's report is refunded", async () => {
    await requestWorkspaceDeletion(workspace.tenantId, workspace.owner._id);
    const create = vi.spyOn(stripe.write.creditNotes, "create");
    const issue = defined(create.getMockImplementation());
    let claim: Promise<object> | undefined;
    create.mockImplementationOnce(async (...request) => {
      claim = claimGuarantee();
      await Promise.race([claim, setTimeout(CLAIM_HEAD_START_MS)]);
      return issue(...request);
    });

    await reportCancellation();
    await claim;

    expect(ledger.credited()).toEqual({ in_first: 1500 });
  });

  it("is given back once when Stripe refunded a claim whose answer was lost", async () => {
    ledger.failures.set("in_first", "lost");
    await expect(claimGuarantee()).rejects.toThrow("lost");
    ledger.failures.clear();

    await reportCancellation();

    expect(ledger.credited()).toEqual({ in_first: 1500 });
  });

  it("still completes a full guarantee after the cancellation gave back a part", async () => {
    await GetModel(BillingSettingsModel).update(BILLING_SETTINGS_SINGLETON_ID, {
      moneyBackGuaranteeMode: "full",
    });
    await requestWorkspaceDeletion(workspace.tenantId, workspace.owner._id);
    await reportCancellation();

    await claimGuarantee();

    expect(ledger.credited()).toEqual({ in_first: 3000 });
  });
});

describe("a prorated guarantee that failed halfway", () => {
  beforeEach(async () => {
    await GetModel(BillingSettingsModel).update(BILLING_SETTINGS_SINGLETON_ID, {
      autoProrataOnCancelEnabled: false,
    });
    ledger.invoices = [paid("in_upgrade", 5, 6000), paid("in_first", 10, 2900)];
    ledger.failures.set("in_upgrade", "unreached");
    await expect(claimGuarantee()).rejects.toThrow("unreached");
    ledger.failures.clear();
    expect(ledger.credited()).toEqual({ in_first: 1933 });
    await reportCancellation();
  });

  it("completes on a retry, for the time unused when it cancelled", async () => {
    pass(5);

    await expect(claimGuarantee()).resolves.toEqual({ refunded: 5000 });

    expect(ledger.credited()).toEqual({ in_first: 1933, in_upgrade: 5000 });
  });

  it("does not credit the first payment again once Stripe forgot the first try", async () => {
    pass(48);
    ledger.forgetKeys();

    await claimGuarantee();

    expect(ledger.credited()).toEqual({ in_first: 1933, in_upgrade: 5000 });
  });
});

it("has the cancellation complete a claim whose credit note Stripe refused, and leaves nothing to a retry", async () => {
  ledger.invoices = [paid("in_upgrade", 5, 6000), paid("in_first", 10, 2900)];
  ledger.failures.set("in_upgrade", "refused");
  await expect(claimGuarantee()).rejects.toThrow("refused");
  ledger.failures.clear();
  await reportCancellation();
  expect(ledger.credited()).toEqual({ in_first: 1933, in_upgrade: 5000 });
  pass(5);

  await expect(claimGuarantee()).resolves.toEqual({ refunded: 0 });

  expect(ledger.credited()).toEqual({ in_first: 1933, in_upgrade: 5000 });
});
