import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { fromPartial } from "@total-typescript/shoehorn";
import { afterEach, expect, it, vi } from "vitest";
import {
  type Plan,
  type PlanMigration,
  PlanMigrationModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../src/db";
import { processPlanMigrationJob } from "../src/workers";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { useSuiteStripe } from "./helpers/stripe";
import { insertTenant, seatMembers } from "./helpers/workspaces";

useMongoDatabase();
const stripe = useSuiteStripe();

afterEach(() => vi.restoreAllMocks());

const RENEWAL = new Date("2027-02-01T00:00:00.000Z");

async function paidPlan(fields: Partial<Plan> = {}): Promise<string> {
  const _id = randomUUID();
  await insertPlan({
    _id,
    price: 20,
    paymentProviderRefs: { stripePriceId: `price_${_id}` },
    ...fields,
  });
  return _id;
}

async function freePlan(fields: Partial<Plan> = {}): Promise<string> {
  const _id = randomUUID();
  await insertPlan({ _id, ...fields });
  return _id;
}

async function createJob(
  fromPlanId: string,
  toPlanId: string,
): Promise<string> {
  const [id] = await GetModel(PlanMigrationModel).insert({
    fromPlanId,
    toPlanId,
    fromPlanName: "Old",
    toPlanName: "New",
    status: "pending",
    notifyMembers: false,
    totalWorkspaces: 0,
    processedWorkspaces: 0,
    processedTenantIds: [],
    failedWorkspaces: [],
  });
  return id;
}

async function createWorkspace(
  fields: Partial<TenantSubscription>,
): Promise<string> {
  const tenantId = randomUUID();
  await insertTenant(tenantId);
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    status: "active",
    isComplimentary: false,
    paidUsagePeriods: [],
    stripeSubscriptionId: null,
    ...fields,
  });
  return tenantId;
}

function subscriptionOf(tenantId: string) {
  return GetModel(TenantSubscriptionModel, tenantId).findOne();
}

async function loadJob(id: string): Promise<PlanMigration> {
  const job = await GetModel(PlanMigrationModel).get(id);
  if (!job) throw new Error("Missing migration");
  return job;
}

it.each([
  ["seat", "flat", 1],
  ["flat", "seat", 5],
] as const)(
  "bills a workspace moved from a %s plan to a %s one for %i units",
  async (fromMode, toMode, quantity) => {
    const from = await paidPlan({ billingMode: fromMode });
    const to = await paidPlan({ billingMode: toMode });
    const tenantId = await createWorkspace({
      planId: from,
      stripeSubscriptionId: "sub_1",
    });
    await seatMembers(tenantId, 5);
    vi.spyOn(stripe.write.subscriptions, "retrieve").mockResolvedValue(
      fromPartial({ items: { data: [{ id: "si_1", quantity: 5 }] } }),
    );
    const update = vi
      .spyOn(stripe.write.subscriptions, "update")
      .mockResolvedValue(fromPartial({}));
    const id = await createJob(from, to);

    await processPlanMigrationJob(id);

    expect((await loadJob(id)).status).toBe("completed");
    const [, move] = update.mock.calls[0] ?? [];
    expect(move?.items).toEqual([
      { id: "si_1", price: `price_${to}`, quantity },
    ]);
  },
);

it.each([
  ["cancelled", "cancelled"],
  ["suspended", "suspended"],
  ["past_due", "past_due"],
  ["trialing", "active"],
] as const)(
  "stores a %s workspace as %s when its plan is retired to a free one",
  async (status, expected) => {
    const [from, to] = [await freePlan(), await freePlan()];
    const tenantId = await createWorkspace({ planId: from, status });

    await processPlanMigrationJob(await createJob(from, to));

    expect(await subscriptionOf(tenantId)).toMatchObject({
      planId: to,
      status: expected,
    });
  },
);

it("moves a cancelled workspace without touching the subscription Stripe ended", async () => {
  const [from, to] = [await paidPlan(), await paidPlan()];
  const tenantId = await createWorkspace({
    planId: from,
    status: "cancelled",
    stripeSubscriptionId: "sub_ended",
  });
  const retrieve = vi.spyOn(stripe.write.subscriptions, "retrieve");

  await processPlanMigrationJob(await createJob(from, to));

  expect(await subscriptionOf(tenantId)).toMatchObject({
    planId: to,
    status: "cancelled",
  });
  expect(retrieve).not.toHaveBeenCalled();
});

it("drops the scheduled change of a workspace it moves to a free plan", async () => {
  const [from, scheduled, to] = [
    await paidPlan(),
    await paidPlan(),
    await freePlan(),
  ];
  const tenantId = await createWorkspace({
    planId: from,
    stripeSubscriptionId: "sub_1",
    pendingPlanId: scheduled,
    pendingPlanChangeAt: RENEWAL,
  });
  vi.spyOn(stripe.write.subscriptions, "cancel").mockResolvedValue(
    fromPartial({}),
  );

  await processPlanMigrationJob(await createJob(from, to));

  expect(await subscriptionOf(tenantId)).toMatchObject({
    planId: to,
    stripeSubscriptionId: null,
    pendingPlanId: null,
    pendingPlanChangeAt: null,
  });
});
