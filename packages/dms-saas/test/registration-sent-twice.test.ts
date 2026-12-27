import { generateTenantAssignmentToken } from "@antelopejs/interface-dms/auth";
import { describe, expect, it } from "vitest";
import { createUser, useDmsAuth } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import {
  buildController,
  buildRegisterBody,
  useRegistrationWorld,
  world,
} from "./helpers/registration";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
useSuiteStripe();
useRegistrationWorld();
useDmsAuth();

describe("a registration sent twice at once", () => {
  it("creates one account per e-mail address", async () => {
    const body = buildRegisterBody();

    await Promise.allSettled([
      buildController().register(body),
      buildController().register(body),
    ]);

    expect(await world.users()).toHaveLength(1);
  });

  it("opens one workspace for an account that had none", async () => {
    const user = await createUser({ email: "oauth@example.com" });
    const { token } = await generateTenantAssignmentToken(user);
    const {
      email: _email,
      password: _password,
      ...shared
    } = buildRegisterBody();
    const body = { ...shared, tenant_assignment_token: token };

    await Promise.allSettled([
      buildController().finalize(body),
      buildController().finalize(body),
    ]);

    expect(await world.tenants()).toHaveLength(1);
  });
});
