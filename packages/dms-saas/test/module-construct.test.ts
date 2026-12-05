import { ImplementInterface } from "@antelopejs/interface-core";
import { GetRuntimeInfo } from "@antelopejs/interface-core/runtime";
import { AddFrontendModule } from "@antelopejs/interface-dms/page";
import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, it, vi } from "vitest";
import { construct } from "../src";
import { isStripeConfigured } from "../src/stripe";
import { implementPageRegistry, registered } from "./helpers/pages";

const registry = implementPageRegistry();
const addFrontendModule = vi.fn<typeof AddFrontendModule>(
  async () => undefined,
);

ImplementInterface(
  { AddFrontendModule },
  { AddFrontendModule: addFrontendModule },
);
ImplementInterface(
  { GetRuntimeInfo },
  { GetRuntimeInfo: async () => fromPartial({ dev: false }) },
);

describe("module construct with the empty configuration a module store passes", () => {
  it("registers its pages and frontend with Stripe left unconfigured", async () => {
    await construct({});

    expect(registered(registry.pages).map(({ id }) => id)).toContain(
      "register",
    );
    expect(addFrontendModule).toHaveBeenCalledWith(
      expect.objectContaining({ name: "@antelopejs/dms-saas-frontend-vue" }),
    );
    expect(isStripeConfigured()).toBe(false);
  });
});
