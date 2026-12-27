import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { fromPartial } from "@total-typescript/shoehorn";
import Stripe from "stripe";
import { afterEach, expect, it, vi } from "vitest";
import {
  type Plan,
  type PlanMigration,
  PlanMigrationModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../src/db";
import { recommendedResolution } from "../src/plans/migration-workspaces";
import { readStripe } from "../src/routes/platformOwner/plan-migration-context";
import {
  processPlanMigrationJob,
  resolveUncertainWorkspace,
  resumePendingPlanMigrations,
  type UncertainResolution,
} from "../src/workers";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { useSuiteStripe } from "./helpers/stripe";
import { insertTenant, seatMembers } from "./helpers/workspaces";

useMongoDatabase();
const stripe = useSuiteStripe();

afterEach(() => vi.restoreAllMocks());

const STRIPE_TIMEOUT = new Stripe.errors.StripeConnectionError({
  type: "api_error",
  message: "timed out",
});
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

function settle(
  migrationId: string,
  tenantId: string,
  resolution: UncertainResolution,
): Promise<void> {
  return resolveUncertainWorkspace({
    migrationId,
    tenantId,
    resolution,
    operatorId: "operator",
  });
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

/** A scheduled change whose redirection Stripe did not answer. */
async function uncertainRedirect() {
  const [current, from, to] = [
    await paidPlan(),
    await paidPlan(),
    await paidPlan(),
  ];
  const tenantId = await createWorkspace({
    planId: current,
    stripeSubscriptionId: "sub_1",
    pendingPlanId: from,
    pendingPlanChangeAt: RENEWAL,
  });
  vi.spyOn(stripe.write.subscriptions, "retrieve").mockRejectedValue(
    STRIPE_TIMEOUT,
  );
  const migrationId = await createJob(from, to);
  await processPlanMigrationJob(migrationId);
  expect((await loadJob(migrationId)).status).toBe("reconciliation_required");
  return { migrationId, tenantId, current, from, to };
}

it("allows a retry of a scheduled change that was not redirected", async () => {
  const { migrationId, tenantId, current, from } = await uncertainRedirect();

  await settle(migrationId, tenantId, "not_moved");

  expect((await loadJob(migrationId)).status).toBe("failed");
  expect(await subscriptionOf(tenantId)).toMatchObject({
    planId: current,
    pendingPlanId: from,
    domainTransition: null,
  });
});

it("keeps the plan in force until the renewal when a redirected change is settled as moved", async () => {
  const { migrationId, tenantId, current, to } = await uncertainRedirect();

  await settle(migrationId, tenantId, "moved");

  expect((await loadJob(migrationId)).status).toBe("completed");
  expect(await subscriptionOf(tenantId)).toMatchObject({
    planId: current,
    pendingPlanId: to,
    pendingPlanChangeAt: RENEWAL,
    domainTransition: null,
  });
});

it("settles as not moved a workspace that chose another plan before the migration reached it", async () => {
  const [from, to, chosen] = [
    await freePlan(),
    await freePlan(),
    await freePlan(),
  ];
  const tenantId = await createWorkspace({ planId: from });
  const migrationId = await createJob(from, to);
  const model = GetModel(PlanMigrationModel);
  const begin = model.beginJob.bind(model);
  vi.spyOn(model, "beginJob").mockImplementationOnce(async (job, snapshot) => {
    const isAdmitted = await begin(job, snapshot);
    await GetModel(TenantSubscriptionModel, tenantId).update(tenantId, {
      planId: chosen,
    });
    return isAdmitted;
  });
  await processPlanMigrationJob(migrationId);
  expect((await loadJob(migrationId)).status).toBe("reconciliation_required");

  await settle(migrationId, tenantId, "not_moved");

  expect((await loadJob(migrationId)).status).toBe("failed");
  expect((await subscriptionOf(tenantId))?.planId).toBe(chosen);
});

/** A move to a free plan Stripe carried out without its answer arriving. */
async function uncertainFreeMove() {
  const [from, to] = [await paidPlan(), await freePlan()];
  const tenantId = await createWorkspace({
    planId: from,
    stripeSubscriptionId: "sub_1",
  });
  vi.spyOn(stripe.write.subscriptions, "cancel").mockRejectedValue(
    STRIPE_TIMEOUT,
  );
  vi.spyOn(stripe.write.subscriptions, "retrieve").mockResolvedValue(
    fromPartial({
      status: "canceled",
      items: { data: [{ price: { id: `price_${from}` } }] },
    }),
  );
  const migrationId = await createJob(from, to);
  await processPlanMigrationJob(migrationId);
  return { migrationId, tenantId, to };
}

it("reads a subscription Stripe cancelled as moved to the free plan", async () => {
  const { migrationId, tenantId } = await uncertainFreeMove();

  const reading = await readStripe(await loadJob(migrationId), tenantId);

  expect(recommendedResolution(reading)).toBe("moved");
});

it("drops the cancelled subscription of a workspace settled as moved to a free plan", async () => {
  const { migrationId, tenantId, to } = await uncertainFreeMove();

  await settle(migrationId, tenantId, "moved");

  expect(await subscriptionOf(tenantId)).toMatchObject({
    planId: to,
    status: "active",
    stripeSubscriptionId: null,
  });
});

it("resumes the other migrations when the target of one went off sale", async () => {
  const blocked = await createJob(
    await freePlan(),
    await freePlan({ isActive: false }),
  );
  const next = await createJob(await freePlan(), await freePlan());

  await resumePendingPlanMigrations();

  expect((await loadJob(next)).status).toBe("completed");
  expect((await loadJob(blocked)).status).toBe("pending");
});
