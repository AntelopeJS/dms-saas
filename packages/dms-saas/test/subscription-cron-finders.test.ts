import { randomUUID } from "node:crypto";
import { CROSS_INSTANCE, Schema } from "@antelopejs/interface-database";
import {
  type DeepPartial,
  GetModel,
} from "@antelopejs/interface-database-decorators";
import { TENANT_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";
import { beforeEach, describe, expect, it } from "vitest";
import { type TenantSubscription, TenantSubscriptionModel } from "../src/db";
import { defined } from "./helpers/defined";
import { useMongoDatabase } from "./helpers/mongo";
import { BEFORE, CUTOFF } from "./helpers/subscription-fixture";

useMongoDatabase();

beforeEach(async () => {
  await GetModel(TenantSubscriptionModel, CROSS_INSTANCE).table.delete().run();
});

/** Inserts like the tenant's first plan choice: unset fields stay absent. */
async function insertSubscription(row: DeepPartial<TenantSubscription>) {
  const tenantId = randomUUID();
  await defined(Schema.get(TENANT_SCHEMA_NAME)).createInstance(tenantId).run();
  const model = GetModel(TenantSubscriptionModel, tenantId);
  const [id] = await model.insert(row);
  return defined(id);
}

async function absentNullAndSet(
  field: keyof TenantSubscription,
  row: DeepPartial<TenantSubscription>,
) {
  const absent = await insertSubscription(row);
  const stored = await GetModel(TenantSubscriptionModel, CROSS_INSTANCE)
    .table.get(absent)
    .run();
  expect(stored).not.toHaveProperty(field);
  return {
    absent,
    nulled: await insertSubscription({ ...row, [field]: null }),
    set: await insertSubscription({ ...row, [field]: BEFORE }),
  };
}

const ids = (rows: { _id: string }[]) => rows.map((row) => row._id).sort();

describe("cron finders on subscriptions without the field they test", () => {
  const model = () => GetModel(TenantSubscriptionModel, CROSS_INSTANCE);

  it("finds only started deletions and cancelled rows past the retention cutoff", async () => {
    const { set } = await absentNullAndSet("deletionStartedAt", {
      status: "active",
    });
    const expired = await insertSubscription({ status: "cancelled" });
    await model().table.get(expired).update({ updatedAt: BEFORE }).run();
    await insertSubscription({ status: "cancelled" });
    expect(ids(await model().findCancelledUpdatedBefore(CUTOFF))).toEqual(
      [set, expired].sort(),
    );
  });

  it("finds only free access with an end date past the cutoff", async () => {
    const { set } = await absentNullAndSet("freeUntil", {
      status: "active",
      stripeSubscriptionId: null,
    });
    expect(ids(await model().findExpiredFreeBefore(CUTOFF))).toEqual([set]);
    expect(
      ids(await model().findFreeEndingBetween(new Date(0), CUTOFF)),
    ).toEqual([set]);
  });

  it("finds only past-due rows with a dunning clock past the cutoff", async () => {
    const { set } = await absentNullAndSet("pastDueSince", {
      status: "past_due",
    });
    expect(ids(await model().findPastDueSinceBefore(CUTOFF))).toEqual([set]);
  });
});
