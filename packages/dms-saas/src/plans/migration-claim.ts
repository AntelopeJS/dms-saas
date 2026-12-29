import { createHash } from "node:crypto";
import { IsDuplicateKeyError } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { type PlanMigration, PlanMigrationModel } from "../db";

/** What a retirement needs to start the one migration its plan may have. */
export interface MigrationClaim {
  /** The id its migration takes, the same for every retirement that overlaps it. */
  migrationId: string;
  /** Whether a migration of the plan runs or waits for an operator. */
  hasUnsettled: boolean;
}

/**
 * Reads the claim of a retirement. Its migration id derives from the
 * migrations the plan already had, so two retirements that overlap want the
 * same id, and one that follows a settled migration gets a new id. Read it
 * before anything else: a retirement is then refused even when the one that
 * overtook it has already ended.
 *
 * @param fromPlanId Plan being retired
 */
export async function readMigrationClaim(
  fromPlanId: string,
): Promise<MigrationClaim> {
  const earlier = await GetModel(PlanMigrationModel)
    .table.getAll(fromPlanId, "fromPlanId")
    .pluck("_id", "stage")
    .run();
  const earlierIds = earlier.map((migration) => migration._id).sort();
  return {
    migrationId: createHash("sha256")
      .update(JSON.stringify([fromPlanId, ...earlierIds]))
      .digest("hex"),
    hasUnsettled: earlier.some((migration) => migration.stage !== "done"),
  };
}

/**
 * Stores the migration of a claim.
 *
 * @param job The migration, under the id of its claim
 * @returns False when an overlapping retirement stored its own first
 */
export async function insertClaimedMigration(
  job: Partial<PlanMigration> & Pick<PlanMigration, "_id">,
): Promise<boolean> {
  try {
    await GetModel(PlanMigrationModel).insert(job);
    return true;
  } catch (error) {
    if (IsDuplicateKeyError(error)) return false;
    throw error;
  }
}
