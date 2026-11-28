import { HTTPResult, IsHTTPResult } from "@antelopejs/interface-api";
import { describe, expect, it } from "vitest";
import { PlanChangeIncompatibleError } from "../src/plan-changes/guarded-free";
import { planChangeResponse } from "../src/routes/tenant/tenant-plan-ops";

describe("a plan change the workspace's inventory refuses", () => {
  it("answers 409 with its incompatibilities in the bytes the billing page reads", async () => {
    const refusal = await planChangeResponse(() =>
      Promise.reject(
        new PlanChangeIncompatibleError([
          { code: "seats", message: "saas.errors.plan.seats", resource: "3" },
          { code: "storage", message: "saas.errors.plan.storage" },
        ]),
      ),
    ).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(HTTPResult);
    if (!IsHTTPResult(refusal)) return;
    expect([
      refusal.getStatus(),
      refusal.getContentType(),
      refusal.getBody(),
    ]).toEqual([
      409,
      "application/json",
      '{"code":"saas.errors.plan.incompatible","incompatibilities":[{"code":"seats","message":"saas.errors.plan.seats","resource":"3"},{"code":"storage","message":"saas.errors.plan.storage"}]}',
    ]);
  });

  it("keeps the params the billing page translates the code with", async () => {
    const seats = {
      code: "seat_limit",
      params: { limit: 3, occupied: 5 },
      message: "The target plan permits 3 seats; 5 are occupied",
    };

    const refusal = await planChangeResponse(() =>
      Promise.reject(new PlanChangeIncompatibleError([seats])),
    ).catch((error: unknown) => error);

    expect(IsHTTPResult(refusal) && JSON.parse(refusal.getBody())).toEqual({
      code: "saas.errors.plan.incompatible",
      incompatibilities: [seats],
    });
  });
});
