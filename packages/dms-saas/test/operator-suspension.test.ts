import { randomUUID } from "node:crypto";
import type { RequestContext } from "@antelopejs/interface-api";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { TenantModel } from "@antelopejs/interface-dms/db";
import { fromPartial } from "@total-typescript/shoehorn";
import type Stripe from "stripe";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { registerAutomationNodes } from "../src/automation";
import {
  registerSubscriptionAccessGate,
  WORKSPACE_ACCESS_BLOCKED_CODE,
} from "../src/auth/subscription-access-gate";
import {
  InvoiceModel,
  PlanModel,
  TenantBillingInfoModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../src/db";
import { setWorkspaceSuspendedCommand } from "../src/operator-actions";
import { OperatorActionModel } from "../src/operator-actions/db/operator-action.model";
import type { OperatorAction } from "../src/operator-actions/db/operator-action.table";
import { SaasWorkspacesAdminController } from "../src/routes/platformOwner/workspaces-admin";
import "../src/routes/tenant/workspace-access";
import { SaasTenantPlanController } from "../src/routes/tenant/tenant-plan";
import { handleCheckoutSessionCompleted } from "../src/stripe/webhook-checkout";
import {
  handleSubscriptionDeleted,
  handleSubscriptionUpdated,
} from "../src/stripe/webhook-handlers";
import { handleInvoicePaid } from "../src/stripe/webhook-invoice-paid";
import { recordSuspensionOrigins } from "../src/workspaces/suspension-origin";
import {
  armTrigger,
  executionCtx,
  implementAutomationCatalog,
  registeredAction,
} from "./helpers/automation";
import { createUser, useDmsAuth } from "./helpers/dms";
import { useLifecycleConsumer } from "./helpers/lifecycle-consumer";
import { useMongoDatabase } from "./helpers/mongo";
import { implementNotificationCore } from "./helpers/notification-core";
import { insertPlan } from "./helpers/plans";
import { callRoute } from "./helpers/routes";
import { useSuiteStripe } from "./helpers/stripe";
import {
  allowCheckoutRedirects,
  createOwnedWorkspace,
} from "./helpers/workspaces";

useMongoDatabase();
useDmsAuth();
const stripe = useSuiteStripe();
const core = implementNotificationCore();
const consume = useLifecycleConsumer("operator-suspension.suite", [
  "suspended",
  "reactivation_requested",
]);
const automation = implementAutomationCatalog();
await registerAutomationNodes();

const PAID_PLAN = "hold-paid";
const FREE_PLAN = "hold-free";
const DAY = 86_400_000;
const OPERATOR = { id: "operator-1", email: "operator@example.test" };

interface Workspace {
  tenantId: string;
  owner: User;
  request: RequestContext;
  customerId: string;
  subscriptionId: string;
  subscriptions: TenantSubscriptionModel;
}

async function seed(
  patch: Partial<TenantSubscription> = {},
): Promise<Workspace> {
  const { tenantId, owner, request } = await createOwnedWorkspace();
  const customerId = `cus_${tenantId}`;
  const subscriptionId = `sub_${tenantId}`;
  const subscriptions = GetModel(TenantSubscriptionModel, tenantId);
  await subscriptions.insert({
    _id: tenantId,
    planId: PAID_PLAN,
    status: "active",
    isComplimentary: false,
    stripeCustomerId: customerId,
    stripeSubscriptionId: subscriptionId,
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
  return {
    tenantId,
    owner,
    request,
    customerId,
    subscriptionId,
    subscriptions,
  };
}

function setSuspended({ tenantId }: Workspace, suspended: boolean) {
  return setWorkspaceSuspendedCommand(
    { tenantId, operationId: randomUUID(), actor: OPERATOR },
    suspended,
  );
}

/** A workspace in `patch`'s state that an operator then suspended. */
async function suspendedByOperator(
  patch: Partial<TenantSubscription> = {},
): Promise<Workspace> {
  const workspace = await seed(patch);
  await setSuspended(workspace, true);
  core.sendToUsers.mockClear();
  return workspace;
}

/** Suspends a workspace as the unpaid-invoice rule does. */
async function suspendUnpaid({ tenantId, subscriptions }: Workspace) {
  await subscriptions.update(tenantId, {
    status: "past_due",
    pastDueSince: new Date(Date.now() - 20 * DAY),
  });
  await subscriptions.suspendPastDue(tenantId, new Date());
}

async function statusOf({ subscriptions }: Workspace) {
  return (await subscriptions.findOne())?.status;
}

function paymentOf(workspace: Workspace): Stripe.InvoicePaidEvent {
  return fromPartial<Stripe.InvoicePaidEvent>({
    id: `evt_${randomUUID()}`,
    type: "invoice.paid",
    data: {
      object: {
        id: `in_${workspace.tenantId}`,
        customer: workspace.customerId,
        status: "paid",
        amount_paid: 4900,
        amount_due: 4900,
        currency: "eur",
        lines: { object: "list", data: [], has_more: false, url: "" },
        status_transitions: { paid_at: 1_800_000_000 },
      },
    },
  });
}

function trialEnd(
  workspace: Workspace,
  status: Stripe.Subscription.Status,
): Stripe.CustomerSubscriptionUpdatedEvent {
  return fromPartial<Stripe.CustomerSubscriptionUpdatedEvent>({
    id: `evt_${randomUUID()}`,
    type: "customer.subscription.updated",
    data: {
      object: {
        id: workspace.subscriptionId,
        customer: workspace.customerId,
        status,
        items: { data: [] },
      },
      previous_attributes: { status: "trialing" },
    },
  });
}

async function endSubscription(workspace: Workspace): Promise<void> {
  await handleSubscriptionDeleted(
    fromPartial<Stripe.CustomerSubscriptionDeletedEvent>({
      id: `evt_${randomUUID()}`,
      type: "customer.subscription.deleted",
      data: {
        object: {
          id: workspace.subscriptionId,
          customer: workspace.customerId,
        },
      },
    }),
  );
}

function choosePlan(workspace: Workspace, planId: string) {
  const controller = new SaasTenantPlanController();
  controller.tenantModel = GetModel(TenantModel);
  controller.planModel = GetModel(PlanModel);
  return controller.changePlan(
    workspace.owner,
    {
      planId,
      successUrl: "https://example.test/success",
      cancelUrl: "https://example.test/cancel",
    },
    workspace.request,
  );
}

let updateSubscription: ReturnType<typeof stubStripe>["updateSubscription"];
let createSession: ReturnType<typeof stubStripe>["createSession"];

function stubStripe() {
  vi.spyOn(stripe.write.customers, "update").mockResolvedValue(fromPartial({}));
  return {
    updateSubscription: vi
      .spyOn(stripe.write.subscriptions, "update")
      .mockResolvedValue(fromPartial({})),
    createSession: vi
      .spyOn(stripe.write.checkout.sessions, "create")
      .mockResolvedValue(
        fromPartial({ id: "cs_1", url: "https://checkout.example.test" }),
      ),
  };
}

beforeAll(async () => {
  allowCheckoutRedirects();
  registerSubscriptionAccessGate();
  await insertPlan({
    _id: PAID_PLAN,
    price: 49,
    isPublic: true,
    paymentProviderRefs: { stripePriceId: "price_hold" },
  });
  await insertPlan({ _id: FREE_PLAN, isPublic: true });
});

beforeEach(() => {
  ({ updateSubscription, createSession } = stubStripe());
  consume.mockImplementation(async (message) => ({
    receiptId: message.operationId,
  }));
});

describe("a workspace an operator suspended, when an invoice is paid", () => {
  it("records the payment, stays closed and opens on the operator's reactivation", async () => {
    const workspace = await suspendedByOperator({ status: "past_due" });
    const payloads = await armTrigger(automation, "saas.invoice-paid");

    await handleInvoicePaid(paymentOf(workspace));

    expect(await statusOf(workspace)).toBe("suspended");
    expect(core.sendToUsers).not.toHaveBeenCalled();
    expect(payloads).toEqual([
      expect.objectContaining({ amountPaid: 4900, reactivated: false }),
    ]);
    expect(
      await GetModel(InvoiceModel, workspace.tenantId).findOneByStripeInvoice(
        `in_${workspace.tenantId}`,
      ),
    ).toMatchObject({ status: "paid", amountPaid: 4900 });

    await setSuspended(workspace, false);

    expect(await statusOf(workspace)).toBe("active");
  });

  it("stays closed when an automation suspended it", async () => {
    const workspace = await seed();
    const { tenantId } = workspace;
    await registeredAction(automation, "saas.suspend-workspace").execute(
      { tenantId },
      executionCtx(),
    );

    await handleInvoicePaid(paymentOf(workspace));

    expect(await statusOf(workspace)).toBe("suspended");
  });

  it("stays closed when an automation suspended it after the unpaid-invoice rule", async () => {
    const workspace = await seed();
    await suspendUnpaid(workspace);
    const output = await registeredAction(
      automation,
      "saas.suspend-workspace",
    ).execute({ tenantId: workspace.tenantId }, executionCtx());

    await handleInvoicePaid(paymentOf(workspace));

    expect(output).toMatchObject({ changed: true });
    expect(await statusOf(workspace)).toBe("suspended");
    await setSuspended(workspace, false);
    expect(await statusOf(workspace)).toBe("active");
  });

  it("opens a workspace the unpaid-invoice rule suspended, even after an earlier reactivation", async () => {
    const workspace = await suspendedByOperator();
    await setSuspended(workspace, false);
    await suspendUnpaid(workspace);
    expect(await statusOf(workspace)).toBe("suspended");

    await handleInvoicePaid(paymentOf(workspace));

    expect(await statusOf(workspace)).toBe("active");
  });
});

describe("a workspace an operator suspended during its trial", () => {
  it.each(["active", "past_due"] as const)(
    "stays suspended without a notice when the trial ends %s",
    async (stripeStatus) => {
      const workspace = await suspendedByOperator({ status: "trialing" });

      await handleSubscriptionUpdated(trialEnd(workspace, stripeStatus));

      expect(await statusOf(workspace)).toBe("suspended");
      expect(core.sendToUsers).not.toHaveBeenCalled();
    },
  );
});

describe("a workspace an operator suspended, once its subscription ended", () => {
  it.each([PAID_PLAN, FREE_PLAN])(
    "refuses its owner the plan %s",
    async (planId) => {
      const workspace = await suspendedByOperator();
      await endSubscription(workspace);
      expect(await statusOf(workspace)).toBe("cancelled");

      await expect(choosePlan(workspace, planId)).rejects.toMatchObject({
        status: 403,
        body: WORKSPACE_ACCESS_BLOCKED_CODE,
      });

      expect(await statusOf(workspace)).toBe("cancelled");
      expect(createSession).not.toHaveBeenCalled();
    },
  );

  it("lets its owner choose a plan again after the operator's reactivation", async () => {
    const workspace = await suspendedByOperator();
    await endSubscription(workspace);
    updateSubscription.mockClear();
    consume.mockClear();

    const result = await setSuspended(workspace, false);

    expect(result.subscriptionStatus).toBe("cancelled");
    expect(updateSubscription).not.toHaveBeenCalled();
    expect(consume).not.toHaveBeenCalled();
    await choosePlan(workspace, FREE_PLAN);
    expect(await statusOf(workspace)).toBe("active");
  });
});

describe("an expired gift an operator suspended", () => {
  it("opens no checkout", async () => {
    const workspace = await suspendedByOperator({
      isComplimentary: true,
      freeUntil: new Date(Date.now() - DAY),
      stripeSubscriptionId: null,
    });

    await expect(choosePlan(workspace, PAID_PLAN)).rejects.toMatchObject({
      status: 403,
      body: WORKSPACE_ACCESS_BLOCKED_CODE,
    });
    expect(createSession).not.toHaveBeenCalled();
  });

  it("keeps the subscription of a checkout paid meanwhile, closed and with collection paused", async () => {
    const workspace = await suspendedByOperator({
      isComplimentary: true,
      freeUntil: new Date(Date.now() - DAY),
      stripeSubscriptionId: null,
    });
    await workspace.subscriptions.update(workspace.tenantId, {
      stripeCheckoutSessionId: "cs_paid",
    });
    updateSubscription.mockClear();
    vi.spyOn(stripe.write.subscriptions, "retrieve").mockResolvedValue(
      fromPartial({
        id: "sub_paid",
        customer: workspace.customerId,
        status: "active",
        start_date: 1_900_000_000,
        items: { data: [] },
      }),
    );

    await handleCheckoutSessionCompleted(
      fromPartial<Stripe.CheckoutSessionCompletedEvent>({
        id: `evt_${randomUUID()}`,
        type: "checkout.session.completed",
        data: {
          object: {
            id: "cs_paid",
            mode: "subscription",
            subscription: "sub_paid",
            metadata: { tenantId: workspace.tenantId, planId: PAID_PLAN },
          },
        },
      }),
    );

    expect(await workspace.subscriptions.findOne()).toMatchObject({
      status: "suspended",
      stripeSubscriptionId: "sub_paid",
      completedCheckoutSessionId: "cs_paid",
      isComplimentary: false,
    });
    expect(
      updateSubscription.mock.calls.map(([id, patch]) => [id, patch]),
    ).toEqual([["sub_paid", { pause_collection: { behavior: "void" } }]]);

    await setSuspended(workspace, false);

    expect(await statusOf(workspace)).toBe("active");
    expect(updateSubscription).toHaveBeenLastCalledWith(
      "sub_paid",
      { pause_collection: null },
      expect.anything(),
    );
  });
});

describe("the restricted screen of a workspace an operator suspended", () => {
  it("offers its owner no invoice to pay and dates the suspension", async () => {
    const workspace = await suspendedByOperator({ status: "past_due" });
    await GetModel(InvoiceModel, workspace.tenantId).insert({
      _id: randomUUID(),
      documentType: "invoice",
      stripeInvoiceId: `in_${randomUUID()}`,
      status: "open",
      amount: 4900,
      currency: "eur",
      issuedAt: new Date(),
    });

    const access: unknown = await callRoute(
      "get",
      "/api/saas/workspace-access/",
      workspace.request,
    );

    expect(access).toMatchObject({
      blocked: true,
      reason: "suspended_by_operator",
      unpaidInvoice: null,
      timeline: [{ kind: "suspended_by_operator" }],
    });
  });
});

type Decision = Pick<OperatorAction, "action" | "status">;

/** A suspended row without the field, after the journaled `decisions`, oldest first. */
async function legacySuspension(decisions: Decision[]): Promise<Workspace> {
  const workspace = await seed({ status: "suspended" });
  for (const [index, decision] of decisions.entries())
    await GetModel(OperatorActionModel)
      .table.insert({
        _id: randomUUID(),
        tenantId: workspace.tenantId,
        actorId: OPERATOR.id,
        actorEmail: OPERATOR.email,
        details: {},
        attemptCount: 1,
        createdAt: new Date(Date.now() - (decisions.length - index) * DAY),
        ...decision,
      })
      .run();
  return workspace;
}

describe("a workspace suspended before its origin was recorded", () => {
  const suspended: Decision = {
    action: "workspace.suspend",
    status: "succeeded",
  };

  it.each<[string, Decision[]]>([
    ["suspended", [suspended]],
    [
      "suspended, whose reactivation failed",
      [suspended, { action: "workspace.unsuspend", status: "failed" }],
    ],
    [
      "suspended without a confirmed outcome",
      [{ action: "workspace.suspend", status: "reconciliation_required" }],
    ],
  ])("stays closed after a payment when an operator %s it", async (_, log) => {
    const workspace = await legacySuspension(log);

    await recordSuspensionOrigins();
    await handleInvoicePaid(paymentOf(workspace));

    expect(await statusOf(workspace)).toBe("suspended");
  });

  it.each<[string, Decision[]]>([
    ["no operator suspended it", []],
    [
      "the operator's attempt failed",
      [{ action: "workspace.suspend", status: "failed" }],
    ],
    [
      "an operator reactivated it since",
      [suspended, { action: "workspace.unsuspend", status: "succeeded" }],
    ],
    [
      "free access reopened it since",
      [
        suspended,
        { action: "workspace.complimentary_grant", status: "succeeded" },
      ],
    ],
  ])("opens on the payment when %s", async (_, log) => {
    const workspace = await legacySuspension(log);

    await recordSuspensionOrigins();
    await handleInvoicePaid(paymentOf(workspace));

    expect(await statusOf(workspace)).toBe("active");
  });
});

describe("an operator's grant of free access to a suspended workspace", () => {
  it("applies the plan and leaves the reactivation to the operator", async () => {
    const workspace = await suspendedByOperator({ stripeSubscriptionId: null });

    const controller = new SaasWorkspacesAdminController();
    controller.tenantModel = GetModel(TenantModel);
    controller.planModel = GetModel(PlanModel);

    await controller.grantFreeAccess(
      await createUser({ owner: true }),
      workspace.tenantId,
      { planId: FREE_PLAN },
    );

    expect(await workspace.subscriptions.findOne()).toMatchObject({
      status: "suspended",
      planId: FREE_PLAN,
      isComplimentary: true,
    });
  });
});
