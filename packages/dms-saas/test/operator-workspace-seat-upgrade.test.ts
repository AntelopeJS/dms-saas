import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { fromPartial } from "@total-typescript/shoehorn";
import type Stripe from "stripe";
import { expect, it, vi } from "vitest";
import { TenantSubscriptionModel } from "../src/db";
import {
  applyImmediateChange,
  applyOwnerUpgrade,
} from "../src/routes/tenant/tenant-plan-ops";
import { createWorkspaceForOwner } from "../src/workspaces/operator-creation";
import { createUser } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { useBackOffice } from "./helpers/operator-workspaces";
import { insertPlan } from "./helpers/plans";
import { useSuiteStripe } from "./helpers/stripe";
import { seatMembers } from "./helpers/workspaces";

useMongoDatabase();
useBackOffice();
const stripe = useSuiteStripe();

const ADDED_MEMBERS = 4;

function paidPlan(billingMode: "flat" | "seat") {
  const _id = randomUUID();
  return insertPlan({
    _id,
    price: 20,
    billingMode,
    paymentProviderRefs: { stripePriceId: `price_${_id}` },
  });
}

/** A workspace an operator created for its owner to pay, once it is paid. */
async function paidOperatorWorkspace() {
  const plan = await paidPlan("flat");
  const owner = await createUser();
  const { tenantId } = await createWorkspaceForOwner(
    {
      name: "Acme",
      planId: plan._id,
      ownerEmail: owner.email,
      access: "owner_pays",
      freeUntil: null,
    },
    await createUser(),
  );
  await seatMembers(tenantId, ADDED_MEMBERS);
  const model = GetModel(TenantSubscriptionModel, tenantId);
  const created = await model.findOne();
  if (!created) throw new Error("Missing subscription");
  await model.update(created._id, {
    status: "active",
    stripeSubscriptionId: `sub_${tenantId}`,
  });
  return { tenantId, model, subscription: await model.findOne() };
}

it.each(["owner", "operator"] as const)(
  "bills the occupied seats when the %s moves a workspace an operator created to a per-seat plan",
  async (by) => {
    const { tenantId, model, subscription } = await paidOperatorWorkspace();
    if (!subscription) throw new Error("Missing subscription");
    const onStripe = fromPartial<Stripe.Response<Stripe.Subscription>>({
      items: { data: [{ id: "si_1", quantity: 1 }] },
    });
    vi.spyOn(stripe.write.subscriptions, "retrieve").mockResolvedValue(
      onStripe,
    );
    const update = vi
      .spyOn(stripe.write.subscriptions, "update")
      .mockResolvedValue(onStripe);
    const target = await paidPlan("seat");

    if (by === "owner")
      await applyOwnerUpgrade(tenantId, subscription, target, model, undefined);
    else await applyImmediateChange(tenantId, subscription, target, model);

    const [, change] = update.mock.calls[0] ?? [];
    expect(change?.items?.[0]).toMatchObject({
      price: target.paymentProviderRefs.stripePriceId,
      quantity: ADDED_MEMBERS + 1,
    });
  },
);
