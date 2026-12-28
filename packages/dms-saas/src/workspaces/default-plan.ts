import { Logging } from "@antelopejs/interface-core/logging";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { TenantModel } from "@antelopejs/interface-dms/db";
import { runTenantLifecycleOperation } from "@antelopejs/interface-dms/tenant-lifecycle";
import { recomputeTenantBillingState } from "../billing-state";
import { getDefaultPlanSlug } from "../config";
import {
  type Plan,
  type PlanAudience,
  PlanModel,
  TenantSubscriptionModel,
} from "../db";
import { findReplacementPlan } from "../plans/retired-plan";
import { isFreePlan } from "./free-plan";

const LOG_PREFIX = "[dms-saas:default-plan]";
const ACTIVE_STATUS = "active" as const;
const INSTANCE_FIELD = "_instance";
/**
 * A workspace that falls back on the default plan has no billing identity yet,
 * so a plan reserved to businesses cannot be the one it lands on.
 */
const DEFAULT_PLAN_AUDIENCES = new Set<PlanAudience>(["any", "individual"]);

function isDefaultPlanCandidate(plan: Plan): boolean {
  return (
    plan.isActive &&
    !plan.isDeleted &&
    isFreePlan(plan) &&
    DEFAULT_PLAN_AUDIENCES.has(plan.audience)
  );
}

/**
 * Picks the plan a workspace without one falls back on.
 *
 * @param plans Catalogue to choose from
 * @param configuredSlug Operator's explicit choice, honoured when it names a
 *   usable free plan
 * @returns The configured plan, else the lowest-ordered active free plan open
 *   to individuals, else null when the catalogue has none
 */
export function selectDefaultPlan(
  plans: Plan[],
  configuredSlug?: string,
): Plan | null {
  const candidates = plans
    .filter(isDefaultPlanCandidate)
    .sort((left, right) => left.order - right.order);
  if (!configuredSlug) return candidates[0] ?? null;
  const configured = candidates.find((plan) => plan.slug === configuredSlug);
  if (!configured) {
    Logging.Warn(
      `${LOG_PREFIX} defaultPlanSlug "${configuredSlug}" names no active free plan; falling back to the lowest-ordered one`,
    );
  }
  return configured ?? candidates[0] ?? null;
}

/**
 * The billing page covers a plan-less workspace on every read: without this
 * latch, an empty catalogue would log once per page view.
 */
let hasWarnedMissingPlan = false;

/** The default plan that replaced the one `defaultPlanSlug` names, once that one is retired. */
async function findConfiguredReplacement(
  plans: Plan[],
  configuredSlug: string | undefined,
): Promise<Plan | undefined> {
  const isConfigured = (plan: Plan) => plan.slug === configuredSlug;
  if (!configuredSlug) return undefined;
  if (plans.filter(isDefaultPlanCandidate).some(isConfigured)) return undefined;
  return findReplacementPlan(
    (catalogue) => catalogue.filter(isConfigured),
    isDefaultPlanCandidate,
  );
}

/** The catalogue's default free plan, or null when it offers none. */
export async function resolveDefaultPlan(): Promise<Plan | null> {
  const plans = await GetModel(PlanModel).findActiveNotDeleted();
  const configuredSlug = getDefaultPlanSlug();
  const plan =
    (await findConfiguredReplacement(plans, configuredSlug)) ??
    selectDefaultPlan(plans, configuredSlug);
  if (plan) hasWarnedMissingPlan = false;
  return plan;
}

function logMissingDefaultPlan(): void {
  if (hasWarnedMissingPlan) return;
  hasWarnedMissingPlan = true;
  Logging.Warn(
    `${LOG_PREFIX} the catalogue has no active free plan: workspaces without a subscription stay plan-less until one is published`,
  );
}

async function insertDefaultSubscription(
  tenantId: string,
  plan: Plan,
): Promise<boolean> {
  const model = GetModel(TenantSubscriptionModel, tenantId);
  if (await model.findOne()) return false;
  const now = new Date();
  try {
    await model.insert([
      {
        _id: tenantId,
        planId: plan._id,
        status: ACTIVE_STATUS,
        isComplimentary: false,
        paidUsagePeriods: [],
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        stripeCheckoutSessionId: null,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
      },
    ]);
  } catch (error) {
    if (await model.findOne()) return false;
    throw error;
  }
  return true;
}

/**
 * Attaches the default free plan to a workspace that has no subscription at
 * all. A workspace holding any subscription row — paid, pending checkout,
 * suspended — is left untouched, so calling this again is a no-op.
 *
 * @param tenantId Workspace to cover
 * @param plan Default plan already resolved by the caller; resolved here when
 *   omitted
 * @returns Whether a subscription was created
 */
export async function ensureDefaultSubscription(
  tenantId: string,
  plan?: Plan | null,
): Promise<boolean> {
  const defaultPlan = plan === undefined ? await resolveDefaultPlan() : plan;
  if (!defaultPlan) {
    logMissingDefaultPlan();
    return false;
  }
  const isAttached = await runTenantLifecycleOperation(tenantId, () =>
    insertDefaultSubscription(tenantId, defaultPlan),
  );
  if (isAttached) await recomputeTenantBillingState(tenantId);
  return isAttached;
}

/** One workspace mid-deletion must not keep every other one plan-less. */
async function attachToTenant(tenantId: string, plan: Plan): Promise<boolean> {
  try {
    return await ensureDefaultSubscription(tenantId, plan);
  } catch (error) {
    Logging.Error(`${LOG_PREFIX} could not cover workspace ${tenantId}`, error);
    return false;
  }
}

/** The workspaces holding a subscription row, whatever its status. */
async function loadCoveredTenantIds(): Promise<Set<string>> {
  const rows = await GetModel(TenantSubscriptionModel, CROSS_INSTANCE)
    .table.group(INSTANCE_FIELD, (_subscriptions, tenantId) => ({
      tenantId: tenantId.cast<string>(),
    }))
    .run();
  return new Set(rows.map(({ tenantId }) => tenantId));
}

async function attachToUncoveredWorkspaces(plan: Plan): Promise<number> {
  const [tenants, covered] = await Promise.all([
    GetModel(TenantModel).table.pluck("_id").run(),
    loadCoveredTenantIds(),
  ]);
  let attachedCount = 0;
  for (const tenant of tenants) {
    if (
      tenant._id &&
      !covered.has(tenant._id) &&
      (await attachToTenant(tenant._id, plan))
    ) {
      attachedCount++;
    }
  }
  if (attachedCount > 0) {
    Logging.Info(
      `${LOG_PREFIX} attached plan "${plan.slug}" to ${attachedCount} workspace(s)`,
    );
  }
  return attachedCount;
}

/**
 * Runs a write to the plan catalogue. When it changes the default plan — the
 * first free plan is published, or another plan becomes the default — the new
 * default is attached, once, to every workspace that has no subscription. A
 * workspace is otherwise covered at its creation, so nothing replays this on
 * a start or a cron.
 *
 * @param write The catalogue write
 * @returns What the write returned
 */
export async function withDefaultPlanChange<T>(
  write: () => Promise<T>,
): Promise<T> {
  const previous = await resolveDefaultPlan();
  const result = await write();
  const current = await resolveDefaultPlan();
  if (current && current._id !== previous?._id) {
    await attachToUncoveredWorkspaces(current);
  }
  return result;
}
