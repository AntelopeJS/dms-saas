import { expect, it } from "vitest";
import { writtenCell } from "./helpers/csv";

it.each(["=1+1", "\t=1+1", "\r=1+1", "＝1+1", "＋1+1", "－1+1", "＠1+1"])(
  "defuses the cell %j",
  (cell) => {
    expect(writtenCell(cell).startsWith("'")).toBe(true);
  },
);
