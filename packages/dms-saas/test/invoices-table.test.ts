import { describe, expect, it } from "vitest";
import { creditNotesDataAPI } from "../src/data-api/platformOwner/credit-notes";

describe("credit notes table", () => {
  it("resolves the icon of each credit note type", () => {
    const typeIcon = Object.getOwnPropertyDescriptor(
      creditNotesDataAPI.prototype,
      "typeIcon",
    );

    expect(typeIcon?.get?.call({ table: { type: "refund" } })).toBe(
      "i-ph-arrow-u-down-left",
    );
    expect(typeIcon?.get?.call({ table: { type: "unknown" } })).toBeNull();
  });
});
