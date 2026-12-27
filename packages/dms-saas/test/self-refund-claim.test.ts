import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { expect, it } from "vitest";
import { TenantSubscriptionModel } from "../src/db";
import { useMongoDatabase } from "./helpers/mongo";

useMongoDatabase();

it("lets one of two refunds asked at once through, and refuses the other", async () => {
  const tenantId = randomUUID();
  const model = GetModel(TenantSubscriptionModel, tenantId);
  await model.insert({
    _id: tenantId,
    status: "active",
    refundRequestedAt: null,
  });

  const claims = await Promise.all([
    model.claimSelfRefund(tenantId),
    model.claimSelfRefund(tenantId),
  ]);

  expect(claims.filter(Boolean)).toEqual([true]);
});
