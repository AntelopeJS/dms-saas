import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { describe, expect, it } from "vitest";
import {
  TenantBillingStateModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../src/db";
import { setWorkspaceSuspendedCommand } from "../src/operator-actions";
import { OperatorActionModel } from "../src/operator-actions/db/operator-action.model";
import type { OperatorAction } from "../src/operator-actions/db/operator-action.table";
import { loadSuspensionImpact } from "../src/operator-actions/previews";
import { recomputeTenantBillingState } from "../src/billing-state";
import { useLifecycleConsumer } from "./helpers/lifecycle-consumer";
import { useMongoDatabase } from "./helpers/mongo";
import { implementNotificationCore } from "./helpers/notification-core";
import { insertTenant } from "./helpers/workspaces";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
useSuiteStripe();
implementNotificationCore();
useLifecycleConsumer("suspension-impact.suite", ["suspended"]);

const UNPAID_SINCE = new Date("2026-03-02T09:00:00Z");
const REQUESTED_AT = new Date("2026-03-09T09:00:00Z");
const EFFECTIVE_AT = new Date("2026-03-10T09:00:00Z");
const EARLIER = new Date("2026-01-15T09:00:00Z");
const LATER = new Date("2026-03-20T09:00:00Z");
const EARLIER_OPERATOR = "earlier@ops.test";
const OPERATOR = "operator@ops.test";

/** A workspace whose billing state has been `suspended` since {@link UNPAID_SINCE}. */
async function suspendedWorkspace(
  patch: Partial<TenantSubscription>,
): Promise<string> {
  const tenantId = randomUUID();
  await insertTenant(tenantId);
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    status: "suspended",
    stripeSubscriptionId: null,
    ...patch,
  });
  await recomputeTenantBillingState(tenantId);
  await GetModel(TenantBillingStateModel).update(tenantId, {
    stateSince: UNPAID_SINCE,
  });
  return tenantId;
}

async function journal(
  tenantId: string,
  entry: Partial<OperatorAction>,
): Promise<void> {
  await GetModel(OperatorActionModel)
    .table.insert({
      _id: randomUUID(),
      tenantId,
      action: "workspace.suspend",
      status: "succeeded",
      actorEmail: OPERATOR,
      details: {},
      createdAt: REQUESTED_AT,
      effectiveAt: null,
      ...entry,
    })
    .run();
}

async function suspensionShown(tenantId: string) {
  const { suspendedSince, suspendedBy } = await loadSuspensionImpact(tenantId);
  return { suspendedSince, suspendedBy };
}

describe("who suspended a workspace, and since when", () => {
  it("dates an operator's takeover of an unpaid suspension from the takeover", async () => {
    const tenantId = await suspendedWorkspace({ operatorSuspendedAt: null });
    const operationId = randomUUID();

    await setWorkspaceSuspendedCommand(
      { tenantId, operationId, actor: { id: "operator", email: OPERATOR } },
      true,
    );

    const takeover = await GetModel(OperatorActionModel).get(operationId);
    expect(await suspensionShown(tenantId)).toEqual({
      suspendedSince: takeover?.createdAt.toISOString(),
      suspendedBy: OPERATOR,
    });
    const state = await GetModel(TenantBillingStateModel).findByTenant(
      tenantId,
    );
    expect(state?.stateSince).toEqual(UNPAID_SINCE);
  });

  it("names the operator whose suspension holds, not a later refused or unfinished one", async () => {
    const tenantId = await suspendedWorkspace({
      operatorSuspendedAt: REQUESTED_AT,
    });
    await journal(tenantId, {
      actorEmail: EARLIER_OPERATOR,
      createdAt: EARLIER,
    });
    await journal(tenantId, { status: "reconciliation_required" });
    await journal(tenantId, {
      actorEmail: "refused@ops.test",
      status: "reconciliation_required",
      createdAt: LATER,
    });

    expect(await suspensionShown(tenantId)).toEqual({
      suspendedSince: REQUESTED_AT.toISOString(),
      suspendedBy: OPERATOR,
    });
  });

  it("names nobody for an unpaid suspension that follows a lifted one", async () => {
    const tenantId = await suspendedWorkspace({ operatorSuspendedAt: null });
    await journal(tenantId, { createdAt: EARLIER });

    expect(await suspensionShown(tenantId)).toEqual({
      suspendedSince: UNPAID_SINCE.toISOString(),
      suspendedBy: null,
    });
  });
});

describe("a suspension made before its origin was recorded", () => {
  it.each<[string, Partial<OperatorAction>, Date | null]>([
    ["the date it took effect", { effectiveAt: EFFECTIVE_AT }, EFFECTIVE_AT],
    ["the date it was requested", {}, REQUESTED_AT],
    ["no date when the journal has none", { createdAt: undefined }, null],
  ])("shows the operator with %s", async (_, entry, since) => {
    const tenantId = await suspendedWorkspace({});
    await journal(tenantId, entry);

    expect(await suspensionShown(tenantId)).toEqual({
      suspendedSince: since?.toISOString() ?? null,
      suspendedBy: OPERATOR,
    });
  });

  it("counts as unpaid when an operator reactivated the workspace since", async () => {
    const tenantId = await suspendedWorkspace({});
    await journal(tenantId, { createdAt: EARLIER });
    await journal(tenantId, { action: "workspace.unsuspend" });

    expect(await suspensionShown(tenantId)).toEqual({
      suspendedSince: UNPAID_SINCE.toISOString(),
      suspendedBy: null,
    });
  });
});
