import { GetModel } from "@antelopejs/interface-database-decorators";
import { SessionModel, UserModel } from "@antelopejs/interface-dms/auth/db";
import { type Mock, vi } from "vitest";
import { signup } from "../../node_modules/@antelopejs/dms/dist/routes/auth/signup";
import type { SendInviteEmail } from "./operator-workspaces";

/** The password an invitee signs up with. */
const PASSWORD = "InvitedPassw0rd!";

/** Signs up with an invitation's token, as the DMS signup screen does. */
export function signUpWithInvitation(
  email: string,
  token: string,
): ReturnType<typeof signup> {
  return signup(
    GetModel(UserModel),
    GetModel(SessionModel),
    { name: "Invited Person", email, password: PASSWORD, token, lang: "en" },
    "test",
    { ip: "127.0.0.1" },
  );
}

/** The token of the last invitation e-mailed to `email`, once it left. */
export async function mailedToken(
  sendInviteEmail: Mock<SendInviteEmail>,
  email: string,
): Promise<string> {
  return vi.waitFor(() => {
    const mail = sendInviteEmail.mock.calls.findLast(([to]) => to === email);
    if (!mail) throw new Error(`No invitation was e-mailed to ${email}`);
    return mail[1];
  });
}
