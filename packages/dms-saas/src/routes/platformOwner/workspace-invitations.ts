import { Controller, Parameter, Post } from "@antelopejs/interface-api";
import { assert } from "@antelopejs/interface-api-util";
import { AuthOwnerOnly } from "@antelopejs/interface-dms/auth";
import type { User } from "@antelopejs/interface-dms/auth/db";
import {
  copyInvitationLinkCommand,
  operatorActorOf,
  resendInvitationCommand,
  revokeInvitationCommand,
} from "../../operator-actions";
import { inviterNameOf } from "../../workspaces/invitations";
import { requireWorkspace } from "../../workspaces/operator-view";

const HTTP_BAD_GATEWAY = 502;

interface RevokedInvitation {
  revoked: true;
}

/** Back-office handling of a workspace's pending invitations. */
export class SaasWorkspaceInvitationsController extends Controller(
  "/api/saas/workspaces",
) {
  /**
   * Reissues the invitation and emails it. The new token is kept even when the
   * email does not leave: the error only tells the operator to hand the link
   * over instead.
   */
  @Post("/:tenantId/invitations/:inviteId/resend")
  async resend(
    @AuthOwnerOnly() user: User,
    @Parameter("tenantId", "param") tenantId: string,
    @Parameter("inviteId", "param") inviteId: string,
  ) {
    await requireWorkspace(tenantId);
    const { invite, emailDelivery } = await resendInvitationCommand({
      tenantId,
      inviteId,
      actor: operatorActorOf(user),
      inviterName: inviterNameOf(user),
    });
    assert(
      emailDelivery === "sent",
      HTTP_BAD_GATEWAY,
      "saas.errors.invitations.email_not_sent",
    );
    return { emailDelivery, expiresAt: invite.expiresAt };
  }

  @Post("/:tenantId/invitations/:inviteId/link")
  async copyLink(
    @AuthOwnerOnly() user: User,
    @Parameter("tenantId", "param") tenantId: string,
    @Parameter("inviteId", "param") inviteId: string,
  ) {
    await requireWorkspace(tenantId);
    return copyInvitationLinkCommand({
      tenantId,
      inviteId,
      actor: operatorActorOf(user),
    });
  }

  /** Withdraws the invitation: its link stops working, its seat is freed. */
  @Post("/:tenantId/invitations/:inviteId/revoke")
  async revoke(
    @AuthOwnerOnly() user: User,
    @Parameter("tenantId", "param") tenantId: string,
    @Parameter("inviteId", "param") inviteId: string,
  ): Promise<RevokedInvitation> {
    await requireWorkspace(tenantId);
    await revokeInvitationCommand({
      tenantId,
      inviteId,
      actor: operatorActorOf(user),
    });
    return { revoked: true };
  }
}
