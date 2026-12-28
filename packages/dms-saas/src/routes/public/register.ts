import { randomBytes } from "node:crypto";
import {
  Context,
  Controller,
  Get,
  JSONBody,
  Parameter,
  Post,
  type RequestContext,
  Transform,
} from "@antelopejs/interface-api";
import { assert, RateLimit } from "@antelopejs/interface-api-util";
import { Logging } from "@antelopejs/interface-core/logging";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel, Model } from "@antelopejs/interface-database-decorators";
import { getClientIp } from "@antelopejs/interface-dms/client-ip";
import { TenantMemberModel } from "@antelopejs/interface-dms/db";
import {
  createSession,
  generateAccessToken,
  generateRefreshToken,
  getExternalIdentities,
  sanitizeUser,
  validateTenantAssignmentToken,
} from "@antelopejs/interface-dms/auth";
import {
  normalizeEmail,
  SessionModel,
  type User,
  UserModel,
} from "@antelopejs/interface-dms/auth/db";
import { isPasswordCompliant } from "@antelopejs/interface-dms/auth/password";
import { resolveEntryProvider } from "../../auth";
import {
  assertAdmissionOpen,
  assertRegistrationCardAccepted,
  getRegistrationPaymentMethodPolicy,
  resolveRegistrationPaymentMethodId,
} from "../../config";
import { type Plan, PlanModel } from "../../db";
import type { RegistrationPaymentMethodPolicy } from "../../types";
import {
  assertStripeConfigured,
  createCardSetupIntent,
  withStripeAvailability,
} from "../../stripe";
import {
  CONTENT_LANGUAGE_HEADER,
  type RequestHeaderValue,
  requestLocale,
} from "../../utils/content-language";
import type {
  CardDetails,
  WorkspaceBillingProfile,
  WorkspaceCustomerType,
  WorkspaceProvisioningHandles,
  WorkspaceProvisioningInput,
} from "../../workspaces";
import { withCreationHold } from "../../workspaces/creation-hold";
import {
  assertRegistrationExtras,
  cardMayBackFreeWorkspace,
  isFreePerCardPolicyActive,
  isFreePlan,
  provisionWorkspace,
  resolveCardDetails,
  resolveFreeWorkspacesPerCard,
  resolveRegistrationPlan,
  rollbackWorkspaceProvisioning,
  withCardHold,
} from "../../workspaces";
import {
  findLinkedPlan,
  loadPublicBillingRules,
  loadPublicPlanCatalog,
  type PublicBillingRules,
  type PublicPlan,
} from "./public-plan-catalog";
import type { TenantPlanFeature } from "../../plans";
import { isPlanOfferedTo } from "../../plans/plan-audience";
import { isString } from "../../utils/primitive-guards";
import { WORKSPACE_NAME_MAX_LENGTH } from "../../workspaces/workspace-name";
import type { QueryParameterValue } from "../../utils/query-parameter";
import type { JsonValue } from "@antelopejs/interface-dms-saas/json";
import type { TenantBeingProvisionedPayload } from "@antelopejs/interface-dms-saas/provisioning";

const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;
/**
 * Password registrations, and apart from them SetupIntents, one client
 * address may start per window. The first hash the password synchronously,
 * the second create a Stripe object; a person signing up, retries included,
 * stays far below it.
 */
const CALLS_PER_WINDOW = 20;
const REGISTRATION_WINDOW_MS = 60_000;
/** The client address of each request being served, for {@link RateLimit}. */
const clientAddresses = new WeakMap<RequestContext, string>();
const perClient = {
  key: (context: RequestContext) => clientAddresses.get(context),
};
/** A registration starts as an individual; the upgrade flow collects a business. */
const REGISTRATION_CUSTOMER_TYPE: WorkspaceCustomerType = "individual";
const AUTH_KEY_BYTES = 32;
const REGISTRATION_IN_PROGRESS = "saas.errors.registration.in_progress";
/** Renamable from the workspace settings; the screens send a localised one. */
const DEFAULT_WORKSPACE_NAME = "My workspace";

/**
 * What a registration asks for on top of the account: nothing but the
 * optional card. Plan, customer type and billing address belong to the
 * upgrade flow, so every registration lands on the free plan.
 */
interface RegistrationPayload {
  workspaceName?: string;
  paymentMethodId?: string;
  /**
   * The paid plan chosen on Pricing. The workspace opens on it, waiting for
   * its first payment, when the card already backs every free workspace the
   * billing rules allow it.
   */
  requestedPlanId?: string;
  /**
   * Whether the visitor ticked the legal checkbox, which the shipped screens
   * require before they submit. The acceptance is recorded with the
   * workspace when they say so.
   */
  hasAcceptedLegal?: boolean;
  /**
   * The consuming SaaS's own capture, handed to `TENANT_BEING_PROVISIONED`
   * listeners and nowhere else.
   */
  extras?: TenantBeingProvisionedPayload["extras"];
}

interface RegisterBody extends RegistrationPayload {
  email: string;
  password: string;
  name: string;
}

interface FinalizeBody extends RegistrationPayload {
  tenant_assignment_token: string;
}

/** Everything settled before an account or a Stripe object exists. */
interface AdmittedRegistration {
  plan: Plan;
  paymentMethodId: string | undefined;
  card: CardDetails;
  awaitsFirstPayment: boolean;
}

interface RegistrationAccount {
  userId: string;
  email: string;
  name: string;
  language: string | undefined;
}

interface PendingRegistrationBody {
  tenant_assignment_token: string;
}

interface PendingRegistration {
  email: string;
  name: string;
  provider: string | null;
}

interface AuthResponse {
  token_type: string;
  access_token: string;
  expires_in: number;
  refresh_token: string;
  user: Partial<User>;
}

interface SetupIntentResponse {
  clientSecret: string | null;
}

interface RegisterResult {
  userId: string;
  tenantId: string;
}

/**
 * What the sign-up screens show about the plan: the one the workspace opens
 * on, and the paid plan the visitor picked on the pricing page, reviewed on
 * Billing right after.
 */
interface RegistrationPlanSummary {
  plan: PublicPlan;
  requestedPlan: PublicPlan | null;
  features: TenantPlanFeature[];
  rules: PublicBillingRules;
  /**
   * The card policy registration applies: the configured one, or `none`
   * without a usable Stripe key. The screens follow it rather than the
   * policy the frontend server was configured with, which does not know
   * whether the backend holds a usable key.
   */
  paymentMethod: RegistrationPaymentMethodPolicy;
}

/**
 * Resolves the client address of a request as the DMS does for a sign-in,
 * behind the proxies its `auth` configuration trusts. The API module computes
 * the controller's properties before the handler's guards, whose key is
 * synchronous.
 */
async function resolveClientAddress(context: RequestContext): Promise<string> {
  const address = await getClientIp(context);
  clientAddresses.set(context, address);
  return address;
}

function generateAuthKey(): string {
  return randomBytes(AUTH_KEY_BYTES).toString("hex");
}

/**
 * Hold a password-based registration to the DMS password policy, before the
 * e-mail is looked up and before any account or Stripe object exists. The
 * OAuth completion has no password and never comes through here.
 */
function assertRegistrationPassword(password: JsonValue | undefined): void {
  assert(
    isString(password) && isPasswordCompliant(password),
    HTTP_BAD_REQUEST,
    "saas.errors.registration.password_policy",
  );
}

/**
 * The paid plan chosen on Pricing, when a workspace may open on it waiting
 * for its first payment: public, priced, billed by Stripe, and offered to an
 * individual, the customer type a registration starts as.
 */
async function resolveRequestedPaidPlan(
  reference: QueryParameterValue,
): Promise<Plan | null> {
  const publicPlans = await GetModel(PlanModel).findPubliclyVisible();
  const plan = await findLinkedPlan(publicPlans, reference);
  const isPayable =
    !!plan &&
    plan.isActive &&
    !plan.isDeleted &&
    !isFreePlan(plan) &&
    !!plan.paymentProviderRefs?.stripePriceId &&
    isPlanOfferedTo(plan, REGISTRATION_CUSTOMER_TYPE);
  return isPayable ? plan : null;
}

/**
 * The registration of a card already backing every free workspace it may:
 * refused, unless a paid plan was chosen on Pricing. The workspace then
 * opens on that plan waiting for its first payment, made through Checkout,
 * and the card is left out — it backs no free workspace, and Checkout asks
 * for the one that pays.
 */
async function admitPendingPaymentRegistration(
  body: RegistrationPayload,
  card: CardDetails,
): Promise<AdmittedRegistration> {
  const plan = await resolveRequestedPaidPlan(body.requestedPlanId);
  assert(plan, HTTP_CONFLICT, "saas.errors.workspace.free_card_limit_reached");
  return {
    plan,
    paymentMethodId: undefined,
    card: { fingerprint: null, billingAddress: card.billingAddress },
    awaitsFirstPayment: true,
  };
}

/**
 * Validates a registration against the deployment before anything is created
 * (the card policy, the extras bounds, the plan it will land on), then runs it
 * holding its card while the billing rules count the free workspaces a card
 * backs, like a workspace created from the app. A card-less registration has
 * no card to count.
 */
async function withAdmittedRegistration<T>(
  body: RegistrationPayload,
  work: (admitted: AdmittedRegistration) => Promise<T>,
): Promise<T> {
  const paymentMethodId = resolveRegistrationPaymentMethodId(
    body.paymentMethodId,
  );
  assertRegistrationExtras(body.extras);
  const plan = await resolveRegistrationPlan();
  const card = await resolveCardDetails(paymentMethodId);
  const limit = await resolveFreeWorkspacesPerCard();
  const counted = isFreePerCardPolicyActive(limit) ? card.fingerprint : null;
  return withCardHold(counted, async () => {
    if (counted && !(await cardMayBackFreeWorkspace(counted, limit)))
      return work(await admitPendingPaymentRegistration(body, card));
    return work({ plan, paymentMethodId, card, awaitsFirstPayment: false });
  });
}

/**
 * The provisioning call for a registration. The billing profile starts as an
 * individual one, addressed where the card is when there is a card: the
 * upgrade flow collects the rest.
 */
async function buildRegistrationProvisioning(
  account: RegistrationAccount,
  body: RegistrationPayload,
  admitted: AdmittedRegistration,
  handles: WorkspaceProvisioningHandles,
): Promise<WorkspaceProvisioningInput> {
  const { card } = admitted;
  const billingProfile: WorkspaceBillingProfile = {
    customerType: REGISTRATION_CUSTOMER_TYPE,
    address: card.billingAddress,
  };
  return {
    userId: account.userId,
    ownerLanguage: account.language,
    payload: {
      ...billingProfile,
      workspaceName:
        body.workspaceName?.trim().slice(0, WORKSPACE_NAME_MAX_LENGTH).trim() ||
        DEFAULT_WORKSPACE_NAME,
      planId: admitted.plan._id,
      paymentMethodId: admitted.paymentMethodId,
      awaitsFirstPayment: admitted.awaitsFirstPayment,
      legalAcceptance:
        body.hasAcceptedLegal === true ? "registration" : undefined,
      extras: body.extras,
    },
    stripeCustomerProfile: {
      ...billingProfile,
      email: account.email,
      fallbackName: account.name,
    },
    card,
    handles,
  };
}

export class SaasRegisterApiController extends Controller(
  "/api/saas/register",
) {
  @Model(UserModel)
  declare userModel: UserModel;

  @Model(SessionModel)
  declare sessionModel: SessionModel;

  @Model(PlanModel)
  declare planModel: PlanModel;

  @Transform(resolveClientAddress)
  @Context()
  declare clientAddress: string;

  @Parameter("user-agent", "header")
  declare userAgent: string;

  @Parameter(CONTENT_LANGUAGE_HEADER, "header")
  declare contentLanguage: RequestHeaderValue;

  private async ensureEmailAvailable(email: string): Promise<void> {
    const existing = await this.userModel.getByEmail(email);
    assert(!existing, HTTP_BAD_REQUEST, "saas.errors.user.email_in_use");
  }

  private async ensureNoWorkspaceYet(userId: string): Promise<void> {
    const memberModel = GetModel(TenantMemberModel, CROSS_INSTANCE);
    const alreadyHasWorkspace = await memberModel.existsByUser(userId);
    assert(
      !alreadyHasWorkspace,
      HTTP_BAD_REQUEST,
      "saas.errors.user.already_has_workspace",
    );
  }

  private async createInitialUser(body: RegisterBody): Promise<string> {
    const userInsert = await this.userModel.insert([
      {
        email: body.email,
        name: body.name,
        password: body.password,
        authKey: generateAuthKey(),
        owner: false,
        language: requestLocale(this.contentLanguage),
        createdAt: new Date(),
      },
    ]);
    return userInsert[0];
  }

  private async issueAuthResponse(
    user: User,
    tenantId: string,
  ): Promise<AuthResponse> {
    const sessionId = await createSession(
      this.sessionModel,
      user._id,
      this.userAgent || "",
      this.clientAddress,
    );
    const accessTokenData = await generateAccessToken(
      tenantId,
      user,
      sessionId,
    );
    const refreshTokenData = await generateRefreshToken(
      tenantId,
      user,
      sessionId,
    );
    await this.sessionModel.replaceRefreshToken(
      sessionId,
      refreshTokenData.token,
    );
    return {
      token_type: "Bearer",
      access_token: accessTokenData.token,
      expires_in: accessTokenData.expiresIn,
      refresh_token: refreshTokenData.token,
      user: await sanitizeUser(user),
    };
  }

  /**
   * The plan a registration opens the workspace on, plus the one the visitor
   * chose on the pricing page when it is another public plan, or the plan
   * that replaced it. Registration lands on the default plan, unless the card
   * already backs every free workspace it may: the chosen paid plan then opens
   * it, waiting for its first payment (see `admitPendingPaymentRegistration`).
   *
   * @param reference Slug or id of the chosen plan, from `?plan=`
   * @param language Reader's locale, for the feature labels
   */
  @Get("/plan")
  async describeRegistrationPlan(
    @Parameter("plan", "query") reference: QueryParameterValue,
    @Parameter(CONTENT_LANGUAGE_HEADER, "header") language: RequestHeaderValue,
  ): Promise<RegistrationPlanSummary> {
    assertAdmissionOpen();
    const [plan, publicPlans, rules] = await Promise.all([
      resolveRegistrationPlan(),
      this.planModel.findPubliclyVisible(),
      loadPublicBillingRules(),
    ]);
    const requested = await findLinkedPlan(publicPlans, reference);
    const isAnotherPlan = !!requested && requested._id !== plan._id;
    const shown = isAnotherPlan && requested ? [plan, requested] : [plan];
    const catalog = await loadPublicPlanCatalog(shown, requestLocale(language));
    const byId = new Map(catalog.plans.map((entry) => [entry._id, entry]));
    const shownPlan = byId.get(plan._id) ?? catalog.plans[0];
    if (!shownPlan)
      throw new Error("The registration plan is not in its catalog");
    return {
      plan: shownPlan,
      requestedPlan: isAnotherPlan ? (byId.get(requested._id) ?? null) : null,
      features: catalog.features,
      rules,
      paymentMethod: getRegistrationPaymentMethodPolicy(),
    };
  }

  /**
   * The SetupIntent the card field confirms. Answers 503 with
   * `saas.errors.stripe.not_configured` when the deployment has no usable
   * Stripe key, and with `saas.errors.stripe.unavailable` when Stripe refuses
   * the key or cannot be reached.
   */
  @Get("/setup-intent")
  @RateLimit(CALLS_PER_WINDOW, REGISTRATION_WINDOW_MS, perClient)
  async createSetupIntent(): Promise<SetupIntentResponse> {
    assertAdmissionOpen();
    assertRegistrationCardAccepted();
    assertStripeConfigured();
    return withStripeAvailability(createCardSetupIntent);
  }

  @Post("/")
  @RateLimit(CALLS_PER_WINDOW, REGISTRATION_WINDOW_MS, perClient)
  async register(@JSONBody() submitted: RegisterBody): Promise<RegisterResult> {
    assertAdmissionOpen();
    assertRegistrationPassword(submitted.password);
    const body = { ...submitted, email: normalizeEmail(submitted.email) };
    return withCreationHold(
      `account:${body.email}`,
      REGISTRATION_IN_PROGRESS,
      () =>
        withStripeAvailability(() =>
          withAdmittedRegistration(body, (admitted) =>
            this.createAccount(body, admitted),
          ),
        ),
    );
  }

  private async createAccount(
    body: RegisterBody,
    admitted: AdmittedRegistration,
  ): Promise<RegisterResult> {
    await this.ensureEmailAvailable(body.email);

    const handles: WorkspaceProvisioningHandles = {};
    try {
      handles.userId = await this.createInitialUser(body);
      const account = {
        userId: handles.userId,
        email: body.email,
        name: body.name,
        language: requestLocale(this.contentLanguage),
      };
      const { tenantId } = await withStripeAvailability(async () =>
        provisionWorkspace(
          await buildRegistrationProvisioning(account, body, admitted, handles),
        ),
      );
      return { userId: handles.userId, tenantId };
    } catch (error) {
      await rollbackWorkspaceProvisioning(handles);
      if (handles.userId && !handles.mustPreserveWorkspace) {
        await this.userModel
          .delete(handles.userId)
          .catch((cleanupError: unknown) => {
            Logging.Error(
              `[dms-saas:register] rollback failed to delete user ${handles.userId}`,
              cleanupError,
            );
          });
      }
      throw error;
    }
  }

  /**
   * Describe the account a pending registration will provision for, so the
   * completion screen can name the identity about to own — and pay for — the
   * workspace, and refuse an account that already has one before a card is
   * ever asked for.
   *
   * The tenant assignment token travels in the body, never in the query
   * string: it is the same 15-minute credential `finalize` consumes, and a URL
   * would hand it to every access log between the browser and the API.
   *
   * @param body Tenant assignment token relayed by the completion screen
   * @returns Account e-mail, display name, and the provider it entered with
   */
  @Post("/pending")
  async describePendingRegistration(
    @JSONBody() body: PendingRegistrationBody,
  ): Promise<PendingRegistration> {
    assertAdmissionOpen();
    const { user } = await validateTenantAssignmentToken(
      body.tenant_assignment_token,
    );
    await this.ensureNoWorkspaceYet(user._id);

    return {
      email: user.email,
      name: user.name,
      provider: resolveEntryProvider(await getExternalIdentities(user._id)),
    };
  }

  @Post("/finalize")
  async finalize(@JSONBody() body: FinalizeBody): Promise<AuthResponse> {
    assertAdmissionOpen();
    const { user } = await validateTenantAssignmentToken(
      body.tenant_assignment_token,
    );
    return withCreationHold(
      `account:${user._id}`,
      REGISTRATION_IN_PROGRESS,
      () =>
        withStripeAvailability(() =>
          withAdmittedRegistration(body, (admitted) =>
            this.openFirstWorkspace(user, body, admitted),
          ),
        ),
    );
  }

  private async openFirstWorkspace(
    user: User,
    body: FinalizeBody,
    admitted: AdmittedRegistration,
  ): Promise<AuthResponse> {
    await this.ensureNoWorkspaceYet(user._id);
    const handles: WorkspaceProvisioningHandles = { userId: user._id };
    try {
      const account = {
        userId: user._id,
        email: user.email,
        name: user.name,
        language: user.language || requestLocale(this.contentLanguage),
      };
      const { tenantId } = await withStripeAvailability(async () =>
        provisionWorkspace(
          await buildRegistrationProvisioning(account, body, admitted, handles),
        ),
      );
      return await this.issueAuthResponse(user, tenantId);
    } catch (error) {
      await rollbackWorkspaceProvisioning(handles);
      throw error;
    }
  }
}
