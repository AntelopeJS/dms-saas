import { CROSS_INSTANCE, type Stream } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import {
  type Tenant,
  TenantMemberModel,
  TenantModel,
} from "@antelopejs/interface-dms/db";
import { type User, UserModel } from "@antelopejs/interface-dms/auth/db";
import type { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import { deriveBillingState } from "../billing-state";
import {
  type BillingState,
  type Plan,
  PlanModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../db";
import { WorkspaceBrandingModel } from "./db/workspace-branding.model";
import { workspaceLogoUrl } from "./workspace-logo";

const CANCELLED_STATUS = "cancelled";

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

type SubscriptionFacts = Pick<
  TenantSubscription,
  "status" | "planId" | "stripeSubscriptionId" | "isComplimentary"
>;

interface WorkspaceFacts {
  tenant: Tenant;
  subscription: SubscriptionFacts | undefined;
  ownerIds: string[];
  membersCount: number;
  logo: DefaultDataTypes.ImageValue | null;
}

interface NamedRecords {
  plans: ReadonlyMap<string, Plan>;
  owners: ReadonlyMap<string, User>;
}

function balancedUnion<T>(
  tenantIds: string[],
  readWorkspace: (tenantId: string) => Stream<T>,
): Stream<T> {
  if (tenantIds.length === 1) return readWorkspace(tenantIds[0]);
  const half = Math.ceil(tenantIds.length / 2);
  return balancedUnion(tenantIds.slice(0, half), readWorkspace).union(
    balancedUnion(tenantIds.slice(half), readWorkspace),
  );
}

function byWorkspace<T extends { tenantId: string }>(
  rows: T[],
): Map<string, T> {
  return new Map(rows.map((row) => [row.tenantId, row]));
}

async function loadFacts(tenants: Tenant[]): Promise<WorkspaceFacts[]> {
  const tenantIds = tenants.map((tenant) => tenant._id);
  const [subscriptionRows, ownerRows, countRows, logoRows] = await Promise.all([
    balancedUnion(tenantIds, (tenantId) =>
      GetModel(TenantSubscriptionModel, tenantId)
        .table.orderBy("updatedAt", "desc")
        .slice(0, 1)
        .map((row) => ({
          tenantId,
          status: row.key("status"),
          planId: row.key("planId"),
          stripeSubscriptionId: row.key("stripeSubscriptionId"),
          isComplimentary: row.key("isComplimentary"),
        })),
    ).run(),
    balancedUnion(tenantIds, (tenantId) =>
      GetModel(TenantMemberModel, tenantId)
        .table.filter((member) => member.key("isTenantOwner").eq(true))
        .map((member) => ({ tenantId, userId: member.key("userId") })),
    ).run(),
    balancedUnion(tenantIds, (tenantId) =>
      GetModel(TenantMemberModel, tenantId).table.group(
        "_instance",
        (members) => ({ tenantId, count: members.count() }),
      ),
    ).run(),
    balancedUnion(tenantIds, (tenantId) =>
      GetModel(WorkspaceBrandingModel, tenantId)
        .table.getAll(tenantId)
        .map((branding) => ({ tenantId, logo: branding.key("logo") })),
    ).run(),
  ]);
  const subscriptions = byWorkspace(subscriptionRows);
  const owners = Map.groupBy(ownerRows, (owner) => owner.tenantId);
  const counts = byWorkspace(countRows);
  const logos = byWorkspace(logoRows);
  return tenants.map((tenant) => ({
    tenant,
    subscription: subscriptions.get(tenant._id),
    ownerIds: owners.get(tenant._id)?.map((owner) => owner.userId) ?? [],
    membersCount: counts.get(tenant._id)?.count ?? 0,
    logo: logos.get(tenant._id)?.logo ?? null,
  }));
}

async function loadNamedRecords(
  facts: WorkspaceFacts[],
): Promise<NamedRecords> {
  const planIds = new Set(
    facts.flatMap(({ subscription }) => subscription?.planId ?? []),
  );
  const ownerIds = new Set(
    facts.flatMap(({ ownerIds: [firstOwnerId] }) => firstOwnerId ?? []),
  );
  const [plans, owners] = await Promise.all([
    GetModel(PlanModel).getBy("_id", ...planIds),
    GetModel(UserModel).getBy("_id", ...ownerIds),
  ]);
  return {
    plans: new Map(plans.map((plan) => [plan._id, plan])),
    owners: new Map(owners.map((owner) => [owner._id, owner])),
  };
}

async function toRow(
  facts: WorkspaceFacts,
  { plans, owners }: NamedRecords,
  userId: string,
  currentTenantId: string,
): Promise<MyWorkspaceRow> {
  const { tenant, subscription, ownerIds, membersCount, logo } = facts;
  const plan = plans.get(subscription?.planId ?? "");
  const owner = owners.get(ownerIds[0]);
  return {
    _id: tenant._id,
    name: tenant.name,
    logoUrl: await workspaceLogoUrl(logo),
    planName: plan?.name ?? null,
    status: deriveBillingState(subscription),
    isComplimentary: !!subscription?.isComplimentary,
    membersCount,
    ownerName: owner?.name || owner?.email || null,
    isOwner: ownerIds.includes(userId),
    isCurrent: tenant._id === currentTenantId,
  };
}

function compareRows(a: MyWorkspaceRow, b: MyWorkspaceRow): number {
  if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
  return a.name.localeCompare(b.name);
}

/**
 * Whether the switcher lists a workspace. A cancelled workspace lives on until
 * the retention cron deletes it, but switching to it only reaches the
 * access-restricted screen, so it is left out, unless the caller is in it:
 * resubscribing happens there, and an empty switcher hid the way out.
 */
function isListed(fact: WorkspaceFacts, currentTenantId: string): boolean {
  return (
    fact.subscription?.status !== CANCELLED_STATUS ||
    fact.tenant._id === currentTenantId
  );
}

/** The workspaces a user belongs to, current first, then by name. */
export async function listMyWorkspaces(
  userId: string,
  currentTenantId: string,
): Promise<MyWorkspaceRow[]> {
  const memberships = await GetModel(
    TenantMemberModel,
    CROSS_INSTANCE,
  ).listByUserWithTenantIds(userId);
  const tenants = await GetModel(TenantModel).getMany(
    memberships.map((membership) => membership.tenantId),
  );
  if (tenants.length === 0) return [];
  const facts = await loadFacts(tenants);
  const live = facts.filter((fact) => isListed(fact, currentTenantId));
  const named = await loadNamedRecords(live);
  const rows = await Promise.all(
    live.map((fact) => toRow(fact, named, userId, currentTenantId)),
  );
  return rows.sort(compareRows);
}
