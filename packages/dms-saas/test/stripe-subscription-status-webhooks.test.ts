import { randomUUID } from "node:crypto";
import { ImplementInterface } from "@antelopejs/interface-core";
import { GetModel } from "@antelopejs/interface-database-decorators";
import * as notifications from "@antelopejs/interface-dms/notifications";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import type Stripe from "stripe";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  BILLING_SETTINGS_SINGLETON_ID,
  BillingSettingsModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../src/db";
import { registerAutomationNodes } from "../src/automation";
import { defaultBillingRules } from "../src/operator-billing/billing-settings-store";
import { dispatchStripeWebhookEvent } from "../src/stripe/webhook-dispatch";
import {
  handleInvoicePaymentFailed,
  handleSubscriptionDeleted,
  handleTrialWillEnd,
} from "../src/stripe/webhook-handlers";
import { armTrigger, implementAutomationCatalog } from "./helpers/automation";
import { addTenantMember, createUser } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
const stripe = useSuiteStripe();
const automation = implementAutomationCatalog();
await registerAutomationNodes();

const sendToUser = vi.fn<typeof notifications.internal.SendToUser>();
const sendToUsers = vi.fn<typeof notifications.internal.SendToUsers>();
const DELETED_SUBSCRIPTION_ID = "sub_deleted";

ImplementInterface(notifications, {
  internal: {
    SupportsIdempotency: async () => false,
    RegisterNotificationCategory: {
      register: () => undefined,
      unregister: () => undefined,
    },
    RegisterNotificationSubject: {
      register: () => undefined,
      unregister: () => undefined,
    },
    RegisterNotificationEmailChannel: {
      register: () => undefined,
      unregister: () => undefined,
    },
    SendToUser: sendToUser,
    SendToUsers: sendToUsers,
    SendToRoles: vi.fn(),
    SendToAll: vi.fn(),
  },
});

interface Workspace {
  tenantId: string;
  customerId: string;
  invoiceId: string;
  ownerId: string;
}

let workspace: Workspace;

/**
 * A workspace with an owner and a plain member, billed to a fresh Stripe
 * customer with the subscription row `row` overrides.
 */
async function seedWorkspace(
  row: Partial<TenantSubscription> = {},
): Promise<Workspace> {
  const tenantId = randomUUID();
  const customerId = `cus_${randomUUID()}`;
  const owner = await createUser();
  await addTenantMember(tenantId, owner, true);
  await addTenantMember(tenantId, await createUser());
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    planId: "paid",
    status: "active",
    stripeCustomerId: customerId,
    ...row,
  });
  return {
    tenantId,
    customerId,
    invoiceId: `in_${randomUUID()}`,
    ownerId: owner._id,
  };
}

async function statusOf(tenantId: string) {
  return (await GetModel(TenantSubscriptionModel, tenantId).findOne())?.status;
}

/** The ids of the users the workspace was notified through. */
function notifiedUserIds(): string[] {
  return [
    ...sendToUser.mock.calls.map(([userId]) => userId),
    ...sendToUsers.mock.calls.flatMap(([userIds]) => userIds),
  ];
}

beforeEach(async () => {
  sendToUser.mockReset();
  sendToUsers.mockReset();
  await GetModel(BillingSettingsModel).delete(BILLING_SETTINGS_SINGLETON_ID);
});

describe("customer.subscription.deleted", () => {
  function deletion(): Stripe.CustomerSubscriptionDeletedEvent {
    return fromPartial<Stripe.CustomerSubscriptionDeletedEvent>({
      type: "customer.subscription.deleted",
      data: {
        object: {
          id: DELETED_SUBSCRIPTION_ID,
          customer: workspace.customerId,
        },
      },
    });
  }

  it("cancels the workspace that was billed on the subscription", async () => {
    workspace = await seedWorkspace({
      stripeSubscriptionId: DELETED_SUBSCRIPTION_ID,
    });

    await handleSubscriptionDeleted(deletion());

    expect(await statusOf(workspace.tenantId)).toBe("cancelled");
    expect(notifiedUserIds()).toEqual([workspace.ownerId]);
  });

  it("leaves a workspace already moved off the subscription as it is", async () => {
    workspace = await seedWorkspace({
      status: "active",
      isComplimentary: true,
      stripeSubscriptionId: null,
    });

    await handleSubscriptionDeleted(deletion());

    expect(await statusOf(workspace.tenantId)).toBe("active");
    expect(notifiedUserIds()).toEqual([]);
  });

  it("leaves a workspace made complimentary between its check and its write as it is", async () => {
    workspace = await seedWorkspace({
      stripeSubscriptionId: DELETED_SUBSCRIPTION_ID,
    });
    grantComplimentaryBeforeTheNextWrite(workspace.tenantId);

    await handleSubscriptionDeleted(deletion());

    expect(
      await GetModel(TenantSubscriptionModel, workspace.tenantId).findOne(),
    ).toMatchObject({
      status: "active",
      isComplimentary: true,
      stripeSubscriptionId: null,
    });
    expect(notifiedUserIds()).toEqual([]);
  });
});

/**
 * Moves the workspace to complimentary access, as the operator's grant does,
 * just before the next subscription write reaches the database.
 */
function grantComplimentaryBeforeTheNextWrite(tenantId: string): void {
  const spy = vi
    .spyOn(TenantSubscriptionModel.prototype, "mutateRevision")
    .mockImplementation(async function (
      this: TenantSubscriptionModel,
      current,
      patch,
    ) {
      spy.mockRestore();
      await GetModel(TenantSubscriptionModel, tenantId).update(tenantId, {
        isComplimentary: true,
        stripeSubscriptionId: null,
        updatedAt: new Date(),
      });
      return this.mutateRevision(current, patch);
    });
  onTestFinished(() => spy.mockRestore());
}

const SUBSCRIPTION_START = 1_800_000_000;
const DAY = 86_400;
const PERIOD_END = SUBSCRIPTION_START + 30 * DAY;

/** The subscription ends `days` into its 30-day period. */
function deletionAfter(days: number): Stripe.CustomerSubscriptionDeletedEvent {
  return fromPartial<Stripe.CustomerSubscriptionDeletedEvent>({
    type: "customer.subscription.deleted",
    data: {
      object: {
        id: DELETED_SUBSCRIPTION_ID,
        customer: workspace.customerId,
        start_date: SUBSCRIPTION_START,
        ended_at: SUBSCRIPTION_START + days * DAY,
        items: {
          data: [
            {
              current_period_start: SUBSCRIPTION_START,
              current_period_end: PERIOD_END,
            },
          ],
        },
      },
    },
  });
}

/** A line of `amount` for the days `from` to `to` of the period. */
function line(amount: number, from: number, to: number) {
  return {
    amount,
    period: {
      start: SUBSCRIPTION_START + from * DAY,
      end: SUBSCRIPTION_START + to * DAY,
    },
  };
}

/** A paid invoice of `lines`; one that credits more than it bills takes no money. */
function paidInvoice(id: string, lines: ReturnType<typeof line>[]) {
  const total = lines.reduce((sum, { amount }) => sum + amount, 0);
  return {
    id,
    total,
    amount_paid: Math.max(0, total),
    post_payment_credit_notes_amount: 0,
    lines: { data: lines, has_more: false },
  };
}

/** Stripe holding `invoices`, newest first, and the credit notes it is asked for. */
function holdInvoices(
  invoices: ReturnType<typeof paidInvoice>[] = [
    paidInvoice("in_paid", [line(3000, 0, 30)]),
  ],
) {
  const notes: Stripe.CreditNoteCreateParams[] = [];
  vi.spyOn(stripe.write.invoices, "list").mockReturnValue(
    fromAny({
      data: invoices,
      async *[Symbol.asyncIterator]() {
        yield* invoices;
      },
    }),
  );
  vi.spyOn(stripe.write.creditNotes, "list").mockImplementation((params) =>
    fromAny(
      Promise.resolve({
        data: notes.filter(({ invoice }) => invoice === params?.invoice),
      }),
    ),
  );
  const create = vi
    .spyOn(stripe.write.creditNotes, "create")
    .mockImplementation(async (params) => {
      notes.push(params);
      return fromPartial({});
    });
  const refunds = () =>
    notes.map(({ invoice, refund_amount }) => [invoice, refund_amount]);
  return { create, refunds };
}

async function refundUnusedTimeOnCancellation() {
  await GetModel(BillingSettingsModel).insert({
    ...defaultBillingRules(),
    _id: BILLING_SETTINGS_SINGLETON_ID,
    autoProrataOnCancelEnabled: true,
  });
}

/** A 30.00 plan, upgraded to 60.00 after 10 days. */
const upgradedCycle = () => [
  paidInvoice("in_upgrade", [line(-2000, 10, 30), line(4000, 10, 30)]),
  paidInvoice("in_cycle", [line(3000, 0, 30)]),
  paidInvoice("in_previous", [line(3000, -30, 0)]),
];

describe("automatic prorated refund on cancellation", () => {
  beforeEach(refundUnusedTimeOnCancellation);

  it("is skipped for the subscription the money-back refund already settled", async () => {
    const { create } = holdInvoices();
    workspace = await seedWorkspace({
      stripeSubscriptionId: DELETED_SUBSCRIPTION_ID,
      refundRequestedAt: new Date((SUBSCRIPTION_START + 3600) * 1000),
    });

    await handleSubscriptionDeleted(deletionAfter(1));

    expect(create).not.toHaveBeenCalled();
  });

  it("refunds nothing of a cycle the customer never paid", async () => {
    const { create } = holdInvoices([
      paidInvoice("in_previous", [line(3000, -30, 0)]),
    ]);
    workspace = await seedWorkspace({
      stripeSubscriptionId: DELETED_SUBSCRIPTION_ID,
    });

    await handleSubscriptionDeleted(deletionAfter(1));

    expect(create).not.toHaveBeenCalled();
  });

  it("still applies to a subscription started after an earlier refund", async () => {
    const { create } = holdInvoices();
    workspace = await seedWorkspace({
      stripeSubscriptionId: DELETED_SUBSCRIPTION_ID,
      refundRequestedAt: new Date((SUBSCRIPTION_START - 86_400) * 1000),
    });

    await handleSubscriptionDeleted(deletionAfter(1));

    expect(create).toHaveBeenCalledOnce();
  });
});

describe("automatic prorated refund over several invoices", () => {
  beforeEach(async () => {
    await refundUnusedTimeOnCancellation();
    workspace = await seedWorkspace({
      stripeSubscriptionId: DELETED_SUBSCRIPTION_ID,
    });
  });

  it("refunds the unused time of every invoice that billed it", async () => {
    const { refunds } = holdInvoices(upgradedCycle());

    await handleSubscriptionDeleted(deletionAfter(20));

    expect(refunds()).toEqual([
      ["in_upgrade", 1000],
      ["in_cycle", 1000],
    ]);
  });

  it("refunds the invoices left when a delivery failed halfway, and none twice", async () => {
    const { create, refunds } = holdInvoices(upgradedCycle());
    const refund = create.getMockImplementation();
    create.mockImplementation((params, options) =>
      params?.invoice === "in_cycle"
        ? Promise.reject(new Error("Stripe is unreachable"))
        : fromAny(refund?.(params, options)),
    );
    await expect(handleSubscriptionDeleted(deletionAfter(20))).rejects.toThrow(
      "Stripe is unreachable",
    );

    create.mockImplementation((params, options) =>
      fromAny(refund?.(params, options)),
    );
    await handleSubscriptionDeleted(deletionAfter(20));
    await handleSubscriptionDeleted(deletionAfter(20));

    expect(refunds()).toEqual([
      ["in_upgrade", 1000],
      ["in_cycle", 1000],
    ]);
  });

  it("holds back what the customer's balance was credited for that time", async () => {
    const { refunds } = holdInvoices([
      paidInvoice("in_fewer_seats", [line(-600, 10, 30)]),
      paidInvoice("in_cycle", [line(3000, 0, 30)]),
    ]);

    await handleSubscriptionDeleted(deletionAfter(20));

    expect(refunds()).toEqual([["in_cycle", 700]]);
  });

  it("refunds no more than an earlier credit note left on the invoice", async () => {
    const { refunds } = holdInvoices([
      {
        ...paidInvoice("in_cycle", [line(3000, 0, 30)]),
        post_payment_credit_notes_amount: 2500,
      },
    ]);

    await handleSubscriptionDeleted(deletionAfter(20));

    expect(refunds()).toEqual([["in_cycle", 500]]);
  });
});

describe("invoice.payment_failed", () => {
  function failure(
    billingReason = "subscription_cycle",
  ): Stripe.InvoicePaymentFailedEvent {
    return fromPartial<Stripe.InvoicePaymentFailedEvent>({
      type: "invoice.payment_failed",
      data: {
        object: {
          id: workspace.invoiceId,
          customer: workspace.customerId,
          amount_due: 2900,
          currency: "eur",
          billing_reason: billingReason,
          lines: { object: "list", data: [], has_more: false, url: "" },
          status_transitions: {},
          parent: { subscription_details: { subscription: "sub_live" } },
        },
      },
    });
  }

  function stubSubscription(subscription: Partial<Stripe.Subscription>) {
    return vi
      .spyOn(stripe.write.subscriptions, "retrieve")
      .mockResolvedValue(fromPartial(subscription));
  }

  it("leaves the workspace active while an upgrade awaits 3D Secure", async () => {
    workspace = await seedWorkspace({ status: "active" });
    const retrieve = stubSubscription({
      pending_update: fromPartial({ expires_at: 1 }),
      latest_invoice: fromPartial({ id: workspace.invoiceId, status: "open" }),
    });

    await handleInvoicePaymentFailed(failure("subscription_update"));

    expect(retrieve).toHaveBeenCalledWith("sub_live", {
      expand: ["latest_invoice"],
    });
    expect(await statusOf(workspace.tenantId)).toBe("active");
    expect(notifiedUserIds()).toEqual([]);
  });

  it("ignores the failed attempt of an upgrade paid since", async () => {
    workspace = await seedWorkspace({ status: "active" });
    stubSubscription({
      pending_update: null,
      latest_invoice: fromPartial({ id: workspace.invoiceId, status: "paid" }),
    });

    await handleInvoicePaymentFailed(failure("subscription_update"));

    expect(await statusOf(workspace.tenantId)).toBe("active");
  });

  it("dunns an unpaid subscription update that applied regardless", async () => {
    workspace = await seedWorkspace({ status: "active" });
    stubSubscription({
      pending_update: null,
      latest_invoice: fromPartial({ id: workspace.invoiceId, status: "open" }),
    });

    await handleInvoicePaymentFailed(failure("subscription_update"));

    expect(await statusOf(workspace.tenantId)).toBe("past_due");
  });

  it("moves an active workspace to past due", async () => {
    workspace = await seedWorkspace({ status: "active" });
    const retrieve = stubSubscription({});

    await handleInvoicePaymentFailed(failure());

    expect(await statusOf(workspace.tenantId)).toBe("past_due");
    expect(retrieve).not.toHaveBeenCalled();
  });

  it.each(["suspended", "cancelled"] as const)(
    "keeps a %s workspace as it is when a retry fails",
    async (status) => {
      workspace = await seedWorkspace({ status });

      await handleInvoicePaymentFailed(failure());

      expect(await statusOf(workspace.tenantId)).toBe(status);
    },
  );
});

describe("automation delivery identity", () => {
  function paymentFailure(): Stripe.InvoicePaymentFailedEvent {
    return fromPartial<Stripe.InvoicePaymentFailedEvent>({
      id: `evt_${randomUUID()}`,
      type: "invoice.payment_failed",
      data: {
        object: {
          id: workspace.invoiceId,
          customer: workspace.customerId,
          amount_due: 2900,
          currency: "eur",
          billing_reason: "subscription_cycle",
          lines: { object: "list", data: [], has_more: false, url: "" },
          status_transitions: {},
        },
      },
    });
  }

  it("hands payment-failed the Stripe event id and emits nothing on a redelivery", async () => {
    workspace = await seedWorkspace({ status: "active" });
    const payloads = await armTrigger(automation, "saas.payment-failed");
    const event = paymentFailure();

    await dispatchStripeWebhookEvent(event);
    await dispatchStripeWebhookEvent(event);

    expect(payloads).toEqual([
      expect.objectContaining({
        tenantId: workspace.tenantId,
        deliveryId: event.id,
        amountDue: 2900,
      }),
    ]);
  });

  it("hands subscription-cancelled the Stripe event id", async () => {
    workspace = await seedWorkspace({
      stripeSubscriptionId: DELETED_SUBSCRIPTION_ID,
    });
    const payloads = await armTrigger(
      automation,
      "saas.subscription-cancelled",
    );
    const event = fromPartial<Stripe.CustomerSubscriptionDeletedEvent>({
      id: `evt_${randomUUID()}`,
      type: "customer.subscription.deleted",
      data: {
        object: { id: DELETED_SUBSCRIPTION_ID, customer: workspace.customerId },
      },
    });

    await handleSubscriptionDeleted(event);

    expect(payloads).toEqual([
      expect.objectContaining({
        tenantId: workspace.tenantId,
        deliveryId: event.id,
      }),
    ]);
  });

  it("hands trial-ending the Stripe event id", async () => {
    workspace = await seedWorkspace({ status: "trialing" });
    const payloads = await armTrigger(automation, "saas.trial-ending");
    const event = fromPartial<Stripe.CustomerSubscriptionTrialWillEndEvent>({
      id: `evt_${randomUUID()}`,
      type: "customer.subscription.trial_will_end",
      data: {
        object: {
          id: "sub_trial",
          customer: workspace.customerId,
          trial_end: null,
        },
      },
    });

    await handleTrialWillEnd(event);

    expect(payloads).toEqual([
      expect.objectContaining({
        tenantId: workspace.tenantId,
        deliveryId: event.id,
        trialEndsAt: null,
      }),
    ]);
  });
});
