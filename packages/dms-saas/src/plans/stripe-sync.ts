import { Logging } from "@antelopejs/interface-core/logging";
import { GetModel } from "@antelopejs/interface-database-decorators";
import {
  PLAN_FALLBACK_LOCALE,
  PLAN_INTERVALS,
  type Plan,
  PlanModel,
  type PlanProviderRefs,
} from "../db";
import { localizePlan } from "@antelopejs/interface-dms-saas/plans";
import { getStripeClient, isStripeConfigured } from "../stripe/client";
import {
  isPlanStripeSyncCurrent,
  resolveProductTaxCode,
  syncPlanWithStripe,
} from "../stripe/sync-plan";

const LOG_PREFIX = "[dms-saas:plans]";
const SUPPORTED_INTERVALS = new Set<string>(PLAN_INTERVALS);

/** The part of the plan model syncing a plan writes through. */
export type PlanRefsStore = Pick<PlanModel, "update">;

/** The plan fields a sync reads: callers agreeing on them share one sync. */
const SYNC_INPUT_FIELDS = [
  "_id",
  "createdAt",
  "name",
  "description",
  "price",
  "currency",
  "interval",
  "billingMode",
  "paymentProviderRefs",
] as const satisfies readonly (keyof Plan)[];

const inFlightSyncs = new Map<string, Promise<Plan>>();

function syncInputKey(plan: Plan): string {
  return JSON.stringify(SYNC_INPUT_FIELDS.map((field) => plan[field]));
}

/**
 * Whether a plan is billed through Stripe: it has a price, or it is already
 * linked to a Stripe price its subscriptions may be billed on. A plan priced
 * 0 that never was stays off Stripe.
 */
function isStripeBilledPlan(plan: Plan): boolean {
  return plan.price > 0 || !!plan.paymentProviderRefs?.stripePriceId;
}

function canSyncWithStripe(plan: Plan): boolean {
  return (
    isStripeBilledPlan(plan) &&
    !plan.isDeleted &&
    SUPPORTED_INTERVALS.has(plan.interval)
  );
}

/**
 * The plan as `PlanModel` now reads it, with the refs the sync stored. A copy
 * through the stored row: the plan's texts are accessors a spread would lose.
 */
function storedWithRefs(
  plan: Plan,
  paymentProviderRefs: PlanProviderRefs,
): Plan {
  const stored = PlanModel.fromDatabase({
    ...PlanModel.toDatabase(plan),
    paymentProviderRefs,
  });
  if (!stored) throw new Error(`Plan '${plan._id}' could not be read back`);
  return localizePlan(stored, PLAN_FALLBACK_LOCALE);
}

/**
 * Only the refs are written, so a concurrent edit of the plan is never rolled
 * back; a sync that raced one is out of line again and redone.
 */
async function syncAndStore(store: PlanRefsStore, plan: Plan): Promise<Plan> {
  const taxCode = await resolveProductTaxCode();
  if (isPlanStripeSyncCurrent(plan, taxCode)) return plan;
  const paymentProviderRefs = await syncPlanWithStripe(plan, taxCode);
  await store.update(plan._id, { paymentProviderRefs });
  Logging.Info(
    `${LOG_PREFIX} plan '${plan._id}' synced with Stripe price ${paymentProviderRefs.stripePriceId}`,
  );
  return storedWithRefs(plan, paymentProviderRefs);
}

/**
 * Brings a plan's Stripe product and price in line with the plan and stores
 * the refs, whoever wrote the plan. A plan off Stripe, already in line, or
 * with Stripe not configured is returned untouched. Concurrent calls for the
 * same version of a plan share a single sync. Provider errors propagate.
 *
 * @param plan Plan as stored
 * @param store Plan model the refs are written through
 * @returns The plan with the refs it now holds
 */
export async function syncPlanStripeRefs(
  plan: Plan,
  store: PlanRefsStore = GetModel(PlanModel),
): Promise<Plan> {
  if (!canSyncWithStripe(plan) || !isStripeConfigured()) return plan;
  const key = syncInputKey(plan);
  const running = inFlightSyncs.get(key);
  if (running) return running;
  const sync = syncAndStore(store, plan).finally(() =>
    inFlightSyncs.delete(key),
  );
  inFlightSyncs.set(key, sync);
  return sync;
}

/**
 * {@link syncPlanStripeRefs} for the paths that read a plan to bill or offer
 * it: a failure is logged and the plan returned as stored, so the caller's own
 * checks decide whether it can be billed.
 *
 * @param plan Plan as stored
 * @param store Plan model the refs are written through
 */
export async function ensurePlanStripeRefs(
  plan: Plan,
  store: PlanRefsStore = GetModel(PlanModel),
): Promise<Plan> {
  try {
    return await syncPlanStripeRefs(plan, store);
  } catch (error) {
    Logging.Error(`${LOG_PREFIX} plan '${plan._id}' Stripe sync failed`, error);
    return plan;
  }
}

/**
 * Reads a plan about to be billed, synced with Stripe first.
 *
 * @param planId Id of the plan
 */
export async function loadBillablePlan(
  planId: string,
): Promise<Plan | undefined> {
  const model = GetModel(PlanModel);
  const plan = await model.get(planId);
  return plan && ensurePlanStripeRefs(plan, model);
}

/**
 * Syncs every active plan with Stripe, one at a time. Run once the database is
 * initialised: it links plans written while dms-saas was down or by a module
 * writing the plan table directly, and repairs any sync an earlier failure
 * left behind. A plan Stripe refuses is logged and does not stop the others.
 *
 * @returns Whether every plan is in line with Stripe
 */
export async function reconcilePlansWithStripe(): Promise<boolean> {
  if (!isStripeConfigured()) {
    Logging.Warn(
      `${LOG_PREFIX} Stripe not configured (no secret key, or a placeholder) — skipping plan reconciliation`,
    );
    return false;
  }
  const model = GetModel(PlanModel);
  const plans = await model.findActiveNotDeleted();
  let isInLine = true;
  for (const plan of plans) {
    const synced = await ensurePlanStripeRefs(plan, model);
    if ((await planStripeSyncState(synced)) === "out_of_sync") isInLine = false;
  }
  return isInLine;
}

/**
 * Starts {@link reconcilePlansWithStripe} without waiting for it, logging a
 * failure. Boot does not wait on Stripe, and a plan the pass misses is synced
 * when it is next offered or billed.
 */
export function startPlanReconciliation(): void {
  void reconcilePlansWithStripe().catch((error: unknown) =>
    Logging.Error(`${LOG_PREFIX} Stripe plan reconciliation failed`, error),
  );
}

/**
 * Where a plan stands with Stripe: in line with its terms, waiting for a sync
 * (a write Stripe has not taken yet, or one it refused), billed off Stripe
 * (free and never linked), or billed on Stripe while Stripe is not
 * configured at all.
 */
export type PlanStripeSyncState =
  | "synced"
  | "out_of_sync"
  | "off_stripe"
  | "not_configured";

/**
 * {@link PlanStripeSyncState} of a plan, read from what the last sync
 * recorded: no Stripe call.
 *
 * @param plan Plan as stored
 */
export async function planStripeSyncState(
  plan: Plan,
): Promise<PlanStripeSyncState> {
  if (!isStripeBilledPlan(plan)) return "off_stripe";
  if (!isStripeConfigured()) return "not_configured";
  const taxCode = await resolveProductTaxCode();
  return isPlanStripeSyncCurrent(plan, taxCode) ? "synced" : "out_of_sync";
}

/**
 * Archives the Stripe product of a plan being deleted, so it no longer shows
 * in Stripe as something on sale. A plan never linked, or Stripe not
 * configured, is left alone. Provider errors propagate: the caller keeps the
 * plan as it was.
 *
 * @param plan Plan about to be deleted
 */
export async function archivePlanStripeProduct(plan: Plan): Promise<void> {
  const productId = plan.paymentProviderRefs?.stripeProductId;
  if (!productId || !isStripeConfigured()) return;
  await getStripeClient().products.update(productId, { active: false });
}
