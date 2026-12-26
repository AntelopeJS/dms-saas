import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import { randomUUID } from "node:crypto";
import type { AuthConfig } from "@antelopejs/dms";
import { ImplementInterface } from "@antelopejs/interface-core";
import { GetModel } from "@antelopejs/interface-database-decorators";
import {
  TenantModel,
  TenantMemberModel,
  UserInviteModel,
} from "@antelopejs/interface-dms/db";
import { inviteUserToTenant } from "@antelopejs/interface-dms/invites";
import { resolveRequestTenantId } from "@antelopejs/interface-dms/request-tenant";
import * as auth from "@antelopejs/interface-dms/auth";
import * as saasMode from "@antelopejs/interface-dms/utils/saas-mode";
import {
  UserModel,
  SessionModel,
  type User,
} from "@antelopejs/interface-dms/auth/db";
import * as permissions from "@antelopejs/interface-dms/permissions";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setRuntimeConfig, assertAdmissionOpen } from "../src/config";
import { TenantSubscriptionModel, PlanModel } from "../src/db";
import { signup } from "../node_modules/@antelopejs/dms/dist/routes/auth/signup";
import { oauthCallback } from "../node_modules/@antelopejs/dms/dist/routes/auth/oauth/callback";
import { signOAuthState } from "../node_modules/@antelopejs/dms/dist/routes/auth/oauth/state";
import { SaasRegisterApiController } from "../src/routes/public/register";
import { SaasWorkspacesController } from "../src/routes/tenant/workspaces";
import { SaasTenantPlanController } from "../src/routes/tenant/tenant-plan";
import { SaasWorkspacesAdminController } from "../src/routes/platformOwner/workspaces-admin";
import { defined } from "./helpers/defined";
import {
  applyDmsConfig,
  createUser,
  dmsImplementation,
  implementWithDms,
} from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { SUITE_STRIPE_KEYS, useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
const stripe = useSuiteStripe();

interface SignupResult {
  user: Partial<User>;
  access_token: string;
}
interface SignupBody {
  name: string;
  email: string;
  password: string;
  token: string;
  lang: string;
}
const AUTH_CONFIG = {
  jwtSecret: "private-admission-test-only",
  mustValidateEmail: false,
  oauth: {
    allowAccountCreation: false,
    callbackBaseUrl: "https://example.test",
    providers: { google: { clientId: "test", clientSecret: "test" } },
  },
};
const CLOSED_ERROR = { status: 403, body: "saas.errors.registration_closed" };

beforeAll(() => {
  implementWithDms(saasMode, "implementations/dms/saas-mode.js");
  saasMode.RegisterSaasMode();
  applyDmsConfig({ auth: fromPartial<AuthConfig>(AUTH_CONFIG) });
  ImplementInterface(auth, {
    ...dmsImplementation("implementations/dms-auth/index.js"),
    sendAdminInviteEmail: async () => undefined,
  });
  implementWithDms(permissions, "implementations/dms/permissions.js");
});

beforeEach(() => {
  setRuntimeConfig({
    stripe: SUITE_STRIPE_KEYS,
    admissionMode: "invitation-only",
  });
});

function userIdOf(response: { user?: Partial<User> }): string {
  const id = response.user?._id;
  if (!id) throw new Error("The sign-up answered no user");
  return id;
}

function signupBody(email: string, token: string): SignupBody {
  return {
    name: "Invited Person",
    email,
    password: "InvitedPassw0rd!",
    token,
    lang: "en",
  };
}

async function oauthLogin(
  email: string,
  invite?: string,
): Promise<SignupResult> {
  const state = signOAuthState("google");
  const responses = new Map<string, unknown>([
    [
      "https://oauth2.googleapis.com/token",
      { access_token: "provider-test-token" },
    ],
    [
      "https://openidconnect.googleapis.com/v1/userinfo",
      { sub: email, email, email_verified: true, name: "OAuth Invitee" },
    ],
  ]);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const body = responses.get(url);
      if (!body) throw new Error("Unexpected provider URL");
      return Response.json(body);
    }),
  );
  try {
    const outcome = await oauthCallback({
      userModel: GetModel(UserModel),
      sessionModel: GetModel(SessionModel),
      providerId: "google",
      body: { code: "test", state, state_cookie: state, invite },
      userAgent: "test",
      origin: { ip: "127.0.0.1" },
    });
    if (!("access_token" in outcome) || !outcome.user) {
      throw new Error("The OAuth callback opened no session");
    }
    return { ...outcome, user: outcome.user };
  } finally {
    vi.unstubAllGlobals();
  }
}

async function assertOAuthInvitation(tenantId: string): Promise<void> {
  const email = `${randomUUID()}@example.test`;
  await expect(oauthLogin(email)).rejects.toMatchObject({
    status: 403,
    body: "error.oauth.registration_disabled",
  });
  expect(await GetModel(UserModel).getByEmail(email)).toBeUndefined();
  const invite = await inviteUserToTenant({ tenantId, email });
  if (invite.kind !== "invited") throw new Error("Expected OAuth invitation");
  const result = await oauthLogin(email, invite.token);
  expect(
    await GetModel(TenantMemberModel, tenantId).getByUser(userIdOf(result)),
  ).toBeDefined();
  expect(
    await GetModel(UserInviteModel, tenantId).get(invite.inviteId),
  ).toBeUndefined();
  const existingLogin = await oauthLogin(email);
  expect(existingLogin.user._id).toBe(result.user._id);
}

describe("deployment admission", () => {
  it("rejects every public SaaS signup/setup route before validation or Stripe", async () => {
    const controller = new SaasRegisterApiController();
    await expect(controller.createSetupIntent()).rejects.toMatchObject(
      CLOSED_ERROR,
    );
    await expect(
      controller.register(
        fromPartial<Parameters<SaasRegisterApiController["register"]>[0]>({}),
      ),
    ).rejects.toMatchObject(CLOSED_ERROR);
    await expect(
      controller.finalize(
        fromPartial<Parameters<SaasRegisterApiController["finalize"]>[0]>({}),
      ),
    ).rejects.toMatchObject(CLOSED_ERROR);
    await expect(
      controller.describePendingRegistration({
        tenant_assignment_token: "invalid",
      }),
    ).rejects.toMatchObject(CLOSED_ERROR);
    expect(stripe.requests).toEqual([]);
  });

  it.each(["required", "optional", "none"] as const)(
    "answers registration_closed before the %s card policy is consulted",
    async (paymentMethod) => {
      setRuntimeConfig({
        stripe: SUITE_STRIPE_KEYS,
        admissionMode: "invitation-only",
        registration: { paymentMethod },
      });
      const controller = new SaasRegisterApiController();
      await expect(controller.createSetupIntent()).rejects.toMatchObject(
        CLOSED_ERROR,
      );
      await expect(
        controller.register({
          email: "visitor@example.test",
          password: "VisitorPassw0rd!",
          name: "Visitor",
        }),
      ).rejects.toMatchObject(CLOSED_ERROR);
      expect(stripe.requests).toEqual([]);
    },
  );

  it("is reversible and preserves the platform-owner workspace exception", () => {
    expect(() => assertAdmissionOpen()).toThrow();
    expect(() => assertAdmissionOpen(true)).not.toThrow();
    setRuntimeConfig({ stripe: SUITE_STRIPE_KEYS, admissionMode: "open" });
    expect(() => assertAdmissionOpen()).not.toThrow();
    setRuntimeConfig({ stripe: SUITE_STRIPE_KEYS });
    expect(() => assertAdmissionOpen()).not.toThrow();
  });

  it.each(["invitation-onyl", "", null, false])(
    "rejects invalid deployment admission %s",
    (admissionMode) => {
      expect(() =>
        setRuntimeConfig({
          stripe: SUITE_STRIPE_KEYS,
          admissionMode: fromAny(admissionMode),
        }),
      ).toThrow("Invalid dms-saas admissionMode");
      expect(() => assertAdmissionOpen()).toThrow();
    },
  );
});

function signUpWithInvitation(email: string, token: string) {
  return signup(
    GetModel(UserModel),
    GetModel(SessionModel),
    signupBody(email, token),
    "test",
    { ip: "127.0.0.1" },
  );
}

function tokenOf(invitation: { token?: string }): string {
  if (invitation.token === undefined) {
    throw new Error("The invitation carries no token");
  }
  return invitation.token;
}

async function createInvitedOwnerWorkspace() {
  const plans = GetModel(PlanModel);
  const planId = randomUUID();
  await plans.insert({
    _id: planId,
    name: "Assigned",
    price: 49,
    isActive: true,
    isDeleted: false,
  });
  const admin = await createUser({ owner: true });
  const controller = new SaasWorkspacesAdminController();
  controller.planModel = plans;
  controller.tenantModel = GetModel(TenantModel);
  const email = `${randomUUID()}@example.test`;
  const created = await controller.createWorkspace(admin, {
    name: "Invited workspace",
    ownerEmail: email,
    planId,
    access: "complimentary",
  });
  expect(created.owner.kind).toBe("invited");
  if (created.owner.kind !== "invited")
    throw new Error("Expected new account invitation");
  return { planId, tenantId: created.tenantId, email, owner: created.owner };
}

async function expectSelfServeClosed(
  workspaces: SaasWorkspacesController,
  user: User,
): Promise<void> {
  await expect(
    workspaces.createMine(
      user,
      fromPartial<Parameters<SaasWorkspacesController["createMine"]>[1]>({}),
      fromPartial<Parameters<SaasWorkspacesController["createMine"]>[2]>({}),
    ),
  ).rejects.toMatchObject(CLOSED_ERROR);
  await expect(workspaces.setupIntent(user)).rejects.toMatchObject(
    CLOSED_ERROR,
  );
  await expect(
    workspaces.createOptions(
      user,
      fromPartial<Parameters<SaasWorkspacesController["createOptions"]>[1]>({}),
    ),
  ).rejects.toMatchObject(CLOSED_ERROR);
}

describe("actual DMS invitation account creation while admission is closed", () => {
  it("creates an owner and colleague from tokens, retains existing-account immediate membership, and blocks self-serve billing", async () => {
    const users = GetModel(UserModel);
    const {
      planId,
      tenantId,
      email,
      owner: invitation,
    } = await createInvitedOwnerWorkspace();
    const ownerResult = await signUpWithInvitation(email, tokenOf(invitation));
    const owner = defined(await users.get(userIdOf(ownerResult)));
    const members = GetModel(TenantMemberModel, tenantId);
    expect(await members.getByUser(owner._id)).toMatchObject({
      isTenantOwner: true,
    });
    expect(
      await GetModel(UserInviteModel, tenantId).get(invitation.inviteId),
    ).toBeUndefined();
    await expect(
      signUpWithInvitation(email, tokenOf(invitation)),
    ).rejects.toBeDefined();

    const colleagueEmail = `${randomUUID()}@example.test`;
    const invite = await inviteUserToTenant({
      tenantId,
      email: colleagueEmail,
      roleIds: ["member"],
    });
    if (invite.kind !== "invited")
      throw new Error("Expected colleague invitation");
    const colleagueResult = await signUpWithInvitation(
      colleagueEmail,
      tokenOf(invite),
    );
    expect(await members.getByUser(userIdOf(colleagueResult))).toMatchObject({
      isTenantOwner: false,
      roleIds: ["member"],
    });

    const existingEmail = `${randomUUID()}@example.test`;
    const [existingId] = await users.insert({
      email: existingEmail,
      name: "Existing",
      isValidated: true,
      owner: false,
    });
    const immediate = await inviteUserToTenant({
      tenantId,
      email: existingEmail,
    });
    expect(immediate).toEqual({ kind: "added", userId: existingId });
    expect(await members.getByUser(existingId)).toBeDefined();
    const workspaces = new SaasWorkspacesController();
    for (const user of [
      owner,
      defined(await users.get(userIdOf(colleagueResult))),
    ]) {
      await expectSelfServeClosed(workspaces, user);
    }
    const planController = new SaasTenantPlanController();
    planController.tenantModel = GetModel(TenantModel);
    const subscriptions = GetModel(TenantSubscriptionModel, tenantId);
    const subscription = await subscriptions.findOne();
    expect(subscription).toMatchObject({
      isComplimentary: true,
      paidUsagePeriods: [],
      stripeSubscriptionId: null,
    });
    const ctx = fromPartial<Parameters<typeof resolveRequestTenantId>[0]>({
      rawRequest: {
        headers: { authorization: `Bearer ${ownerResult.access_token}` },
      },
    });
    expect(await resolveRequestTenantId(ctx)).toBe(tenantId);
    await expect(
      planController.changePlan(owner, { planId }, ctx),
    ).rejects.toMatchObject({
      status: 409,
      body: "saas.errors.plan.complimentary_locked",
    });
    await assertOAuthInvitation(tenantId);
    expect(stripe.requests).toEqual([]);
  });
});

describe("invitation sign-up never asks for a plan or a card", () => {
  const ADMISSION_MODES = ["open", "invitation-only"] as const;
  const PAYMENT_POLICIES = ["required", "optional", "none"] as const;
  const COMBINATIONS = ADMISSION_MODES.flatMap((admissionMode) =>
    PAYMENT_POLICIES.map((paymentMethod) => ({ admissionMode, paymentMethod })),
  );

  it.each(COMBINATIONS)(
    "joins the inviting workspace under $admissionMode / $paymentMethod",
    async ({ admissionMode, paymentMethod }) => {
      setRuntimeConfig({
        stripe: SUITE_STRIPE_KEYS,
        admissionMode,
        registration: { paymentMethod },
      });
      const tenantId = randomUUID();
      await GetModel(TenantModel).insert({
        _id: tenantId,
        name: "Plan-less workspace",
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const email = `${randomUUID()}@example.test`;
      const invite = await inviteUserToTenant({ tenantId, email });
      if (invite.kind !== "invited") throw new Error("Expected invitation");

      const result = await signup(
        GetModel(UserModel),
        GetModel(SessionModel),
        signupBody(email, tokenOf(invite)),
        "test",
        { ip: "127.0.0.1" },
      );

      expect(
        await GetModel(TenantMemberModel, tenantId).getByUser(userIdOf(result)),
      ).toBeDefined();
      expect(
        await GetModel(TenantSubscriptionModel, tenantId).findOne(),
      ).toBeUndefined();
      expect(stripe.requests).toEqual([]);
    },
  );
});
