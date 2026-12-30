import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSaasRegistration } from "../frontend-vue/app/composables/useSaasRegistration";
import { useStripePaymentElement } from "../frontend-vue/app/composables/useStripePaymentElement";
import { mountComposable } from "./helpers/frontend-vue";
import { ref } from "./helpers/vue-runtime/index.mjs";

/** A page whose script tags all fail, as when js.stripe.com is blocked. */
const blockedPage = {
  querySelectorAll: () => [],
  head: { appendChild: () => undefined },
  createElement: () => ({
    addEventListener: (event: string, listener: () => void) => {
      if (event === "error") setTimeout(listener);
    },
  }),
};

beforeEach(() => {
  const globals = {
    window: {},
    document: blockedPage,
    useStripePaymentElement,
    useI18n: () => ({ locale: ref("en") }),
    useDmsRuntimeConfig: () => ({
      public: {
        dms: { baseURL: "" },
        dmsSaas: {
          stripePublishableKey: "pk_test",
          registrationPaymentMethod: "required",
        },
      },
    }),
    useDmsRoute: () => ({ query: {} }),
    useDmsApp: () => ({}),
    useAuthFetch: () => ({
      $authFetch: async () => ({ clientSecret: "seti_secret" }),
    }),
    useApiErrorPresenter: () => ({
      resolveError: (_error: Error, options: { fallbackKey: string }) => ({
        message: options.fallbackKey,
      }),
    }),
    useApiErrorMessage: () => (_error: Error, fallbackKey: string) =>
      fallbackKey,
    usePasswordStrength: () => ref(0),
    $fetch: { create: () => async () => ({ paymentMethod: "required" }) },
  };
  for (const [name, value] of Object.entries(globals))
    vi.stubGlobal(name, value);
});

afterEach(() => vi.unstubAllGlobals());

it("says the card field could not be prepared when Stripe.js is blocked, and offers no card", async () => {
  const { state } = mountComposable(
    () => useSaasRegistration(),
    () => null,
  );
  await vi.waitFor(() => expect(state.isLoading.value).toBe(false));

  expect(state.errorMessage.value).toBe("saas.public.register.error.load");
  expect(state.isPaymentReady.value).toBe(false);
});
