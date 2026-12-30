import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import cron, { type ScheduledTask } from "node-cron";
import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BillingEmailDeliveryModel } from "../src/billing-emails/db/billing-email-delivery.model";
import {
  buildUnpaidInvoiceSummary,
  buildWorkspaceDirectoryFields,
} from "../src/billing-state";
import { setRuntimeConfig } from "../src/config";
import { registerSaasCrons } from "../src/crons/register";
import {
  BILLING_SETTINGS_SINGLETON_ID,
  BillingSettingsModel,
  InvoiceModel,
  PlanMigrationModel,
  TenantSubscriptionModel,
  type TenantSubscription,
} from "../src/db";
import { buildInjectionTarget } from "../src/invoice-line-items/injection";
import {
  expectedLine,
  invoiceFingerprint,
} from "../src/invoice-line-items/recovery/managed-lines";
import { InvoiceLineInjectionModel } from "../src/invoice-line-items/recovery/task.model";
import type { InvoiceLineInjection } from "../src/invoice-line-items/recovery/task.table";
import {
  ensureBillingSettingsRow,
  loadBillingSettings,
} from "../src/operator-billing/billing-settings-store";
import { SaasBillingSelfRefundController } from "../src/routes/tenant/billing-self-refund";
import {
  buildAccessTimeline,
  toAccessTimelineRules,
} from "../src/routes/tenant/workspace-access";
import { readStripeId } from "../src/stripe/payload-shapes";
import {
  handleInvoicePaymentFailed,
  handleInvoiceVoided,
} from "../src/stripe/webhook-handlers";
import { handleInvoicePaid } from "../src/stripe/webhook-invoice-paid";
import {
  createWorkspaceCheckoutSession,
  UnusableCheckoutSessionError,
} from "../src/stripe/workspace-checkout";
import { MS_PER_DAY } from "../src/utils/time";
import { defined } from "./helpers/defined";
import { useDmsAuth } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { implementNotificationCore } from "./helpers/notification-core";
import { SUITE_STRIPE_KEYS, useSuiteStripe } from "./helpers/stripe";
import { createOwnedWorkspace, insertTenant } from "./helpers/workspaces";

useMongoDatabase();
const stripe = useSuiteStripe();
useDmsAuth();
implementNotificationCore();

beforeEach(() => {
  setRuntimeConfig({ stripe: SUITE_STRIPE_KEYS });
});

describe("registerSaasCrons and checkout session creation", () => {
  it("registers all 10 cron jobs with their expected expressions", () => {
    const scheduled: string[] = [];
    vi.spyOn(cron, "schedule").mockImplementation(
      fromAny((expr: string) => {
        scheduled.push(expr);
        return fromPartial<ScheduledTask>({ destroy: async () => undefined });
      }),
    );

    const tasks = registerSaasCrons();

    expect(tasks).toHaveLength(10);
    expect(scheduled).toEqual([
      "0 1 * * *",
      "0 2 * * *",
      "0 3 * * *",
      "30 4 * * *",
      "0 4 * * *",
      "*/15 * * * *",
      "*/15 * * * *",
      "*/5 * * * *",
      "* * * * *",
      "*/5 * * * *",
    ]);
  });

  it("reuses existingCustomerId and throws without expiring when URL is null", async () => {
    const createSpy = vi
      .spyOn(stripe.write.checkout.sessions, "create")
      .mockResolvedValue(
        fromPartial<Stripe.Response<Stripe.Checkout.Session>>({
          id: "cs_no_url",
          url: null,
        }),
      );
    const expireSpy = vi.spyOn(stripe.write.checkout.sessions, "expire");
    const deleteCustomerSpy = vi.spyOn(stripe.write.customers, "del");

    await expect(
      createWorkspaceCheckoutSession({
        operationId: "op-1",
        tenantId: "t-1",
        ownerEmail: "owner@example.test",
        stripePriceId: "price_1",
        quantity: 2,
        successUrl: "https://example.test/ok",
        cancelUrl: "https://example.test/cancel",
        planId: "plan-1",
        existingCustomerId: "cus_existing",
      }),
    ).rejects.toThrow(UnusableCheckoutSessionError);

    expect(createSpy).toHaveBeenCalledOnce();
    expect(createSpy.mock.calls[0]?.[0]).toMatchObject({
      customer: "cus_existing",
      metadata: { tenantId: "t-1", planId: "plan-1", operationId: "op-1" },
    });
    expect(createSpy.mock.calls[0]?.[1]).toEqual({
      idempotencyKey: "checkout-session:op-1",
    });
    expect(expireSpy).not.toHaveBeenCalled();
    expect(deleteCustomerSpy).not.toHaveBeenCalled();
  });
});

describe("interface-dms-saas model finders", () => {
  it("finds subscriptions and migrations via inherited getBy", async () => {
    const tenantId = randomUUID();
    const subs = GetModel(TenantSubscriptionModel, tenantId);
    const planA = `plan-${randomUUID()}`;
    const planB = `plan-${randomUUID()}`;
    await subs.insert([
      {
        _id: "s-active",
        planId: planA,
        pendingPlanId: planB,
        status: "active",
      },
      {
        _id: "s-past-due",
        planId: planA,
        pendingPlanId: null,
        status: "past_due",
      },
      {
        _id: "s-cancelled",
        planId: planB,
        pendingPlanId: null,
        status: "cancelled",
      },
    ]);

    expect((await subs.findByPlan(planA)).map((s) => s._id).sort()).toEqual([
      "s-active",
      "s-past-due",
    ]);
    expect((await subs.findByPendingPlan(planB)).map((s) => s._id)).toEqual([
      "s-active",
    ]);
    expect((await subs.findByStatus("past_due")).map((s) => s._id)).toEqual([
      "s-past-due",
    ]);
    expect(
      (await subs.findCancelledOrPastDue()).map((s) => s._id).sort(),
    ).toEqual(["s-cancelled", "s-past-due"]);

    const migrations = GetModel(PlanMigrationModel);
    const tag = randomUUID();
    const pendingId = `mig-p-${tag}`;
    const runningId = `mig-r-${tag}`;
    const completedId = `mig-c-${tag}`;
    await migrations.insert([
      {
        _id: pendingId,
        fromPlanId: planA,
        toPlanId: planB,
        status: "pending",
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
      {
        _id: runningId,
        fromPlanId: planA,
        toPlanId: planB,
        status: "running",
        createdAt: new Date("2026-01-02T00:00:00Z"),
      },
      {
        _id: completedId,
        fromPlanId: planA,
        toPlanId: planB,
        status: "completed",
        createdAt: new Date("2026-01-03T00:00:00Z"),
      },
    ]);

    const resumableIds = (await migrations.findResumable())
      .map((m) => m._id)
      .filter((id) => id.endsWith(tag))
      .sort();
    expect(resumableIds).toEqual([pendingId, runningId].sort());
    const doneIds = (await migrations.findByStage("done"))
      .map((m) => m._id)
      .filter((id) => id.endsWith(tag));
    expect(doneIds).toEqual([completedId]);
  });
});

describe("self-refund refusal reasons", () => {
  it("maps every refusal reason to its exact HTTP status and error key", async () => {
    const controller = new SaasBillingSelfRefundController();
    const settingsModel = GetModel(BillingSettingsModel);
    const { tenantId, owner, request } = await createOwnedWorkspace();
    const subs = GetModel(TenantSubscriptionModel, tenantId);

    const setSettings = async (enabled: boolean) => {
      await ensureBillingSettingsRow(settingsModel);
      await settingsModel.update(BILLING_SETTINGS_SINGLETON_ID, {
        moneyBackGuaranteeEnabled: enabled,
        moneyBackGuaranteeWindowDays: 14,
        moneyBackGuaranteeMode: "full",
      });
    };

    await setSettings(false);
    await expect(
      controller.requestSelfRefund(owner, settingsModel, request),
    ).rejects.toMatchObject({
      status: 403,
      body: "saas.errors.refund.not_enabled",
    });

    await setSettings(true);
    await expect(
      controller.requestSelfRefund(owner, settingsModel, request),
    ).rejects.toMatchObject({
      status: 400,
      body: "saas.errors.workspace.no_active_subscription",
    });

    await subs.insert({
      _id: tenantId,
      status: "active",
      stripeCustomerId: "cus_ref_1",
      stripeSubscriptionId: "sub_ref_1",
      refundRequestedAt: new Date(),
    });
    await expect(
      controller.requestSelfRefund(owner, settingsModel, request),
    ).rejects.toMatchObject({
      status: 409,
      body: "saas.errors.refund.already_processed",
    });

    await subs.update(tenantId, { refundRequestedAt: null });
    vi.spyOn(stripe.write.invoices, "list").mockResolvedValueOnce(
      fromPartial<Stripe.Response<Stripe.ApiList<Stripe.Invoice>>>({
        data: [],
        has_more: false,
      }),
    );
    await expect(
      controller.requestSelfRefund(owner, settingsModel, request),
    ).rejects.toMatchObject({
      status: 404,
      body: "saas.errors.invoice.no_paid_found",
    });

    const expiredCreated = Math.floor((Date.now() - 30 * MS_PER_DAY) / 1000);
    vi.spyOn(stripe.write.invoices, "list").mockResolvedValueOnce(
      fromPartial<Stripe.Response<Stripe.ApiList<Stripe.Invoice>>>({
        data: [
          fromPartial<Stripe.Invoice>({
            id: "in_old",
            amount_paid: 2000,
            created: expiredCreated,
            currency: "eur",
          }),
        ],
        has_more: false,
      }),
    );
    await expect(
      controller.requestSelfRefund(owner, settingsModel, request),
    ).rejects.toMatchObject({
      status: 403,
      body: "saas.errors.refund.window_expired",
    });
  });
});

describe("automatic suspension date parity and Stripe seconds conversions", () => {
  it("computes identical suspension dates across directory, recovery, and workspace-access", async () => {
    const pastDueSince = new Date("2026-06-01T10:00:00.000Z");
    const expectedSuspendAt = new Date(
      pastDueSince.getTime() + 10 * MS_PER_DAY,
    );
    const settingsModel = GetModel(BillingSettingsModel);
    await ensureBillingSettingsRow(settingsModel);
    await settingsModel.update(BILLING_SETTINGS_SINGLETON_ID, {
      autoSuspendEnabled: true,
      autoSuspendDelayDays: 10,
      dataRetentionDaysAfterCancellation: 30,
    });
    const settings = await loadBillingSettings(settingsModel);
    const tenantId = randomUUID();
    await insertTenant(tenantId);
    await GetModel(InvoiceModel, tenantId).insert({
      _id: "in_open_1",
      documentType: "invoice",
      stripeInvoiceId: "in_open_1",
      status: "open",
      amount: 1000,
      total: 1000,
      currency: "eur",
      issuedAt: pastDueSince,
    });
    vi.spyOn(stripe.read.invoices, "retrieve").mockResolvedValue(
      fromPartial<Stripe.Response<Stripe.Invoice>>({
        id: "in_open_1",
        next_payment_attempt: null,
      }),
    );
    const sub = fromPartial<TenantSubscription>({
      _id: tenantId,
      status: "past_due",
      pastDueSince,
      updatedAt: pastDueSince,
    });
    const suspendedSub = fromPartial<TenantSubscription>({
      _id: tenantId,
      status: "suspended",
      pastDueSince,
      updatedAt: pastDueSince,
    });

    const summary = await buildUnpaidInvoiceSummary(tenantId, sub);
    const rules = toAccessTimelineRules(settings);
    const dirFields = buildWorkspaceDirectoryFields({
      billingState: "past_due",
      subscription: sub,
      plan: null,
      seats: { members: 1, occupied: 1 },
      owner: { status: "none", name: null, email: null },
      policy: {
        autoSuspendDelayDays: rules.autoSuspendDelayDays,
        retentionDays: rules.dataRetentionDays,
      },
      existing: undefined,
      hasPaidInvoice: false,
      reportingCurrency: "EUR",
      now: new Date("2026-06-20T00:00:00.000Z"),
    });
    const timeline = buildAccessTimeline(
      "suspended",
      suspendedSub,
      rules,
      undefined,
      new Date("2026-06-20T00:00:00.000Z"),
    );

    expect(summary?.suspendAt).toEqual(expectedSuspendAt);
    expect(dirFields.renewsAt).toEqual(expectedSuspendAt);
    expect(timeline.find((e) => e.kind === "suspended")?.at).toEqual(
      expectedSuspendAt,
    );
  });

  it("truncates sub-second dates to whole Stripe seconds across injection and managed-lines", async () => {
    const start = new Date("2026-05-01T00:00:00.999Z");
    const end = new Date("2026-06-01T00:00:00.500Z");
    const task = fromPartial<Parameters<typeof expectedLine>[0]>({
      _id: "in_sec_1",
      tenantId: "t-sec",
      customerId: "cus_sec",
      stripeSubscriptionId: "sub_sec",
      currency: "EUR",
      periodStart: start,
      periodEnd: end,
      providerIds: ["p1"],
    });
    const line = expectedLine(task, "p1", {
      lineKey: "p1:k1",
      item: { key: "k1", amountCents: 500, description: "Usage" },
    });
    expect(line.periodStart).toBe(Math.floor(start.getTime() / 1000));
    expect(line.periodEnd).toBe(Math.floor(end.getTime() / 1000));
    expect(invoiceFingerprint(task, [line])).toContain(
      `"periodStart":${Math.floor(start.getTime() / 1000)}`,
    );

    const tenantId = randomUUID();
    const target = await buildInjectionTarget(
      fromPartial<Stripe.Invoice>({
        id: "in_sec_2",
        currency: "eur",
        period_start: 1700000000,
        period_end: 1702592000,
      }),
      tenantId,
      "cus_sec",
    );
    expect(target?.context.periodStart).toEqual(new Date(1700000000 * 1000));
    expect(target?.context.periodEnd).toEqual(new Date(1702592000 * 1000));
  });
});

describe("InvoiceLineInjectionModel, invoice webhooks, and billing email retry", () => {
  it("acquires, renews while current, fails renew on stale revision, and releases", async () => {
    const model = GetModel(InvoiceLineInjectionModel);
    const id = `in_task_${randomUUID()}`;
    const task = await model.register({
      _id: id,
      tenantId: "t-lease",
      customerId: "cus_lease",
      stripeSubscriptionId: "sub_lease",
      currency: "eur",
      periodStart: new Date("2026-01-01T00:00:00Z"),
      periodEnd: new Date("2026-02-01T00:00:00Z"),
      source: "webhook",
      eventId: "evt_1",
      providerIds: ["p1"],
    });

    const lease = defined(await model.acquire(task, 60_000));
    expect(await model.renew(lease, 120_000)).toBe(true);

    const staleTask = fromPartial<InvoiceLineInjection>({
      _id: lease.task._id,
      revision: "stale-rev",
    });
    expect(await model.renew({ task: staleTask }, 60_000)).toBe(false);

    await model.release(lease);
    const reloaded = await model.get(id);
    expect(reloaded?.leaseExpiresAt).toBeNull();
  });

  it("mirrors voided, paid, and outdated payment_failed invoice events", async () => {
    const { tenantId } = await createOwnedWorkspace();
    const customerId = `cus_wh_${randomUUID()}`;
    await GetModel(TenantSubscriptionModel, tenantId).insert({
      _id: tenantId,
      status: "past_due",
      stripeCustomerId: customerId,
      stripeSubscriptionId: "sub_wh_1",
    });

    const baseInvoice = {
      id: `in_wh_${randomUUID()}`,
      customer: customerId,
      currency: "eur",
      amount_due: 2000,
      amount_paid: 0,
      subtotal: 2000,
      total: 2000,
      attempt_count: 1,
      status: "void" as const,
      lines: { data: [], has_more: false },
      status_transitions: { paid_at: null, voided_at: 1700000100 },
      created: 1700000000,
    };

    await handleInvoiceVoided(
      fromPartial<Stripe.InvoiceVoidedEvent>({
        id: "evt_void",
        data: { object: baseInvoice },
      }),
    );
    expect(
      (await GetModel(InvoiceModel, tenantId).get(baseInvoice.id))?.status,
    ).toBe("void");

    const paidInvoice = {
      ...baseInvoice,
      id: `in_wh_paid_${randomUUID()}`,
      status: "paid" as const,
      amount_paid: 2000,
      status_transitions: { paid_at: 1700000200, voided_at: null },
    };
    await handleInvoicePaid(
      fromPartial<Stripe.InvoicePaidEvent>({
        id: "evt_paid",
        data: { object: paidInvoice },
      }),
    );
    expect(
      (await GetModel(TenantSubscriptionModel, tenantId).findOne())?.status,
    ).toBe("active");

    await handleInvoicePaymentFailed(
      fromPartial<Stripe.InvoicePaymentFailedEvent>({
        id: "evt_fail_late",
        data: { object: { ...paidInvoice, status: "open" } },
      }),
    );
    expect(
      (await GetModel(TenantSubscriptionModel, tenantId).findOne())?.status,
    ).toBe("active");

    expect(readStripeId("cus_abc")).toBe("cus_abc");
    expect(readStripeId({ id: "cus_obj" })).toBe("cus_obj");
    expect(readStripeId(null)).toBeNull();
  });

  it("claims retryable billing email deliveries via findRetryable", async () => {
    const deliveries = GetModel(BillingEmailDeliveryModel);
    const id = `email-${randomUUID()}`;
    const claimed = defined(
      await deliveries.tryClaim({
        _id: id,
        tenantId: "t-mail",
        eventId: "evt_mail_1",
        subject: "Subject",
        recipientKind: "owner",
        userId: "u-mail",
        title: "Title",
        description: "Description",
        params: {},
        linkTo: null,
      }),
    );
    await deliveries.markFailed(claimed);
    const retryable = await deliveries.findRetryable();
    const target = defined(retryable.find((d) => d._id === id));
    const retried = await deliveries.claimRetry(target);
    expect(retried?.attempts).toBe(2);
    expect(retried?.status).toBe("sending");
  });
});
