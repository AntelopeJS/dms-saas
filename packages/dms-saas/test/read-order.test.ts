import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { TenantModel } from "@antelopejs/interface-dms/db";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FeatureModel,
  PlanMigrationModel,
  PlanModel,
  TenantBillingStateModel,
  TenantSubscriptionModel,
} from "../src/db";
import { SaasPlanDeletionController } from "../src/routes/platformOwner/plan-deletion";
import { ProvisioningAttemptModel } from "../src/workspaces/db/provisioning-attempt.model";
import type { ProvisioningAttemptState } from "../src/workspaces/db/provisioning-attempt.table";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { EMPTY_DIRECTORY } from "./helpers/workspace-directory";

useMongoDatabase();

const OWNER = fromPartial<User>({ _id: "operator" });
const MINUTE_MS = 60_000;
const FIRST_DAY = Date.UTC(2026, 0, 1);
const UNRESOLVED_LIMIT = 100;

/** Stores a row `minute` minutes into the first day: an insert stamps its own creation time. */
async function storedAt<Stored>(
  minute: number,
  insert: () => Promise<Stored>,
): Promise<Stored> {
  vi.useFakeTimers({
    toFake: ["Date"],
    now: FIRST_DAY + minute * MINUTE_MS,
  });
  try {
    return await insert();
  } finally {
    vi.useRealTimers();
  }
}

function idsOf(rows: readonly { _id: string }[]): string[] {
  return rows.map((row) => row._id);
}

beforeEach(async () => {
  await Promise.all(
    [
      GetModel(PlanModel),
      GetModel(ProvisioningAttemptModel),
      GetModel(TenantModel),
      GetModel(TenantBillingStateModel),
    ].map((model) => model.table.delete().run()),
  );
});

describe("the plans a screen or a sign-up picks from", () => {
  it.each([
    "findNotDeleted",
    "findActiveNotDeleted",
    "findPubliclyVisible",
  ] as const)(
    "%s lists the oldest first, whatever the ids and the storage order",
    async (read) => {
      const store = (_id: string) => insertPlan({ _id, isPublic: true });
      await storedAt(2, () => store("plan-z"));
      await storedAt(3, () => store("plan-a"));
      await storedAt(1, () => store("plan-m"));

      expect(idsOf(await GetModel(PlanModel)[read]())).toEqual([
        "plan-m",
        "plan-z",
        "plan-a",
      ]);
    },
  );
});

describe("the unresolved provisioning attempts", () => {
  it("lists the oldest first and leaves the newest out of a full page", async () => {
    const store = (_id: string, state: ProvisioningAttemptState) =>
      GetModel(ProvisioningAttemptModel).insert({
        _id,
        state,
        trialIdentityIds: [],
      });
    for (let minute = 1; minute <= UNRESOLVED_LIMIT; minute += 1) {
      await storedAt(minute, () =>
        store(`later-${minute}`, "awaiting_payment"),
      );
    }
    await storedAt(0, () => store("oldest", "reconciliation_required"));

    const listed = idsOf(
      await GetModel(ProvisioningAttemptModel).findUnresolved(),
    );

    expect(listed).toHaveLength(UNRESOLVED_LIMIT);
    expect(listed.slice(0, 3)).toEqual(["oldest", "later-1", "later-2"]);
    expect(listed).not.toContain(`later-${UNRESOLVED_LIMIT}`);
  });
});

describe("the workspaces of a plan being retired", () => {
  const members = { small: 1, large: 4 };

  async function openWorkspace(
    minute: number,
    tenantId: string,
    count: number,
  ): Promise<void> {
    await storedAt(minute, () =>
      GetModel(TenantModel).insert({ _id: tenantId, name: tenantId }),
    );
    await GetModel(TenantBillingStateModel).insert({
      ...EMPTY_DIRECTORY,
      _id: tenantId,
      tenantId,
      billingState: "free",
      deletedAt: null,
      planId: "retired",
      members: count,
    });
  }

  function retireController(): SaasPlanDeletionController {
    return Object.assign(new SaasPlanDeletionController(), {
      planModel: GetModel(PlanModel),
      planMigrationModel: GetModel(PlanMigrationModel),
      featureModel: GetModel(FeatureModel),
      tenantModel: GetModel(TenantModel),
      tenantSubscriptionModel: GetModel(
        TenantSubscriptionModel,
        CROSS_INSTANCE,
      ),
    });
  }

  it("lists the largest first, then the oldest, and previews the first one", async () => {
    await insertPlan({ _id: "retired" });
    await insertPlan({ _id: "target" });
    await openWorkspace(1, "tenant-k", members.small);
    await openWorkspace(3, "tenant-a", members.large);
    await openWorkspace(4, "tenant-z", members.large);
    await openWorkspace(2, "tenant-m", members.large);

    const { rows } = await retireController().impact(OWNER, "retired");
    const { sample } = await retireController().prepare(
      OWNER,
      "retired",
      "target",
    );

    expect(rows.map((row) => row.tenantId)).toEqual([
      "tenant-m",
      "tenant-a",
      "tenant-z",
      "tenant-k",
    ]);
    expect(sample).toEqual({
      workspaceName: "tenant-m",
      members: members.large,
    });
  });
});
