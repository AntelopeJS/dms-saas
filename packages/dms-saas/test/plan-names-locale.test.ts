import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { beforeAll, expect, it } from "vitest";
import {
  PLAN_FALLBACK_LOCALE,
  PlanModel,
  TenantSubscriptionModel,
  type TenantSubscriptionStatus,
} from "../src/db";
import { toPlanRow } from "../src/plans/plan-write";
import "../src/routes/tenant/complimentary-banner";
import "../src/routes/tenant/tenant-seats";
import "../src/routes/tenant/workspace-access";
import "../src/routes/tenant/workspaces";
import { useDmsAuth } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { callRoute } from "./helpers/routes";
import { createOwnedWorkspace } from "./helpers/workspaces";

useMongoDatabase();
useDmsAuth();

const PLAN_ID = randomUUID();

beforeAll(async () => {
  await insertPlan({ _id: PLAN_ID, name: "Business", maxMembers: 5 });
  await GetModel(PlanModel).update(
    PLAN_ID,
    toPlanRow({
      name: { [PLAN_FALLBACK_LOCALE]: "Business", fr: "Entreprise" },
    }),
  );
});

it.each<[route: string, status: TenantSubscriptionStatus]>([
  ["/api/saas/tenant/seats/", "active"],
  ["/api/saas/tenant/complimentary-banner/", "active"],
  ["/api/saas/workspace-access/", "suspended"],
  ["/api/saas/workspaces/mine", "active"],
  ["/api/saas/workspaces/current/glance", "active"],
])("names the plan in the reader's language on %s", async (route, status) => {
  const { tenantId, request } = await createOwnedWorkspace();
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    planId: PLAN_ID,
    status,
    isComplimentary: true,
    paidUsagePeriods: [],
  });
  Object.assign(request.rawRequest.headers, { "x-content-language": "fr" });

  const answer = JSON.stringify(await callRoute("get", route, request));

  expect(answer).toContain("Entreprise");
  expect(answer).not.toContain("Business");
});
