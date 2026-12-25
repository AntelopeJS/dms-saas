import { randomUUID } from "node:crypto";
import { HTTPResult } from "@antelopejs/interface-api";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { UserModel, type User } from "@antelopejs/interface-dms/auth/db";
import {
  TenantMemberModel,
  TenantModel,
  type UserInvite,
  UserInviteModel,
} from "@antelopejs/interface-dms/db";
import { INVITE_TOKEN_LENGTH } from "@antelopejs/interface-dms/invites";
import { applyTenantOwnership } from "@antelopejs/interface-dms/tenant-ownership";
import { assert, describe, expect, it, vi } from "vitest";
import { loadDirectoryOwner } from "../src/billing-state/directory";
import { invitationsDataAPI } from "../src/data-api/platformOwner/invitations";
import { OperatorActionModel } from "../src/operator-actions/db/operator-action.model";
import { SaasWorkspaceDetailController } from "../src/routes/platformOwner/workspace-detail";
import { SaasWorkspaceInvitationsController } from "../src/routes/platformOwner/workspace-invitations";
import { defined } from "./helpers/defined";
import { addTenantMember, createUser } from "./helpers/dms";
import {
  mailedToken,
  signUpWithInvitation,
} from "./helpers/invitation-sign-up";
import {
  CONSOLE_URL,
  WORKSPACE_NAME,
  createInvitedWorkspace,
  createWorkspaceFor,
  operator,
  useBackOffice,
} from "./helpers/operator-workspaces";
import { useMongoDatabase } from "./helpers/mongo";
import { httpRefusal } from "./helpers/refusal";

useMongoDatabase();
const { sendInviteEmail, core } = useBackOffice();

const DAY_MS = 86_400_000;
const TOKEN = new RegExp(`^.{${INVITE_TOKEN_LENGTH}}$`);
/** How long a background invitation e-mail may take to reach the mock: a few database writes. */
const BACKGROUND_SEND_BOUND_MS = 500;

function invitationsController(): SaasWorkspaceInvitationsController {
  const controller = new SaasWorkspaceInvitationsController();
  controller.tenantModel = GetModel(TenantModel);
  return controller;
}

async function storedInvite(tenantId: string): Promise<UserInvite> {
  const [invite] = await GetModel(UserInviteModel, tenantId).getAll();
  if (!invite) throw new Error("Expected a stored invitation");
  return invite;
}

async function journalFor(tenantId: string) {
  const actions = await GetModel(OperatorActionModel).getBy(
    "tenantId",
    tenantId,
  );
  return actions.filter((action) => action.action.startsWith("invitation."));
}

/** The journal past the creation's own invitation e-mail. */
async function journalAfterCreation(tenantId: string) {
  return (await journalFor(tenantId)).filter(
    (action) => action.action !== "invitation.send",
  );
}

/** The token a signup link carries: only its digest is stored. */
function linkTokenOf(link: string): string {
  const token = new URL(link).searchParams.get("token");
  if (token === null) throw new Error("The link carries no token");
  return token;
}

/** The invitation's link is a fresh token, neither the e-mailed one nor its stored digest. */
function expectReissuedLink(
  link: string,
  email: string,
  mailed: string,
  stored: UserInvite,
): void {
  const token = linkTokenOf(link);
  expect(link.startsWith(`${CONSOLE_URL}/auth/signup?`)).toBe(true);
  expect(new URL(link).searchParams.get("email")).toBe(email);
  expect(token).toHaveLength(INVITE_TOKEN_LENGTH);
  expect(token).not.toBe(mailed);
  expect(token).not.toBe(stored.token);
}

describe("back-office workspace creation for a new owner", () => {
  it("reports a delivered invitation email and invites the owner as tenant owner", async () => {
    const { email, tenantId, owner } = await createInvitedWorkspace();
    const created = await GetModel(UserInviteModel, tenantId).get(
      owner.inviteId,
    );

    await vi.waitFor(() =>
      expect(sendInviteEmail).toHaveBeenCalledWith(
        email,
        expect.stringMatching(TOKEN),
        undefined,
        {
          workspaceName: WORKSPACE_NAME,
          inviterName: "Olivia Operator",
          language: "en",
        },
      ),
    );
    expect(created).toMatchObject({ email, asTenantOwner: true });
    expect(owner, "the answer holds no token").toEqual({
      kind: "invited",
      inviteId: owner.inviteId,
    });
    const sentDetails: unknown = expect.objectContaining({
      email,
      emailDelivery: "sent",
    });
    await vi.waitFor(async () =>
      expect(await journalFor(tenantId)).toEqual([
        expect.objectContaining({
          action: "invitation.send",
          status: "succeeded",
          details: sentDetails,
        }),
      ]),
    );
    expect(core.sendToUsers).not.toHaveBeenCalled();
  });

  it("answers before the invitation e-mail leaves", async () => {
    sendInviteEmail.mockReturnValue(new Promise<void>(() => undefined));

    const created = await createWorkspaceFor(`${randomUUID()}@example.test`);

    expect(created.invitationEmail).toBe("sending");
    expect(created.owner.kind).toBe("invited");
  });

  it("writes the invitation in the stored invitation language", async () => {
    const email = `${randomUUID()}@example.test`;
    const frenchOperator: User = { ...operator, language: "fr" };

    const created = await createWorkspaceFor(email, frenchOperator);

    expect((await storedInvite(created.tenantId)).language).toBe("fr");
    await vi.waitFor(() =>
      expect(sendInviteEmail).toHaveBeenCalledWith(
        email,
        expect.any(String),
        undefined,
        expect.objectContaining({ language: "fr" }),
      ),
    );
  });

  it("leaves the inviter unnamed when the operator has no name", async () => {
    const email = `${randomUUID()}@example.test`;
    const namelessOperator: User = { ...operator, name: " " };

    await createWorkspaceFor(email, namelessOperator);

    await vi.waitFor(() =>
      expect(sendInviteEmail).toHaveBeenCalledWith(
        email,
        expect.any(String),
        undefined,
        expect.objectContaining({
          workspaceName: WORKSPACE_NAME,
          inviterName: undefined,
        }),
      ),
    );
  });
});

describe("back-office workspace creation for a new owner, what the invitation does next", () => {
  it("tells the operator afterwards that the invitation e-mail did not leave", async () => {
    sendInviteEmail.mockRejectedValue(new Error("render failed: 401"));
    const email = `${randomUUID()}@example.test`;

    const created = await createWorkspaceFor(email);

    expect(created.invitationEmail).toBe("sending");
    const invite = await storedInvite(created.tenantId);
    expect(invite).toMatchObject({ email });
    const failureSubject: unknown = expect.objectContaining({
      id: "saas.invitation_email_failed",
    });
    await vi.waitFor(() =>
      expect(core.sendToUsers).toHaveBeenCalledWith(
        [operator._id],
        expect.objectContaining({
          subject: failureSubject,
          params: { workspace: WORKSPACE_NAME, email },
          linkTo: `/modules/saas/customers/workspaces/${created.tenantId}`,
        }),
        undefined,
        `invitation-email-failed:${invite._id}`,
        expect.anything(),
      ),
    );
    const failedDetails: unknown = expect.objectContaining({
      emailDelivery: "failed",
    });
    expect(await journalFor(created.tenantId)).toEqual([
      expect.objectContaining({
        action: "invitation.send",
        details: failedDetails,
      }),
    ]);
  });

  it("sends no invitation when the owner's account has validated the address", async () => {
    const { email } = await createUser();

    const created = await createWorkspaceFor(email);

    expect(created.owner.kind).toBe("added");
    expect(created.invitationEmail).toBeNull();
    await new Promise((resolve) =>
      setTimeout(resolve, BACKGROUND_SEND_BOUND_MS),
    );
    expect(sendInviteEmail.mock.calls.map(([to]) => to)).not.toContain(email);
  });
});

describe("workspace owner in the directory", () => {
  it("shows the invitee while the owner invitation is pending", async () => {
    const { email, tenantId } = await createInvitedWorkspace();

    expect(await loadDirectoryOwner(tenantId)).toEqual({
      status: "invited",
      name: null,
      email,
    });
  });

  it("flags an owner invitation that can no longer be redeemed", async () => {
    const { email, tenantId, owner } = await createInvitedWorkspace();
    await GetModel(UserInviteModel, tenantId).update(owner.inviteId, {
      expiresAt: new Date(Date.now() - DAY_MS),
    });

    expect(await loadDirectoryOwner(tenantId)).toEqual({
      status: "expired",
      name: null,
      email,
    });
  });

  it("shows the owner once they joined", async () => {
    const { tenantId } = await createInvitedWorkspace();
    const ownerId = randomUUID();
    await GetModel(UserModel).insert({
      _id: ownerId,
      email: "joined@example.test",
      name: "Joined",
      language: "en",
    });
    await applyTenantOwnership(GetModel(UserModel), ownerId, tenantId, {
      roleIds: [],
      isTenantOwner: true,
    });

    expect(await loadDirectoryOwner(tenantId)).toEqual({
      status: "joined",
      name: "Joined",
      email: "joined@example.test",
      userId: ownerId,
      language: "en",
    });
  });

  it("shows no owner when there is neither an owner nor an owner invitation", async () => {
    const [tenantId] = await GetModel(TenantModel).insert([
      { name: "Orphan", createdAt: new Date(), updatedAt: new Date() },
    ]);

    expect(await loadDirectoryOwner(defined(tenantId))).toEqual({
      status: "none",
      name: null,
      email: null,
    });
  });
});

describe("pending invitations listed on the workspace detail", () => {
  it("reports whether each invitation can still be redeemed", () => {
    const status = Object.getOwnPropertyDescriptor(
      invitationsDataAPI.prototype,
      "status",
    );
    assert(status?.get !== undefined);

    expect(
      status.get.call({ table: { expiresAt: new Date(Date.now() + DAY_MS) } }),
    ).toBe(true);
    expect(
      status.get.call({ table: { expiresAt: new Date(Date.now() - DAY_MS) } }),
    ).toBe(false);
  });

  it("counts the owner invitation beside the members in the detail header", async () => {
    const { tenantId } = await createInvitedWorkspace();

    const overview = await new SaasWorkspaceDetailController().overview(
      operator,
      tenantId,
    );

    expect(overview).toMatchObject({
      members: 0,
      pendingInvitations: 1,
      ownerStatus: "invited",
    });
  });

  it("leaves an expired invitation out of the pending count", async () => {
    const { tenantId, owner } = await createInvitedWorkspace();
    await GetModel(UserInviteModel, tenantId).update(owner.inviteId, {
      expiresAt: new Date(Date.now() - DAY_MS),
    });

    const overview = await new SaasWorkspaceDetailController().overview(
      operator,
      tenantId,
    );

    expect(overview.pendingInvitations).toBe(0);
  });
});

describe("copy invitation link", () => {
  it("hands over the link the email carries and journals the disclosure", async () => {
    const { email, tenantId, owner } = await createInvitedWorkspace();
    const mailed = await mailedToken(sendInviteEmail, email);

    const result = await invitationsController().copyLink(
      operator,
      tenantId,
      owner.inviteId,
    );

    const invite = await storedInvite(tenantId);
    expectReissuedLink(result.link, email, mailed, invite);
    const [journaled] = await journalAfterCreation(tenantId);
    expect(journaled).toMatchObject({
      action: "invitation.link_copy",
      actorId: operator._id,
      actorEmail: operator.email,
      status: "succeeded",
      details: { inviteId: owner.inviteId },
    });
    expect(JSON.stringify(defined(journaled).details)).not.toContain(
      linkTokenOf(result.link),
    );
  });

  it("renews an expired invitation so the link can still be redeemed", async () => {
    const { email, tenantId, owner } = await createInvitedWorkspace();
    const mailed = await mailedToken(sendInviteEmail, email);
    await GetModel(UserInviteModel, tenantId).update(owner.inviteId, {
      expiresAt: new Date(Date.now() - DAY_MS),
    });

    const result = await invitationsController().copyLink(
      operator,
      tenantId,
      owner.inviteId,
    );

    const renewed = await storedInvite(tenantId);
    expect(renewed.asTenantOwner).toBe(true);
    expect(renewed.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expectReissuedLink(result.link, email, mailed, renewed);
  });

  it("rejects an unknown invitation", async () => {
    const { tenantId } = await createInvitedWorkspace();

    await expect(
      invitationsController().copyLink(operator, tenantId, randomUUID()),
    ).rejects.toMatchObject({ body: "saas.errors.invitations.not_found" });
  });
});

describe("resend invitation from the back office", () => {
  it("reissues the invitation and emails the new link", async () => {
    const { email, tenantId, owner } = await createInvitedWorkspace();
    const firstMailed = await mailedToken(sendInviteEmail, email);
    const earlier = await storedInvite(tenantId);
    sendInviteEmail.mockClear();

    const result = await invitationsController().resend(
      operator,
      tenantId,
      owner.inviteId,
    );

    const renewed = await storedInvite(tenantId);
    expect(result.emailDelivery).toBe("sent");
    expect(renewed.token).not.toBe(earlier.token);
    expect(sendInviteEmail).toHaveBeenCalledWith(
      email,
      expect.stringMatching(TOKEN),
      undefined,
      {
        workspaceName: WORKSPACE_NAME,
        inviterName: "Olivia Operator",
        language: renewed.language,
      },
    );
    const mailed = await mailedToken(sendInviteEmail, email);
    expect(mailed).not.toBe(firstMailed);
    expect(mailed).not.toBe(renewed.token);
  });

  it("keeps the renewed invitation but reports an email that did not leave", async () => {
    const { tenantId, owner } = await createInvitedWorkspace();
    const earlier = await storedInvite(tenantId);
    sendInviteEmail.mockRejectedValue(new Error("smtp down"));

    const failure = await httpRefusal(
      invitationsController().resend(operator, tenantId, owner.inviteId),
    );

    expect(failure).toBeInstanceOf(HTTPResult);
    expect(failure).toMatchObject({
      body: "saas.errors.invitations.email_not_sent",
    });
    expect((await storedInvite(tenantId)).token).not.toBe(earlier.token);
    const [journaled] = await journalAfterCreation(tenantId);
    expect(journaled).toMatchObject({
      action: "invitation.resend",
      details: { emailDelivery: "failed" },
    });
  });
});

describe("a customer whose account has not validated its address receives a workspace", () => {
  const LINK_REFUSED = {
    status: 400,
    body: "error.invite_email_link_required",
  };

  async function giveWorkspace() {
    const customer = await createUser({ isValidated: false });
    await addTenantMember(randomUUID(), customer, true);
    const { tenantId, owner } = await createWorkspaceFor(customer.email);
    if (owner.kind !== "invited") throw new Error("Expected invitation");
    return { customer, tenantId, inviteId: owner.inviteId };
  }

  const memberOf = (tenantId: string, userId: string) =>
    GetModel(TenantMemberModel, tenantId).getByUser(userId);

  it("is no member before they answer the invitation, and joins through the e-mailed link", async () => {
    const { customer, tenantId } = await giveWorkspace();
    expect(await memberOf(tenantId, customer._id)).toBeUndefined();

    await signUpWithInvitation(
      customer.email,
      await mailedToken(sendInviteEmail, customer.email),
    );

    expect(await memberOf(tenantId, customer._id)).toMatchObject({
      isTenantOwner: true,
    });
  });

  it("joins through the link of an invitation the operator resends", async () => {
    const { customer, tenantId, inviteId } = await giveWorkspace();
    await mailedToken(sendInviteEmail, customer.email);
    sendInviteEmail.mockClear();
    await invitationsController().resend(operator, tenantId, inviteId);

    await signUpWithInvitation(
      customer.email,
      await mailedToken(sendInviteEmail, customer.email),
    );

    expect(await memberOf(tenantId, customer._id)).toBeDefined();
  });

  it("is refused with a link the operator copied", async () => {
    const { customer, tenantId, inviteId } = await giveWorkspace();
    const { link } = await invitationsController().copyLink(
      operator,
      tenantId,
      inviteId,
    );

    await expect(
      signUpWithInvitation(customer.email, linkTokenOf(link)),
    ).rejects.toMatchObject(LINK_REFUSED);

    expect(await memberOf(tenantId, customer._id)).toBeUndefined();
  });
});
