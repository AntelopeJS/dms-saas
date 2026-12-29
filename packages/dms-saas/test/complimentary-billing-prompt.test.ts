import { describe, expect, it } from "vitest";
import { resolveComplimentaryAccess } from "../frontend-vue/app/composables/useComplimentaryAccess";

const ENDS_AT = "2026-12-31T00:00:00.000Z";

describe("payment method prompt on complimentary workspaces", () => {
  it("replaces the upgrade prompt while a gift locks plan changes", () => {
    expect(
      resolveComplimentaryAccess({ isPlanChangeLocked: true, freeUntil: null }),
    ).toEqual({ endsAt: null });
    expect(
      resolveComplimentaryAccess({
        isPlanChangeLocked: true,
        freeUntil: ENDS_AT,
      }),
    ).toEqual({ endsAt: ENDS_AT });
  });

  it("leaves unlocked and unloaded plans unchanged", () => {
    expect(
      resolveComplimentaryAccess({
        isPlanChangeLocked: false,
        freeUntil: ENDS_AT,
      }),
    ).toBeNull();
    expect(resolveComplimentaryAccess(null)).toBeNull();
  });
});
