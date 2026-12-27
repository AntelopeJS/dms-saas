import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { expect, it } from "vitest";
import { TenantBillingInfoModel, TenantSubscriptionModel } from "../src/db";
import "../src/routes/tenant/tenant-seats";
import { useDmsAuth } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { callRoute } from "./helpers/routes";
import { createOwnedWorkspace } from "./helpers/workspaces";

useMongoDatabase();
useDmsAuth();

it("suggests the first larger plan the workspace's customer type may choose", async () => {
  const planId = randomUUID();
  await insertPlan({ _id: planId, maxMembers: 1, order: 0 });
  await insertPlan({
    _id: randomUUID(),
    name: "Business only",
    audience: "business",
    maxMembers: 10,
    order: 1,
  });
  await insertPlan({
    _id: randomUUID(),
    name: "Team",
    maxMembers: 5,
    order: 2,
  });
  const { tenantId, request } = await createOwnedWorkspace();
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    planId,
    status: "active",
  });
  await GetModel(TenantBillingInfoModel, tenantId).insert({
    _id: tenantId,
    customerType: "individual",
    updatedAt: new Date(),
  });

  await expect(
    callRoute("GET", "/api/saas/tenant/seats/", request),
  ).resolves.toMatchObject({ upgradePlanName: "Team" });
});
