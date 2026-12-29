import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, it, vi } from "vitest";
import {
  RegisterTenantLifecycleConsumer,
  type TenantLifecycleConsumer,
} from "@antelopejs/interface-dms-saas/tenant-lifecycle";
import { workspaceSuspendedSubject } from "../src/notifications/subjects";
import * as tenantAccess from "@antelopejs/interface-dms/tenant-access";
import {
  observeTenantLifecycle,
  runTenantLifecycleOperation,
} from "@antelopejs/interface-dms/tenant-lifecycle";
import {
  GetTenantPlanConstraints,
  GetPlanChangeActivation,
} from "../src/implementations/dms-saas/plan-changes";
import {
  scheduleGuardedFreeChange,
  cancelGuardedFreeChange,
} from "../src/plan-changes/guarded-free";
import { reconcileGuardedFreeChange } from "../src/plan-changes/guarded-landing";
import {
  isTenantSubscriptionBlocked,
  registerSubscriptionAccessGate,
} from "../src/auth/subscription-access-gate";
import {
  cancelSubscriptionBilledOn,
  updateSubscriptionStatus,
} from "../src/stripe/webhook-shared";
import { defined } from "./helpers/defined";
import { implementWithDms } from "./helpers/dms";
import { seedPaidWorkspace, usePlanChangePolicy } from "./helpers/guarded-free";
import { latch } from "./helpers/latch";
import { implementNotificationCore } from "./helpers/notification-core";
import { useLifecycleConsumer } from "./helpers/lifecycle-consumer";
import { useMongoDatabase } from "./helpers/mongo";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
const stripe = useSuiteStripe();
const core = implementNotificationCore();
const lifecycle = useLifecycleConsumer("guarded.suite", [
  "suspended",
  "reactivation_requested",
]);
implementWithDms(tenantAccess, "implementations/dms/tenant-access.js");
registerSubscriptionAccessGate();
const validate = usePlanChangePolicy();

describe("paid-to-Free orchestration with real inventory admission", () => {
  it("cannot emit Stripe after cancellation revokes a stalled validator", async () => {
    const { tenantId, targetPlan, read, update } =
      await seedPaidWorkspace(stripe);
    const finishValidation = latch();
    validate.mockImplementation(async () => {
      await finishValidation.promise;
      return [];
    });
    const scheduled = scheduleGuardedFreeChange(tenantId, targetPlan);
    const rejected = expect(scheduled).rejects.toThrow("revision changed");
    await vi.waitFor(() => expect(validate).toHaveBeenCalled());
    await cancelGuardedFreeChange(tenantId);
    await runTenantLifecycleOperation(tenantId, async () => {
      expect((await GetTenantPlanConstraints(tenantId)).pendingPlan).toBeNull();
    });
    finishValidation.resolve();
    await rejected;
    expect(update).not.toHaveBeenCalled();
    expect((await read()).guardedPlanChange).toBeNull();
    expect((await observeTenantLifecycle(tenantId)).barrierId).toBeNull();
  });

  it("drains a pre-admitted writer before validation and rejects before Stripe mutation", async () => {
    const { tenantId, targetPlan, read, update } =
      await seedPaidWorkspace(stripe);
    const finishWriter = latch();
    const entered = latch();
    let inventoryCompatible = true;
    const writer = runTenantLifecycleOperation(tenantId, async () => {
      entered.resolve();
      await finishWriter.promise;
      inventoryCompatible = false;
    });
    await entered.promise;
    validate.mockImplementation(async () =>
      inventoryCompatible
        ? []
        : [{ code: "volume", message: "Too large for Free" }],
    );
    const scheduled = scheduleGuardedFreeChange(tenantId, targetPlan);
    const rejected = expect(scheduled).rejects.toThrow("incompatible");
    await vi.waitFor(async () =>
      expect((await observeTenantLifecycle(tenantId)).barrierId).not.toBeNull(),
    );
    expect(validate).not.toHaveBeenCalled();
    await expect(
      runTenantLifecycleOperation(tenantId, async () => undefined),
    ).rejects.toThrow();
    finishWriter.resolve();
    await writer;
    await rejected;
    expect(update).not.toHaveBeenCalled();
    expect((await read()).pendingPlanId).toBeNull();
    expect((await observeTenantLifecycle(tenantId)).barrierId).toBeNull();
  });

  it("aborts and releases instead of scheduling Stripe when validation outlasts effectiveAt", async () => {
    const { tenantId, targetPlan, deadline, read, retrieve, update } =
      await seedPaidWorkspace(stripe);
    const renewedPeriodEnd = deadline.getTime() / 1000 + 30 * 24 * 3600;
    retrieve.mockImplementation(async () =>
      fromPartial({
        status: "active",
        cancel_at_period_end: update.mock.calls.length > 0,
        items: {
          data: [
            {
              current_period_end:
                Date.now() < deadline.getTime()
                  ? deadline.getTime() / 1000
                  : renewedPeriodEnd,
            },
          ],
        },
      }),
    );
    validate.mockImplementation(async () => {
      vi.setSystemTime(deadline.getTime() + 300);
      return [];
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await expect(
        scheduleGuardedFreeChange(tenantId, targetPlan),
      ).rejects.toThrow("deadline has passed");
      expect(update).not.toHaveBeenCalled();
      expect(await read()).toMatchObject({
        planId: "paid",
        pendingPlanId: null,
        domainTransition: null,
        guardedPlanChange: null,
      });
      expect((await observeTenantLifecycle(tenantId)).barrierId).toBeNull();
      expect((await isTenantSubscriptionBlocked(tenantId)).blocked).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("paid-to-Free orchestration with real inventory admission, Stripe in flight and landing", () => {
  it("does not hold inventory closed while Stripe is in flight or invert an ambiguous effect", async () => {
    const { tenantId, targetPlan, read, update } =
      await seedPaidWorkspace(stripe);
    update.mockImplementation(async () => {
      expect((await observeTenantLifecycle(tenantId)).barrierId).toBeNull();
      await runTenantLifecycleOperation(tenantId, async () => {
        expect(
          (await GetTenantPlanConstraints(tenantId)).pendingPlan?._id,
        ).toBe(targetPlan._id);
      });
      throw new Error("Stripe acknowledgement lost");
    });
    await expect(
      scheduleGuardedFreeChange(tenantId, targetPlan),
    ).rejects.toThrow("acknowledgement lost");
    await expect(cancelGuardedFreeChange(tenantId)).rejects.toThrow(
      "scheduled",
    );
    expect(update).toHaveBeenCalledTimes(1);
    const idempotencyKey = update.mock.calls[0]?.[2]?.idempotencyKey;
    expect(idempotencyKey).toContain("free-downgrade:schedule:");
    expect(update).toHaveBeenCalledWith(
      "stripe-sub",
      { cancel_at_period_end: true },
      { idempotencyKey },
    );
    expect((await read()).guardedPlanChange?.phase).toBe("provider_pending");
  });

  it("retains paid pricing until the deadline and activates Free without a provider write", async () => {
    const { tenantId, targetPlan, model, read, retrieve, update } =
      await seedPaidWorkspace(stripe);
    await scheduleGuardedFreeChange(tenantId, targetPlan);
    expect((await read()).planId).toBe("paid");
    const scheduled = await read();
    await model.update(scheduled._id, {
      guardedPlanChange: {
        ...defined(scheduled.guardedPlanChange),
        effectiveAt: new Date(0),
      },
    });
    expect((await isTenantSubscriptionBlocked(tenantId)).blocked).toBe(true);
    retrieve.mockResolvedValue(fromPartial({ status: "canceled" }));
    update.mockClear();
    lifecycle.mockImplementation(async (message) => {
      expect(message.transition).toBe("reactivation_requested");
      expect(await GetPlanChangeActivation(tenantId)).toEqual({
        planChangeOperationId: message.planChangeOperationId,
        operationId: message.operationId,
        gateId: "dms-saas.plan-change",
      });
      expect((await isTenantSubscriptionBlocked(tenantId)).blocked).toBe(true);
      expect((await observeTenantLifecycle(tenantId)).barrierId).toBeNull();
      const laterGate: tenantAccess.TenantAccessGateInfo = {
        id: "cloud.ban",
        order: 101,
        gate: () => ({ allowed: false, code: "banned" }),
      };
      tenantAccess.RegisterTenantAccessGate(laterGate);
      try {
        expect(
          await tenantAccess.EvaluateTenantAccess(undefined, tenantId),
        ).toEqual([
          {
            gateId: "dms-saas.plan-change",
            code: "saas.errors.workspace.access_blocked",
          },
          { gateId: "cloud.ban", code: "banned" },
        ]);
        expect(
          await tenantAccess.CheckTenantAccess(undefined, tenantId),
        ).toEqual({
          allowed: false,
          code: "saas.errors.workspace.access_blocked",
        });
      } finally {
        tenantAccess.internal.RegisterTenantAccessGate.unregister(laterGate);
      }
      return { receiptId: message.operationId };
    });
    await reconcileGuardedFreeChange(tenantId);
    expect(await read()).toMatchObject({
      planId: targetPlan._id,
      stripeSubscriptionId: null,
      guardedPlanChange: null,
      status: "active",
    });
    expect(lifecycle).toHaveBeenCalledTimes(1);
    expect(await GetPlanChangeActivation(tenantId)).toBeNull();
    expect(update).not.toHaveBeenCalled();
    expect((await isTenantSubscriptionBlocked(tenantId)).blocked).toBe(false);
  });
});

describe("paid-to-Free orchestration with real inventory admission, payment suspension and remediation", () => {
  it("preserves a payment suspension between the activation receipt and final CAS", async () => {
    const { tenantId, targetPlan, model, read, retrieve } =
      await seedPaidWorkspace(stripe);
    await scheduleGuardedFreeChange(tenantId, targetPlan);
    const scheduled = await read();
    await model.update(scheduled._id, {
      guardedPlanChange: {
        ...defined(scheduled.guardedPlanChange),
        effectiveAt: new Date(0),
      },
    });
    retrieve.mockResolvedValue(fromPartial({ status: "canceled" }));
    lifecycle.mockImplementation(async (message) => {
      expect(await GetPlanChangeActivation(tenantId)).not.toBeNull();
      await updateSubscriptionStatus(tenantId, "suspended");
      expect(await GetPlanChangeActivation(tenantId)).toBeNull();
      expect(
        (await tenantAccess.EvaluateTenantAccess(undefined, tenantId)).map(
          (denial) => denial.gateId,
        ),
      ).toEqual(["dms-saas.subscription-status", "dms-saas.plan-change"]);
      return { receiptId: message.operationId };
    });
    await expect(reconcileGuardedFreeChange(tenantId)).rejects.toThrow(
      "requires reconciliation",
    );
    expect(await read()).toMatchObject({
      status: "suspended",
      guardedPlanChange: { phase: "activating" },
    });
    const late = vi.fn<TenantLifecycleConsumer["consume"]>(async (message) => ({
      receiptId: message.operationId,
    }));
    const registration = RegisterTenantLifecycleConsumer({
      name: "guarded.late",
      transitions: ["reactivation_requested"],
      consume: late,
    });
    try {
      await reconcileGuardedFreeChange(tenantId);
    } finally {
      registration.unregister();
    }
    expect(late).not.toHaveBeenCalled();
    expect(lifecycle).toHaveBeenCalledTimes(1);
    expect(await read()).toMatchObject({
      status: "suspended",
      guardedPlanChange: null,
    });
    expect((await isTenantSubscriptionBlocked(tenantId)).blocked).toBe(true);
    expect(await GetPlanChangeActivation(tenantId)).toBeNull();
  });

  it("keeps an incompatible landing outside retention deletion and payment reactivation, then permits remediation", async () => {
    const { tenantId, ownerId, targetPlan, model, read, retrieve } =
      await seedPaidWorkspace(stripe);
    await scheduleGuardedFreeChange(tenantId, targetPlan);
    const scheduled = await read();
    await model.update(scheduled._id, {
      guardedPlanChange: {
        ...defined(scheduled.guardedPlanChange),
        effectiveAt: new Date(0),
      },
    });
    retrieve.mockResolvedValue(fromPartial({ status: "canceled" }));
    validate.mockResolvedValue([
      { code: "volume", message: "Too large for Free" },
    ]);
    await reconcileGuardedFreeChange(tenantId);
    expect(await read()).toMatchObject({
      planId: "paid",
      status: "active",
      guardedPlanChange: { phase: "blocked" },
    });
    await updateSubscriptionStatus(tenantId, "active");
    await cancelSubscriptionBilledOn(tenantId, "stripe-sub");
    expect((await read()).status).toBe("active");
    expect((await isTenantSubscriptionBlocked(tenantId)).blocked).toBe(true);
    expect(
      await model.beginCancelledDeletion(
        scheduled._id,
        new Date(Date.now() + 60_000),
      ),
    ).toBeUndefined();
    expect(core.sendToUsers).toHaveBeenCalledWith(
      [ownerId],
      expect.objectContaining({
        subject: workspaceSuspendedSubject,
        title: "$saas.notifications.payload.free_downgrade_blocked.title",
      }),
      undefined,
      `free-downgrade:blocked:${scheduled.guardedPlanChange?.operationId}`,
      expect.anything(),
    );
    expect((await observeTenantLifecycle(tenantId)).barrierId).toBeNull();
    validate.mockResolvedValue([]);
    await reconcileGuardedFreeChange(tenantId);
    expect(await read()).toMatchObject({
      planId: targetPlan._id,
      status: "active",
      guardedPlanChange: null,
    });
    expect(lifecycle).toHaveBeenLastCalledWith(
      expect.objectContaining({ transition: "reactivation_requested" }),
    );
  });
});
