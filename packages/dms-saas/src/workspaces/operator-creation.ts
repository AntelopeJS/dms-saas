import { randomUUID } from "node:crypto";
import { HTTPResult } from "@antelopejs/interface-api";
import { assert } from "@antelopejs/interface-api-util";
import { Logging } from "@antelopejs/interface-core/logging";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { TenantMemberModel, TenantModel } from "@antelopejs/interface-dms/db";
import {
  INVITE_EXPIRY_DAYS,
  type InviteUserToTenantResult,
  inviteUserToTenant,
} from "@antelopejs/interface-dms/invites";
import { type User, UserModel } from "@antelopejs/interface-dms/auth/db";
import { recomputeTenantBillingState } from "../billing-state";
import { emitTenantBeingProvisioned } from "../hooks/tenant-provisioning";
import {
  beginWorkspaceCreation,
  deliverWorkspaceCreated,
  prepareWorkspaceCreated,
} from "../operator-actions/lifecycle-outbox";
import {
  type Plan,
  PlanModel,
  TenantSubscriptionModel,
  type TenantSubscriptionStatus,
} from "../db";
import { parseFutureDate } from "../utils/parse-future-date";
import { sendOwnerInvitationEmailInBackground } from "./owner-invitation-email";
import { createDefaultMemberRole } from "./default-member-role";
import { rollbackOperatorCreatedWorkspace } from "./provisioning-rollback";
import { isString } from "../utils/primitive-guards";
import type { JsonValue } from "@antelopejs/interface-dms-saas/json";

const HTTP_BAD_REQUEST = 400;
const HTTP_INTERNAL_ERROR = 500;

/**
 * How a workspace an operator creates is paid for: complimentary access
 * (nothing billed, optionally until a date), or by its owner, who meets the
 * checkout when they first sign in.
 */
const WORKSPACE_ACCESS_MODELS = ["complimentary", "owner_pays"] as const;
type WorkspaceAccessModel = (typeof WORKSPACE_ACCESS_MODELS)[number];

/** The create-workspace form as the operator sends it. */
export interface CreateWorkspaceBody {
  name?: JsonValue;
  planId?: JsonValue;
  ownerEmail?: JsonValue;
  access?: JsonValue;
  freeUntil?: JsonValue;
}

/** The form, validated. */
export interface ValidatedWorkspaceInput {
  name: string;
  planId: string;
  ownerEmail: string;
  access: WorkspaceAccessModel;
  freeUntil: Date | null;
}

/** Who the owner e-mail belongs to, before the workspace is created. */
export type OwnerLookup =
  | { kind: "existing"; name: string; workspaces: number }
  | { kind: "new"; invitationDays: number };

/**
 * The owner as the operator reads it. An invitation's token is left out: only
 * the e-mail carries it, so the person who opens the link reads that mailbox.
 */
type CreatedOwner =
  | Extract<InviteUserToTenantResult, { kind: "added" }>
  | { kind: "invited"; inviteId: string };

/** What creating the workspace did, for the operator's confirmation. */
export interface CreatedWorkspace {
  tenantId: string;
  owner: CreatedOwner;
  invitationEmail: OwnerInvitationEmailState;
  access: WorkspaceAccessModel;
}

/**
 * The owner's invitation e-mail when the request answers: on its way, or
 * none for an owner added at once.
 */
type OwnerInvitationEmailState = "sending" | null;

interface SubscriptionTerms {
  status: TenantSubscriptionStatus;
  isComplimentary: boolean;
  freeUntil: Date | null;
}

/**
 * The owner meets the existing checkout path: a subscription waiting for its
 * first payment on the chosen plan, which the access gate holds closed.
 */
const SUBSCRIPTION_TERMS: Record<
  WorkspaceAccessModel,
  (input: ValidatedWorkspaceInput) => SubscriptionTerms
> = {
  complimentary: (input) => ({
    status: "active",
    isComplimentary: true,
    freeUntil: input.freeUntil,
  }),
  owner_pays: () => ({
    status: "pending_payment",
    isComplimentary: false,
    freeUntil: null,
  }),
};

export function asNonEmptyString(value: JsonValue | undefined): string | null {
  return isString(value) && value.trim().length > 0 ? value.trim() : null;
}

function asAccessModel(
  value: JsonValue | undefined,
): WorkspaceAccessModel | null {
  return WORKSPACE_ACCESS_MODELS.find((model) => model === value) ?? null;
}

/** Validates the form; the plan and the access model are checked together later. */
export function validateWorkspaceInput(
  body: CreateWorkspaceBody,
): ValidatedWorkspaceInput {
  const name = asNonEmptyString(body.name);
  const planId = asNonEmptyString(body.planId);
  const ownerEmail = asNonEmptyString(body.ownerEmail);
  const access = asAccessModel(body.access);
  assert(name, HTTP_BAD_REQUEST, "saas.errors.workspace_create.name");
  assert(planId, HTTP_BAD_REQUEST, "saas.errors.workspace_create.plan");
  assert(
    ownerEmail,
    HTTP_BAD_REQUEST,
    "saas.errors.workspace_create.owner_email",
  );
  assert(access, HTTP_BAD_REQUEST, "saas.errors.workspace_create.access");
  const freeUntil =
    access === "complimentary"
      ? parseFutureDate(
          body.freeUntil,
          "saas.errors.workspace_create.free_until_past",
        )
      : null;
  return { name, planId, ownerEmail, access, freeUntil };
}

/**
 * The plan must be on sale; an owner can only pay for a plan Stripe bills,
 * so "owner pays" needs a priced plan synced with Stripe.
 */
export async function loadPlanForAccess(
  input: ValidatedWorkspaceInput,
): Promise<Plan> {
  const plan = await GetModel(PlanModel).get(input.planId);
  assert(
    plan && !plan.isDeleted && plan.isActive,
    HTTP_BAD_REQUEST,
    "saas.errors.plan.not_available",
  );
  assert(
    input.access !== "owner_pays" ||
      (plan.price > 0 && !!plan.paymentProviderRefs?.stripePriceId),
    HTTP_BAD_REQUEST,
    "saas.errors.workspace_create.owner_pays_needs_paid_plan",
  );
  return plan;
}

/**
 * An account that has validated its address is added as owner. Any other
 * e-mail gets an invitation, also when an account holds it.
 */
export async function lookUpOwner(email: string): Promise<OwnerLookup> {
  const user = await GetModel(UserModel).getByEmail(email);
  if (!user?.isValidated) {
    return { kind: "new", invitationDays: INVITE_EXPIRY_DAYS };
  }
  const memberships = await GetModel(
    TenantMemberModel,
    CROSS_INSTANCE,
  ).listByUserWithTenantIds(user._id);
  return {
    kind: "existing",
    name: user.name || user.email,
    workspaces: memberships.length,
  };
}

async function insertSubscription(
  tenantId: string,
  input: ValidatedWorkspaceInput,
  operator: User,
): Promise<void> {
  const now = new Date();
  await GetModel(TenantSubscriptionModel, tenantId).insert([
    {
      ...SUBSCRIPTION_TERMS[input.access](input),
      planId: input.planId,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      stripeCheckoutSessionId: null,
      createdBy: operator._id,
      paidUsageStartedAt: null,
      paidUsagePeriods: [],
      createdAt: now,
      updatedAt: now,
    },
  ]);
}

/**
 * An invited owner's language is unknown, so the operator's is the best guess
 * at theirs; the email follows the language stored on the invitation.
 */
async function addOwner(
  tenantId: string,
  input: ValidatedWorkspaceInput,
  operator: User,
): Promise<InviteUserToTenantResult> {
  return inviteUserToTenant({
    tenantId,
    email: input.ownerEmail,
    language: operator.language,
    roleIds: [],
    asTenantOwner: true,
    callerEmailsLink: true,
  });
}

function describeOwner(owner: InviteUserToTenantResult): CreatedOwner {
  return owner.kind === "added"
    ? owner
    : { kind: "invited", inviteId: owner.inviteId };
}

/**
 * Sent here rather than through `sendEmail`, which fires and forgets: the
 * operator is told when the owner never got the link. The request does not
 * wait for it.
 */
function emailOwnerInvitation(
  tenantId: string,
  owner: InviteUserToTenantResult,
  input: ValidatedWorkspaceInput,
  operator: User,
): OwnerInvitationEmailState {
  if (owner.kind !== "invited" || owner.token === undefined) return null;
  sendOwnerInvitationEmailInBackground({
    tenantId,
    workspaceName: input.name,
    email: input.ownerEmail,
    inviteId: owner.inviteId,
    token: owner.token,
    operator,
  });
  return "sending";
}

/**
 * Runs the provisioning listeners once the workspace is complete, as the
 * self-serve signup does, then readies its creation gate: nothing is billed
 * on this path, so the gate waits for no payment. An invited owner has not
 * joined yet, so the payload names no user. A refusing listener takes the
 * workspace down before its owner is e-mailed; when that unwinding stops
 * short, the operator is told the workspace may still be listed.
 */
async function provisionOperatorWorkspace(
  tenantId: string,
  owner: InviteUserToTenantResult,
): Promise<void> {
  try {
    await emitTenantBeingProvisioned({
      tenantId,
      userId: owner.kind === "added" ? owner.userId : undefined,
      extras: {},
    });
    await prepareWorkspaceCreated(tenantId, null);
  } catch (error) {
    Logging.Error(
      `[dms-saas:operator-creation] provisioning of workspace ${tenantId} failed`,
      error,
    );
    const isUnwound = await rollbackOperatorCreatedWorkspace(tenantId);
    throw new HTTPResult(
      HTTP_INTERNAL_ERROR,
      isUnwound
        ? "saas.errors.workspace_create.provisioning_failed"
        : "saas.errors.workspace_create.provisioning_failed_still_listed",
    );
  }
}

/**
 * Gives a new workspace its owner, its default role and its subscription. A
 * step that fails, such as an invitation another module refuses, takes the
 * workspace down and answers its own error.
 */
async function populateWorkspace(
  tenantId: string,
  input: ValidatedWorkspaceInput,
  operator: User,
): Promise<InviteUserToTenantResult> {
  try {
    const owner = await addOwner(tenantId, input, operator);
    await createDefaultMemberRole(tenantId, operator.language);
    await insertSubscription(tenantId, input, operator);
    await recomputeTenantBillingState(tenantId);
    return owner;
  } catch (error) {
    Logging.Error(
      `[dms-saas:operator-creation] creation of workspace ${tenantId} failed`,
      error,
    );
    assert(
      await rollbackOperatorCreatedWorkspace(tenantId),
      HTTP_INTERNAL_ERROR,
      "saas.errors.workspace_create.provisioning_failed_still_listed",
    );
    throw error;
  }
}

/**
 * Creates the workspace, its subscription and its owner (added or invited).
 * The invitation is in the operator's language, and so is the role the owner
 * invites their own members with. The creation gate goes in before the tenant
 * row, so inventory consumers see the workspace as committed only once it is
 * provisioned, and lifecycle consumers then receive `created`. The e-mail goes
 * last, as it is about a workspace complete with its plan.
 */
export async function createWorkspaceForOwner(
  input: ValidatedWorkspaceInput,
  operator: User,
): Promise<CreatedWorkspace> {
  const now = new Date();
  const tenantId = randomUUID();
  await beginWorkspaceCreation(tenantId);
  await GetModel(TenantModel).insert([
    { _id: tenantId, name: input.name, createdAt: now, updatedAt: now },
  ]);
  const owner = await populateWorkspace(tenantId, input, operator);
  await provisionOperatorWorkspace(tenantId, owner);
  await deliverWorkspaceCreated(tenantId);
  const invitationEmail = emailOwnerInvitation(
    tenantId,
    owner,
    input,
    operator,
  );
  return {
    tenantId,
    owner: describeOwner(owner),
    invitationEmail,
    access: input.access,
  };
}
