import { GetModel } from "@antelopejs/interface-database-decorators";
import { type Plan, PlanModel } from "../db";

export * from "@antelopejs/interface-dms-saas/plans";
export * from "./platform-support";
export * from "./seat-capacity";
export * from "./seat-hooks";
export * from "./seat-sync";
export * from "./stripe-sync";

/** Loads a plan by id, or null when `planId` is missing or unknown. */
export async function loadPlan(
  planId: string | null | undefined,
): Promise<Plan | null> {
  if (!planId) return null;
  return (await GetModel(PlanModel).get(planId)) ?? null;
}
