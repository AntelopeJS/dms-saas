import { describe, expect, it } from "vitest";
import { highlightParts } from "../frontend-vue/app/build/highlight";

describe("workspace switcher search highlight", () => {
  it("marks every case-insensitive occurrence of the query", () => {
    expect(highlightParts("Initech Inc", "in")).toEqual([
      { text: "In", isMatch: true },
      { text: "itech ", isMatch: false },
      { text: "In", isMatch: true },
      { text: "c", isMatch: false },
    ]);
  });

  it("marks the letters that matched after one that lowers to two", () => {
    expect(highlightParts("İstanbul Ofis", "ofis")).toEqual([
      { text: "İstanbul ", isMatch: false },
      { text: "Ofis", isMatch: true },
    ]);
  });

  it("reads the query as text, not as a pattern", () => {
    expect(highlightParts(String.raw`a.b (C:\x)`, String.raw`(c:\X)`)).toEqual([
      { text: "a.b ", isMatch: false },
      { text: String.raw`(C:\x)`, isMatch: true },
    ]);
    expect(highlightParts("axb", "a.b")).toEqual([
      { text: "axb", isMatch: false },
    ]);
  });

  it("leaves the text whole without a query or a match", () => {
    expect(highlightParts("Globex", "  ")).toEqual([
      { text: "Globex", isMatch: false },
    ]);
    expect(highlightParts("Globex", "wayne")).toEqual([
      { text: "Globex", isMatch: false },
    ]);
  });
});
