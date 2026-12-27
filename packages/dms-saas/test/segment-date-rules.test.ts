import { expect, it } from "vitest";
import type { SegmentOperator } from "../src/db";
import { evaluateSegmentGroup } from "../src/utils/segment-evaluator";

const DURING_THE_DAY = new Date("2026-03-01T10:00:00.000Z");

it.each<[SegmentOperator, string, boolean]>([
  ["eq", "2026-03-01", true],
  ["neq", "2026-03-01", false],
  ["lte", "2026-03-01", true],
  ["gte", "2026-03-01", true],
  ["gt", "2026-03-01", false],
  ["lt", "2026-03-01", false],
  ["gt", "2026-02-28", true],
  ["lt", "2026-03-02", true],
])("a sign-up on March 1 matches %s %s: %s", (operator, value, expected) => {
  expect(
    evaluateSegmentGroup(
      {
        logical: "and",
        conditions: [{ field: "createdAt", operator, value }],
      },
      { createdAt: DURING_THE_DAY },
    ),
  ).toBe(expected);
});
