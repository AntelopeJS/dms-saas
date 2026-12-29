import { HTTPResult } from "@antelopejs/interface-api";
import { describe, expect, it } from "vitest";
import {
  buildController,
  buildRegisterBody,
  useRegistrationWorld,
  world,
} from "./helpers/registration";
import { useMongoDatabase } from "./helpers/mongo";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
useSuiteStripe();
useRegistrationWorld();

describe("extras validation on the public endpoint", () => {
  it("refuses a payload reaching for the object prototype", async () => {
    const registering = buildController().register(
      buildRegisterBody({
        extras: {
          profile: Object.fromEntries([["__proto__", { admin: true }]]),
        },
      }),
    );

    await expect(registering).rejects.toBeInstanceOf(HTTPResult);
    await expect(registering).rejects.toMatchObject({
      status: 400,
      body: "saas.errors.registration.extras_invalid",
    });
    expect(await world.users()).toEqual([]);
    expect(await world.tenants()).toEqual([]);
  });
});
