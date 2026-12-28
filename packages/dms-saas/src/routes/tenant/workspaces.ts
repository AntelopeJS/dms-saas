import {
  Context,
  Controller,
  Get,
  JSONBody,
  Parameter,
  Post,
  Put,
  type RequestContext,
} from "@antelopejs/interface-api";
import { assert, assertValidation } from "@antelopejs/interface-api-util";
import { GetModel, Model } from "@antelopejs/interface-database-decorators";
import { SaveComponentFiles } from "@antelopejs/interface-dms/attachments";
import type { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import { TenantModel } from "@antelopejs/interface-dms/db";
import {
  AuthTenantMember,
  AuthTenantOwner,
} from "@antelopejs/interface-dms/guards";
import { GetComponentPermissionIds } from "@antelopejs/interface-dms/page";
import { getRequestTenantId } from "@antelopejs/interface-dms/request-tenant";
import { AuthRawUser } from "@antelopejs/interface-dms/auth";
import { type User } from "@antelopejs/interface-dms/auth/db";
import type { StatGroupItem } from "@antelopejs/interface-dms/base";
import {
  assertStripeConfigured,
  type CardSetupIntent,
  createCardSetupIntent,
  withStripeAvailability,
} from "../../stripe";
import { assertAdmissionOpen } from "../../config";
import {
  CONTENT_LANGUAGE_HEADER,
  type RequestHeaderValue,
  requestLocale,
} from "../../utils/content-language";
import { identityForm } from "../../pages/tenant/general";
import { WorkspaceBrandingModel } from "../../workspaces/db/workspace-branding.model";
import type {
  CardDetails,
  MyWorkspaceRow,
  SelfServeCardUse,
  WorkspaceBillingProfile,
  WorkspaceCreateOptions,
  WorkspaceDeletionResult,
  WorkspaceOverview,
  WorkspaceProvisioningHandles,
} from "../../workspaces";
import {
  assertLegalAccepted,
  buildWorkspaceCreateOptions,
  buildWorkspaceOverview,
  buildWorkspaceSummary,
  cardRequirementOf,
  ensurePlanIsAvailableForCustomer,
  listMyWorkspaces,
  normalizeWorkspaceName,
  provisionWorkspace,
  requestWorkspaceDeletion,
  resolveBillingProfileForNewWorkspace,
  resolveCardDetails,
  resolveDataRetentionDays,
  resolveFreeWorkspacesPerCard,
  resolveSelfServeCardUse,
  rollbackWorkspaceProvisioning,
  withCardHold,
  workspaceGlanceItems,
  workspaceLogoAttachmentFields,
  workspaceLogoInput,
} from "../../workspaces";

const HTTP_NOT_FOUND = 404;
const HTTP_BAD_REQUEST = 400;

interface WorkspaceCreateBody {
  workspaceName?: string;
  planId: string;
  paymentMethodId?: string;
  /** The legal checkbox, which the form only submits ticked. */
  hasAcceptedLegal?: boolean;
}

interface SelfServeCreationInput extends SelfServeCardUse {
  workspaceName: string;
  planId: string;
  billingProfile: WorkspaceBillingProfile;
}

interface CreatedWorkspace {
  tenantId: string;
}

interface CurrentWorkspace {
  _id: string;
  name: string;
  logo: DefaultDataTypes.ImageValue | null;
  retentionDays: number;
}

/** The "At a glance" cards, as their `StatGroup` reads them. */
interface WorkspaceGlance {
  items: StatGroupItem[];
}

interface WorkspaceIdentityBody {
  name?: string;
  logo?: unknown;
}

interface WorkspaceIdentity {
  _id: string;
  name: string;
  logo: DefaultDataTypes.ImageValue | null;
}

interface WorkspaceDeleteBody {
  /** The workspace name, typed by the owner to confirm. */
  confirmName?: string;
}

/**
 * The creation the owner asked for, once every rule of the chosen plan has
 * passed: the name, the audience of the plan, and the card it asks for.
 */
async function prepareSelfServeCreation(
  user: User,
  ctx: RequestContext,
  body: WorkspaceCreateBody,
  card: CardDetails,
): Promise<SelfServeCreationInput> {
  const workspaceName = normalizeWorkspaceName(body.workspaceName);
  const [billingProfile, freeWorkspacesPerCard] = await Promise.all([
    resolveBillingProfileForNewWorkspace(
      user._id,
      card,
      getRequestTenantId(ctx),
    ),
    resolveFreeWorkspacesPerCard(),
  ]);
  const plan = await ensurePlanIsAvailableForCustomer(
    body.planId,
    billingProfile.customerType,
  );
  const cardUse = await resolveSelfServeCardUse({
    requirement: cardRequirementOf(plan, freeWorkspacesPerCard),
    paymentMethodId: body.paymentMethodId,
    card,
    billingProfile,
    freeWorkspacesPerCard,
  });
  return { ...cardUse, workspaceName, planId: body.planId, billingProfile };
}

async function provisionSelfServeWorkspace(
  user: User,
  input: SelfServeCreationInput,
): Promise<CreatedWorkspace> {
  const handles: WorkspaceProvisioningHandles = { userId: user._id };
  try {
    const { tenantId } = await provisionWorkspace({
      userId: user._id,
      ownerLanguage: user.language,
      payload: {
        ...input.billingProfile,
        workspaceName: input.workspaceName,
        planId: input.planId,
        paymentMethodId: input.paymentMethodId,
        legalAcceptance: "workspace_creation",
      },
      stripeCustomerProfile: {
        ...input.billingProfile,
        email: user.email,
        fallbackName: user.name,
      },
      card: input.card,
      handles,
    });
    return { tenantId };
  } catch (error) {
    await rollbackWorkspaceProvisioning(handles);
    throw error;
  }
}

export class SaasWorkspacesController extends Controller(
  "/api/saas/workspaces",
) {
  @Model(TenantModel)
  declare tenantModel: TenantModel;

  /** The switcher's list: every live workspace of the caller, current first. */
  @Get("/mine")
  async listMine(
    @AuthRawUser() user: User,
    @Context() ctx: RequestContext,
    @Parameter(CONTENT_LANGUAGE_HEADER, "header") language?: RequestHeaderValue,
  ): Promise<MyWorkspaceRow[]> {
    return listMyWorkspaces(
      user._id,
      getRequestTenantId(ctx),
      requestLocale(language),
    );
  }

  /**
   * What the creation form offers: the plans the caller may pick, each with
   * the card it asks for, and the per-card rule of free workspaces. Refuses a
   * closed admission before anything is filled in.
   */
  @Get("/create-options")
  async createOptions(
    @AuthRawUser() user: User,
    @Context() ctx: RequestContext,
    @Parameter(CONTENT_LANGUAGE_HEADER, "header") language?: RequestHeaderValue,
  ): Promise<WorkspaceCreateOptions> {
    assertAdmissionOpen(user.owner);
    return buildWorkspaceCreateOptions(
      user,
      requestLocale(language),
      getRequestTenantId(ctx),
    );
  }

  @Get("/setup-intent")
  async setupIntent(@AuthRawUser() user: User): Promise<CardSetupIntent> {
    assertAdmissionOpen(user.owner);
    assertStripeConfigured();
    return withStripeAvailability(createCardSetupIntent);
  }

  /**
   * The card is read first, to hold it for the whole creation: two creations
   * racing with one card cannot both pass the per-card count of free
   * workspaces.
   */
  @Post("/")
  async createMine(
    @AuthRawUser() user: User,
    @Context() ctx: RequestContext,
    @JSONBody() body: WorkspaceCreateBody,
  ): Promise<CreatedWorkspace> {
    assertAdmissionOpen(user.owner);
    assertLegalAccepted(body.hasAcceptedLegal);
    return withStripeAvailability(async () => {
      const card = await resolveCardDetails(body.paymentMethodId);
      return withCardHold(card.fingerprint, async () => {
        const input = await prepareSelfServeCreation(user, ctx, body, card);
        return provisionSelfServeWorkspace(user, input);
      });
    });
  }

  /**
   * Read by every member on the General page, and by the billing page, the
   * recovery surface of a blocked workspace: the name and retention period
   * are the workspace's own identity, nothing the access gate protects.
   * Renaming and deleting stay gated, and reserved to owners.
   */
  @Get("/current")
  async getCurrent(
    @AuthTenantMember({ bypassTenantAccessGate: true }) _user: User,
    @Context() ctx: RequestContext,
  ): Promise<CurrentWorkspace> {
    const tenantId = getRequestTenantId(ctx);
    const tenant = await this.tenantModel.get(tenantId);
    assert(tenant, HTTP_NOT_FOUND, "saas.errors.workspace.not_found");
    const [logo, retentionDays] = await Promise.all([
      GetModel(WorkspaceBrandingModel, tenantId).getLogo(tenantId),
      resolveDataRetentionDays(),
    ]);
    return { _id: tenant._id, name: tenant.name, logo, retentionDays };
  }

  /** Feeds the "At a glance" cards of the General page, for every member. */
  @Get("/current/glance")
  async getCurrentGlance(
    @AuthTenantMember() user: User,
    @Context() ctx: RequestContext,
    @Parameter(CONTENT_LANGUAGE_HEADER, "header") language?: RequestHeaderValue,
  ): Promise<WorkspaceGlance> {
    const view = await buildWorkspaceSummary(
      getRequestTenantId(ctx),
      user._id,
      requestLocale(language),
    );
    return { items: workspaceGlanceItems(view) };
  }

  /** Feeds the danger zone of the General page. */
  @Get("/current/overview")
  async getCurrentOverview(
    @AuthTenantOwner() user: User,
    @Context() ctx: RequestContext,
    @Parameter(CONTENT_LANGUAGE_HEADER, "header") language?: RequestHeaderValue,
  ): Promise<WorkspaceOverview> {
    return buildWorkspaceOverview(
      getRequestTenantId(ctx),
      user._id,
      requestLocale(language),
    );
  }

  /**
   * Saves the identity form: the name, and the logo through the DMS file
   * save, which promotes a new upload and deletes a replaced or removed one.
   * A field left out of the body keeps its stored value.
   */
  @Put("/current")
  async saveCurrentIdentity(
    @AuthTenantOwner() _user: User,
    @Context() ctx: RequestContext,
    @JSONBody() body: WorkspaceIdentityBody,
  ): Promise<WorkspaceIdentity> {
    const tenantId = getRequestTenantId(ctx);
    const tenant = await this.tenantModel.get(tenantId);
    assert(tenant, HTTP_NOT_FOUND, "saas.errors.workspace.not_found");
    const name =
      "name" in body ? normalizeWorkspaceName(body.name) : tenant.name;
    const branding = GetModel(WorkspaceBrandingModel, tenantId);
    const storedLogo = await branding.getLogo(tenantId);
    const logo =
      "logo" in body
        ? await SaveComponentFiles(
            {
              context: ctx,
              componentIds: GetComponentPermissionIds(identityForm),
              fields: workspaceLogoAttachmentFields,
              submitted: { logo: body.logo },
              before: { logo: storedLogo },
            },
            async (promoted) => {
              const saved = assertValidation(promoted.logo, (value) =>
                workspaceLogoInput.parse(value),
              );
              await branding.setLogo(tenantId, saved);
              return { document: { logo: saved }, result: saved };
            },
          )
        : storedLogo;
    if (name !== tenant.name) {
      await this.tenantModel.update(tenantId, { name, updatedAt: new Date() });
    }
    return { _id: tenantId, name, logo };
  }

  /**
   * The typed name is checked here, not only in the dialog: a deletion is
   * irreversible once the retention period runs out.
   */
  @Post("/current/delete")
  async deleteCurrent(
    @AuthTenantOwner() user: User,
    @Context() ctx: RequestContext,
    @JSONBody() body: WorkspaceDeleteBody,
  ): Promise<WorkspaceDeletionResult> {
    const tenantId = getRequestTenantId(ctx);
    const tenant = await this.tenantModel.get(tenantId);
    assert(tenant, HTTP_NOT_FOUND, "saas.errors.workspace.not_found");
    assert(
      body.confirmName?.trim() === tenant.name.trim(),
      HTTP_BAD_REQUEST,
      "saas.errors.workspace.delete_confirmation_mismatch",
    );
    return requestWorkspaceDeletion(tenantId, user._id);
  }
}
