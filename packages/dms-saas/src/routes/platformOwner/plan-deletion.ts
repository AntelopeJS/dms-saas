import {
  Controller,
  Get,
  HTTPResult,
  JSONBody,
  Parameter,
  Post,
} from "@antelopejs/interface-api";
import { assert } from "@antelopejs/interface-api-util";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel, Model } from "@antelopejs/interface-database-decorators";
import { Logging } from "@antelopejs/interface-core/logging";
import { AuthOwnerOnly } from "@antelopejs/interface-dms/auth";
import type { User } from "@antelopejs/interface-dms/auth/db";
import {
  type Tenant,
  TenantMemberModel,
  TenantModel,
} from "@antelopejs/interface-dms/db";
import {
  type BillingState,
  type Feature,
  FeatureModel,
  type Plan,
  type PlanMigration,
  type PlanMigrationPermissionDiff,
  type PlanMigrationReason,
  type ResolvedPlanInheritance,
  PlanMigrationModel,
  PlanModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../../db";
import {
  type PlanUsageRow,
  isBilledSubscription,
  loadPlanUsageRows,
  normalisedMonthlyAmount,
} from "../../plans/catalogue-usage";
import {
  type FeatureChange,
  type PlanChangeKind,
  changeKind,
  diffPlanFeatures,
  memberCapChange,
  migrationFeatureDiff,
} from "../../plans/plan-diff";
import {
  insertClaimedMigration,
  readMigrationClaim,
} from "../../plans/migration-claim";
import { getRowInstance } from "../../utils/row-instance";
import { liveStripeSubscriptionId } from "../../workspaces/first-payment";
import { isFreePlan } from "../../workspaces/free-plan";
import { processPlanMigrationJob } from "../../workers";
import { loadSellablePlan } from "../tenant/tenant-plan-ops";

const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const PAST_DUE_STATUS = "past_due";
const CONFIRM_TEXT_FIELD = "confirmText";
const CONFIRM_TEXT_MISMATCH = "$saas.errors.plan.retire_confirm_mismatch";
const MIGRATION_PENDING = "saas.errors.migration.already_pending";
const RETIRE_REASON: PlanMigrationReason = "plan_retired";

/** The migration a retirement started. */
interface RetireResult {
  migrationId: string;
}

interface RetireBody {
  targetPlanId: string;
  notifyMembers?: boolean;
  confirmText?: string;
}

/** A plan as the retire dialog names it. */
interface RetirePlanSummary {
  _id: string;
  name: string;
  slug: string;
  price: number;
  currency: string;
  interval: Plan["interval"];
  billingMode: Plan["billingMode"];
  maxMembers: number;
}

/** One workspace on the plan being retired. */
interface RetireWorkspace {
  tenantId: string;
  name: string;
  members: number;
  status: BillingState;
  renewsAt: Date | null;
}

/** Step 1 of the retire dialog: who is on the plan, and what they pay. */
interface RetireImpact {
  plan: RetirePlanSummary;
  workspaces: number;
  paying: number;
  pastDue: number;
  members: number;
  mrr: number;
  firstRenewal: Date | null;
  lastRenewal: Date | null;
  rows: RetireWorkspace[];
  /**
   * Workspaces on other plans scheduled to switch to this one: the migration
   * redirects their scheduled change to its target.
   */
  scheduled: number;
  targets: RetirePlanSummary[];
  hasOpenMigration: boolean;
}

/** A permission gained or lost, named as the roles editor names it. */
interface PermissionChange {
  id: string;
  kind: PlanChangeKind;
}

/** Step 2: what changes for the workspaces moving to the target plan. */
interface RetirePreparation {
  target: RetirePlanSummary;
  features: FeatureChange[];
  members: { from: number; to: number; kind: PlanChangeKind; above: number };
  price: { kind: PlanChangeKind };
  permissions: PermissionChange[];
  recipients: number;
  sample: { workspaceName: string; members: number } | null;
}

/** A workspace in one of these states has no access until it pays or subscribes. */
const UNPAID_STATUSES: ReadonlySet<TenantSubscription["status"]> = new Set([
  "cancelled",
  "pending_payment",
]);

/** Whether a paid plan given to the workspace would be billed to nobody. */
function wouldBeUnbilled(subscription: TenantSubscription): boolean {
  return (
    !subscription.isComplimentary &&
    !UNPAID_STATUSES.has(subscription.status) &&
    !liveStripeSubscriptionId(subscription)
  );
}

interface PlanWorkspace {
  usage: PlanUsageRow;
  tenant: Tenant | undefined;
}

function creationTime(tenant: Tenant | undefined): number {
  return tenant?.createdAt.getTime() ?? Number.MAX_SAFE_INTEGER;
}

function byMembersThenAge(left: PlanWorkspace, right: PlanWorkspace): number {
  return (
    right.usage.members - left.usage.members ||
    creationTime(left.tenant) - creationTime(right.tenant)
  );
}

function summarisePlan(plan: Plan): RetirePlanSummary {
  return {
    _id: plan._id,
    name: plan.name,
    slug: plan.slug,
    price: plan.price,
    currency: plan.currency,
    interval: plan.interval,
    billingMode: plan.billingMode,
    maxMembers: plan.maxMembers,
  };
}

function renewalRange(rows: RetireWorkspace[]): [Date | null, Date | null] {
  const dates = rows
    .map((row) => row.renewsAt?.getTime())
    .filter((time): time is number => time !== undefined)
    .sort((left, right) => left - right);
  if (dates.length === 0) return [null, null];
  return [new Date(dates[0]), new Date(dates[dates.length - 1])];
}

function monthlyRevenue(plan: Plan, rows: PlanUsageRow[]): number {
  return rows
    .filter(isBilledSubscription)
    .reduce(
      (total, row) => total + normalisedMonthlyAmount(plan, row.seats),
      0,
    );
}

/**
 * How the member cap changes, and how many workspaces end up above it (they
 * keep their members but cannot invite).
 */
export function memberCapDiff(
  fromPlan: Pick<Plan, "maxMembers">,
  toPlan: Pick<Plan, "maxMembers">,
  usage: Pick<PlanUsageRow, "seats">[],
): RetirePreparation["members"] {
  const isCapped = toPlan.maxMembers >= 0;
  return {
    from: fromPlan.maxMembers,
    to: toPlan.maxMembers,
    kind: memberCapChange(fromPlan.maxMembers, toPlan.maxMembers),
    above: isCapped
      ? usage.filter((row) => row.seats > toPlan.maxMembers).length
      : 0,
  };
}

function permissionChanges(from: string[], to: string[]): PermissionChange[] {
  const fromSet = new Set(from);
  const toSet = new Set(to);
  return [
    ...from
      .filter((id) => !toSet.has(id))
      .map((id) => ({ id, kind: "lost" as const })),
    ...to
      .filter((id) => !fromSet.has(id))
      .map((id) => ({ id, kind: "gained" as const })),
  ];
}

interface MigrationJobInput {
  migrationId: string;
  fromPlan: Plan;
  targetPlan: Plan;
  notifyMembers: boolean;
  initiatedBy: string;
  fromAccess: ResolvedPlanInheritance;
  toAccess: ResolvedPlanInheritance;
  catalogue: Feature[];
}

function permissionDiff(
  from: string[],
  to: string[],
): PlanMigrationPermissionDiff {
  const changes = permissionChanges(from, to);
  const idsOf = (kind: PlanChangeKind) =>
    changes.filter((row) => row.kind === kind).map((row) => row.id);
  const toSet = new Set(to);
  return {
    removed: idsOf("lost"),
    added: idsOf("gained"),
    unchanged: from.filter((id) => toSet.has(id)),
  };
}

/** The executor sets the workspace count once it froze the snapshot. */
function buildMigrationJobPayload(
  input: MigrationJobInput,
): Partial<PlanMigration> & Pick<PlanMigration, "_id"> {
  return {
    _id: input.migrationId,
    fromPlanId: input.fromPlan._id,
    toPlanId: input.targetPlan._id,
    fromPlanName: input.fromPlan.name,
    toPlanName: input.targetPlan.name,
    reason: RETIRE_REASON,
    notifyMembers: input.notifyMembers,
    status: "pending",
    totalWorkspaces: 0,
    processedWorkspaces: 0,
    processedTenantIds: [],
    failedWorkspaces: [],
    initiatedBy: input.initiatedBy,
    permissionDiff: permissionDiff(
      input.fromAccess.permissions,
      input.toAccess.permissions,
    ),
    featureDiff: migrationFeatureDiff(
      diffPlanFeatures(
        sortedCatalogue(input.catalogue),
        input.fromAccess.features,
        input.toAccess.features,
      ),
    ),
    startedAt: null,
    completedAt: null,
    createdAt: new Date(),
  };
}

function sortedCatalogue(catalogue: Feature[]): Feature[] {
  return [...catalogue].sort((a, b) => a.order - b.order);
}

/**
 * Retiring a plan: what it would take with it, what changes for its
 * workspaces on the target plan, and the snapshot migration that moves them.
 */
export class SaasPlanDeletionController extends Controller(
  "/api/saas/plans-deletion",
) {
  @Model(PlanModel)
  declare planModel: PlanModel;

  @Model(FeatureModel)
  declare featureModel: FeatureModel;

  @Model(PlanMigrationModel)
  declare planMigrationModel: PlanMigrationModel;

  @Model(TenantSubscriptionModel, CROSS_INSTANCE)
  declare tenantSubscriptionModel: TenantSubscriptionModel;

  @Model(TenantModel)
  declare tenantModel: TenantModel;

  private async loadPlan(id: string): Promise<Plan> {
    const plan = await this.planModel.get(id);
    assert(plan, HTTP_NOT_FOUND, "saas.errors.plan.source_not_found");
    return plan;
  }

  /** The workspaces on the plan, sorted by {@link byMembersThenAge}. */
  private async largestFirst(usage: PlanUsageRow[]): Promise<PlanWorkspace[]> {
    const tenants = await this.tenantModel.getMany(
      usage.map((row) => row.tenantId),
    );
    const byId = new Map(tenants.map((tenant) => [tenant._id, tenant]));
    return usage
      .map((row) => ({ usage: row, tenant: byId.get(row.tenantId) }))
      .sort(byMembersThenAge);
  }

  private async describeWorkspaces(
    planId: string,
    usage: PlanUsageRow[],
  ): Promise<RetireWorkspace[]> {
    const [subscriptions, workspaces] = await Promise.all([
      this.tenantSubscriptionModel.findByPlan(planId),
      this.largestFirst(usage),
    ]);
    const byTenant = new Map(
      subscriptions.map((row) => [getRowInstance(row), row]),
    );
    return workspaces.map(({ usage: row, tenant }) => ({
      tenantId: row.tenantId,
      name: tenant?.name ?? row.tenantId,
      members: row.members,
      status: row.status,
      renewsAt: byTenant.get(row.tenantId)?.currentPeriodEnd ?? null,
    }));
  }

  private async retireTargets(fromPlanId: string): Promise<Plan[]> {
    const plans = await this.planModel.findActiveNotDeleted();
    return plans
      .filter((plan) => plan._id !== fromPlanId)
      .sort((left, right) => left.order - right.order);
  }

  /** Step 1 of the retire dialog: the workspaces, members and MRR at stake. */
  @Get("/:fromPlanId/impact")
  async impact(
    @AuthOwnerOnly() _user: User,
    @Parameter("fromPlanId") fromPlanId: string,
  ): Promise<RetireImpact> {
    const plan = await this.loadPlan(fromPlanId);
    const usage = await loadPlanUsageRows(fromPlanId);
    const [rows, targets, hasOpenMigration, scheduledIds] = await Promise.all([
      this.describeWorkspaces(fromPlanId, usage),
      this.retireTargets(fromPlanId),
      this.planMigrationModel.existsUnsettledForPlan(fromPlanId),
      this.scheduledTenantIds(fromPlanId),
    ]);
    const [firstRenewal, lastRenewal] = renewalRange(rows);
    return {
      plan: summarisePlan(plan),
      workspaces: rows.length,
      paying: usage.filter(isBilledSubscription).length,
      pastDue: usage.filter((row) => row.status === PAST_DUE_STATUS).length,
      members: usage.reduce((total, row) => total + row.members, 0),
      mrr: monthlyRevenue(plan, usage),
      firstRenewal,
      lastRenewal,
      rows,
      scheduled: scheduledIds.length,
      targets: targets.map(summarisePlan),
      hasOpenMigration,
    };
  }

  /** Workspaces on another plan whose scheduled change lands on this one. */
  private async scheduledTenantIds(planId: string): Promise<string[]> {
    const scheduled =
      await this.tenantSubscriptionModel.findByPendingPlan(planId);
    return scheduled
      .filter((row) => row.planId !== planId)
      .map((row) => getRowInstance(row));
  }

  private async countRecipients(tenantIds: string[]): Promise<number> {
    const owners = await Promise.all(
      tenantIds.map((tenantId) =>
        GetModel(TenantMemberModel, tenantId).listOwners(),
      ),
    );
    return owners.reduce((total, list) => total + list.length, 0);
  }

  /**
   * Step 2: what changes for the workspaces, and who is told. The price change
   * is read from the customer's side: paying more is a loss.
   */
  @Get("/:fromPlanId/prepare/:targetPlanId")
  async prepare(
    @AuthOwnerOnly() _user: User,
    @Parameter("fromPlanId") fromPlanId: string,
    @Parameter("targetPlanId") targetPlanId: string,
  ): Promise<RetirePreparation> {
    const [fromPlan, toPlan] = await Promise.all([
      this.planModel.get(fromPlanId),
      this.planModel.get(targetPlanId),
    ]);
    assert(fromPlan, HTTP_NOT_FOUND, "saas.errors.plan.source_not_found");
    assert(toPlan, HTTP_NOT_FOUND, "saas.errors.plan.target_not_found");
    await this.assertBilledOnTarget(fromPlan, toPlan);
    const [fromAccess, toAccess, catalogue, usage] = await Promise.all([
      this.planModel.resolveInheritance(fromPlan),
      this.planModel.resolveInheritance(toPlan),
      this.featureModel.getAll(),
      loadPlanUsageRows(fromPlanId),
    ]);
    return {
      target: summarisePlan(toPlan),
      features: diffPlanFeatures(
        sortedCatalogue(catalogue),
        fromAccess.features,
        toAccess.features,
      ),
      members: memberCapDiff(fromPlan, toPlan, usage),
      price: {
        kind: changeKind(
          normalisedMonthlyAmount(toPlan, 1),
          normalisedMonthlyAmount(fromPlan, 1),
        ),
      },
      permissions: permissionChanges(
        fromAccess.permissions,
        toAccess.permissions,
      ),
      recipients: await this.countRecipients([
        ...usage.map((row) => row.tenantId),
        ...(await this.scheduledTenantIds(fromPlanId)),
      ]),
      sample: await this.sampleWorkspace(usage),
    };
  }

  /** The largest workspace, which the notification preview is shown for. */
  private async sampleWorkspace(
    usage: PlanUsageRow[],
  ): Promise<RetirePreparation["sample"]> {
    const [largest] = await this.largestFirst(usage);
    if (!largest) return null;
    return {
      workspaceName: largest.tenant?.name ?? largest.usage.tenantId,
      members: largest.usage.members,
    };
  }

  /**
   * Step 3: closes the plan to sign-ups and starts the snapshot migration of
   * its workspaces to the target plan. The operator types the plan's slug;
   * the server checks it. The plan itself is kept: it is deleted from the
   * catalogue once no workspace is left on it.
   */
  @Post("/:fromPlanId/migrate-and-delete")
  async migrateAndDelete(
    @AuthOwnerOnly() user: User,
    @Parameter("fromPlanId") fromPlanId: string,
    @JSONBody() body: RetireBody,
  ): Promise<RetireResult> {
    const claim = await readMigrationClaim(fromPlanId);
    const fromPlan = await this.loadPlan(fromPlanId);
    this.assertConfirmText(fromPlan, body.confirmText);
    const targetPlan = await this.loadRetireTarget(fromPlanId, body);
    await this.assertBilledOnTarget(fromPlan, targetPlan);
    assert(!claim.hasUnsettled, HTTP_CONFLICT, MIGRATION_PENDING);
    if (fromPlan.isActive) {
      await this.planModel.update(fromPlanId, {
        isActive: false,
        updatedAt: new Date(),
      });
    }
    const [fromAccess, toAccess, catalogue] = await Promise.all([
      this.planModel.resolveInheritance(fromPlan),
      this.planModel.resolveInheritance(targetPlan),
      this.featureModel.getAll(),
    ]);
    const isStarted = await insertClaimedMigration(
      buildMigrationJobPayload({
        migrationId: claim.migrationId,
        fromPlan,
        targetPlan,
        notifyMembers: body.notifyMembers ?? true,
        initiatedBy: user._id,
        fromAccess,
        toAccess,
        catalogue,
      }),
    );
    assert(isStarted, HTTP_CONFLICT, MIGRATION_PENDING);
    void processPlanMigrationJob(claim.migrationId).catch((error: unknown) => {
      Logging.Error(
        `Plan migration ${claim.migrationId} requires inspection`,
        error,
      );
    });
    return { migrationId: claim.migrationId };
  }

  /** A priced target Stripe does not bill is refused: it would be given free. */
  private async loadRetireTarget(
    fromPlanId: string,
    body: RetireBody,
  ): Promise<Plan> {
    const targetPlan = await this.planModel.get(body.targetPlanId);
    assert(
      targetPlan &&
        !targetPlan.isDeleted &&
        targetPlan.isActive &&
        targetPlan._id !== fromPlanId,
      HTTP_BAD_REQUEST,
      "saas.errors.plan.target_must_be_active",
    );
    return loadSellablePlan(this.planModel, targetPlan._id);
  }

  /**
   * Refuses to retire a free plan onto a paid one while a workspace on it has
   * no Stripe subscription: it would get the paid plan without being billed.
   */
  private async assertBilledOnTarget(
    fromPlan: Plan,
    targetPlan: Plan,
  ): Promise<void> {
    if (!isFreePlan(fromPlan) || isFreePlan(targetPlan)) return;
    const subscriptions = await this.tenantSubscriptionModel.findByPlan(
      fromPlan._id,
    );
    assert(
      !subscriptions.some(wouldBeUnbilled),
      HTTP_CONFLICT,
      "saas.errors.plan.retire_target_unbilled",
    );
  }

  /** The operator types the plan's slug to retire it. */
  private assertConfirmText(plan: Plan, typed: string | undefined): void {
    if (typed?.trim() === plan.slug) return;
    throw new HTTPResult(HTTP_BAD_REQUEST, {
      message: CONFIRM_TEXT_MISMATCH,
      field: CONFIRM_TEXT_FIELD,
    });
  }
}
