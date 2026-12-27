import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { fromPartial } from "@total-typescript/shoehorn";
import type Stripe from "stripe";
import { afterEach, expect, it, vi } from "vitest";
import { type TenantSubscription, TenantSubscriptionModel } from "../src/db";
import {
  applyPendingFreePlanOnCancellation,
  applyPendingPlanChangeIfEntered,
  reconcilePendingWithStripe,
} from "../src/plan-changes";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { useSuiteStripe } from "./helpers/stripe";
import { insertTenant } from "./helpers/workspaces";

useMongoDatabase();
const stripe = useSuiteStripe();

afterEach(() => vi.restoreAllMocks());

const RENEWAL = new Date("2027-02-01T00:00:00.000Z");

async function paidPlan(price: number): Promise<string> {
  const _id = randomUUID();
  await insertPlan({
    _id,
    price,
    paymentProviderRefs: { stripePriceId: `price_${_id}` },
  });
  return _id;
}

/** A workspace on `planId` whose downgrade to `pendingPlanId` is scheduled. */
async function scheduledDowngrade(
  planId: string,
  pendingPlanId: string,
  fields: Partial<TenantSubscription> = {},
): Promise<string> {
  const tenantId = randomUUID();
  await insertTenant(tenantId);
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    planId,
    status: "active",
    isComplimentary: false,
    paidUsagePeriods: [],
    stripeSubscriptionId: "sub_1",
    pendingPlanId,
    pendingPlanChangeAt: RENEWAL,
    ...fields,
  });
  return tenantId;
}

function billedOn(
  price: Partial<Stripe.Price>,
  schedule: string | null,
): Stripe.Subscription {
  return fromPartial({
    id: "sub_1",
    status: "active",
    schedule,
    cancel_at_period_end: false,
    items: { data: [{ id: "si_1", price }] },
  });
}

/** What Stripe answers a read of the subscription with, whatever an event said. */
function stubLiveSubscription(subscription: Stripe.Subscription): void {
  vi.spyOn(stripe.write.subscriptions, "retrieve").mockResolvedValue(
    fromPartial(subscription),
  );
}

function subscriptionOf(tenantId: string) {
  return GetModel(TenantSubscriptionModel, tenantId).findOne();
}

it("lands a downgrade whose plan got a new price since it was scheduled", async () => {
  const [pro, team] = [await paidPlan(90), await paidPlan(25)];
  const tenantId = await scheduledDowngrade(pro, team);
  const entered = billedOn(
    { id: "price_team_former", metadata: { planId: team } },
    null,
  );
  stubLiveSubscription(entered);

  await applyPendingPlanChangeIfEntered(tenantId, entered);
  await reconcilePendingWithStripe(tenantId, entered);

  expect(await subscriptionOf(tenantId)).toMatchObject({
    planId: team,
    pendingPlanId: null,
  });
});

it("keeps a downgrade parked when an event older than it still shows the target plan", async () => {
  const [pro, team] = [await paidPlan(90), await paidPlan(25)];
  const tenantId = await scheduledDowngrade(pro, team);
  stubLiveSubscription(billedOn({ id: `price_${pro}` }, "sched_1"));

  await applyPendingPlanChangeIfEntered(
    tenantId,
    billedOn({ id: `price_${team}` }, null),
  );

  expect(await subscriptionOf(tenantId)).toMatchObject({
    planId: pro,
    pendingPlanId: team,
  });
});

it("leaves no renewal date on a workspace that landed on a free plan", async () => {
  const pro = await paidPlan(90);
  const free = await insertPlan({ _id: randomUUID() });
  const tenantId = await scheduledDowngrade(pro, free._id, {
    currentPeriodStart: new Date("2027-01-01T00:00:00.000Z"),
    currentPeriodEnd: RENEWAL,
  });

  await applyPendingFreePlanOnCancellation(tenantId);

  expect(await subscriptionOf(tenantId)).toMatchObject({
    planId: free._id,
    currentPeriodStart: null,
    currentPeriodEnd: null,
  });
});
