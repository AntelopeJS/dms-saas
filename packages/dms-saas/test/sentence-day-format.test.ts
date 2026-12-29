import { describe, expect, it } from "vitest";
import {
  LABEL_DAY_FORMAT,
  SENTENCE_DAY_FORMAT,
} from "../frontend-vue/app/build/day-formats";

const DAY = new Date("2026-10-11T12:00:00.000Z");

describe("days written in sentences", () => {
  it("spell the month out, as the French abbreviation ends with a dot", () => {
    expect(
      new Intl.DateTimeFormat("fr-FR", SENTENCE_DAY_FORMAT).format(DAY),
    ).toBe("11 octobre");
    expect(new Intl.DateTimeFormat("fr-FR", LABEL_DAY_FORMAT).format(DAY)).toBe(
      "11 oct.",
    );
  });
});
