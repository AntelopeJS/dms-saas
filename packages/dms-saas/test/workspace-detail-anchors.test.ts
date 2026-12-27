import { CustomComponent } from "@antelopejs/interface-dms/base/custom";
import { collectExtensionErrors } from "@antelopejs/interface-dms/page/internal/extension-validation";
import { platformWorkspaceDetailPage } from "@antelopejs/interface-dms-saas/pages";
import { describe, expect, it } from "vitest";
import { SaasWorkspaceDetailController } from "../src/pages/platform/workspaces/detail";

describe("platform workspace detail anchors", () => {
  it("accepts an extension placed after every published anchor", async () => {
    const { header, facts, body } = SaasWorkspaceDetailController;
    const own = {
      header: await header.serialize(),
      facts: await facts.serialize(),
      body: await body.serialize(),
    };
    const errors = Object.values(
      platformWorkspaceDetailPage.components,
    ).flatMap((anchor) =>
      collectExtensionErrors(
        {
          extensionName: "Probe",
          targetFullId: platformWorkspaceDetailPage.fullId,
          components: [
            {
              key: `probe_${anchor}`,
              component: CustomComponent("Probe"),
              side: "after",
              anchorPath: [anchor],
              order: 0,
            },
          ],
        },
        { own, taken: new Map() },
      ),
    );
    expect(errors).toEqual([]);
  });
});
