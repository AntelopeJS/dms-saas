import { describe, expect, it } from "vitest";
import {
  type FindingTranslator,
  planChangeFindingText,
} from "../frontend-vue/app/build/plan-change-finding-text";

const SEAT_KEY = "saas.tenant_billing.plan_change.review.findings.seat_limit";
const RESTART_KEY = "cloud.billing.plan_change.database_restarts";

/** A catalog holding these keys, its messages filling `{name}` placeholders. */
function catalog(entries: Record<string, string>): FindingTranslator {
  const messages = new Map(Object.entries(entries));
  return {
    te: (key) => messages.has(key),
    t: (key, params) =>
      (messages.get(key) ?? key).replace(/\{(\w+)\}/g, (_, name: string) =>
        String(Object.hasOwn(params, name) ? params[name] : undefined),
      ),
  };
}

describe("the sentence of a plan-change finding", () => {
  it("translates an application's code with its params", () => {
    const french = catalog({ [RESTART_KEY]: "{database} redémarre" });

    expect(
      planChangeFindingText(
        {
          code: RESTART_KEY,
          params: { database: "orders" },
          message: "orders restarts",
        },
        french,
      ),
    ).toBe("orders redémarre");
  });

  it("translates the seat limit SaaS writes under its own key", () => {
    const french = catalog({ [SEAT_KEY]: "{limit} sièges, {occupied} pris" });

    expect(
      planChangeFindingText(
        {
          code: "seat_limit",
          params: { limit: 3, occupied: 5 },
          message: "The target plan permits 3 seats; 5 are occupied",
        },
        french,
      ),
    ).toBe("3 sièges, 5 pris");
  });

  it("shows the message of a code no catalog registers", () => {
    expect(
      planChangeFindingText(
        { code: "databases_restart", message: "2 databases will restart" },
        catalog({}),
      ),
    ).toBe("2 databases will restart");
  });
});
