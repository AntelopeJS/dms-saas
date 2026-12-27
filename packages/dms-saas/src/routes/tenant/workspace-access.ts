import {
  Context,
  Controller,
  Get,
  Parameter,
  type RequestContext,
} from "@antelopejs/interface-api";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel, Model } from "@antelopejs/interface-database-decorators";
import {
  type TenantMember,
  TenantMemberModel,
  TenantModel,
} from "@antelopejs/interface-dms/db";
import { AuthTenantMember } from "@antelopejs/interface-dms/guards";
import { getRequestTenantId } from "@antelopejs/interface-dms/request-tenant";
import { type User, UserModel } from "@antelopejs/interface-dms/auth/db";
import { isBlockingStatus } from "../../auth";
import { toUnpaidInvoiceRef, type UnpaidInvoiceRef } from "../../billing-state";
import {
  type BillingSettings,
  type Invoice,
  InvoiceModel,
  PlanModel,
  type TenantSubscription,
  TenantSubscriptionModel,
  type TenantSubscriptionStatus,
} from "../../db";
import { localizePlan } from "../../plans";
import {
  CONTENT_LANGUAGE_HEADER,
  type RequestHeaderValue,
  requestLocale,
} from "../../utils/content-language";
import { MS_PER_DAY } from "../../utils/time";
import { isComplimentarySubscription } from "@antelopejs/interface-dms-saas/billing";
import { isGuardedPlanChangeBlocked } from "../../plan-changes/guarded-state";
import { canRecoverComplimentarySubscription } from "../../workspaces/complimentary";
import { loadBillingSettings } from "../../operator-billing/billing-settings-store";
import {
  type WorkspaceOwnerContact,
  listWorkspaceOwnerContacts,
} from "../../workspaces/owner-contact";

/** Why a workspace refuses its members, as the restricted screen words it. */
export type AccessBlockReason =
  | "suspended"
  | "suspended_by_operator"
  | "pending_payment"
  | "cancelled"
  | "deleted"
  | "plan_change_blocked"
  | "complimentary_expired";

/** One dated step of how the workspace came to be blocked. */
type AccessTimelineKind =
  | "invoice_issued"
  | "payment_failed"
  | "complimentary_ended"
  | "paid_period_ended"
  | "suspended"
  | "suspended_by_operator"
  | "awaiting_payment"
  | "cancelled"
  | "deleted"
  | "data_deleted";

export interface AccessTimelineEntry {
  kind: AccessTimelineKind;
  at: Date;
  /** Still to come: the screen words it as a deadline. */
  isUpcoming: boolean;
}

/** The dunning and retention rules the timeline is computed from. */
export interface AccessTimelineRules {
  /** Null when the operator turned automatic suspension off. */
  autoSuspendDelayDays: number | null;
  dataRetentionDays: number;
}

export interface OtherWorkspace {
  _id: string;
  name: string;
  planName: string | null;
  status: TenantSubscriptionStatus | null;
  isTenantOwner: boolean;
}

interface BlockedWorkspaceSummary {
  _id: string;
  name: string;
  /** The plan the owner pays to reopen a workspace waiting for payment. */
  planId: string | null;
  planName: string | null;
  memberCount: number;
}

/**
 * Everything the "Workspace access restricted" screen needs in one read:
 * why, since when and until when, what the caller can do about it, who to
 * ask otherwise, and where else they can go.
 */
interface WorkspaceAccessDetails {
  blocked: boolean;
  reason: AccessBlockReason | null;
  workspace: BlockedWorkspaceSummary;
  isTenantOwner: boolean;
  owners: WorkspaceOwnerContact[];
  /** Owner-only: it carries the payment link. */
  unpaidInvoice: UnpaidInvoiceRef | null;
  /** Owner-only: a Stripe customer the billing portal can open. */
  canManageInStripe: boolean;
  timeline: AccessTimelineEntry[];
  /** When a cancelled workspace's data goes; null while nothing is scheduled. */
  dataDeletionAt: Date | null;
  /** Who deleted the workspace, when an owner did. */
  deletion: WorkspaceDeletionView | null;
  otherWorkspaces: OtherWorkspace[];
}

/** An owner's deletion, as the restricted screen words it. */
interface WorkspaceDeletionView {
  at: Date;
  /** The caller deleted it: the screen says "you". */
  isByCaller: boolean;
  /** The owner who did, for everyone else; null once their account is gone. */
  byName: string | null;
}

const CANCELLED_STATUS: TenantSubscriptionStatus = "cancelled";
const SUSPENDED_STATUS: TenantSubscriptionStatus = "suspended";

/**
 * Why the workspace is blocked, or null when it is not. A suspension that
 * follows the end of complimentary access reads differently from one that
 * follows a failed payment: there is no invoice to pay, a plan to choose. One
 * an operator decided leaves the owner neither, even once cancelled. A free
 * downgrade past its date closes the workspace until it lands.
 *
 * @param subscription The workspace's subscription
 * @param now Reference time
 */
export function resolveAccessBlockReason(
  subscription: TenantSubscription | undefined,
  now = new Date(),
): AccessBlockReason | null {
  if (!subscription) return null;
  if (!isBlockingStatus(subscription.status)) {
    return isGuardedPlanChangeBlocked(subscription, now)
      ? "plan_change_blocked"
      : null;
  }
  if (subscription.operatorSuspendedAt) return "suspended_by_operator";
  const isEndedGift =
    subscription.status === SUSPENDED_STATUS &&
    canRecoverComplimentarySubscription(subscription, now);
  if (isEndedGift) return "complimentary_expired";
  if (isDeletedByOwner(subscription)) return "deleted";
  return subscription.status;
}

/** A workspace an owner deleted, still within its retention period. */
function isDeletedByOwner(subscription: TenantSubscription): boolean {
  return (
    subscription.status === CANCELLED_STATUS &&
    !!subscription.deletionRequestedAt
  );
}

/**
 * The timeline rules of the billing settings.
 *
 * @param settings Billing settings singleton
 */
export function toAccessTimelineRules(
  settings: BillingSettings,
): AccessTimelineRules {
  return {
    autoSuspendDelayDays: settings.autoSuspendEnabled
      ? settings.autoSuspendDelayDays
      : null,
    dataRetentionDays: settings.dataRetentionDaysAfterCancellation,
  };
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * MS_PER_DAY);
}

/**
 * The deletion date of a cancelled workspace: the retention cron deletes it
 * once its subscription has not changed for the retention period.
 *
 * @param subscription The workspace's subscription
 * @param rules Retention rule
 */
export function resolveDataDeletionAt(
  subscription: TenantSubscription | undefined,
  rules: AccessTimelineRules,
): Date | null {
  if (subscription?.status !== CANCELLED_STATUS) return null;
  return addDays(new Date(subscription.updatedAt), rules.dataRetentionDays);
}

type TimelineStep = [AccessTimelineKind, Date | null | undefined];

function suspensionDate(
  subscription: TenantSubscription,
  rules: AccessTimelineRules,
): Date | null {
  if (!subscription.pastDueSince || rules.autoSuspendDelayDays === null) {
    return null;
  }
  return addDays(
    new Date(subscription.pastDueSince),
    rules.autoSuspendDelayDays,
  );
}

const TIMELINE_STEPS: Record<
  AccessBlockReason,
  (
    subscription: TenantSubscription,
    rules: AccessTimelineRules,
    invoice: Invoice | undefined,
  ) => TimelineStep[]
> = {
  suspended: (subscription, rules, invoice) => [
    ["invoice_issued", invoice?.issuedAt],
    ["payment_failed", subscription.pastDueSince],
    ["suspended", suspensionDate(subscription, rules)],
  ],
  suspended_by_operator: (subscription, rules) => [
    ["suspended_by_operator", subscription.operatorSuspendedAt],
    ["data_deleted", resolveDataDeletionAt(subscription, rules)],
  ],
  complimentary_expired: (subscription, rules) => [
    ["complimentary_ended", subscription.freeUntil],
    ["suspended", suspensionDate(subscription, rules)],
  ],
  plan_change_blocked: (subscription) => [
    ["paid_period_ended", subscription.guardedPlanChange?.effectiveAt],
  ],
  pending_payment: (subscription) => [
    ["awaiting_payment", subscription.createdAt],
  ],
  cancelled: (subscription, rules) => [
    ["cancelled", subscription.updatedAt],
    ["data_deleted", resolveDataDeletionAt(subscription, rules)],
  ],
  deleted: (subscription, rules) => [
    ["deleted", subscription.deletionRequestedAt],
    ["data_deleted", resolveDataDeletionAt(subscription, rules)],
  ],
};

/**
 * How the workspace came to be blocked, oldest first, with the deadlines
 * still to come. The date of an automatic suspension follows from today's
 * delay: once that puts it after now, it is left out. The invoice step is only
 * given to the workspace owner.
 *
 * @param reason Why the workspace is blocked
 * @param subscription The workspace's subscription
 * @param rules Dunning and retention rules
 * @param invoice The unpaid invoice, for the workspace owner only
 * @param now Reference time
 */
export function buildAccessTimeline(
  reason: AccessBlockReason,
  subscription: TenantSubscription,
  rules: AccessTimelineRules,
  invoice: Invoice | undefined,
  now = new Date(),
): AccessTimelineEntry[] {
  return TIMELINE_STEPS[reason](subscription, rules, invoice)
    .filter((step): step is [AccessTimelineKind, Date] => !!step[1])
    .map(([kind, at]) => {
      const date = new Date(at);
      return { kind, at: date, isUpcoming: date.getTime() > now.getTime() };
    })
    .filter((entry) => !(entry.kind === SUSPENDED_STATUS && entry.isUpcoming))
    .sort((left, right) => left.at.getTime() - right.at.getTime());
}

/** The caller's workspaces besides the blocked one, cancelled ones left out. */
export function selectOtherWorkspaces(
  workspaces: OtherWorkspace[],
  currentTenantId: string,
): OtherWorkspace[] {
  return workspaces.filter(
    (workspace) =>
      workspace._id !== currentTenantId &&
      workspace.status !== CANCELLED_STATUS,
  );
}

interface BlockedWorkspaceState {
  subscription: TenantSubscription | undefined;
  owners: TenantMember[];
  membersCount: number;
  settings: BillingSettings;
}

async function loadBlockedWorkspaceState(
  tenantId: string,
): Promise<BlockedWorkspaceState> {
  const memberModel = GetModel(TenantMemberModel, tenantId);
  const [subscription, owners, membersCount, settings] = await Promise.all([
    GetModel(TenantSubscriptionModel, tenantId).findOne(),
    memberModel.listOwners(),
    memberModel.table.count().run(),
    loadBillingSettings(),
  ]);
  return { subscription, owners, membersCount, settings };
}

/** The open invoice whose payment reopens the workspace; only an unpaid suspension has one. */
async function loadSettleableInvoice(
  tenantId: string,
  reason: AccessBlockReason | null,
  isTenantOwner: boolean,
): Promise<Invoice | undefined> {
  if (!isTenantOwner || reason !== SUSPENDED_STATUS) return undefined;
  return GetModel(InvoiceModel, tenantId).findLatestOpen();
}

export class SaasWorkspaceAccessController extends Controller(
  "/api/saas/workspace-access",
) {
  @Model(TenantModel)
  declare tenantModel: TenantModel;

  @Model(PlanModel)
  declare planModel: PlanModel;

  @Model(UserModel)
  declare userModel: UserModel;

  @Parameter(CONTENT_LANGUAGE_HEADER, "header")
  declare contentLanguage: RequestHeaderValue;

  private async loadPlanName(
    subscription: TenantSubscription | undefined,
  ): Promise<string | null> {
    if (!subscription?.planId) return null;
    const plan = await this.planModel.get(subscription.planId);
    return plan
      ? localizePlan(plan, requestLocale(this.contentLanguage)).name
      : null;
  }

  private async describeWorkspace(
    tenantId: string,
  ): Promise<OtherWorkspace | null> {
    const tenant = await this.tenantModel.get(tenantId);
    if (!tenant) return null;
    const subscription = await GetModel(
      TenantSubscriptionModel,
      tenantId,
    ).findOne();
    return {
      _id: tenant._id,
      name: tenant.name,
      planName: await this.loadPlanName(subscription),
      status: subscription?.status ?? null,
      isTenantOwner: false,
    };
  }

  private async loadOtherWorkspaces(
    userId: string,
    currentTenantId: string,
  ): Promise<OtherWorkspace[]> {
    const memberships = await GetModel(
      TenantMemberModel,
      CROSS_INSTANCE,
    ).listByUserWithTenantIds(userId);
    const others = memberships.filter((m) => m.tenantId !== currentTenantId);
    const described = await Promise.all(
      others.map(async ({ tenantId, member }) => {
        const workspace = await this.describeWorkspace(tenantId);
        return workspace
          ? [{ ...workspace, isTenantOwner: member.isTenantOwner }]
          : [];
      }),
    );
    return selectOtherWorkspaces(described.flat(), currentTenantId);
  }

  /**
   * Read by the restricted screen. It bypasses the access gate, which is the
   * whole point: this is what a blocked member is shown instead of the
   * workspace. A workspace that is not blocked answers too, with `blocked`
   * false, so the screen can send the caller back in.
   */
  @Get("/")
  async getWorkspaceAccess(
    @Context() ctx: RequestContext,
    @AuthTenantMember({ bypassTenantAccessGate: true }) user: User,
  ): Promise<WorkspaceAccessDetails> {
    const tenantId = getRequestTenantId(ctx);
    const state = await loadBlockedWorkspaceState(tenantId);
    const reason = resolveAccessBlockReason(state.subscription);
    const isTenantOwner = state.owners.some(
      (owner) => owner.userId === user._id,
    );
    const invoice = await loadSettleableInvoice(
      tenantId,
      reason,
      isTenantOwner,
    );
    const rules = toAccessTimelineRules(state.settings);
    return {
      blocked: reason !== null,
      reason,
      workspace: await this.summarizeWorkspace(tenantId, state),
      isTenantOwner,
      owners: await listWorkspaceOwnerContacts(state.owners),
      unpaidInvoice: invoice ? toUnpaidInvoiceRef(invoice) : null,
      canManageInStripe:
        isTenantOwner &&
        !!state.subscription?.stripeCustomerId &&
        !isComplimentarySubscription(state.subscription),
      timeline:
        reason && state.subscription
          ? buildAccessTimeline(reason, state.subscription, rules, invoice)
          : [],
      dataDeletionAt: resolveDataDeletionAt(state.subscription, rules),
      deletion:
        reason === "deleted"
          ? await this.describeDeletion(state.subscription, user)
          : null,
      otherWorkspaces: await this.loadOtherWorkspaces(user._id, tenantId),
    };
  }

  private async describeDeletion(
    subscription: TenantSubscription | undefined,
    caller: User,
  ): Promise<WorkspaceDeletionView | null> {
    if (!subscription?.deletionRequestedAt) return null;
    const ownerId = subscription.deletionRequestedBy;
    const isByCaller = ownerId === caller._id;
    const owner =
      ownerId && !isByCaller ? await this.userModel.get(ownerId) : undefined;
    return {
      at: subscription.deletionRequestedAt,
      isByCaller,
      byName: owner ? owner.name || owner.email : null,
    };
  }

  private async summarizeWorkspace(
    tenantId: string,
    state: BlockedWorkspaceState,
  ): Promise<BlockedWorkspaceSummary> {
    const tenant = await this.tenantModel.get(tenantId);
    return {
      _id: tenantId,
      name: tenant?.name ?? "",
      planId: state.subscription?.planId ?? null,
      planName: await this.loadPlanName(state.subscription),
      memberCount: state.membersCount,
    };
  }
}
