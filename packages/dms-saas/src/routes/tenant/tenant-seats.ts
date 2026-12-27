import {
  Context,
  Controller,
  Get,
  Parameter,
  type RequestContext,
} from "@antelopejs/interface-api";
import { GetModel, Model } from "@antelopejs/interface-database-decorators";
import { TenantMemberModel } from "@antelopejs/interface-dms/db";
import { AuthTenantMember } from "@antelopejs/interface-dms/guards";
import { getRequestTenantId } from "@antelopejs/interface-dms/request-tenant";
import { type User } from "@antelopejs/interface-dms/auth/db";
import {
  type Plan,
  PlanModel,
  TenantBillingInfoModel,
  TenantSubscriptionModel,
  PLAN_UNLIMITED,
} from "../../db";
import { getSeatUsage, localizePlan, type SeatUsage } from "../../plans";
import { isPlanOpenToWorkspace } from "../../plans/plan-audience";
import {
  CONTENT_LANGUAGE_HEADER,
  type RequestHeaderValue,
  requestLocale,
} from "../../utils/content-language";
import {
  type WorkspaceOwnerContact,
  listWorkspaceOwnerContacts,
} from "../../workspaces/owner-contact";

/** A workspace owner a member is told to ask for more seats. */
interface SeatQuotaResult extends SeatUsage {
  maxMembers: number | null;
  planName: string | null;
  /** The first plan the workspace can buy with more seats, for the "full" banner. */
  upgradePlanName: string | null;
  isTenantOwner: boolean;
  owners: WorkspaceOwnerContact[];
}

function offersMoreSeats(candidate: Plan, current: Plan): boolean {
  if (candidate._id === current._id) return false;
  if (candidate.maxMembers === PLAN_UNLIMITED) return true;
  return candidate.maxMembers > current.maxMembers;
}

/**
 * Feeds the seat block injected into the DMS members page. The limit is
 * `null` when no plan is in force or the plan is unlimited, mirroring the
 * enforcement hooks: without a cap there is no seat ceiling to announce.
 * Platform owners holding a membership are listed apart so the customer sees
 * who supports the workspace, and the workspace owners are named so a member
 * knows whom to ask once the seats run out.
 */
export class SaasTenantSeatsController extends Controller(
  "/api/saas/tenant/seats",
) {
  @Model(PlanModel)
  declare planModel: PlanModel;

  private async resolveUpgradePlanName(
    tenantId: string,
    plan: Plan,
    locale: string,
  ): Promise<string | null> {
    if (plan.maxMembers === PLAN_UNLIMITED) return null;
    const [plans, billing] = await Promise.all([
      this.planModel.findPubliclyVisible(),
      GetModel(TenantBillingInfoModel, tenantId).findOne(),
    ]);
    const upgrade = plans
      .filter(
        (candidate) =>
          offersMoreSeats(candidate, plan) &&
          isPlanOpenToWorkspace(candidate, billing?.customerType),
      )
      .sort((a, b) => a.order - b.order)[0];
    return upgrade ? localizePlan(upgrade, locale).name : null;
  }

  @Get("/")
  async getSeatQuota(
    @Context() ctx: RequestContext,
    @AuthTenantMember() user: User,
    @Parameter(CONTENT_LANGUAGE_HEADER, "header") language?: RequestHeaderValue,
  ): Promise<SeatQuotaResult> {
    const tenantId = getRequestTenantId(ctx);
    const locale = requestLocale(language);
    const tenantSubscriptionModel = GetModel(TenantSubscriptionModel, tenantId);
    const tenantMemberModel = GetModel(TenantMemberModel, tenantId);
    const [usage, subscription, owners] = await Promise.all([
      getSeatUsage(tenantId),
      tenantSubscriptionModel.findOne(),
      tenantMemberModel.listOwners(),
    ]);
    const plan = subscription?.planId
      ? await this.planModel.get(subscription.planId)
      : undefined;
    const isLimited = !!plan && plan.maxMembers !== PLAN_UNLIMITED;
    return {
      ...usage,
      maxMembers: isLimited ? plan.maxMembers : null,
      planName: plan ? localizePlan(plan, locale).name : null,
      upgradePlanName: plan
        ? await this.resolveUpgradePlanName(tenantId, plan, locale)
        : null,
      isTenantOwner: owners.some((owner) => owner.userId === user._id),
      owners: await listWorkspaceOwnerContacts(owners),
    };
  }
}
