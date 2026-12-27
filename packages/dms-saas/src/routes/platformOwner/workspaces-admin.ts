import { randomUUID } from "node:crypto";
import {
  Controller,
  Get,
  JSONBody,
  Parameter,
  Post,
} from "@antelopejs/interface-api";
import { assert } from "@antelopejs/interface-api-util";
import { GetModel, Model } from "@antelopejs/interface-database-decorators";
import { TenantMemberModel, TenantModel } from "@antelopejs/interface-dms/db";
import { runTenantLifecycleOperation } from "@antelopejs/interface-dms/tenant-lifecycle";
import { applyTenantOwnership } from "@antelopejs/interface-dms/tenant-ownership";
import { AuthOwnerOnly } from "@antelopejs/interface-dms/auth";
import { type User, UserModel } from "@antelopejs/interface-dms/auth/db";
import type { ConfirmDialog } from "@antelopejs/interface-dms/base";
import {
  type ConfirmDialogSerialized,
  serializeConfirmDialog,
} from "@antelopejs/interface-dms/base/table-view";
import { recomputeTenantBillingState } from "../../billing-state";
import {
  type Plan,
  PlanModel,
  TenantBillingInfoModel,
  type TenantSubscription,
  TenantSubscriptionModel,
  type TenantSubscriptionStatus,
  PLAN_UNLIMITED,
} from "../../db";
import {
  complimentaryAccessGrantedSubject,
  notifyTenantOwners,
} from "../../notifications";
import {
  type ComplimentaryImpact,
  loadComplimentaryImpact,
} from "../../operator-actions/previews";
import { runJournaled } from "../../operator-actions/one-shot";
import { getStripeClient } from "../../stripe";
import { withStripeAvailability } from "../../stripe/availability";
import { parseFutureDate } from "../../utils";
import { closePaidUsagePeriods } from "../../workspaces/complimentary";
import {
  loadWorkspaceOperatorView,
  type WorkspaceOperatorView,
} from "../../workspaces/operator-view";
import {
  type CreatedWorkspace,
  type CreateWorkspaceBody,
  createWorkspaceForOwner,
  loadPlanForAccess,
  lookUpOwner,
  type OwnerLookup,
  validateWorkspaceInput,
} from "../../workspaces/operator-creation";
import { isPlanOpenToWorkspace } from "../../plans/plan-audience";
import {
  CONTENT_LANGUAGE_HEADER,
  type RequestHeaderValue,
  requestLocale,
} from "../../utils/content-language";
import { isString } from "../../utils/primitive-guards";
import type { QueryParameterValue } from "../../utils/query-parameter";

const HTTP_NOT_FOUND = 404;
const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;

const ACTIVE_STATUS: TenantSubscriptionStatus = "active";
const CANCELLED_STATUS: TenantSubscriptionStatus = "cancelled";

const COMP_ICON = "i-ph-gift";

const NOTIF_COMP_TITLE =
  "$saas.notifications.payload.complimentary_access_granted.title";
const NOTIF_COMP_DESC =
  "$saas.notifications.payload.complimentary_access_granted.description";

interface GrantFreeAccessBody {
  planId?: unknown;
  freeUntil?: string | null;
  /**
   * The operator ticked "I understand": required while a paid Stripe
   * subscription exists, since granting access cancels it.
   */
  acknowledgeCancellation?: unknown;
}

interface JoinResult {
  joined: true;
}

const JOIN = "$saas.workspace_detail.join";

/**
 * Joining takes no seat and shows the operator to the owner as platform
 * support; an operator already in the workspace is told so instead.
 */
function joinConfirmationDialog(
  view: WorkspaceOperatorView,
  isMember: boolean,
): ConfirmDialog {
  const maxMembers = view.plan?.maxMembers ?? PLAN_UNLIMITED;
  const params = {
    name: view.tenant.name,
    seats: view.seats.occupied,
    max: maxMembers === PLAN_UNLIMITED ? "∞" : maxMembers,
  };
  if (isMember)
    return {
      title: `${JOIN}.already_title`,
      description: `${JOIN}.already_description`,
      params,
      blocked: true,
    };
  return {
    title: `${JOIN}.title`,
    description: `${JOIN}.description`,
    params,
    icon: "i-ph-user-plus",
    color: "primary",
    confirmLabel: `${JOIN}.confirm`,
    impact: [
      { icon: "i-ph-armchair", label: `${JOIN}.impact_seat` },
      { icon: "i-ph-eye", label: `${JOIN}.impact_visible` },
      { icon: "i-ph-sign-out", label: `${JOIN}.impact_leave` },
    ],
  };
}

/**
 * A cancelled workspace offers no free access, as it offers no suspension.
 * Checked again on the row the grant's transition is admitted on, so a
 * cancellation that lands after the early check is not overwritten.
 */
function assertNotCancelled(
  subscription: TenantSubscription | undefined,
): void {
  assert(
    subscription?.status !== CANCELLED_STATUS,
    HTTP_BAD_REQUEST,
    "saas.errors.workspace.is_cancelled",
  );
}

/**
 * Puts the workspace on the plan with complimentary access. A paid Stripe
 * subscription is cancelled first. The write clears the subscription and
 * checkout refs and the self-refund claim (`refundRequestedAt`), which re-arms
 * self-refund eligibility. `stripeCustomerId` is preserved on update so the
 * existing Stripe customer (and its saved payment methods) is reused when
 * billing resumes instead of orphaning it with a brand-new one.
 */
async function upsertFreeSubscription(
  tenantId: string,
  planId: string,
  freeUntil: Date | null,
  createdBy: string,
): Promise<string | null> {
  const tenantSubscriptionModel = GetModel(TenantSubscriptionModel, tenantId);
  const existing = await tenantSubscriptionModel.findOne();
  assertNotCancelled(existing);
  const previousPlan = existing?.planId
    ? await GetModel(PlanModel).get(existing.planId)
    : undefined;
  const operationId = randomUUID();
  if (existing)
    await tenantSubscriptionModel.beginTransition(existing, {
      operationId,
      kind: "change_plan",
      targetPlanId: planId,
      requestedAt: new Date(),
    });
  if (existing?.stripeSubscriptionId) {
    await getStripeClient().subscriptions.cancel(
      existing.stripeSubscriptionId,
      undefined,
      { idempotencyKey: `admin-grant-free:${operationId}` },
    );
  }
  const payload = {
    planId,
    status: ACTIVE_STATUS,
    stripeSubscriptionId: null,
    stripeCheckoutSessionId: null,
    pendingPlanId: null,
    pendingPlanChangeAt: null,
    refundRequestedAt: null,
    freeUntil,
    isComplimentary: true,
    paidUsageStartedAt: null,
    paidUsagePeriods: closePaidUsagePeriods(existing, new Date()),
    updatedAt: new Date(),
  };
  if (existing) {
    await tenantSubscriptionModel.completeTransition(
      existing._id,
      operationId,
      payload,
    );
  } else {
    try {
      await tenantSubscriptionModel.insert([
        {
          ...payload,
          _id: tenantId,
          stripeCustomerId: null,
          createdBy,
          createdAt: new Date(),
        },
      ]);
    } catch (error) {
      if (!(await tenantSubscriptionModel.findOne())) throw error;
      return upsertFreeSubscription(tenantId, planId, freeUntil, createdBy);
    }
  }
  await recomputeTenantBillingState(tenantId);
  return previousPlan?.name ?? null;
}

/**
 * The plan the workspace is on stays grantable even once it is no longer sold
 * or targets another audience: the dialog offers it by default.
 */
async function assertPlanIsAvailableForTenant(
  plan: Plan | undefined,
  tenantId: string,
): Promise<Plan> {
  assert(plan && !plan.isDeleted, HTTP_BAD_REQUEST, "saas.errors.plan.invalid");
  const [billingInfo, subscription] = await Promise.all([
    GetModel(TenantBillingInfoModel, tenantId).findOne(),
    GetModel(TenantSubscriptionModel, tenantId).findOne(),
  ]);
  const isCurrentPlan = subscription?.planId === plan._id;
  assert(
    isCurrentPlan || plan.isActive,
    HTTP_BAD_REQUEST,
    "saas.errors.plan.invalid",
  );
  assert(
    isCurrentPlan || isPlanOpenToWorkspace(plan, billingInfo?.customerType),
    HTTP_BAD_REQUEST,
    "saas.errors.plan.not_available_for_customer_type",
  );
  return plan;
}

/**
 * A cancelled workspace is refused before any plan check. Granting
 * complimentary access cancels a paid Stripe subscription for good;
 * the server refuses it unless the operator acknowledged exactly that.
 */
async function assertFreeAccessGrantable(
  tenantId: string,
  body: GrantFreeAccessBody,
): Promise<void> {
  const subscription = await GetModel(
    TenantSubscriptionModel,
    tenantId,
  ).findOne();
  assertNotCancelled(subscription);
  assert(
    !subscription?.stripeSubscriptionId ||
      body.acknowledgeCancellation === true,
    HTTP_BAD_REQUEST,
    "saas.errors.workspace.cancellation_not_acknowledged",
  );
}

/** Platform admin actions that create workspaces and change their access. */
export class SaasWorkspacesAdminController extends Controller(
  "/api/saas/workspaces",
) {
  @Model(TenantModel)
  declare tenantModel: TenantModel;

  @Model(PlanModel)
  declare planModel: PlanModel;

  @Model(UserModel)
  declare userModel: UserModel;

  private async assertTenantExists(tenantId: string): Promise<void> {
    const tenant = await this.tenantModel.get(tenantId);
    assert(tenant, HTTP_NOT_FOUND, "saas.errors.workspace.not_found");
  }

  /** Who an owner e-mail belongs to, so the dialog says what will happen. */
  @Get("/owner-lookup")
  async lookUpOwnerEmail(
    @AuthOwnerOnly() _user: User,
    @Parameter("email", "query") email: QueryParameterValue,
  ): Promise<OwnerLookup> {
    assert(
      isString(email) && email.trim(),
      HTTP_BAD_REQUEST,
      "saas.errors.workspace_create.owner_email",
    );
    return lookUpOwner(email);
  }

  /**
   * Creates a workspace with the access model the operator chose: free on a
   * complimentary subscription, or waiting for its owner's first payment.
   */
  @Post("/create")
  async createWorkspace(
    @AuthOwnerOnly() user: User,
    @JSONBody() body: CreateWorkspaceBody,
  ): Promise<CreatedWorkspace> {
    const input = validateWorkspaceInput(body);
    await loadPlanForAccess(input);
    return createWorkspaceForOwner(input, user);
  }

  /** What complimentary access would end and stop, for the dialog. */
  @Get("/:tenantId/complimentary-impact")
  async getComplimentaryImpact(
    @AuthOwnerOnly() _user: User,
    @Parameter("tenantId", "param") tenantId: string,
    @Parameter(CONTENT_LANGUAGE_HEADER, "header") language: RequestHeaderValue,
  ): Promise<ComplimentaryImpact> {
    return loadComplimentaryImpact(tenantId, requestLocale(language));
  }

  /**
   * Grants complimentary access: ending a paid subscription first cancels it
   * on Stripe.
   */
  @Post("/:tenantId/grant-free-access")
  async grantFreeAccess(
    @AuthOwnerOnly() user: User,
    @Parameter("tenantId", "param") tenantId: string,
    @JSONBody() body: GrantFreeAccessBody,
  ) {
    await this.assertTenantExists(tenantId);
    await assertFreeAccessGrantable(tenantId, body);
    const planId = isString(body.planId) ? body.planId : "";
    const plan = await assertPlanIsAvailableForTenant(
      planId ? await this.planModel.get(planId) : undefined,
      tenantId,
    );
    const freeUntil = parseFutureDate(
      body.freeUntil,
      "saas.errors.workspace_create.free_until_past",
    );
    await runJournaled(
      { tenantId, actor: { id: user._id, email: user.email }, details: {} },
      {
        action: "workspace.complimentary_grant",
        run: () =>
          withStripeAvailability(() =>
            runTenantLifecycleOperation(tenantId, async () => {
              const previousPlanName = await upsertFreeSubscription(
                tenantId,
                plan._id,
                freeUntil,
                user._id,
              );
              return {
                previousPlanName,
                targetPlanName: plan.name ?? null,
                freeUntil: freeUntil?.toISOString() ?? null,
              };
            }),
          ),
        detailsOf: (details) => details,
      },
    );
    await notifyTenantOwners(tenantId, complimentaryAccessGrantedSubject, {
      icon: COMP_ICON,
      title: NOTIF_COMP_TITLE,
      description: NOTIF_COMP_DESC,
    });
    return { tenantId, planId: plan._id, freeUntil };
  }

  /** The confirmation of "Join as member", worded for this workspace. */
  @Get("/:tenantId/join-confirmation")
  async joinConfirmation(
    @AuthOwnerOnly() user: User,
    @Parameter("tenantId", "param") tenantId: string,
  ): Promise<ConfirmDialogSerialized> {
    const view = await loadWorkspaceOperatorView(tenantId);
    const membership = await GetModel(TenantMemberModel, tenantId).getByUser(
      user._id,
    );
    return serializeConfirmDialog(joinConfirmationDialog(view, !!membership));
  }

  /**
   * Joins the workspace as platform support: no seat is taken, and the
   * workspace owner sees the operator listed as such.
   */
  @Post("/:tenantId/join")
  async joinAsMember(
    @AuthOwnerOnly() user: User,
    @Parameter("tenantId", "param") tenantId: string,
  ): Promise<JoinResult> {
    await this.assertTenantExists(tenantId);
    const existing = await GetModel(TenantMemberModel, tenantId).getByUser(
      user._id,
    );
    assert(!existing, HTTP_CONFLICT, "saas.errors.workspace.already_member");
    return runJournaled<JoinResult>(
      { tenantId, actor: { id: user._id, email: user.email }, details: {} },
      {
        action: "workspace.support_join",
        run: async () => {
          await applyTenantOwnership(this.userModel, user._id, tenantId, {
            roleIds: [],
            isTenantOwner: false,
          });
          return { joined: true };
        },
        detailsOf: () => ({}),
      },
    );
  }
}
