import { expect, test } from "vitest";
import moduleManifest from "../package.json" with { type: "json" };

test("the-manifests-declare-what-the-docs-install", () => {
  expect(moduleManifest).toMatchObject({
    antelopeJs: { implements: ["@antelopejs/interface-dms-saas"] },
  });
  expect(moduleManifest.files).toEqual(
    expect.arrayContaining(["dist", "frontend-vue", "skills"]),
  );
});
