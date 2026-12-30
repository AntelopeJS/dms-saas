import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import WorkspaceCreateModal from "../frontend-vue/app/components/WorkspaceCreateModal.vue";

const CARD_SETUP_FAILED = "saas.workspace.create.error.card_setup";

afterEach(() => vi.unstubAllGlobals());

it("loads the card form again on submit after its first load failed", async () => {
  const authFetch = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ clientSecret: "seti_secret" })
    .mockResolvedValueOnce({ tenantId: "created" });
  const onSuccessCallback = vi.fn();
  const globals = {
    useAuthFetch: () => ({ $authFetch: authFetch }),
    useI18n: () => ({ t: (key: string) => key, locale: ref("en") }),
    useApiErrorPresenter: () => ({
      resolveError: (_error: Error, options: { fallbackKey: string }) => ({
        message: options.fallbackKey,
      }),
    }),
    useApiErrorMessage: () => (_error: Error, fallbackKey: string) =>
      fallbackKey,
    useMoneyFormat: () => ({ formatMajorUnits: String }),
    usePlanPriceLabel: () => () => "",
    usePlanIntervalLabel: () => () => "",
    useDmsRuntimeConfig: () => ({
      public: { dmsSaas: { stripePublishableKey: "pk_test" } },
    }),
    useCurrentUser: () => ({ user: ref(null) }),
    useStripePaymentElement: () => ({
      ready: Promise.resolve(),
      confirmAndGetPaymentMethod: async () => ({ paymentMethodId: "pm_1" }),
    }),
    useOnDemandRead: () => ({
      read: async () => ({
        plans: [
          { _id: "pro", name: "Pro", trialDays: 0, cardRequirement: "payment" },
        ],
        freePerCard: null,
      }),
    }),
  };
  for (const [name, value] of Object.entries(globals))
    vi.stubGlobal(name, value);
  const modal = mount(WorkspaceCreateModal, {
    props: { onSuccessCallback },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        FormRows: { template: "<div><slot /></div>" },
        FormFieldRow: {
          props: ["error"],
          template: `<div><slot id="field" />{{ error }}</div>`,
        },
        DmsInputText: {
          emits: ["update:modelValue"],
          template: `<input type="text" @input="$emit('update:modelValue', $event.target.value)">`,
        },
        LegalAcceptance: {
          emits: ["update:modelValue"],
          template: `<input type="checkbox" @change="$emit('update:modelValue', true)">`,
        },
        DmsRadioRow: true,
        DmsStatusPill: true,
        UButton: true,
        UIcon: true,
        USkeleton: true,
      },
    },
  });
  await flushPromises();
  expect(modal.text()).toContain(CARD_SETUP_FAILED);
  await modal.get("input[type=text]").setValue("Acme");
  await modal.get("input[type=checkbox]").trigger("change");

  await modal.get("form").trigger("submit");
  await flushPromises();

  expect(modal.text()).not.toContain(CARD_SETUP_FAILED);
  expect(onSuccessCallback).toHaveBeenCalledWith("created", "Acme");
});
