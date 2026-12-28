import { GetMetadata } from "@antelopejs/interface-core";
import { TableViewMeta } from "@antelopejs/interface-dms/base";
import { describe, expect, it } from "vitest";
import { creditNotesDataAPI } from "../src/data-api/platformOwner/credit-notes";

describe("credit notes table", () => {
  it("draws each credit note's tile with the icon of its type", () => {
    const columns = GetMetadata(creditNotesDataAPI, TableViewMeta).columns;
    const typeIcon = Object.getOwnPropertyDescriptor(
      creditNotesDataAPI.prototype,
      "typeIcon",
    );

    expect(columns.number?.display).toMatchObject({
      options: { iconField: "typeIcon", icon: "i-ph-receipt-x" },
    });
    expect(typeIcon?.get?.call({ table: { type: "refund" } })).toBe(
      "i-ph-arrow-u-down-left",
    );
    expect(typeIcon?.get?.call({ table: { type: "unknown" } })).toBeNull();
  });
});
