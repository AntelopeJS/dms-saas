import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { fromPartial } from "@total-typescript/shoehorn";
import type Stripe from "stripe";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  StripeWebhookEventModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../src/db";
import { dispatchStripeWebhookEvent } from "../src/stripe/webhook-dispatch";
import { useMongoDatabase } from "./helpers/mongo";
import { implementNotifications } from "./helpers/notifications";
import { insertPlan } from "./helpers/plans";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
const stripe = useSuiteStripe();
implementNotifications();

const SUBSCRIPTION_ID = "sub_current";
const CHANGE_ID = "our-change";
const HOUR_MS = 3_600_000;

let tenantId: string;
let customerId: string;
let model: TenantSubscriptionModel;

const seconds = (date: Date) => date.getTime() / 1000;

/** The current subscription, on `priceId` for a month from `start`. */
function subscriptionFrom(
  start: string,
  priceId = "price_business",
  overrides: Partial<Stripe.Subscription> = {},
): Stripe.Response<Stripe.Subscription> {
  const from = new Date(start);
  const to = new Date(from);
  to.setUTCMonth(to.getUTCMonth() + 1);
  return fromPartial({
    id: SUBSCRIPTION_ID,
    customer: customerId,
    status: "active",
    schedule: null,
    cancel_at_period_end: false,
    items: {
      data: [
        {
          price: { id: priceId },
          current_period_start: seconds(from),
          current_period_end: seconds(to),
        },
      ],
    },
    ...overrides,
  });
}

const newEventId = () => `evt_${randomUUID()}`;
const createdAgo = (ageMs: number) => Math.floor((Date.now() - ageMs) / 1000);

function updated(
  subscription: Stripe.Subscription,
  ageMs = 0,
): Stripe.CustomerSubscriptionUpdatedEvent {
  return fromPartial({
    id: newEventId(),
    type: "customer.subscription.updated",
    created: createdAgo(ageMs),
    data: { object: subscription },
  });
}

function failedPayment(): Stripe.InvoicePaymentFailedEvent {
  return fromPartial({
    id: newEventId(),
    type: "invoice.payment_failed",
    created: createdAgo(0),
    data: {
      object: {
        id: `in_${randomUUID()}`,
        customer: customerId,
        status: "open",
        amount_due: 3000,
        currency: "eur",
        lines: { object: "list", data: [], has_more: false, url: "" },
        status_transitions: {},
      },
    },
  });
}

async function openChange(): Promise<void> {
  const current = await model.findOne();
  await model.beginTransition(fromPartial<TenantSubscription>(current ?? {}), {
    operationId: CHANGE_ID,
    kind: "change_plan",
    targetPlanId: "enterprise",
    requestedAt: new Date(),
  });
}

function finishChange(patch: Partial<TenantSubscription> = {}): Promise<void> {
  return model.completeTransition(tenantId, CHANGE_ID, patch);
}

const receiptOf = (event: Stripe.Event) =>
  GetModel(StripeWebhookEventModel).get(event.id);

beforeEach(async () => {
  tenantId = randomUUID();
  customerId = `cus_${randomUUID()}`;
  for (const [id, price] of [
    ["business", 30],
    ["enterprise", 90],
  ] as const)
    await insertPlan({
      _id: `${id}-${tenantId}`,
      price,
      paymentProviderRefs: { stripePriceId: `price_${id}_${tenantId}` },
    });
  model = GetModel(TenantSubscriptionModel, tenantId);
  await model.insert({
    _id: tenantId,
    planId: `business-${tenantId}`,
    status: "active",
    isComplimentary: false,
    paidUsagePeriods: [],
    stripeCustomerId: customerId,
    stripeSubscriptionId: SUBSCRIPTION_ID,
  });
});

afterEach(() => vi.restoreAllMocks());

it("applies a failed payment on the delivery that follows our own change", async () => {
  const event = failedPayment();
  await openChange();
  await expect(dispatchStripeWebhookEvent(event)).rejects.toThrow();
  await expect(dispatchStripeWebhookEvent(event)).rejects.toThrow();
  expect(await model.findOne()).toMatchObject({ status: "active" });

  await finishChange();
  await dispatchStripeWebhookEvent(event);

  expect(await model.findOne()).toMatchObject({ status: "past_due" });
  expect(await receiptOf(event)).toMatchObject({ result: "success" });
});

it("acknowledges the end of a subscription our own change cancelled", async () => {
  const event = fromPartial<Stripe.CustomerSubscriptionDeletedEvent>({
    id: newEventId(),
    type: "customer.subscription.deleted",
    created: createdAgo(0),
    data: { object: { id: SUBSCRIPTION_ID, customer: customerId } },
  });
  await openChange();
  await expect(dispatchStripeWebhookEvent(event)).rejects.toThrow();

  await finishChange({ stripeSubscriptionId: null });
  await dispatchStripeWebhookEvent(event);

  expect(await model.findOne()).toMatchObject({ status: "active" });
  expect(await receiptOf(event)).toMatchObject({ result: "success" });
});

it("takes again an event that lost its write to our own change", async () => {
  const renewed = subscriptionFrom(
    "2027-02-01T00:00:00Z",
    `price_business_${tenantId}`,
  );
  const event = updated(renewed);
  vi.spyOn(model, "mutateRevision").mockResolvedValueOnce("not-applied");
  await expect(dispatchStripeWebhookEvent(event)).rejects.toThrow();

  await dispatchStripeWebhookEvent(event);

  expect(await model.findOne()).toMatchObject({
    currentPeriodStart: new Date("2027-02-01T00:00:00Z"),
  });
});

it("keeps an event whose write has an unknown outcome for an operator", async () => {
  const event = updated(subscriptionFrom("2027-02-01T00:00:00Z"));
  vi.spyOn(model, "mutateRevision").mockResolvedValueOnce("unknown");

  await expect(dispatchStripeWebhookEvent(event)).rejects.toThrow("unknown");

  expect(await receiptOf(event)).toMatchObject({
    result: "reconciliation_required",
  });
});

it("keeps the current billing period when an older update is delivered late", async () => {
  const price = `price_business_${tenantId}`;
  const current = new Date("2027-02-15T00:00:00Z");
  await model.update(tenantId, { currentPeriodStart: current });
  vi.spyOn(stripe.write.subscriptions, "retrieve").mockResolvedValue(
    subscriptionFrom("2027-02-15T00:00:00Z", price),
  );

  await dispatchStripeWebhookEvent(
    updated(subscriptionFrom("2027-02-01T00:00:00Z", price), HOUR_MS),
  );

  expect(await model.findOne()).toMatchObject({ currentPeriodStart: current });
});

it("gives no billing period to a workspace that left the subscription of a late update", async () => {
  await model.update(tenantId, { stripeSubscriptionId: null });
  vi.spyOn(stripe.write.subscriptions, "retrieve").mockResolvedValue(
    subscriptionFrom("2027-02-01T00:00:00Z", undefined, { status: "canceled" }),
  );

  await dispatchStripeWebhookEvent(
    updated(subscriptionFrom("2027-02-01T00:00:00Z"), HOUR_MS),
  );

  expect((await model.findOne())?.currentPeriodStart ?? null).toBeNull();
});

it("keeps the plan chosen since when a paid upgrade is reported late", async () => {
  vi.spyOn(stripe.write.subscriptions, "retrieve").mockResolvedValue(
    subscriptionFrom("2027-02-01T00:00:00Z", `price_business_${tenantId}`),
  );

  await dispatchStripeWebhookEvent(
    fromPartial<Stripe.CustomerSubscriptionPendingUpdateAppliedEvent>({
      id: newEventId(),
      type: "customer.subscription.pending_update_applied",
      created: createdAgo(HOUR_MS),
      data: {
        object: subscriptionFrom(
          "2027-02-01T00:00:00Z",
          `price_enterprise_${tenantId}`,
        ),
      },
    }),
  );

  expect(await model.findOne()).toMatchObject({
    planId: `business-${tenantId}`,
  });
});
