import Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";
import { getStripeClient } from "../src/stripe/client";
import { ANY_STRING } from "./helpers/asymmetric-matchers";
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
const stripe = useRegistrationWorld();

describe("a registration whose card Stripe declines when it is attached", () => {
  it("leaves no customer and no account behind, and lets the visitor try again", async () => {
    vi.spyOn(getStripeClient().paymentMethods, "attach").mockRejectedValueOnce(
      new Stripe.errors.StripeCardError({
        message: "Your card was declined.",
        type: "card_error",
        code: "card_declined",
        statusCode: 402,
      }),
    );
    const body = buildRegisterBody();

    await expect(buildController().register(body)).rejects.toThrow("declined");

    expect
      .soft([...stripe.customers], "Stripe customer and its PII")
      .toEqual([]);
    expect.soft(await world.users(), "account").toEqual([]);
    expect
      .soft((await world.attempts()).map(({ state }) => state))
      .toEqual(["cancelled"]);
    await expect(buildController().register(body)).resolves.toMatchObject({
      tenantId: ANY_STRING,
    });
  });
});
