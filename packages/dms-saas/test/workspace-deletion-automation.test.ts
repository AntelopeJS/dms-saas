import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { fromPartial } from "@total-typescript/shoehorn";
import type Stripe from "stripe";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { registerAutomationNodes } from "../src/automation";
import * as billingState from "../src/billing-state";
import { type TenantSubscription, TenantSubscriptionModel } from "../src/db";
import {
  handleSubscriptionDeleted,
  handleSubscriptionUpdated,
} from "../src/stripe/webhook-handlers";
import { requestWorkspaceDeletion } from "../src/workspaces/deletion";
import { armTrigger, implementAutomationCatalog } from "./helpers/automation";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { useSuiteStripe } from "./helpers/stripe";
import { z } from "zod";

useMongoDatabase();

const deletionTimes = z.object({ at: z.string(), deletesAfter: z.string() });

const WORKSPACE_DELETION_DELIVERY: unknown =
  expect.stringMatching(/^workspace-deletion:/);
const stripe = useSuiteStripe();
const automation = implementAutomationCatalog();
await registerAutomationNodes();

afterEach(() => {
  vi.restoreAllMocks();
});

interface DeletableWorkspace {
  tenantId: string;
  customerId: string;
}

async function seedWorkspace(
  stripeSubscriptionId: string | null,
  patch: Partial<TenantSubscription> = {},
): Promise<DeletableWorkspace> {
  const tenantId = randomUUID();
  const customerId = `cus_${randomUUID()}`;
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    planId: "paid",
    status: "active",
    stripeCustomerId: customerId,
    stripeSubscriptionId,
    ...patch,
  });
  return { tenantId, customerId };
}

function stripeDeletion(
  workspace: DeletableWorkspace,
  subscriptionId: string,
): Stripe.CustomerSubscriptionDeletedEvent {
  return fromPartial<Stripe.CustomerSubscriptionDeletedEvent>({
    id: `evt_${randomUUID()}`,
    type: "customer.subscription.deleted",
    data: { object: { id: subscriptionId, customer: workspace.customerId } },
  });
}

describe("saas.subscription-cancelled from a workspace deletion", () => {
  it("fires once for a workspace without a Stripe subscription", async () => {
    const workspace = await seedWorkspace(null);
    const payloads = await armTrigger(
      automation,
      "saas.subscription-cancelled",
    );

    await requestWorkspaceDeletion(workspace.tenantId, "owner");

    expect(payloads).toEqual([
      expect.objectContaining({
        tenantId: workspace.tenantId,
        source: "workspace_deletion",
        stripeSubscriptionId: null,
        deliveryId: WORKSPACE_DELETION_DELIVERY,
      }),
    ]);
  });

  it("fires once for a paid workspace, and not again from the Stripe webhook", async () => {
    const workspace = await seedWorkspace("sub_paid");
    vi.spyOn(stripe.write.subscriptions, "cancel").mockResolvedValue(
      fromPartial({ id: "sub_paid", status: "canceled" }),
    );
    const payloads = await armTrigger(
      automation,
      "saas.subscription-cancelled",
    );

    await requestWorkspaceDeletion(workspace.tenantId, "owner");
    await handleSubscriptionDeleted(stripeDeletion(workspace, "sub_paid"));

    expect(payloads).toEqual([
      expect.objectContaining({
        source: "workspace_deletion",
        stripeSubscriptionId: "sub_paid",
      }),
    ]);
  });

  it("does not fire when Stripe refuses the cancellation", async () => {
    const workspace = await seedWorkspace("sub_refused");
    vi.spyOn(stripe.write.subscriptions, "cancel").mockRejectedValue(
      new Error("stripe unavailable"),
    );
    const payloads = await armTrigger(
      automation,
      "saas.subscription-cancelled",
    );

    await expect(
      requestWorkspaceDeletion(workspace.tenantId, "owner"),
    ).rejects.toThrow("stripe unavailable");

    expect(payloads).toEqual([]);
  });

  it("names Stripe as the source of a cancellation Stripe made", async () => {
    const workspace = await seedWorkspace("sub_stripe");
    const payloads = await armTrigger(
      automation,
      "saas.subscription-cancelled",
    );
    const event = stripeDeletion(workspace, "sub_stripe");

    await handleSubscriptionDeleted(event);

    expect(payloads).toEqual([
      expect.objectContaining({
        tenantId: workspace.tenantId,
        source: "stripe",
        stripeSubscriptionId: "sub_stripe",
        deliveryId: event.id,
      }),
    ]);
  });
});

describe("saas.workspace-deletion-requested", () => {
  const DAY_MS = 86_400_000;

  it("fires once for a free workspace with who deleted it and when its data goes", async () => {
    const workspace = await seedWorkspace(null);
    const payloads = await armTrigger(
      automation,
      "saas.workspace-deletion-requested",
    );

    await requestWorkspaceDeletion(workspace.tenantId, "owner-1");

    expect(payloads).toEqual([
      expect.objectContaining({
        tenantId: workspace.tenantId,
        requestedBy: "owner-1",
        planId: "paid",
        hadStripeSubscription: false,
        retentionDays: 30,
      }),
    ]);
    const [payload] = payloads;
    const { at, deletesAfter } = deletionTimes.parse(payload);
    expect(Date.parse(deletesAfter) - Date.parse(at)).toBe(30 * DAY_MS);
  });

  it("fires once for a paid workspace", async () => {
    const workspace = await seedWorkspace("sub_deleted_paid");
    vi.spyOn(stripe.write.subscriptions, "cancel").mockResolvedValue(
      fromPartial({ id: "sub_deleted_paid", status: "canceled" }),
    );
    const payloads = await armTrigger(
      automation,
      "saas.workspace-deletion-requested",
    );

    await requestWorkspaceDeletion(workspace.tenantId, "owner-2");
    await expect(
      requestWorkspaceDeletion(workspace.tenantId, "owner-2"),
    ).rejects.toBeDefined();

    expect(payloads).toEqual([
      expect.objectContaining({ hadStripeSubscription: true }),
    ]);
  });

  it("does not fire when Stripe refuses the cancellation", async () => {
    const workspace = await seedWorkspace("sub_refused_again");
    vi.spyOn(stripe.write.subscriptions, "cancel").mockRejectedValue(
      new Error("stripe unavailable"),
    );
    const payloads = await armTrigger(
      automation,
      "saas.workspace-deletion-requested",
    );

    await expect(
      requestWorkspaceDeletion(workspace.tenantId, "owner"),
    ).rejects.toThrow("stripe unavailable");

    expect(payloads).toEqual([]);
  });

  it("still fires when a step after the cancellation fails", async () => {
    const workspace = await seedWorkspace(null);
    vi.spyOn(billingState, "recomputeTenantBillingState").mockRejectedValue(
      new Error("directory unavailable"),
    );
    const payloads = await armTrigger(
      automation,
      "saas.workspace-deletion-requested",
    );

    await requestWorkspaceDeletion(workspace.tenantId, "owner");

    expect(payloads).toHaveLength(1);
  });
});

describe("a workspace deleted while a downgrade is scheduled", () => {
  const PENDING_FREE = {
    pendingPlanId: "scheduled-free",
    pendingPlanChangeAt: new Date(Date.now() + 86_400_000),
  } satisfies Partial<TenantSubscription>;
  const DELETED = {
    status: "cancelled",
    deletionRequestedAt: new Date(),
    deletionRequestedBy: "owner",
  } satisfies Partial<TenantSubscription>;

  function rowOf({ tenantId }: DeletableWorkspace) {
    return GetModel(TenantSubscriptionModel, tenantId).findOne();
  }

  beforeAll(async () => {
    await insertPlan({ _id: "scheduled-free" });
    await insertPlan({
      _id: "scheduled-paid",
      price: 9,
      paymentProviderRefs: { stripePriceId: "price_scheduled" },
    });
  });

  it("stays deleted once Stripe reports its subscription ended", async () => {
    const workspace = await seedWorkspace("sub_scheduled", PENDING_FREE);
    vi.spyOn(stripe.write.subscriptions, "cancel").mockResolvedValue(
      fromPartial({ id: "sub_scheduled", status: "canceled" }),
    );

    await requestWorkspaceDeletion(workspace.tenantId, "owner");
    expect(await rowOf(workspace)).toMatchObject({
      status: "cancelled",
      pendingPlanId: null,
      pendingPlanChangeAt: null,
    });
    await handleSubscriptionDeleted(stripeDeletion(workspace, "sub_scheduled"));

    expect(await rowOf(workspace)).toMatchObject({
      status: "cancelled",
      planId: "paid",
      deletionRequestedBy: "owner",
    });
  });

  it("stays deleted when an earlier version left the free plan scheduled", async () => {
    const workspace = await seedWorkspace("sub_left", {
      ...PENDING_FREE,
      ...DELETED,
    });

    await handleSubscriptionDeleted(stripeDeletion(workspace, "sub_left"));

    expect(await rowOf(workspace)).toMatchObject({
      status: "cancelled",
      planId: "paid",
    });
  });

  it("keeps its plan when a late event reports the scheduled paid price", async () => {
    const workspace = await seedWorkspace("sub_priced", {
      ...PENDING_FREE,
      ...DELETED,
      pendingPlanId: "scheduled-paid",
    });
    vi.spyOn(stripe.write.subscriptions, "retrieve").mockResolvedValue(
      fromPartial({
        id: "sub_priced",
        status: "canceled",
        schedule: null,
        items: { data: [{ price: { id: "price_ended" } }] },
      }),
    );

    await handleSubscriptionUpdated(
      fromPartial<Stripe.CustomerSubscriptionUpdatedEvent>({
        id: `evt_${randomUUID()}`,
        type: "customer.subscription.updated",
        data: {
          object: {
            id: "sub_priced",
            customer: workspace.customerId,
            status: "active",
            schedule: "sub_sched",
            items: { data: [{ price: { id: "price_scheduled" } }] },
          },
        },
      }),
    );

    expect((await rowOf(workspace))?.planId).toBe("paid");
  });

  it.each<[string, Partial<TenantSubscription>]>([
    ["nobody deleted it", {}],
    ["it was reopened since", { ...DELETED, status: "active" }],
  ])("lands on the scheduled free plan when %s", async (_, patch) => {
    const workspace = await seedWorkspace("sub_kept", {
      ...PENDING_FREE,
      ...patch,
    });

    await handleSubscriptionDeleted(stripeDeletion(workspace, "sub_kept"));

    expect(await rowOf(workspace)).toMatchObject({
      status: "active",
      planId: "scheduled-free",
      pendingPlanId: null,
    });
  });
});
