import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { fromAny } from "@total-typescript/shoehorn";
import { describe, expect, it } from "vitest";
import type {
  PlanChangeIncompatibility,
  PlanChangeNotice,
} from "@antelopejs/interface-dms-saas/plan-changes";
import { PlanModel } from "../src/db";
import { SaasTenantPlanController } from "../src/routes/tenant/tenant-plan";
import {
  PlanChangeIncompatibleError,
  previewGuardedFreeChange,
  scheduleGuardedFreeChange,
} from "../src/plan-changes/guarded-free";
import { registerSubscriptionAccessGate } from "../src/auth/subscription-access-gate";
import { tenantRequest, useDmsAuth } from "./helpers/dms";
import { seedPaidWorkspace, usePlanChangePolicy } from "./helpers/guarded-free";
import { implementNotificationCore } from "./helpers/notification-core";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
const stripe = useSuiteStripe();
implementNotificationCore();
useDmsAuth();
registerSubscriptionAccessGate();

const validate = usePlanChangePolicy();

const RESTART: PlanChangeNotice = {
  severity: "notice",
  code: "databases_restart",
  params: { count: 2 },
  message: "2 databases will restart",
  resource: "databases",
};
const TOO_LARGE: PlanChangeIncompatibility = {
  code: "volume",
  message: "Too large for Free",
};

function fixture() {
  return seedPaidWorkspace(stripe, { maxMembers: 10 });
}

describe("a plan-change policy notice", () => {
  it("is returned by the preview and does not stop the change from being scheduled", async () => {
    const { tenantId, deadline, targetPlan, update } = await fixture();
    validate.mockResolvedValue([RESTART]);

    await expect(
      previewGuardedFreeChange(tenantId, targetPlan),
    ).resolves.toEqual([RESTART]);
    await expect(
      scheduleGuardedFreeChange(tenantId, targetPlan),
    ).resolves.toEqual(deadline);

    expect(update).toHaveBeenCalledWith(
      "stripe-sub",
      { cancel_at_period_end: true },
      expect.anything(),
    );
  });

  it("reaches the owner through GET /plan/preview", async () => {
    const { tenantId, owner, targetPlan } = await fixture();
    validate.mockResolvedValue([RESTART]);
    const controller = new SaasTenantPlanController();
    controller.planModel = GetModel(PlanModel);

    const preview = await controller.previewChange(
      owner,
      targetPlan._id,
      undefined,
      await tenantRequest(owner, tenantId),
    );

    expect(preview.kind).toBe("downgrade");
    expect(preview.notices).toEqual([RESTART]);
  });

  it("is kept out of the refusal when a blocking entry comes with it", async () => {
    const { tenantId, targetPlan, update } = await fixture();
    validate.mockResolvedValue([RESTART, TOO_LARGE]);

    const refusal = await previewGuardedFreeChange(tenantId, targetPlan).catch(
      (error: unknown) => error,
    );
    const scheduling = await scheduleGuardedFreeChange(
      tenantId,
      targetPlan,
    ).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(PlanChangeIncompatibleError);
    expect(
      refusal instanceof PlanChangeIncompatibleError &&
        refusal.incompatibilities,
    ).toEqual([TOO_LARGE]);
    expect(
      scheduling instanceof PlanChangeIncompatibleError &&
        scheduling.incompatibilities,
    ).toEqual([TOO_LARGE]);
    expect(update).not.toHaveBeenCalled();
  });

  it("refuses an entry whose severity is not recognised", async () => {
    const { tenantId, targetPlan } = await fixture();
    const unknown = fromAny<PlanChangeIncompatibility, unknown>({
      severity: "advisory",
      code: "future_severity",
      message: "Written for a newer interface",
    });
    validate.mockResolvedValue([unknown]);

    const refusal = await previewGuardedFreeChange(tenantId, targetPlan).catch(
      (error: unknown) => error,
    );

    expect(
      refusal instanceof PlanChangeIncompatibleError &&
        refusal.incompatibilities,
    ).toEqual([unknown]);
  });
});

describe("the seat refusal SaaS adds to a policy's entries", () => {
  it("carries the limit and the seats in use as params", async () => {
    const { tenantId } = await fixture();
    validate.mockResolvedValue([]);
    const noSeats = await insertPlan({
      _id: randomUUID(),
      name: "Free",
      price: 0,
      maxMembers: 0,
    });

    const refusal = await previewGuardedFreeChange(tenantId, noSeats).catch(
      (error: unknown) => error,
    );

    expect(
      refusal instanceof PlanChangeIncompatibleError &&
        refusal.incompatibilities,
    ).toEqual([
      expect.objectContaining({
        code: "seat_limit",
        params: { limit: 0, occupied: 1 },
      }),
    ]);
  });
});
