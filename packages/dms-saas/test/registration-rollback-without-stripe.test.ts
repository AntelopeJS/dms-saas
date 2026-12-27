import { afterEach, describe, expect, it } from "vitest";
import { setRuntimeConfig } from "../src/config";
import { initStripeClient } from "../src/stripe/client";
import { ANY_STRING } from "./helpers/asymmetric-matchers";
import { useMongoDatabase } from "./helpers/mongo";
import {
  buildController,
  buildRegisterBody,
  listen,
  useRegistrationWorld,
  world,
} from "./helpers/registration";
import { SUITE_STRIPE_KEYS, useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
useSuiteStripe();
useRegistrationWorld();

afterEach(() => {
  initStripeClient(SUITE_STRIPE_KEYS);
  setRuntimeConfig({ stripe: SUITE_STRIPE_KEYS });
});

describe("a registration a provisioning listener refuses, on a deployment without Stripe", () => {
  it("removes the workspace and the account, so the visitor can try again", async () => {
    setRuntimeConfig({});
    initStripeClient(undefined);
    const { paymentMethodId: _card, ...body } = buildRegisterBody();
    let refusals = 1;
    listen(() => {
      if (refusals-- > 0) throw new Error("listener refused");
    });

    await expect(buildController().register(body)).rejects.toThrow(
      "listener refused",
    );

    expect.soft(await world.tenants(), "workspace").toEqual([]);
    expect.soft(await world.users(), "account").toEqual([]);
    await expect(buildController().register(body)).resolves.toMatchObject({
      tenantId: ANY_STRING,
    });
  });
});
