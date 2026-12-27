import { describe, expect, it } from "vitest";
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

describe("two sign-ups racing with one card under a cap of one free workspace", () => {
  it("opens one free workspace", async () => {
    await world.capFreeWorkspacesPerCard();

    await Promise.allSettled([
      buildController().register(buildRegisterBody()),
      buildController().register(buildRegisterBody()),
    ]);

    const free = (await world.subscriptions()).filter(
      ({ cardFingerprint }) => cardFingerprint === "fp_test",
    );
    expect(free).toHaveLength(1);
  });
});
