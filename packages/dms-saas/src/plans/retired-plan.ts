import { GetModel } from "@antelopejs/interface-database-decorators";
import { type Plan, PlanMigrationModel, PlanModel } from "../db";

function isOnSale(plan: Plan): boolean {
  return plan.isActive && !plan.isDeleted;
}

/** The plan each retired plan was last retired to, by id. */
async function loadReplacements(): Promise<Map<string, string>> {
  const retirements = await GetModel(PlanMigrationModel)
    .table.orderBy("createdAt", "asc")
    .pluck("fromPlanId", "toPlanId")
    .run();
  return new Map(
    retirements.map(({ fromPlanId, toPlanId }) => [fromPlanId, toPlanId]),
  );
}

/** Follows retirements from a plan to the first one on sale; none when they stop or loop before it. */
function followRetirements(
  start: Plan,
  plans: Map<string, Plan>,
  replacements: Map<string, string>,
): Plan | undefined {
  const followed = new Set<string>();
  let plan: Plan | undefined = start;
  while (plan && !isOnSale(plan)) {
    if (followed.has(plan._id)) return undefined;
    followed.add(plan._id);
    plan = plans.get(replacements.get(plan._id) ?? "");
  }
  return plan;
}

/**
 * The plan on sale that replaced a retired one, read from the migrations its
 * retirement recorded. A public plan on sale that is named itself was not
 * replaced. A deleted plan is followed only while no plan of the catalogue is
 * named, and only the last one: deleting a plan frees its slug.
 *
 * @param named Picks the plans named, by slug or id, out of plans listed the oldest first
 * @param isOpen Whether the plan found may be used where the name was read
 */
export async function findReplacementPlan(
  named: (plans: Plan[]) => Plan[],
  isOpen: (plan: Plan) => boolean,
): Promise<Plan | undefined> {
  const plans = (await GetModel(PlanModel).getAll()).sort(
    (left, right) => Number(left.createdAt) - Number(right.createdAt),
  );
  const kept = named(plans.filter((plan) => !plan.isDeleted));
  if (kept.some((plan) => isOnSale(plan) && plan.isPublic)) return undefined;
  const retired =
    kept.length > 0
      ? kept
      : named(plans.filter((plan) => plan.isDeleted)).slice(-1);
  if (retired.length === 0) return undefined;
  const replacements = await loadReplacements();
  const plansById = new Map(plans.map((plan) => [plan._id, plan]));
  return retired
    .flatMap((plan) => followRetirements(plan, plansById, replacements) ?? [])
    .find(isOpen);
}
