import type Stripe from "stripe";
import { assert } from "@antelopejs/interface-api-util";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { UserModel } from "@antelopejs/interface-dms/auth/db";
import { TenantModel } from "@antelopejs/interface-dms/db";
import {
  FeatureModel,
  type PlanMigration,
  PlanModel,
  TenantSubscriptionModel,
} from "../../db";
import { localizeFeature } from "../../plans";
import type { FeatureNames } from "../../plans/migration-blocks";
import {
  type MigrationDetailContext,
  type MigrationPlanRef,
  type MigrationWorkspaceView,
  migrationAbilities,
  migrationTotals,
  migrationWorkspaces,
} from "../../plans/migration-detail";
import {
  type MigrationWorkspaceRow,
  type StripeReading,
  type StripeSide,
  type WorkspaceSubscriptionRef,
  migrationWorkspaceRows,
} from "../../plans/migration-workspaces";
import { getStripeClient, isStripeConfigured } from "../../stripe/client";
import { stripeObjectUrl } from "../../stripe/dashboard-links";
import { newestByWorkspace } from "../../utils/workspace-records";

const HTTP_CONFLICT = 409;
const ENDED_STATUS = "canceled";

/** A plan as a migration names it, priced while the plan still exists. */
async function planRef(
  planId: string,
  name: string,
): Promise<MigrationPlanRef> {
  const plan = await GetModel(PlanModel).get(planId);
  return {
    _id: planId,
    name,
    price: plan?.price ?? null,
    currency: plan?.currency ?? null,
  };
}

async function workspaceNames(
  tenantIds: string[],
): Promise<Map<string, string>> {
  const tenants = await GetModel(TenantModel).getMany(tenantIds);
  const names = new Map(tenants.map((tenant) => [tenant._id, tenant.name]));
  return new Map(tenantIds.map((id) => [id, names.get(id) ?? id]));
}

function capturedTenantIds(migration: PlanMigration): string[] {
  return (
    migration.snapshot?.tenantIds ??
    migration.tenantOutcomes.map((row) => row.tenantId)
  );
}

function mentionedPeople(migration: PlanMigration): string[] {
  const ids = [
    migration.initiatedBy,
    migration.reconciledBy,
    ...migration.tenantOutcomes.map((row) => row.resolvedBy),
  ];
  return [...new Set(ids.filter((id): id is string => Boolean(id)))];
}

async function peopleNames(userIds: string[]): Promise<Map<string, string>> {
  const users = await Promise.all(
    userIds.map((id) => GetModel(UserModel).get(id)),
  );
  return new Map(
    userIds.map((id, index) => [
      id,
      users[index]?.name || users[index]?.email || id,
    ]),
  );
}

/**
 * A migration with everything its detail blocks name: its plans, the names
 * of its workspaces and of the operators it mentions, its counts and what it
 * allows.
 *
 * @param migration The migration
 */
export async function loadMigrationContext(
  migration: PlanMigration,
): Promise<MigrationDetailContext> {
  const totals = migrationTotals(migration);
  const [from, to, names, people] = await Promise.all([
    planRef(migration.fromPlanId, migration.fromPlanName),
    planRef(migration.toPlanId, migration.toPlanName),
    workspaceNames(capturedTenantIds(migration)),
    peopleNames(mentionedPeople(migration)),
  ]);
  return {
    migration,
    from,
    to,
    totals,
    abilities: migrationAbilities(migration, totals),
    workspaces: migrationWorkspaces(migration, names),
    people,
  };
}

/** The Stripe subscription of each workspace that has one, in one read. */
async function subscriptionRefs(
  tenantIds: string[],
): Promise<Map<string, WorkspaceSubscriptionRef>> {
  const rows = await GetModel(TenantSubscriptionModel, CROSS_INSTANCE)
    .table.getAll(tenantIds, "_instance")
    .run();
  return newestByWorkspace(rows, ({ stripeSubscriptionId: id }) =>
    id ? { id, url: stripeObjectUrl("subscriptions", id) } : undefined,
  );
}

/** The workspace table's rows, each with its Stripe subscription. */
export async function loadWorkspaceRows(
  context: MigrationDetailContext,
): Promise<MigrationWorkspaceRow[]> {
  const subscriptions = await subscriptionRefs(
    context.workspaces.map((view) => view.tenantId),
  );
  return migrationWorkspaceRows(context, subscriptions);
}

/** Every feature's name in `locale`, by key. */
export async function loadFeatureNames(locale: string): Promise<FeatureNames> {
  const features = await GetModel(FeatureModel).getAll();
  return new Map(
    features.map((feature) => [
      feature._id,
      localizeFeature(feature, locale).displayName,
    ]),
  );
}

/**
 * The uncertain workspace an operator is about to settle; a workspace that
 * is not (any more) uncertain cannot be settled by hand.
 */
export function uncertainView(
  context: MigrationDetailContext,
  tenantId: string,
): MigrationWorkspaceView {
  const view = context.workspaces.find((row) => row.tenantId === tenantId);
  assert(
    view?.isUncertain && context.abilities.canResolve,
    HTTP_CONFLICT,
    "saas.errors.migration.workspace_not_uncertain",
  );
  return view;
}

/**
 * The plan a Stripe price bills. A price the plan no longer sells is on no
 * plan row, and still names its plan in its metadata.
 */
async function planByStripePrice(
  price: Stripe.Price,
): Promise<MigrationPlanRef | null> {
  const plans = await GetModel(PlanModel).findNotDeleted();
  const plan = plans.find(
    (row) =>
      row.paymentProviderRefs?.stripePriceId === price.id ||
      row._id === price.metadata.planId,
  );
  return plan ? planRef(plan._id, plan.name) : null;
}

function stripeSide(
  migration: PlanMigration,
  plan: MigrationPlanRef | null,
): StripeSide {
  if (!plan) return "other";
  if (plan._id === migration.toPlanId) return "target";
  if (plan._id === migration.fromPlanId) return "source";
  return "other";
}

/**
 * A subscription Stripe ended bills nothing: what a move to a free plan
 * leaves, and no plan at all when the target is a paid one.
 */
function endedReading(
  migration: PlanMigration,
  reading: StripeReading,
): StripeReading {
  if (migration.snapshot?.target.stripePriceId !== null) return reading;
  return {
    ...reading,
    stripePlan: "target",
    stripePlanName: migration.toPlanName,
  };
}

async function readStripePlan(
  migration: PlanMigration,
  reading: StripeReading,
): Promise<StripeReading> {
  if (!isStripeConfigured() || !reading.stripeSubscriptionId) {
    return { ...reading, stripePlan: "unavailable" };
  }
  try {
    const subscription = await getStripeClient().subscriptions.retrieve(
      reading.stripeSubscriptionId,
    );
    if (subscription.status === ENDED_STATUS) {
      return endedReading(migration, reading);
    }
    const price = subscription.items.data[0]?.price;
    const plan = price ? await planByStripePrice(price) : null;
    return {
      ...reading,
      stripePlan: stripeSide(migration, plan),
      stripePlanName: plan?.name ?? null,
    };
  } catch {
    return { ...reading, stripePlan: "unavailable" };
  }
}

/**
 * Which plan Stripe bills a workspace on right now, next to the one the DMS
 * holds, to settle an uncertain move on a reading rather than a guess.
 *
 * @param migration The migration
 * @param tenantId The workspace
 */
export async function readStripe(
  migration: PlanMigration,
  tenantId: string,
): Promise<StripeReading> {
  const subscription = await GetModel(
    TenantSubscriptionModel,
    tenantId,
  ).findOne();
  const dmsPlan = subscription?.planId
    ? await GetModel(PlanModel).get(subscription.planId)
    : undefined;
  const subscriptionId = subscription?.stripeSubscriptionId ?? null;
  const reading: StripeReading = {
    stripeSubscriptionId: subscriptionId,
    stripeUrl: subscriptionId
      ? stripeObjectUrl("subscriptions", subscriptionId)
      : null,
    stripePlan: "none",
    stripePlanName: null,
    dmsPlanName: dmsPlan?.name ?? null,
  };
  if (!subscriptionId) return reading;
  return readStripePlan(migration, reading);
}
