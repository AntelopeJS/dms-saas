import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import {
  type PlanMigration,
  PlanMigrationModel,
  PlanModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../../src/db";
import { planRow } from "./plan-row";
import { seatMembers } from "./workspaces";

/** Stores a pending migration between two fresh flat plans. */
export async function createMigrationJob(
  notifyMembers = false,
): Promise<PlanMigration> {
  const fromPlanId = randomUUID();
  const toPlanId = randomUUID();
  await GetModel(PlanModel).insert(
    [fromPlanId, toPlanId].map((_id) =>
      planRow({
        _id,
        name: _id,
        isActive: true,
        isDeleted: false,
        billingMode: "flat",
        permissions: ["read"],
        paymentProviderRefs: {},
      }),
    ),
  );
  const model = GetModel(PlanMigrationModel);
  const [id] = await model.insert({
    fromPlanId,
    toPlanId,
    status: "pending",
    notifyMembers,
    totalWorkspaces: 0,
    processedWorkspaces: 0,
    processedTenantIds: [],
    failedWorkspaces: [],
  });
  const job = await model.get(id);
  if (!job) throw new Error("Missing migration fixture");
  return job;
}

/** Stores an active subscription on `planId`, seating `seats` members when positive. */
export async function createMigrationSubscription(
  planId: string,
  fields: Partial<TenantSubscription> = {},
  seats = 0,
): Promise<string> {
  const tenantId = randomUUID();
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: randomUUID(),
    planId,
    status: "active",
    stripeSubscriptionId: null,
    ...fields,
  });
  if (seats > 0) await seatMembers(tenantId, seats);
  return tenantId;
}
