import { fromPartial } from "@total-typescript/shoehorn";
import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { describe, expect, it } from "vitest";
import { type TenantSubscription, TenantSubscriptionModel } from "../src/db";
import { isComplimentarySubscription } from "@antelopejs/interface-dms-saas/billing";
import {
  activatePaidUsage,
  canRecoverComplimentarySubscription,
  closePaidUsagePeriods,
  isComplimentaryPlanLocked,
} from "../src/workspaces/complimentary";
import { clipInvoiceUsageWindow } from "../src/invoice-line-items/billing-window";
import { GetTenantBillingPeriod } from "../src/implementations/dms-saas/billing";
import { defined } from "./helpers/defined";
import { useMongoDatabase } from "./helpers/mongo";
import type { RowFields } from "./helpers/row-fields";

useMongoDatabase();

const CREATED = new Date("2026-01-01T00:00:00Z");
const EXPIRED = new Date("2026-02-05T12:34:00Z");
const ACTIVATED = new Date("2026-02-10T15:17:00Z");
const REGIFTED = new Date("2026-02-18T09:21:00Z");
const REACTIVATED = new Date("2026-03-03T10:11:00Z");

function gift(
  overrides: Partial<TenantSubscription> = {},
): RowFields<TenantSubscription> {
  return fromPartial<RowFields<TenantSubscription>>({
    createdAt: CREATED,
    status: "active",
    stripeCustomerId: "existing-customer",
    stripeSubscriptionId: null,
    isComplimentary: true,
    freeUntil: EXPIRED,
    paidUsagePeriods: [],
    ...overrides,
  });
}

const FEBRUARY = {
  tenantId: "tenant",
  invoiceId: "invoice",
  currency: "eur",
  periodStart: new Date("2026-02-01T00:00:00Z"),
  periodEnd: new Date("2026-03-01T00:00:00Z"),
};

describe("complimentary admission and recovery", () => {
  it("recognizes grants on an existing Stripe customer and indefinite grants", () => {
    expect(isComplimentarySubscription(gift())).toBe(true);
    expect(
      isComplimentaryPlanLocked(gift({ freeUntil: null }), REACTIVATED),
    ).toBe(true);
    expect(isComplimentarySubscription(gift({ isComplimentary: false }))).toBe(
      false,
    );
  });

  it("unlocks exactly at expiry without requiring the cron, while preserving suspension", () => {
    expect(
      isComplimentaryPlanLocked(gift(), new Date(EXPIRED.getTime() - 1)),
    ).toBe(true);
    expect(isComplimentaryPlanLocked(gift(), EXPIRED)).toBe(false);
    expect(
      canRecoverComplimentarySubscription(
        gift({ status: "suspended" }),
        EXPIRED,
      ),
    ).toBe(true);
    expect(
      canRecoverComplimentarySubscription(
        gift({ stripeSubscriptionId: "paid" }),
        EXPIRED,
      ),
    ).toBe(false);
    expect(
      canRecoverComplimentarySubscription(
        gift({ deletionStartedAt: EXPIRED }),
        EXPIRED,
      ),
    ).toBe(false);
  });
});

describe("paid usage coverage", () => {
  it("ends confirmed downgrade coverage at the deadline before reconciliation", () => {
    const subscription = gift({
      isComplimentary: false,
      stripeSubscriptionId: "paid",
      paidUsagePeriods: [
        { stripeSubscriptionId: "paid", start: ACTIVATED, end: null },
      ],
      guardedPlanChange: {
        operationId: "downgrade",
        policyName: "inventory",
        targetPlanId: "free",
        stripeSubscriptionId: "paid",
        requestedAt: ACTIVATED,
        effectiveAt: REGIFTED,
        barrierId: "barrier",
        phase: "scheduled",
        incompatibilities: [],
      },
    });
    expect(clipInvoiceUsageWindow(FEBRUARY, subscription, "paid")).toEqual({
      ...FEBRUARY,
      periodStart: ACTIVATED,
      periodEnd: REGIFTED,
    });
    expect(
      clipInvoiceUsageWindow(
        { ...FEBRUARY, periodStart: REGIFTED },
        subscription,
        "paid",
      ),
    ).toBeNull();
    subscription.guardedPlanChange = {
      ...defined(subscription.guardedPlanChange),
      phase: "preparing",
    };
    expect(clipInvoiceUsageWindow(FEBRUARY, subscription, "paid")).toEqual({
      ...FEBRUARY,
      periodStart: ACTIVATED,
    });
  });

  it("waives gift and grace usage even after checkout attaches a customer", () => {
    expect(
      clipInvoiceUsageWindow(FEBRUARY, gift({ status: "past_due" }), "paid"),
    ).toBeNull();
    expect(
      clipInvoiceUsageWindow(
        FEBRUARY,
        gift({ isComplimentary: false }),
        "paid",
      ),
    ).toBeNull();
  });

  it("clamps the first renewal to activation and keeps retries idempotent", () => {
    const activated = {
      ...gift(),
      ...activatePaidUsage(gift(), "paid", ACTIVATED),
      stripeSubscriptionId: "paid",
    };
    expect(activated.paidUsageStartedAt).toEqual(ACTIVATED);
    expect(activated.freeUntil).toBeNull();
    expect(clipInvoiceUsageWindow(FEBRUARY, activated, "paid")).toEqual({
      ...FEBRUARY,
      periodStart: ACTIVATED,
    });
    expect(
      activatePaidUsage(activated, "paid", REGIFTED).paidUsagePeriods,
    ).toEqual(activated.paidUsagePeriods);
    expect(
      clipInvoiceUsageWindow(
        { ...FEBRUARY, periodEnd: ACTIVATED },
        activated,
        "paid",
      ),
    ).toBeNull();
    expect(clipInvoiceUsageWindow(FEBRUARY, activated, "unrelated")).toBeNull();
  });

  it("preserves historical paid coverage through regrants without filling gifted gaps", () => {
    const first = {
      ...gift(),
      ...activatePaidUsage(gift(), "first", ACTIVATED),
      stripeSubscriptionId: "first",
    };
    const regift = gift({
      paidUsagePeriods: closePaidUsagePeriods(first, REGIFTED),
    });
    const second = {
      ...regift,
      ...activatePaidUsage(regift, "second", REACTIVATED),
      stripeSubscriptionId: "second",
    };
    expect(second.paidUsagePeriods).toEqual([
      { stripeSubscriptionId: "first", start: ACTIVATED, end: REGIFTED },
      { stripeSubscriptionId: "second", start: REACTIVATED, end: null },
    ]);
    expect(clipInvoiceUsageWindow(FEBRUARY, second, "first")).toEqual({
      ...FEBRUARY,
      periodStart: ACTIVATED,
      periodEnd: REGIFTED,
    });
    expect(clipInvoiceUsageWindow(FEBRUARY, second, "second")).toBeNull();
  });

  it("bills nothing for a subscription with an empty coverage ledger", () => {
    const uncovered = gift({
      isComplimentary: false,
      stripeSubscriptionId: "uncovered",
    });
    expect(clipInvoiceUsageWindow(FEBRUARY, uncovered, "uncovered")).toBeNull();
  });
});

describe("GetTenantBillingPeriod", () => {
  const PERIOD_START = new Date("2026-02-01T08:00:00Z");
  const PERIOD_END = new Date("2026-03-01T08:00:00Z");
  const paid = (overrides: Partial<TenantSubscription> = {}) =>
    gift({
      isComplimentary: false,
      stripeSubscriptionId: "paid",
      currentPeriodStart: PERIOD_START,
      currentPeriodEnd: PERIOD_END,
      paidUsagePeriods: [
        { stripeSubscriptionId: "paid", start: ACTIVATED, end: null },
      ],
      ...overrides,
    });

  async function workspaceWith(
    subscription: RowFields<TenantSubscription> | undefined,
  ): Promise<string> {
    const tenantId = randomUUID();
    if (subscription)
      await GetModel(TenantSubscriptionModel, tenantId).insert({
        ...subscription,
        _id: tenantId,
      });
    return tenantId;
  }

  it("starts the current period when its paid usage started", async () => {
    const tenantId = await workspaceWith(paid());
    expect(await GetTenantBillingPeriod(tenantId)).toEqual({
      start: ACTIVATED,
      end: PERIOD_END,
    });
  });

  it("ends the current period at a confirmed downgrade", async () => {
    const tenantId = await workspaceWith(
      paid({
        paidUsagePeriods: [
          { stripeSubscriptionId: "paid", start: CREATED, end: null },
        ],
        guardedPlanChange: {
          operationId: "downgrade",
          policyName: "inventory",
          targetPlanId: "free",
          stripeSubscriptionId: "paid",
          requestedAt: ACTIVATED,
          effectiveAt: REGIFTED,
          barrierId: "barrier",
          phase: "scheduled",
          incompatibilities: [],
        },
      }),
    );
    expect(await GetTenantBillingPeriod(tenantId)).toEqual({
      start: PERIOD_START,
      end: REGIFTED,
    });
  });

  it.each([
    ["complimentary", () => paid({ isComplimentary: true })],
    ["free", () => paid({ stripeSubscriptionId: null })],
    ["cancelled", () => paid({ status: "cancelled" })],
    ["not yet recorded", () => paid({ currentPeriodStart: null })],
    ["missing", () => undefined],
  ])("is null for a %s subscription", async (_label, subscription) => {
    const tenantId = await workspaceWith(subscription());
    expect(await GetTenantBillingPeriod(tenantId)).toBeNull();
  });
});
