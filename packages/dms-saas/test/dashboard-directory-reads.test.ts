import type { RequestContext } from "@antelopejs/interface-api";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeAll, describe, expect, it } from "vitest";
import {
  TenantBillingStateModel,
  tenantBillingStateTableName,
} from "../src/db";
import { loadDirectoryRows } from "../src/metrics/directory-summary";
import { SaasDashboardController } from "../src/routes/platformOwner/dashboard";
import { useMongoDatabase } from "./helpers/mongo";
import { useQueryGate } from "./helpers/query-gate";
import { EMPTY_DIRECTORY } from "./helpers/workspace-directory";

useMongoDatabase();
const gate = useQueryGate();

const OWNER = fromPartial<User>({ _id: "operator" });

async function publishWorkspace(tenantId: string): Promise<void> {
  await GetModel(TenantBillingStateModel).insert({
    _id: tenantId,
    tenantId,
    planId: "free",
    billingState: "free",
    isComplimentary: false,
    seats: 1,
    members: 1,
    mrrMinor: 0,
    currency: "EUR",
    deletedAt: null,
  });
}

beforeAll(async () => {
  await publishWorkspace("tenant-a");
});

describe("the dashboard's directory reads", () => {
  it("reads the directory once for the cards a page load asks for at once", async () => {
    const controller = new SaasDashboardController();
    const readsBefore = gate.reads(tenantBillingStateTableName);

    await Promise.all([
      controller.headline(OWNER),
      controller.workspacesByStatus(OWNER),
      controller.plansByMrr(OWNER),
    ]);

    expect(gate.reads(tenantBillingStateTableName) - readsBefore).toBe(1);
  });

  it("sees a workspace published after an earlier read", async () => {
    const before = await loadDirectoryRows();
    await publishWorkspace("tenant-b");

    const after = await loadDirectoryRows();

    expect(before.map((row) => row.tenantId)).toEqual(["tenant-a"]);
    expect(after.map((row) => row.tenantId).sort()).toEqual([
      "tenant-a",
      "tenant-b",
    ]);
  });
});

describe("the dashboard's revenue churn", () => {
  it("counts a cancelled workspace the retention job deleted since", async () => {
    const states = GetModel(TenantBillingStateModel);
    await states.upsertForTenant("keeper", "active", undefined, {
      ...EMPTY_DIRECTORY,
      currency: "EUR",
      mrrMinor: 5_000,
    });
    await states.upsertForTenant("leaver", "cancelled", undefined, {
      ...EMPTY_DIRECTORY,
      currency: "EUR",
      previousMrrMinor: 5_000,
      stateSince: new Date("2026-10-15T00:00:00Z"),
    });
    await states.deleteForTenant("leaver");

    const churn = await new SaasDashboardController().churn(
      OWNER,
      fromPartial<RequestContext>({
        url: new URL(
          "https://api.test/api/saas/dashboard/churn?from=2026-10-01T00:00:00Z&to=2026-12-01T00:00:00Z",
        ),
      }),
    );

    expect(churn.value).toBe(50);
  });
});
