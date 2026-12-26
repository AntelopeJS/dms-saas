import {
  HTTPResult,
  type RequestContext,
  IsHTTPResult,
} from "@antelopejs/interface-api";
import type { AuthConfig } from "@antelopejs/dms";
import * as clientIp from "@antelopejs/interface-dms/client-ip";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeEach, describe, expect, it } from "vitest";
import { applyDmsConfig, implementWithDms } from "./helpers/dms";
import {
  buildRegisterBody,
  useRegistrationWorld,
  world,
} from "./helpers/registration";
import { useMongoDatabase } from "./helpers/mongo";
import { callRoute } from "./helpers/routes";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
useSuiteStripe();
useRegistrationWorld();
implementWithDms(clientIp, "implementations/dms/client-ip.js");

/** The reverse proxies the DMS trusts, as its `auth.trustedProxies` sets them. */
function trustProxies(trustedProxies: number): void {
  applyDmsConfig({ auth: fromPartial<AuthConfig>({ trustedProxies }) });
}

beforeEach(() => trustProxies(0));

const REGISTER_ROUTE = "/api/saas/register/";
/** The documented registrations per client address and minute. */
const DOCUMENTED_LIMIT = 20;
/** Refused by the password policy before any hash: cheap calls that still count. */
const REFUSED_PASSWORD = "short";

/**
 * A `POST /api/saas/register` request from one client address, as the API
 * module hands it over; `forwardedFor` is what the proxies in between wrote.
 */
function registerRequest(
  remoteAddress: string,
  password?: string,
  forwardedFor?: string,
): RequestContext {
  const body = buildRegisterBody();
  if (password) body.password = password;
  return fromPartial<RequestContext>({
    rawRequest: {
      headers: { "x-forwarded-for": forwardedFor },
      socket: { remoteAddress },
    },
    body: Promise.resolve(Buffer.from(JSON.stringify(body))),
    response: new HTTPResult(),
  });
}

/** The status a call answers: 200 when it returned, the refusal's otherwise. */
async function statusOf(request: RequestContext): Promise<number> {
  try {
    await callRoute("POST", REGISTER_ROUTE, request);
    return 200;
  } catch (refusal) {
    return IsHTTPResult(refusal) ? refusal.getStatus() : 500;
  }
}

/** Spends all but one call of an address's window on registrations the password policy refuses. */
async function spendAllButOne(
  remoteAddress: string,
  forwardedFor?: (call: number) => string,
): Promise<number[]> {
  const statuses = [];
  for (let call = 1; call < DOCUMENTED_LIMIT; call += 1) {
    statuses.push(
      await statusOf(
        registerRequest(remoteAddress, REFUSED_PASSWORD, forwardedFor?.(call)),
      ),
    );
  }
  return statuses;
}

describe("rate limit on the public registration endpoint", () => {
  it("registers within the limit, then answers 429 without creating an account", async () => {
    expect(new Set(await spendAllButOne("198.51.100.1"))).toEqual(
      new Set([400]),
    );
    const last = registerRequest("198.51.100.1");
    expect(await statusOf(last)).toBe(200);
    expect(last.response.getHeaders()["X-RateLimit-Limit"]).toBe(
      String(DOCUMENTED_LIMIT),
    );
    expect(await world.users()).toHaveLength(1);

    expect(await statusOf(registerRequest("198.51.100.1"))).toBe(429);
    expect(await world.users()).toHaveLength(1);
  });

  it("counts each client address on its own", async () => {
    await spendAllButOne("198.51.100.2");
    expect(
      await statusOf(registerRequest("198.51.100.2", REFUSED_PASSWORD)),
    ).toBe(400);
    expect(await statusOf(registerRequest("198.51.100.2"))).toBe(429);

    expect(await statusOf(registerRequest("198.51.100.3"))).toBe(200);
    expect(await world.users()).toHaveLength(1);
  });

  it("counts each visitor behind the proxy the DMS trusts on their own", async () => {
    trustProxies(1);
    const proxy = "10.0.0.1";
    const visitor = "203.0.113.1";
    await spendAllButOne(proxy, () => visitor);
    expect(
      await statusOf(registerRequest(proxy, REFUSED_PASSWORD, visitor)),
    ).toBe(400);
    expect(await statusOf(registerRequest(proxy, undefined, visitor))).toBe(
      429,
    );

    expect(
      await statusOf(registerRequest(proxy, undefined, "203.0.113.2")),
    ).toBe(200);
  });

  it("counts a visitor who names another address in front of the proxy's as one", async () => {
    trustProxies(1);
    const proxy = "10.0.0.2";
    const visitor = "203.0.113.3";
    await spendAllButOne(proxy, (call) => `192.0.2.${call}, ${visitor}`);
    await statusOf(registerRequest(proxy, REFUSED_PASSWORD, visitor));

    expect(
      await statusOf(
        registerRequest(proxy, undefined, `192.0.2.99, ${visitor}`),
      ),
    ).toBe(429);
  });

  it("ignores a forwarded address while the DMS trusts no proxy", async () => {
    const socket = "198.51.100.4";
    await spendAllButOne(socket, (call) => `192.0.2.${call}`);
    await statusOf(registerRequest(socket, REFUSED_PASSWORD, "192.0.2.98"));

    expect(
      await statusOf(registerRequest(socket, undefined, "192.0.2.99")),
    ).toBe(429);
  });
});
