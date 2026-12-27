import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { fromPartial } from "@total-typescript/shoehorn";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRuntimeConfig } from "../src/config";
import {
  FeatureModel,
  type Plan,
  PlanMigrationModel,
  PlanModel,
} from "../src/db";
import { SaasPlanDeletionController } from "../src/routes/platformOwner/plan-deletion";
import { SaasRegisterApiController } from "../src/routes/public/register";
import { resolveDefaultPlan } from "../src/workspaces/default-plan";
import { captureLogs } from "./helpers/logging";
import { useMongoDatabase } from "./helpers/mongo";
import { planRow } from "./helpers/plan-row";

useMongoDatabase();
const logs = captureLogs();

const OPERATOR = fromPartial<User>({ _id: "operator" });
const ON_SALE = { isActive: true, isPublic: true, isDeleted: false };
const OFF_SALE = { isActive: false };
const HIDDEN = { isPublic: false };
const DELETED = { isActive: false, isDeleted: true };

/** Stores plans from the oldest to the newest, each under its id as slug unless it names one. */
async function publish(...plans: (Partial<Plan> & { _id: string })[]) {
  const model = GetModel(PlanModel);
  for (const [age, plan] of plans.entries()) {
    await model.insert(
      planRow({
        slug: plan._id,
        name: plan._id,
        price: 20,
        currency: "eur",
        interval: "month",
        billingMode: "flat",
        audience: "any",
        order: 1,
        ...ON_SALE,
        ...plan,
      }),
    );
    const createdAt = new Date(Date.UTC(2026, 0, 1 + age));
    await model.table.get(plan._id).update({ createdAt }).run();
  }
}

/** Records a retirement as the route stored it, `day` days into 2026. */
async function recordRetirement(from: string, to: string, day = 1) {
  const model = GetModel(PlanMigrationModel);
  const [id] = await model.insert([
    { fromPlanId: from, toPlanId: to, status: "completed" },
  ]);
  const createdAt = new Date(Date.UTC(2026, 0, day));
  await model.table.get(id).update({ createdAt }).run();
}

/** Retires a plan through the route, and waits for its migration to end. */
async function retire(from: string, targetPlanId: string, confirmText: string) {
  const controller = new SaasPlanDeletionController();
  controller.planModel = GetModel(PlanModel);
  controller.planMigrationModel = GetModel(PlanMigrationModel);
  controller.featureModel = GetModel(FeatureModel);
  const { migrationId } = await controller.migrateAndDelete(OPERATOR, from, {
    targetPlanId,
    confirmText,
  });
  await vi.waitFor(async () =>
    expect(await GetModel(PlanMigrationModel).get(migrationId)).toMatchObject({
      status: "completed",
    }),
  );
}

/** The plan `/register?plan=<reference>` names, null when it names none. */
async function chosenPlan(reference: string): Promise<string | null> {
  const controller = new SaasRegisterApiController();
  controller.planModel = GetModel(PlanModel);
  const summary = await controller.describeRegistrationPlan(reference, "en");
  return summary.requestedPlan?._id ?? null;
}

beforeEach(async () => {
  await GetModel(PlanModel).table.delete().run();
  await GetModel(PlanMigrationModel).table.delete().run();
  await publish({ _id: "free", price: 0, order: 0 });
});

describe("the sign-up link of a retired plan", () => {
  it("opens the plan it was retired to, by slug and by id, without a workspace on it", async () => {
    await publish({ _id: "plan-team", slug: "team" }, { _id: "pro", price: 0 });
    await retire("plan-team", "pro", "team");

    expect(await chosenPlan("team")).toBe("pro");
    expect(await chosenPlan("plan-team")).toBe("pro");
  });

  it("follows the last retirement of a plan retired twice", async () => {
    await publish({ _id: "team", ...OFF_SALE }, { _id: "a" }, { _id: "b" });
    await recordRetirement("team", "b", 9);
    await recordRetirement("team", "a", 2);

    expect(await chosenPlan("team")).toBe("b");
  });

  it("follows a chain to the plan on sale, through a deleted plan", async () => {
    await publish(
      { _id: "team", ...OFF_SALE },
      { _id: "crew", ...DELETED },
      { _id: "pro" },
    );
    await recordRetirement("team", "crew", 1);
    await recordRetirement("crew", "pro", 2);

    expect(await chosenPlan("team")).toBe("pro");
  });

  it.each([
    ["hidden", HIDDEN],
    ["off sale", OFF_SALE],
    ["deleted", DELETED],
  ])("opens no plan when the target is %s", async (_state, target) => {
    await publish({ _id: "team", ...OFF_SALE }, { _id: "pro", ...target });
    await recordRetirement("team", "pro");

    expect(await chosenPlan("team")).toBeNull();
  });

  it("opens no plan when the retirements loop", async () => {
    await publish({ _id: "team", ...OFF_SALE }, { _id: "crew", ...OFF_SALE });
    await recordRetirement("team", "crew", 1);
    await recordRetirement("crew", "team", 2);

    expect(await chosenPlan("team")).toBeNull();
  });

  it("opens no plan for one taken off sale without a replacement", async () => {
    await publish({ _id: "team", ...OFF_SALE }, { _id: "pro" });

    expect(await chosenPlan("team")).toBeNull();
  });

  it("opens the plan itself once it is back on sale, and no plan while hidden", async () => {
    await publish({ _id: "team" }, { _id: "vip", ...HIDDEN }, { _id: "pro" });
    await recordRetirement("team", "pro");
    await recordRetirement("vip", "pro");

    expect(await chosenPlan("team")).toBe("team");
    expect(await chosenPlan("vip")).toBeNull();
  });
});

describe("a slug several plans had", () => {
  it("names the public plan on sale before a retired one", async () => {
    await publish(
      { _id: "old", slug: "team", ...OFF_SALE },
      { _id: "new", slug: "team" },
      { _id: "pro" },
    );
    await recordRetirement("old", "pro");

    expect(await chosenPlan("team")).toBe("new");
  });

  it("names the one that was retired when the others lead nowhere", async () => {
    await publish(
      { _id: "monthly", slug: "team", ...OFF_SALE },
      { _id: "custom", slug: "team", ...HIDDEN },
      { _id: "yearly", slug: "team", ...OFF_SALE },
      { _id: "pro" },
    );
    await recordRetirement("yearly", "pro");

    expect(await chosenPlan("team")).toBe("pro");
  });

  it("names the last deleted plan until a plan of the catalogue takes it", async () => {
    await publish(
      { _id: "first", slug: "team", ...DELETED },
      { _id: "second", slug: "team", ...DELETED },
      { _id: "a" },
      { _id: "b" },
    );
    await recordRetirement("second", "b", 1);
    await recordRetirement("first", "a", 2);

    expect(await chosenPlan("team")).toBe("b");
    await publish({ _id: "third", slug: "team", ...OFF_SALE });
    expect(await chosenPlan("team")).toBeNull();
  });
});

describe("a defaultPlanSlug that names a retired plan", () => {
  const FREE_PLAN = { price: 0, order: 5 };

  beforeEach(async () => {
    await publish({ _id: "starter", ...FREE_PLAN, ...OFF_SALE });
    setRuntimeConfig({ defaultPlanSlug: "starter" });
  });

  afterEach(() => setRuntimeConfig({}));

  it("gives the plan it was retired to, hidden or not, without a warning", async () => {
    await publish({ _id: "basic", ...FREE_PLAN, ...HIDDEN });
    await recordRetirement("starter", "basic");

    expect((await resolveDefaultPlan())?._id).toBe("basic");
    expect(logs.at("WARN")).toEqual([]);
  });

  it.each([
    ["is paid", { price: 20 }],
    ["is for businesses", { audience: "business" }],
    ["is off sale", OFF_SALE],
  ] as const)(
    "falls back with its warning when the target %s",
    async (_state, target) => {
      await publish({ _id: "basic", ...FREE_PLAN, ...target });
      await recordRetirement("starter", "basic");

      expect((await resolveDefaultPlan())?._id).toBe("free");
      expect(logs.at("WARN")).toEqual([
        [expect.stringContaining('defaultPlanSlug "starter"')],
      ]);
    },
  );

  it("keeps naming a public plan on sale that has the slug", async () => {
    await publish(
      { _id: "basic", ...FREE_PLAN },
      { _id: "paid", slug: "starter" },
    );
    await recordRetirement("starter", "basic");

    expect((await resolveDefaultPlan())?._id).toBe("free");
  });
});
