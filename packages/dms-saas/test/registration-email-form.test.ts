import { GetModel } from "@antelopejs/interface-database-decorators";
import { UserModel } from "@antelopejs/interface-dms/auth/db";
import { describe, expect, it } from "vitest";
import { useDmsAuth } from "./helpers/dms";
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

const TYPED = "Jane.Doe@Example.com";

describe("a registration whose e-mail is typed with capitals", () => {
  it("creates an account the DMS sign-in finds", async () => {
    const { userId } = await buildController().register({
      ...buildRegisterBody(),
      email: TYPED,
    });

    const found = await GetModel(UserModel).getByEmail(TYPED);
    expect(found?._id).toBe(userId);
  });

  it("refuses the same address a second time", async () => {
    await buildController().register({ ...buildRegisterBody(), email: TYPED });

    await expect(
      buildController().register({ ...buildRegisterBody(), email: TYPED }),
    ).rejects.toMatchObject({
      status: 400,
      body: "saas.errors.user.email_in_use",
    });
    expect(await world.users()).toHaveLength(1);
  });
});
