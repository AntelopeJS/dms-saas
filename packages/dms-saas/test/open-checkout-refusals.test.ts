import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { describe, expect, it } from "vitest";
import { TenantSubscriptionModel } from "../src/db";
import { setWorkspaceSuspendedCommand } from "../src/operator-actions";
import { OperatorActionModel } from "../src/operator-actions/db/operator-action.model";
import { requestWorkspaceDeletion } from "../src/workspaces/deletion";
import { useDmsAuth } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { implementNotificationCore } from "./helpers/notification-core";
import { useSuiteStripe } from "./helpers/stripe";
import { createOwnedWorkspace } from "./helpers/workspaces";

useMongoDatabase();
useDmsAuth();
useSuiteStripe();
implementNotificationCore();

/** A free workspace whose owner left a Stripe Checkout open. */
async function workspaceWithOpenCheckout(): Promise<string> {
  const { tenantId } = await createOwnedWorkspace();
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    planId: null,
    status: "active",
    isComplimentary: false,
    paidUsagePeriods: [],
    stripeCheckoutSessionId: "cs_open",
    domainTransition: {
      operationId: randomUUID(),
      kind: "checkout",
      targetPlanId: "pro",
      requestedAt: new Date(),
    },
  });
  return tenantId;
}

describe("a workspace whose owner left a checkout open", () => {
  it("refuses a suspension as a conflict, with nothing left to reconcile", async () => {
    const tenantId = await workspaceWithOpenCheckout();
    const operationId = randomUUID();

    const refusal = await setWorkspaceSuspendedCommand(
      {
        tenantId,
        operationId,
        actor: { id: "op", email: "op@example.test" },
      },
      true,
    ).catch((error: unknown) => error);

    expect.soft(refusal).toMatchObject({ status: 409 });
    expect((await GetModel(OperatorActionModel).get(operationId))?.status).toBe(
      "failed",
    );
  });

  it("refuses its owner's deletion as a conflict, not an internal error", async () => {
    const tenantId = await workspaceWithOpenCheckout();

    await expect(
      requestWorkspaceDeletion(tenantId, "owner"),
    ).rejects.toMatchObject({ status: 409 });
  });
});
