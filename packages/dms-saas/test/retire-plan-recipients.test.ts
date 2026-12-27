import { randomUUID } from "node:crypto";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { TenantModel } from "@antelopejs/interface-dms/db";
import { fromPartial } from "@total-typescript/shoehorn";
import { expect, it } from "vitest";
import {
  FeatureModel,
  type Plan,
  PlanMigrationModel,
  PlanModel,
  TenantBillingStateModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../src/db";
import { SaasPlanDeletionController } from "../src/routes/platformOwner/plan-deletion";
import { useDmsAuth } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { createOwnedWorkspace } from "./helpers/workspaces";

useMongoDatabase();
useDmsAuth();

function retireController(): SaasPlanDeletionController {
  const controller = new SaasPlanDeletionController();
  controller.planModel = GetModel(PlanModel);
  controller.planMigrationModel = GetModel(PlanMigrationModel);
  controller.featureModel = GetModel(FeatureModel);
  controller.tenantModel = GetModel(TenantModel);
  controller.tenantSubscriptionModel = GetModel(
    TenantSubscriptionModel,
    CROSS_INSTANCE,
  );
  return controller;
}

/** A free plan with one workspace on it, and a plan at `targetPrice`. */
async function freePlanAndTarget(
  targetPrice: number,
  subscription: Partial<TenantSubscription> = {},
): Promise<[Plan, Plan]> {
  const [freeId, targetId, tenantId] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    planId: freeId,
    status: "active",
    isComplimentary: false,
    ...subscription,
  });
  return [
    await insertPlan({ _id: freeId }),
    await insertPlan({
      _id: targetId,
      price: targetPrice,
      paymentProviderRefs:
        targetPrice > 0 ? { stripePriceId: `price_${targetId}` } : {},
    }),
  ];
}

it("refuses a paid target for a free plan whose workspaces Stripe does not bill", async () => {
  const [free, paid] = await freePlanAndTarget(49);
  const refused = {
    status: 409,
    body: "saas.errors.plan.retire_target_unbilled",
  };

  await expect(
    retireController().prepare(fromPartial<User>({}), free._id, paid._id),
  ).rejects.toMatchObject(refused);
  await expect(
    retireController().migrateAndDelete(fromPartial<User>({}), free._id, {
      targetPlanId: paid._id,
      confirmText: free.slug,
    }),
  ).rejects.toMatchObject(refused);

  await expect(GetModel(PlanMigrationModel).getAll()).resolves.toEqual([]);
  expect(await GetModel(PlanModel).get(free._id)).toMatchObject({
    isActive: true,
  });
});

it.each<[string, number, Partial<TenantSubscription>]>([
  ["free target", 0, {}],
  ["paid target when access is given", 49, { isComplimentary: true }],
  ["paid target when Stripe bills", 49, { stripeSubscriptionId: "sub_1" }],
  ["paid target when payment is awaited", 49, { status: "pending_payment" }],
])("lets a free plan retire onto a %s", async (_, price, subscription) => {
  const [free, target] = await freePlanAndTarget(price, subscription);

  await expect(
    retireController().prepare(fromPartial<User>({}), free._id, target._id),
  ).resolves.toMatchObject({ target: { _id: target._id } });
});

it("counts the owners of the workspaces scheduled to join the retired plan, whom the migration tells too", async () => {
  const [retired, target, current] = [
    await insertPlan({ _id: randomUUID() }),
    await insertPlan({ _id: randomUUID() }),
    await insertPlan({ _id: randomUUID() }),
  ];
  const rows = [
    { planId: retired._id },
    { planId: current._id, pendingPlanId: retired._id },
  ];
  for (const row of rows) {
    const { tenantId } = await createOwnedWorkspace();
    await GetModel(TenantSubscriptionModel, tenantId).insert({
      _id: tenantId,
      status: "active",
      ...row,
    });
    await GetModel(TenantBillingStateModel).insert({
      _id: tenantId,
      tenantId,
      billingState: "active",
      isComplimentary: false,
      seats: 1,
      members: 1,
      deletedAt: null,
      pendingPlanId: null,
      ...row,
    });
  }
  const preparation = await retireController().prepare(
    fromPartial<User>({}),
    retired._id,
    target._id,
  );

  expect(preparation.recipients).toBe(2);
});
