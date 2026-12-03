import { GetModel } from "@antelopejs/interface-database-decorators";
import { TenantModel } from "@antelopejs/interface-dms/db";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PlanModel,
  TenantBillingInfoModel,
  TenantSubscriptionModel,
} from "../src/db";
import { SaasTenantPlanController } from "../src/routes/tenant/tenant-plan";
import { useDmsAuth } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { createOwnedWorkspace } from "./helpers/workspaces";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
useDmsAuth();
const stripe = useSuiteStripe();

const NOW = new Date();

beforeAll(async () => {
  await insertPlan({ _id: "free-plan" });
  await insertPlan({
    _id: "paid-plan",
    price: 19,
    paymentProviderRefs: { stripePriceId: "price_current" },
  });
  await insertPlan({
    _id: "target-plan",
    price: 49,
    paymentProviderRefs: { stripePriceId: "price_target" },
  });
});

let updateSubscription: ReturnType<typeof stubStripe>;

function stubStripe() {
  vi.spyOn(stripe.write.customers, "update").mockResolvedValue(fromPartial({}));
  return vi.spyOn(stripe.write.subscriptions, "update");
}

beforeEach(() => {
  updateSubscription = stubStripe();
});

async function changeWithPendingDowngrade() {
  const { tenantId, owner, request } = await createOwnedWorkspace();
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    paidUsagePeriods: [],
    planId: "paid-plan",
    isComplimentary: false,
    status: "active",
    freeUntil: null,
    stripeCustomerId: "customer",
    stripeSubscriptionId: "subscription",
    guardedPlanChange: {
      operationId: "downgrade",
      policyName: "inventory",
      targetPlanId: "free-plan",
      stripeSubscriptionId: "subscription",
      requestedAt: NOW,
      effectiveAt: new Date(NOW.getTime() + 86_400_000),
      barrierId: "barrier",
      phase: "scheduled",
      incompatibilities: [],
    },
  });
  await GetModel(TenantBillingInfoModel, tenantId).insert({
    _id: tenantId,
    customerType: "individual",
    updatedAt: NOW,
  });
  const controller = new SaasTenantPlanController();
  controller.tenantModel = GetModel(TenantModel);
  controller.planModel = GetModel(PlanModel);
  return controller.changePlan(
    owner,
    {
      planId: "target-plan",
      successUrl: "https://example.test/success",
      cancelUrl: "https://example.test/cancel",
    },
    request,
  );
}

describe("choosing another plan while a downgrade is pending", () => {
  it("refuses with the translation key of the pending downgrade", async () => {
    await expect(changeWithPendingDowngrade()).rejects.toMatchObject({
      status: 409,
      body: "saas.errors.plan.pending_downgrade",
    });
    expect(updateSubscription).not.toHaveBeenCalled();
  });
});
