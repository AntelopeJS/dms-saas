import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { TenantModel } from "@antelopejs/interface-dms/db";
import * as permissions from "@antelopejs/interface-dms/permissions";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PlanModel,
  TenantBillingInfoModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../src/db";
import { manuallyUpgradeWorkspaceCommand } from "../src/operator-actions";
import { SaasTenantPlanController } from "../src/routes/tenant/tenant-plan";
import { SaasWorkspacesController } from "../src/routes/tenant/workspaces";
import { implementWithDms, useDmsAuth } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { useSuiteStripe } from "./helpers/stripe";
import {
  allowCheckoutRedirects,
  createOwnedWorkspace,
} from "./helpers/workspaces";

useMongoDatabase();
useDmsAuth();
const stripe = useSuiteStripe();

const PUBLIC_FREE = "public-free";
const PUBLIC_PAID = "public-paid";
const HIDDEN_FREE = "hidden-free";
const HIDDEN_PAID = "hidden-paid";
const CHECKOUT_URL = "https://checkout.example.test";
const NOT_OFFERED = { status: 400, body: "saas.errors.plan.invalid" };

beforeAll(async () => {
  allowCheckoutRedirects();
  implementWithDms(permissions, "implementations/dms/permissions.js");
  await insertPlan({ _id: PUBLIC_FREE });
  await insertPlan({
    _id: PUBLIC_PAID,
    price: 49,
    paymentProviderRefs: { stripePriceId: "price_public" },
  });
  await insertPlan({ _id: HIDDEN_FREE, isPublic: false });
  await insertPlan({
    _id: HIDDEN_PAID,
    price: 99,
    isPublic: false,
    paymentProviderRefs: { stripePriceId: "price_hidden" },
  });
});

function stubStripe() {
  vi.spyOn(stripe.write.customers, "update").mockResolvedValue(fromPartial({}));
  vi.spyOn(stripe.write.subscriptions, "retrieve").mockResolvedValue(
    fromPartial({ items: { data: [{ id: "si_current" }] } }),
  );
  return {
    createSession: vi
      .spyOn(stripe.write.checkout.sessions, "create")
      .mockResolvedValue(fromPartial({ id: "cs_1", url: CHECKOUT_URL })),
    updateSubscription: vi
      .spyOn(stripe.write.subscriptions, "update")
      .mockResolvedValue(
        fromPartial({
          items: { data: [{ current_period_end: 1_790_000_000 }] },
        }),
      ),
  };
}

let calls: ReturnType<typeof stubStripe>;

beforeEach(() => {
  calls = stubStripe();
});

async function workspaceOn(
  planId: string,
  patch: Partial<TenantSubscription> = {},
) {
  const { tenantId, owner, request } = await createOwnedWorkspace();
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    planId,
    status: "active",
    isComplimentary: false,
    stripeCustomerId: `cus_${tenantId}`,
    stripeSubscriptionId: null,
    paidUsagePeriods: [],
    ...patch,
  });
  await GetModel(TenantBillingInfoModel, tenantId).insert({
    _id: tenantId,
    customerType: "individual",
    billingEmail: "billing@example.test",
    address: {
      line1: "1 rue de la Paix",
      line2: null,
      postalCode: "75002",
      city: "Paris",
      state: null,
      country: "FR",
    },
    updatedAt: new Date(),
  });
  const controller = new SaasTenantPlanController();
  controller.tenantModel = GetModel(TenantModel);
  controller.planModel = GetModel(PlanModel);
  return {
    tenantId,
    planOf: async () =>
      (await GetModel(TenantSubscriptionModel, tenantId).findOne())?.planId,
    preview: (target: string) =>
      controller.previewChange(owner, target, undefined, request),
    change: (target: string) =>
      controller.changePlan(
        owner,
        {
          planId: target,
          successUrl: "https://example.test/success",
          cancelUrl: "https://example.test/cancel",
        },
        request,
      ),
    createAnother: (target: string) =>
      new SaasWorkspacesController().createMine(owner, request, {
        workspaceName: "Side project",
        planId: target,
        hasAcceptedLegal: true,
      }),
  };
}

describe("a hidden plan named by a workspace owner", () => {
  it.each([HIDDEN_FREE, HIDDEN_PAID])(
    "is refused as a plan change to %s",
    async (target) => {
      const workspace = await workspaceOn(PUBLIC_FREE);

      await expect(workspace.preview(target)).rejects.toMatchObject(
        NOT_OFFERED,
      );
      await expect(workspace.change(target)).rejects.toMatchObject(NOT_OFFERED);

      expect(await workspace.planOf()).toBe(PUBLIC_FREE);
      expect(calls.createSession).not.toHaveBeenCalled();
    },
  );

  it("is refused for a new workspace", async () => {
    const workspace = await workspaceOn(PUBLIC_FREE);

    await expect(workspace.createAnother(HIDDEN_FREE)).rejects.toMatchObject({
      status: 404,
      body: "saas.errors.plan.not_available",
    });
    await expect(workspace.createAnother(PUBLIC_FREE)).resolves.toBeTruthy();
  });

  it("is payable again when it is the plan the workspace was cancelled on", async () => {
    const workspace = await workspaceOn(HIDDEN_PAID, { status: "cancelled" });

    await expect(workspace.change(HIDDEN_PAID)).resolves.toMatchObject({
      checkoutUrl: CHECKOUT_URL,
    });
  });

  it("is left for a public plan", async () => {
    const workspace = await workspaceOn(HIDDEN_FREE);

    await expect(workspace.change(PUBLIC_PAID)).resolves.toMatchObject({
      checkoutUrl: CHECKOUT_URL,
    });
  });
});

describe("a hidden plan an operator chooses", () => {
  it("is applied by an immediate upgrade", async () => {
    const workspace = await workspaceOn(PUBLIC_PAID, {
      stripeSubscriptionId: "sub_paid",
    });

    await manuallyUpgradeWorkspaceCommand({
      tenantId: workspace.tenantId,
      operationId: randomUUID(),
      actor: { id: "operator-1", email: "operator@example.test" },
      targetPlanId: HIDDEN_PAID,
    });

    expect(await workspace.planOf()).toBe(HIDDEN_PAID);
    expect(calls.updateSubscription).toHaveBeenCalledOnce();
  });
});
