import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureModel, PlanMigrationModel, PlanModel } from "../src/db";
import { SaasPlanDeletionController } from "../src/routes/platformOwner/plan-deletion";
import { useMongoDatabase } from "./helpers/mongo";
import { planRow } from "./helpers/plan-row";

useMongoDatabase();

const OPERATOR = fromPartial<User>({ _id: "operator" });
const ALREADY_PENDING = {
  status: 409,
  body: "saas.errors.migration.already_pending",
};

function retireController(): SaasPlanDeletionController {
  const controller = new SaasPlanDeletionController();
  controller.planModel = GetModel(PlanModel);
  controller.planMigrationModel = GetModel(PlanMigrationModel);
  controller.featureModel = GetModel(FeatureModel);
  return controller;
}

/** Retires the plan `team` to `pro` through the route, and returns the migration it started. */
async function retireTeam(controller = retireController()): Promise<string> {
  const { migrationId } = await controller.migrateAndDelete(OPERATOR, "team", {
    targetPlanId: "pro",
    confirmText: "team",
  });
  return migrationId;
}

async function migrationEnd(migrationId: string): Promise<void> {
  await vi.waitFor(async () =>
    expect(await GetModel(PlanMigrationModel).get(migrationId)).toMatchObject({
      status: "completed",
    }),
  );
}

async function storedMigrationIds(): Promise<string[]> {
  const migrations = await GetModel(PlanMigrationModel).getAll();
  return migrations.map((migration) => migration._id);
}

beforeEach(async () => {
  await GetModel(PlanModel).table.delete().run();
  await GetModel(PlanMigrationModel).table.delete().run();
  await GetModel(PlanModel).insert(
    ["team", "pro"].map((_id) =>
      planRow({
        _id,
        slug: _id,
        name: _id,
        price: 0,
        billingMode: "flat",
        isActive: true,
        isDeleted: false,
      }),
    ),
  );
});

describe("two retirements of one plan", () => {
  it("start one migration when they arrive together, and one is refused", async () => {
    const answers = await Promise.allSettled([retireTeam(), retireTeam()]);

    const started = answers.filter((answer) => answer.status === "fulfilled");
    const refused = answers.filter((answer) => answer.status === "rejected");
    expect(await storedMigrationIds()).toHaveLength(1);
    expect(started).toHaveLength(1);
    expect(refused).toMatchObject([{ reason: ALREADY_PENDING }]);
    await migrationEnd(started[0].value);
  });

  it("refuse the one overtaken by the other, even once that one has ended", async () => {
    const overtaken = retireController();
    const features = GetModel(FeatureModel);
    overtaken.featureModel = fromPartial<FeatureModel>({
      getAll: async () => {
        await migrationEnd(await retireTeam());
        return features.getAll();
      },
    });

    await expect(retireTeam(overtaken)).rejects.toMatchObject(ALREADY_PENDING);
    expect(await storedMigrationIds()).toHaveLength(1);
  });

  it("both run when the second follows a settled migration", async () => {
    const first = await retireTeam();
    await migrationEnd(first);

    const second = await retireTeam();

    await migrationEnd(second);
    expect((await storedMigrationIds()).sort()).toEqual([first, second].sort());
  });
});
