import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import PendingCheckoutModal from "../frontend-vue/app/components/PendingCheckoutModal.vue";
import { usePendingCheckout } from "../frontend-vue/app/composables/usePendingCheckout";

const RESTART = "saas.workspace.plan.checkout_pending.restart";

afterEach(() => vi.unstubAllGlobals());

it("closes, says so and refreshes the page once starting over applied a free plan", async () => {
  const addToast = vi.fn();
  const refreshPageBlocks = vi.fn();
  const prompt = ref({
    planId: "free",
    pending: { checkoutUrl: "https://checkout.stripe.test/session" },
  });
  const globals = {
    refreshPageBlocks,
    usePendingCheckout,
    useDmsState: () => prompt,
    useDmsRoute: () => ({ query: {} }),
    useDmsRouter: () => ({}),
    useApiErrorPresenter: () => ({}),
    useI18n: () => ({ t: (key: string) => key }),
    useToast: () => ({ add: addToast }),
    useTenantPlanChanges: () => ({
      cancelCheckout: async () => ({ released: true }),
      changePlan: async () => ({ changed: true, checkoutUrl: null }),
    }),
  };
  for (const [name, value] of Object.entries(globals))
    vi.stubGlobal(name, value);
  const modal = mount(PendingCheckoutModal, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        UButton: { template: "<button><slot /></button>" },
        UModal: {
          props: ["open"],
          template: `<div v-if="open" class="dialog"><slot name="footer" /></div>`,
        },
      },
    },
  });

  await modal
    .findAll("button")
    .find((button) => button.text() === RESTART)
    ?.trigger("click");
  await flushPromises();

  expect(modal.find(".dialog").exists()).toBe(false);
  expect(addToast).toHaveBeenCalledTimes(1);
  expect(refreshPageBlocks).toHaveBeenCalledTimes(1);
});
