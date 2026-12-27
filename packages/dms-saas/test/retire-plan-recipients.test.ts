import { randomUUID } from "node:crypto";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { TenantModel } from "@antelopejs/interface-dms/db";
import { fromPartial } from "@total-typescript/shoehorn";
import { expect, it } from "vitest";
import {
  FeatureModel,
  PlanModel,
  TenantBillingStateModel,
  TenantSubscriptionModel,
} from "../src/db";
import { SaasPlanDeletionController } from "../src/routes/platformOwner/plan-deletion";
import { useDmsAuth } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { createOwnedWorkspace } from "./helpers/workspaces";

useMongoDatabase();
useDmsAuth();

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
  const controller = new SaasPlanDeletionController();
  controller.planModel = GetModel(PlanModel);
  controller.featureModel = GetModel(FeatureModel);
  controller.tenantModel = GetModel(TenantModel);
  controller.tenantSubscriptionModel = GetModel(
    TenantSubscriptionModel,
    CROSS_INSTANCE,
  );

  const preparation = await controller.prepare(
    fromPartial<User>({}),
    retired._id,
    target._id,
  );

  expect(preparation.recipients).toBe(2);
});
