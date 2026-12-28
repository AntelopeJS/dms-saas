import { randomUUID } from "node:crypto";
import {
  HTTPResult,
  IsHTTPResult,
  type RequestContext,
} from "@antelopejs/interface-api";
import type { JsonObject } from "@antelopejs/interface-dms-saas/json";
import { fromPartial } from "@total-typescript/shoehorn";
import Stripe from "stripe";
import {
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";
import "../src/routes/tenant";
import { createUser, tenantRequest, useDmsAuth } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { callRoute } from "./helpers/routes";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
useDmsAuth();
const stripe = useSuiteStripe();

const SETUP_INTENT_ROUTE = "/api/saas/workspaces/setup-intent";
const CREATE_ROUTE = "/api/saas/workspaces/";
/** The documented card forms per user and minute. */
const DOCUMENTED_LIMIT = 20;

let created: MockInstance<Stripe["setupIntents"]["create"]>;

beforeEach(() => {
  created = vi
    .spyOn(stripe.write.setupIntents, "create")
    .mockResolvedValue(fromPartial({ client_secret: "seti_secret" }));
});

/** Signs the user in, and answers the requests that session sends from an address. */
async function signIn(
  user: Awaited<ReturnType<typeof createUser>>,
  remoteAddress: string,
): Promise<(body?: JsonObject) => RequestContext> {
  const { authorization } = (await tenantRequest(user, randomUUID())).rawRequest
    .headers;
  return (body) =>
    fromPartial<RequestContext>({
      rawRequest: { headers: { authorization }, socket: { remoteAddress } },
      body: Promise.resolve(Buffer.from(JSON.stringify(body ?? {}))),
      response: new HTTPResult(),
    });
}

/** The status the card form gets: 200 with an intent, the refusal's otherwise. */
async function openCardForm(request: RequestContext): Promise<number> {
  try {
    await callRoute("GET", SETUP_INTENT_ROUTE, request);
    return 200;
  } catch (refusal) {
    return IsHTTPResult(refusal) ? refusal.getStatus() : 500;
  }
}

describe("rate limit on the SetupIntent of a workspace creation", () => {
  it("serves the limit, then answers 429 without reaching Stripe", async () => {
    const request = await signIn(await createUser(), "198.51.100.20");
    for (let call = 1; call <= DOCUMENTED_LIMIT; call += 1)
      expect(await openCardForm(request())).toBe(200);

    expect(await openCardForm(request())).toBe(429);
    expect(created).toHaveBeenCalledTimes(DOCUMENTED_LIMIT);
  });

  it("counts a user across sessions and addresses, and apart from a colleague at the same address", async () => {
    const office = "198.51.100.21";
    const user = await createUser();
    const laptop = await signIn(user, office);
    const phone = await signIn(user, "198.51.100.22");
    const colleague = await signIn(await createUser(), office);
    for (let call = 1; call <= DOCUMENTED_LIMIT; call += 1)
      expect(await openCardForm(laptop())).toBe(200);

    expect(await openCardForm(phone())).toBe(429);
    expect(await openCardForm(colleague())).toBe(200);
  });

  it("lets a person whose card is declined again and again open a new card form", async () => {
    vi.spyOn(stripe.write.paymentMethods, "retrieve").mockRejectedValue(
      new Stripe.errors.StripeCardError({
        message: "Your card was declined.",
        type: "card_error",
        code: "card_declined",
        statusCode: 402,
      }),
    );
    const request = await signIn(await createUser(), "198.51.100.23");
    expect(await openCardForm(request())).toBe(200);
    for (let retry = 1; retry < DOCUMENTED_LIMIT; retry += 1) {
      const creation = request({
        workspaceName: "Side project",
        planId: "plan-pro",
        paymentMethodId: "pm_declined",
        hasAcceptedLegal: true,
      });
      await expect(callRoute("POST", CREATE_ROUTE, creation)).rejects.toThrow(
        "declined",
      );
      expect(await openCardForm(request())).toBe(200);
    }
  });
});
