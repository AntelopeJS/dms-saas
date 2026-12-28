import type { AuthConfig } from "@antelopejs/dms";
import { HTTPResult, type RequestContext } from "@antelopejs/interface-api";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { generateTenantAssignmentToken } from "@antelopejs/interface-dms/auth";
import { SessionModel } from "@antelopejs/interface-dms/auth/db";
import * as clientIp from "@antelopejs/interface-dms/client-ip";
import { fromPartial } from "@total-typescript/shoehorn";
import { expect, it } from "vitest";
import {
  applyDmsConfig,
  createUser,
  implementWithDms,
  useDmsAuth,
} from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import {
  buildRegisterBody,
  useRegistrationWorld,
} from "./helpers/registration";
import { callRoute } from "./helpers/routes";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
useSuiteStripe();
useRegistrationWorld();
useDmsAuth();
implementWithDms(clientIp, "implementations/dms/client-ip.js");

const PROXY = "10.0.0.30";
const VISITOR = "203.0.113.30";
const FAKED = "192.0.2.30";

/** The address on the session a finished OAuth sign-up opens, sent through a proxy. */
async function sessionAddress(trustedProxies: number): Promise<string> {
  applyDmsConfig({
    auth: fromPartial<AuthConfig>({
      jwtSecret: "session-address-test-only",
      mustValidateEmail: false,
      trustedProxies,
    }),
  });
  const user = await createUser();
  const { token } = await generateTenantAssignmentToken(user);
  const body = { ...buildRegisterBody(), tenant_assignment_token: token };
  await callRoute(
    "POST",
    "/api/saas/register/finalize",
    fromPartial<RequestContext>({
      rawRequest: {
        headers: { "x-forwarded-for": `${FAKED}, ${VISITOR}` },
        socket: { remoteAddress: PROXY },
      },
      body: Promise.resolve(Buffer.from(JSON.stringify(body))),
      response: new HTTPResult(),
    }),
  );
  const [session] = await GetModel(SessionModel).getByUserId(user._id);
  return session?.ip ?? "";
}

it("records the visitor the trusted proxy names, not the address the caller wrote", async () => {
  expect(await sessionAddress(1)).toBe(VISITOR);
});

it("records the connection's address while the DMS trusts no proxy", async () => {
  expect(await sessionAddress(0)).toBe(PROXY);
});
