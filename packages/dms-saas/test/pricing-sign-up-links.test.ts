import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeEach, expect, it } from "vitest";
import { planReference } from "../frontend-vue/app/build/public/pricing";
import { FeatureModel, type Plan, PlanModel } from "../src/db";
import { SaasPlansApiController } from "../src/routes/platformOwner/plans";
import { SaasPricingController } from "../src/routes/public/pricing";
import { SaasRegisterApiController } from "../src/routes/public/register";
import { useMongoDatabase } from "./helpers/mongo";
import { planRow } from "./helpers/plan-row";

useMongoDatabase();

const OPERATOR = fromPartial<User>({ _id: "operator" });

async function publish(fields: Partial<Plan>): Promise<void> {
  await GetModel(PlanModel).insert(
    planRow({
      price: 20,
      currency: "eur",
      interval: "month",
      audience: "any",
      order: 1,
      isActive: true,
      isPublic: true,
      isDeleted: false,
      ...fields,
    }),
  );
}

/** The plan whose sign-up opens, by the plan picked on Pricing. */
async function signUpsFromPricing(): Promise<Record<string, string>> {
  const pricing = new SaasPricingController();
  const register = new SaasRegisterApiController();
  pricing.planModel = register.planModel = GetModel(PlanModel);
  const { plans } = await pricing.getPricing("en");
  const opened = await Promise.all(
    plans.map(async (picked) => {
      const { plan, requestedPlan } = await register.describeRegistrationPlan(
        planReference(picked, plans),
        "en",
      );
      return [picked._id, (requestedPlan ?? plan)._id] as const;
    }),
  );
  return Object.fromEntries(opened);
}

beforeEach(async () => {
  await GetModel(PlanModel).table.delete().run();
  await publish({ _id: "plan-free", slug: "free", price: 0, order: 0 });
});

it("opens the plan picked when stored plans share a slug, one of them as its id", async () => {
  const team = { slug: "team", name: "Team" };
  await publish({ ...team, _id: "a", createdAt: new Date("2026-01-01") });
  await publish({
    ...team,
    _id: "b",
    interval: "year",
    createdAt: new Date("2026-01-02"),
  });
  await publish({ ...team, _id: "team", createdAt: new Date("2026-01-03") });

  await expect(signUpsFromPricing()).resolves.toEqual({
    "plan-free": "plan-free",
    a: "a",
    b: "b",
    team: "team",
  });
});

it("opens the plan picked when two plans of one name are created at once", async () => {
  const controller = new SaasPlansApiController();
  controller.planModel = GetModel(PlanModel);
  controller.featureModel = GetModel(FeatureModel);
  const team = { name: { en: "Team" }, interval: "month" } as const;
  const created = await Promise.all([
    controller.create(OPERATOR, team),
    controller.create(OPERATOR, team),
  ]);

  await expect(signUpsFromPricing()).resolves.toMatchObject(
    Object.fromEntries(created.map(({ _id }) => [_id, _id])),
  );
});
