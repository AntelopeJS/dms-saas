import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import {
  type Tenant,
  type TenantMember,
  TenantMemberModel,
  TenantModel,
} from "@antelopejs/interface-dms/db";
import { UserModel } from "@antelopejs/interface-dms/auth/db";
import type { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import { deriveBillingState } from "../billing-state";
import {
  type BillingState,
  PlanModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../db";
import { localizePlan } from "@antelopejs/interface-dms-saas/plans";
import { getRowInstance } from "../utils/row-instance";
import { newestByWorkspace } from "../utils/workspace-records";
import { WorkspaceBrandingModel } from "./db/workspace-branding.model";
import { workspaceLogoUrl } from "./workspace-logo";

const CANCELLED_STATUS = "cancelled";
const INSTANCE_FIELD = "_instance";

/** One workspace of the switcher, as its row reads. */
export interface MyWorkspaceRow {
  _id: string;
  name: string;
  /** Where the logo reads from; null shows the workspace's initial. */
  logoUrl: string | null;
  planName: string | null;
  status: BillingState;
  isComplimentary: boolean;
  membersCount: number;
  /** The first workspace owner's name, for the rows the caller does not own. */
  ownerName: string | null;
  isOwner: boolean;
  isCurrent: boolean;
}

/** A workspace of the caller, with the subscription last updated on it. */
interface ListedWorkspace {
  tenant: Tenant;
  subscription: TenantSubscription | undefined;
}

async function loadTenantIds(userId: string): Promise<string[]> {
  const memberships = await GetModel(
    TenantMemberModel,
    CROSS_INSTANCE,
  ).listByUserWithTenantIds(userId);
  return memberships.map((membership) => membership.tenantId);
}

async function loadSubscriptions(
  tenantIds: string[],
): Promise<Map<string, TenantSubscription>> {
  const rows = await GetModel(TenantSubscriptionModel, CROSS_INSTANCE)
    .table.getAll(tenantIds, INSTANCE_FIELD)
    .run();
  return newestByWorkspace(rows, (row) =>
    TenantSubscriptionModel.fromDatabase(row),
  );
}

function compareSeniority(a: TenantMember, b: TenantMember): number {
  const elapsed = Number(a.joinedAt) - Number(b.joinedAt);
  return elapsed || (a._id < b._id ? -1 : 1);
}

/** The owners of each workspace, the one who joined first at the head. */
async function loadOwners(
  tenantIds: string[],
): Promise<Map<string, TenantMember[]>> {
  const rows = await GetModel(TenantMemberModel, CROSS_INSTANCE)
    .table.getAll(tenantIds, INSTANCE_FIELD)
    .filter((member) => member.key("isTenantOwner").eq(true))
    .run();
  return Map.groupBy(rows.sort(compareSeniority), getRowInstance);
}

async function loadMembersCounts(
  tenantIds: string[],
): Promise<Map<string, number>> {
  const counts = await GetModel(TenantMemberModel, CROSS_INSTANCE)
    .table.getAll(tenantIds, INSTANCE_FIELD)
    .group(INSTANCE_FIELD, (members, tenantId) => ({
      tenantId: tenantId.cast<string>(),
      count: members.count(),
    }))
    .run();
  return new Map(counts.map(({ tenantId, count }) => [tenantId, count]));
}

async function loadLogos(
  tenantIds: string[],
): Promise<Map<string, DefaultDataTypes.ImageValue | null>> {
  const rows = await GetModel(WorkspaceBrandingModel, CROSS_INSTANCE).getBy(
    "_id",
    ...tenantIds,
  );
  return new Map(rows.map((row) => [row._id, row.logo]));
}

async function loadPlanNames(
  planIds: string[],
  locale: string,
): Promise<Map<string, string>> {
  const plans = await GetModel(PlanModel).getBy("_id", ...new Set(planIds));
  return new Map(
    plans.map((plan) => [plan._id, localizePlan(plan, locale).name]),
  );
}

async function loadUserNames(
  userIds: string[],
): Promise<Map<string, string | null>> {
  const users = await GetModel(UserModel).getBy("_id", ...new Set(userIds));
  return new Map(
    users.map((user) => [user._id, user.name || user.email || null]),
  );
}

/**
 * Whether the switcher lists a workspace. A cancelled workspace lives on until
 * the retention cron deletes it, but switching to it only reaches the
 * access-restricted screen, so it is left out, unless the caller is in it:
 * resubscribing happens there, and an empty switcher hid the way out.
 */
function isListed(
  { tenant, subscription }: ListedWorkspace,
  currentTenantId: string,
): boolean {
  return (
    subscription?.status !== CANCELLED_STATUS || tenant._id === currentTenantId
  );
}

/** The workspaces the switcher lists among `tenantIds`, current first, then by name. */
async function loadListedWorkspaces(
  tenantIds: string[],
  currentTenantId: string,
): Promise<ListedWorkspace[]> {
  const [tenants, subscriptions] = await Promise.all([
    GetModel(TenantModel).getMany(tenantIds),
    loadSubscriptions(tenantIds),
  ]);
  return tenants
    .map((tenant) => ({ tenant, subscription: subscriptions.get(tenant._id) }))
    .filter((workspace) => isListed(workspace, currentTenantId))
    .sort(({ tenant: a }, { tenant: b }) => {
      if (a._id === currentTenantId) return -1;
      if (b._id === currentTenantId) return 1;
      return a.name.localeCompare(b.name);
    });
}

/**
 * The workspaces a user belongs to, current first, then by name, with their
 * plans named in `locale`.
 */
export async function listMyWorkspaces(
  userId: string,
  currentTenantId: string,
  locale: string,
): Promise<MyWorkspaceRow[]> {
  const tenantIds = await loadTenantIds(userId);
  if (tenantIds.length === 0) return [];
  const [workspaces, owners, membersCounts, logos] = await Promise.all([
    loadListedWorkspaces(tenantIds, currentTenantId),
    loadOwners(tenantIds),
    loadMembersCounts(tenantIds),
    loadLogos(tenantIds),
  ]);
  const [planNames, ownerNames] = await Promise.all([
    loadPlanNames(
      workspaces.flatMap(({ subscription }) => subscription?.planId ?? []),
      locale,
    ),
    loadUserNames([...owners.values()].map(([first]) => first.userId)),
  ]);
  return Promise.all(
    workspaces.map(async ({ tenant, subscription }) => {
      const itsOwners = owners.get(tenant._id) ?? [];
      return {
        _id: tenant._id,
        name: tenant.name,
        logoUrl: await workspaceLogoUrl(logos.get(tenant._id) ?? null),
        planName: planNames.get(subscription?.planId ?? "") ?? null,
        status: deriveBillingState(subscription),
        isComplimentary: !!subscription?.isComplimentary,
        membersCount: membersCounts.get(tenant._id) ?? 0,
        ownerName: ownerNames.get(itsOwners[0]?.userId ?? "") ?? null,
        isOwner: itsOwners.some((owner) => owner.userId === userId),
        isCurrent: tenant._id === currentTenantId,
      };
    }),
  );
}

/** Where a user lands once `currentTenantId` is deleted: the next workspace of their switcher. */
export async function findNextWorkspace(
  userId: string,
  currentTenantId: string,
): Promise<Tenant | undefined> {
  const workspaces = await loadListedWorkspaces(
    await loadTenantIds(userId),
    currentTenantId,
  );
  return workspaces.find(({ tenant }) => tenant._id !== currentTenantId)
    ?.tenant;
}
