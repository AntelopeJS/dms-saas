import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import type { PlanChangePolicy } from "@antelopejs/interface-dms-saas/plan-changes";
import { fromPartial } from "@total-typescript/shoehorn";
import type Stripe from "stripe";
import { beforeEach, type Mock, type MockInstance, vi } from "vitest";
import {
  type Plan,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../../src/db";
import { internal } from "../../src/implementations/dms-saas/plan-changes";
import { defined } from "./defined";
import { addTenantMember, createUser } from "./dms";
import { insertPlan } from "./plans";
import type { SuiteStripe } from "./stripe";
import { insertTenant } from "./workspaces";

/** A paid workspace seeded with a tracked Stripe subscription and target Free plan. */
interface PaidWorkspaceFixture {
  tenantId: string;
  owner: User;
  ownerId: string;
  model: TenantSubscriptionModel;
  read: () => Promise<TenantSubscription>;
  deadline: Date;
  targetPlan: Plan;
  retrieve: MockInstance<Stripe["subscriptions"]["retrieve"]>;
  update: MockInstance<Stripe["subscriptions"]["update"]>;
}

/**
 * Registers a mock `"cloud"` plan-change policy whose `validatePlanChange`
 * resets to `[]` before each test. Call at the top level of a test file.
 */
export function usePlanChangePolicy(): Mock<
  PlanChangePolicy["validatePlanChange"]
> {
  const validate = vi.fn<PlanChangePolicy["validatePlanChange"]>();
  beforeEach(() => {
    validate.mockReset();
    validate.mockResolvedValue([]);
    internal.RegisterPlanChangePolicy.register("cloud", {
      name: "cloud",
      validatePlanChange: validate,
    });
  });
  return validate;
}

/**
 * Seeds a paid workspace with an owner, a Stripe subscription whose
 * `cancel_at_period_end` state is tracked across `retrieve`/`update`, and a
 * target Free plan.
 */
export async function seedPaidWorkspace(
  stripe: SuiteStripe,
  options: { maxMembers?: number } = {},
): Promise<PaidWorkspaceFixture> {
  const tenantId = randomUUID();
  await insertTenant(tenantId);
  const owner = await createUser();
  await addTenantMember(tenantId, owner, true);
  const model = GetModel(TenantSubscriptionModel, tenantId);
  const deadline = new Date(Math.floor(Date.now() / 1000) * 1000 + 60_000);
  await model.insert({
    _id: tenantId,
    planId: "paid",
    stripeSubscriptionId: "stripe-sub",
    status: "active",
    currentPeriodEnd: deadline,
  });
  let cancelled = false;
  const retrieve = vi
    .spyOn(stripe.write.subscriptions, "retrieve")
    .mockImplementation(async () =>
      fromPartial({
        status: "active",
        cancel_at_period_end: cancelled,
        items: { data: [{ current_period_end: deadline.getTime() / 1000 }] },
      }),
    );
  const update = vi
    .spyOn(stripe.write.subscriptions, "update")
    .mockImplementation(async (_id, params) => {
      cancelled = params?.cancel_at_period_end === true;
      return fromPartial({});
    });
  const targetPlan = await insertPlan({
    _id: randomUUID(),
    name: "Free",
    price: 0,
    maxMembers: options.maxMembers ?? 1,
  });
  const read = async () => defined(await model.findOne());
  return {
    tenantId,
    owner,
    ownerId: owner._id,
    model,
    read,
    deadline,
    targetPlan,
    retrieve,
    update,
  };
}
