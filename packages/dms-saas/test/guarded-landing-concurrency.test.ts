import * as tenantAccess from "@antelopejs/interface-dms/tenant-access";
import {
  observeTenantLifecycle,
  runTenantLifecycleOperation,
} from "@antelopejs/interface-dms/tenant-lifecycle";
import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, it, vi } from "vitest";
import { registerSubscriptionAccessGate } from "../src/auth/subscription-access-gate";
import { scheduleGuardedFreeChange } from "../src/plan-changes/guarded-free";
import { reconcileGuardedFreeChange } from "../src/plan-changes/guarded-landing";
import { implementWithDms } from "./helpers/dms";
import { seedPaidWorkspace, usePlanChangePolicy } from "./helpers/guarded-free";
import { latch } from "./helpers/latch";
import { useLifecycleConsumer } from "./helpers/lifecycle-consumer";
import { useMongoDatabase } from "./helpers/mongo";
import { implementNotificationCore } from "./helpers/notification-core";
import { useSuiteStripe } from "./helpers/stripe";
import { TenantLifecycleModel } from "@antelopejs/interface-dms/db/internal/tenantLifecycle.model";

useMongoDatabase();
const stripe = useSuiteStripe();
implementNotificationCore();
useLifecycleConsumer("guarded.concurrency", [
  "suspended",
  "reactivation_requested",
]);
implementWithDms(tenantAccess, "implementations/dms/tenant-access.js");
registerSubscriptionAccessGate();
const validate = usePlanChangePolicy();

async function dueFreeChange() {
  const { tenantId, model, targetPlan, retrieve } =
    await seedPaidWorkspace(stripe);
  await scheduleGuardedFreeChange(tenantId, targetPlan);
  const scheduled = await model.findOne();
  if (!scheduled?.guardedPlanChange) throw new Error("Missing schedule");
  await model.update(scheduled._id, {
    guardedPlanChange: {
      ...scheduled.guardedPlanChange,
      effectiveAt: new Date(0),
    },
  });
  retrieve.mockResolvedValue(fromPartial({ status: "canceled" }));
  return { tenantId, model, targetPlan };
}

describe("concurrent guarded Free landings", () => {
  it("leaves another landing's activation and its barrier to the reconciliation that releases it", async () => {
    const { tenantId, model, targetPlan } = await dueFreeChange();
    const firstReleased = latch();
    const firstHeld = latch();
    const resume = vi.spyOn(TenantLifecycleModel.prototype, "resume");
    validate.mockImplementationOnce(async () => {
      resume.mockImplementationOnce(async function (
        this: TenantLifecycleModel,
        ...args
      ) {
        resume.mockRestore();
        const released = await this.resume(...args);
        firstReleased.resolve();
        await firstHeld.promise;
        return released;
      });
      return [{ code: "volume", message: "Too large for Free" }];
    });
    const first = reconcileGuardedFreeChange(tenantId);
    await firstReleased.promise;
    expect((await model.findOne())?.guardedPlanChange?.phase).toBe("blocked");

    validate.mockImplementationOnce(async () => {
      vi.spyOn(TenantLifecycleModel.prototype, "resume").mockRejectedValueOnce(
        new Error("connection reset on resume"),
      );
      return [];
    });
    await expect(reconcileGuardedFreeChange(tenantId)).rejects.toThrow(
      "connection reset on resume",
    );
    expect((await model.findOne())?.guardedPlanChange?.phase).toBe(
      "activating",
    );

    firstHeld.resolve();
    await expect(first).resolves.toBe(true);
    await reconcileGuardedFreeChange(tenantId);

    expect(await model.findOne()).toMatchObject({
      planId: targetPlan._id,
      guardedPlanChange: null,
    });
    expect((await observeTenantLifecycle(tenantId)).barrierId).toBeNull();
    await expect(
      runTenantLifecycleOperation(tenantId, async () => "written"),
    ).resolves.toBe("written");
  });
});
