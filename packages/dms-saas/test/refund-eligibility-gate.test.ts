import { randomUUID } from "node:crypto";
import type { RequestContext } from "@antelopejs/interface-api";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  registerSubscriptionAccessGate,
  WORKSPACE_ACCESS_BLOCKED_CODE,
} from "../src/auth/subscription-access-gate";
import {
  BILLING_SETTINGS_SINGLETON_ID,
  BillingSettingsModel,
  TenantSubscriptionModel,
} from "../src/db";
import "../src/routes/tenant/billing-self-refund";
import { cancelSubscriptionBilledOn } from "../src/stripe/webhook-shared";
import {
  addTenantMember,
  createUser,
  tenantRequest,
  useDmsAuth,
} from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { callRoute } from "./helpers/routes";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
useDmsAuth();
const stripe = useSuiteStripe();

const OWNER_REQUIRED = { status: 403, body: "error.tenant_owner_required" };

interface BlockedWorkspace {
  tenantId: string;
  owner: RequestContext;
  member: RequestContext;
}

let workspace: BlockedWorkspace;

beforeAll(() => {
  registerSubscriptionAccessGate();
});

beforeEach(async () => {
  const tenantId = randomUUID();
  const owner = await createUser();
  const member = await createUser();
  await addTenantMember(tenantId, owner, true);
  await addTenantMember(tenantId, member);
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    planId: "paid",
    status: "cancelled",
  });
  workspace = {
    tenantId,
    owner: await tenantRequest(owner, tenantId),
    member: await tenantRequest(member, tenantId),
  };
});

describe("money-back guarantee under the access gate", () => {
  it("reads the eligibility of a workspace its own refund blocked, not a 403 asking to pay an unpaid invoice", async () => {
    await expect(
      callRoute("GET", "/api/saas/billing/refund-eligibility", workspace.owner),
    ).resolves.toMatchObject({ eligible: false });
    await expect(
      callRoute(
        "GET",
        "/api/saas/billing/refund-eligibility",
        workspace.member,
      ),
    ).rejects.toMatchObject(OWNER_REQUIRED);
  });

  it("keeps the refund of a suspended workspace behind the access gate", async () => {
    await GetModel(TenantSubscriptionModel, workspace.tenantId).update(
      workspace.tenantId,
      { status: "suspended" },
    );
    await expect(
      callRoute("POST", "/api/saas/billing/refund-self", workspace.owner),
    ).rejects.toMatchObject({
      status: 403,
      body: WORKSPACE_ACCESS_BLOCKED_CODE,
    });
    await expect(
      callRoute("POST", "/api/saas/billing/refund-self", workspace.member),
    ).rejects.toMatchObject(OWNER_REQUIRED);
  });

  it("refunds on a retry after the cancellation landed and the credit note failed", async () => {
    const { tenantId, owner } = workspace;
    await GetModel(BillingSettingsModel).delete(BILLING_SETTINGS_SINGLETON_ID);
    await GetModel(BillingSettingsModel).insert({
      _id: BILLING_SETTINGS_SINGLETON_ID,
      moneyBackGuaranteeEnabled: true,
      moneyBackGuaranteeWindowDays: 30,
      moneyBackGuaranteeMode: "full",
    });
    const subscriptionId = `sub_${tenantId}`;
    await GetModel(TenantSubscriptionModel, tenantId).update(tenantId, {
      status: "active",
      stripeCustomerId: "cus_acme",
      stripeSubscriptionId: subscriptionId,
      refundRequestedAt: null,
    });
    vi.spyOn(stripe.write.invoices, "list").mockResolvedValue(
      fromPartial({
        data: [
          {
            id: "in_first",
            created: Math.floor(Date.now() / 1000) - 86_400,
            amount_paid: 2900,
            currency: "eur",
            total: 2900,
            starting_balance: 0,
            ending_balance: 0,
            lines: { data: [{ amount: 2900 }], has_more: false },
          },
        ],
        has_more: false,
      }),
    );
    const cancel = vi
      .spyOn(stripe.write.subscriptions, "cancel")
      .mockResolvedValue(fromPartial({}));
    vi.spyOn(stripe.write.creditNotes, "create")
      .mockRejectedValueOnce(new Error("Stripe connection error"))
      .mockResolvedValue(fromPartial({}));
    const refund = () =>
      callRoute("POST", "/api/saas/billing/refund-self", owner);

    await expect(refund()).rejects.toThrow("Stripe connection error");
    await cancelSubscriptionBilledOn(tenantId, subscriptionId);

    await expect(refund()).resolves.toEqual({ refunded: 2900 });
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
