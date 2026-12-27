import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeAll, expect, it, vi } from "vitest";
import { PlanModel, TenantSubscriptionModel } from "../src/db";
import { startPaidCheckout } from "../src/routes/tenant/tenant-plan-checkout";
import { addTenantMember, createUser } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { useSuiteStripe } from "./helpers/stripe";
import { allowCheckoutRedirects } from "./helpers/workspaces";

useMongoDatabase();
const stripe = useSuiteStripe();
beforeAll(allowCheckoutRedirects);

it("bills every occupied seat of a per-seat plan at checkout", async () => {
  vi.spyOn(stripe.write.customers, "create").mockResolvedValue(
    fromPartial({ id: "cus_seats" }),
  );
  const create = vi
    .spyOn(stripe.write.checkout.sessions, "create")
    .mockResolvedValue(
      fromPartial({ id: "cs_seats", url: "https://checkout.example.test/s" }),
    );
  const tenantId = randomUUID();
  const owner = await createUser();
  await addTenantMember(tenantId, owner, true);
  await addTenantMember(tenantId, await createUser());
  await addTenantMember(tenantId, await createUser());
  const model = GetModel(TenantSubscriptionModel, tenantId);
  await model.insert({
    _id: tenantId,
    planId: "free",
    status: "active",
    isComplimentary: false,
    paidUsagePeriods: [],
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    stripeCheckoutSessionId: null,
  });

  await startPaidCheckout(
    fromPartial({
      tenantId,
      tenantSubscriptionModel: model,
      subscription: await model.get(tenantId),
      user: owner,
      newPlan: PlanModel.fromPlainData({
        _id: "team",
        billingMode: "seat",
        trialDays: 0,
        paymentProviderRefs: { stripePriceId: "price_team" },
      }),
      body: {
        planId: "team",
        successUrl: "https://example.test/billing",
        cancelUrl: "https://example.test/billing",
      },
    }),
  );

  expect(create.mock.calls[0]?.[0]?.line_items).toEqual([
    { price: "price_team", quantity: 3 },
  ]);
});
