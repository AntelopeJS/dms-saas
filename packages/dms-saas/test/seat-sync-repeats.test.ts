import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { TenantMemberModel } from "@antelopejs/interface-dms/db";
import { ExecuteHooks, Hook } from "@antelopejs/interface-dms/hooks";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Plan,
  PlanModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../src/db";
import { finalizeImmediateChange } from "../src/plan-changes/immediate";
import { registerSeatHooks } from "../src/plans";
import { defined } from "./helpers/defined";
import { addTenantMember, createUser } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
const stripe = useSuiteStripe();

interface SeatWorkspace {
  tenantId: string;
  subscription: TenantSubscription;
  plan: Plan;
}

/**
 * One subscription item under Stripe's idempotency contract: a repeated key
 * replays the first answer, and is refused with other parameters.
 */
function installSeatItem() {
  const answered = new Map<string, string>();
  const item = { quantity: 0 };
  vi.spyOn(stripe.write.subscriptions, "retrieve").mockResolvedValue(
    fromPartial({ items: { data: [{ id: "si_seats" }] } }),
  );
  vi.spyOn(stripe.write.subscriptions, "update").mockImplementation(
    async (_id, params, options) => {
      const key = options?.idempotencyKey ?? randomUUID();
      const sent = JSON.stringify(params);
      const first = answered.get(key);
      if (first !== undefined && first !== sent)
        throw new Error(`idempotency_error: ${key}`);
      if (first === undefined) {
        answered.set(key, sent);
        item.quantity = defined(params?.items?.[0]?.quantity);
      }
      return fromPartial({});
    },
  );
  return item;
}

async function createSeatWorkspace(): Promise<SeatWorkspace> {
  const tenantId = randomUUID();
  const planId = randomUUID();
  await addTenantMember(tenantId, await createUser(), true);
  await GetModel(PlanModel).insert({
    _id: planId,
    name: "Team",
    price: 10,
    currency: "eur",
    interval: "month",
    billingMode: "seat",
    maxMembers: -1,
    permissions: [],
    features: [],
    isActive: true,
    isDeleted: false,
  });
  const subscriptions = GetModel(TenantSubscriptionModel, tenantId);
  await subscriptions.insert({
    _id: tenantId,
    planId,
    status: "active",
    stripeSubscriptionId: "sub_seats",
  });
  return {
    tenantId,
    subscription: defined(await subscriptions.get(tenantId)),
    plan: defined(await GetModel(PlanModel).get(planId)),
  };
}

async function join(tenantId: string, user: User): Promise<void> {
  await addTenantMember(tenantId, user);
  await ExecuteHooks(Hook.MEMBER_ADDED, {
    tenantId,
    userId: user._id,
    isTenantOwner: false,
  });
}

/** As the DMS removes a member: the hook runs, then the row goes. */
async function leave(tenantId: string, user: User): Promise<void> {
  await ExecuteHooks(Hook.MEMBER_REMOVED, { tenantId, userIds: [user._id] });
  const members = GetModel(TenantMemberModel, tenantId);
  await members.delete(defined(await members.getByUser(user._id))._id);
}

let item: ReturnType<typeof installSeatItem>;
let workspace: SeatWorkspace;

beforeAll(registerSeatHooks);
beforeEach(async () => {
  item = installSeatItem();
  workspace = await createSeatWorkspace();
});

describe("a seat sync that repeats an earlier one", () => {
  it("bills a member who came back, and stops when they leave again", async () => {
    const { tenantId } = workspace;
    const member = await createUser();
    await join(tenantId, member);
    await leave(tenantId, member);

    await join(tenantId, member);
    expect(item.quantity).toBe(2);
    await leave(tenantId, member);
    expect(item.quantity).toBe(1);
  });

  it("finishes a second move to a plan after the workspace has grown", async () => {
    const { tenantId, subscription, plan } = workspace;
    await finalizeImmediateChange(tenantId, subscription, plan);
    await join(tenantId, await createUser());

    await finalizeImmediateChange(tenantId, subscription, plan);

    expect(item.quantity).toBe(2);
  });
});

describe("a cancelled per-seat workspace", () => {
  it("lets a member leave although Stripe refuses to change the ended subscription", async () => {
    const { tenantId } = workspace;
    const member = await createUser();
    await addTenantMember(tenantId, member);
    await GetModel(TenantSubscriptionModel, tenantId).update(tenantId, {
      status: "cancelled",
    });
    vi.spyOn(stripe.write.subscriptions, "update").mockRejectedValue(
      new Error(
        "A canceled subscription can only update its cancellation_details and metadata.",
      ),
    );

    await expect(leave(tenantId, member)).resolves.toBeUndefined();
  });
});
