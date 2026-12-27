import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { beforeAll, expect, it } from "vitest";
import { FeatureModel } from "../src/db";
import {
  assertFeaturesUnused,
  assertValueTypeKept,
} from "../src/plans/feature-guards";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";

useMongoDatabase();

const FEATURE = randomUUID();
const UNUSED = randomUUID();

beforeAll(async () => {
  await GetModel(FeatureModel).insert(
    [FEATURE, UNUSED].map((_id, order) => ({
      _id,
      valueType: "number" as const,
      order,
    })),
  );
  const parent = await insertPlan({
    _id: randomUUID(),
    features: [{ featureId: FEATURE, value: 5 }],
    isActive: false,
    isDeleted: true,
  });
  await insertPlan({ _id: randomUUID(), inheritsFromPlanId: parent._id });
});

it("keeps a feature a plan on sale inherits from a deleted one", async () => {
  await expect(assertFeaturesUnused([FEATURE])).rejects.toMatchObject({
    status: 409,
  });
  await expect(
    assertValueTypeKept(
      FEATURE,
      { valueType: "boolean" },
      { valueType: "number" },
    ),
  ).rejects.toMatchObject({ status: 409 });
});

it("lets go of a feature no plan resolves", async () => {
  await expect(assertFeaturesUnused([UNUSED])).resolves.toBeUndefined();
});
