import type { User } from "@antelopejs/interface-dms/auth/db";
import { beforeEach, describe, expect, it } from "vitest";
import {
  buildController,
  buildFinalizeBody,
  buildRegisterBody,
  useRegistrationWorld,
  world,
} from "./helpers/registration";
import { ANY_DATE } from "./helpers/asymmetric-matchers";
import { createUser, useDmsAuth } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
useSuiteStripe();
useRegistrationWorld();
useDmsAuth();

/** The account that entered through OAuth, before it has a workspace. */
let oauthUser: User;

beforeEach(async () => {
  oauthUser = await createUser({ email: "oauth@example.com", name: "O" });
});

describe("the legal acceptance of a registration", () => {
  it("records the password registration's acceptance like a workspace creation's", async () => {
    const { userId, tenantId } = await buildController().register(
      buildRegisterBody({ hasAcceptedLegal: true }),
    );

    expect(await world.legalAcceptances()).toEqual([
      expect.objectContaining({
        _id: tenantId,
        userId,
        source: "registration",
        documents: {
          termsAndConditions: { version: 0, publishedAt: null },
          privacyPolicy: { version: 0, publishedAt: null },
        },
        acceptedAt: ANY_DATE,
      }),
    ]);
  });

  it("records the OAuth completion's acceptance the same way", async () => {
    await buildController().finalize(
      await buildFinalizeBody(oauthUser, { hasAcceptedLegal: true }),
    );

    const [tenant] = await world.tenants();
    expect(await world.legalAcceptances()).toEqual([
      expect.objectContaining({
        _id: tenant?._id,
        userId: oauthUser._id,
        source: "registration",
      }),
    ]);
  });

  it("records no acceptance a registration did not claim", async () => {
    await buildController().register(buildRegisterBody());
    await buildController().finalize(await buildFinalizeBody(oauthUser));

    expect(await world.tenants()).toHaveLength(2);
    expect(await world.legalAcceptances()).toEqual([]);
  });
});
