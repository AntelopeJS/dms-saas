import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import NoWorkspacePage from "../frontend-vue/app/custom-pages/auth/no-workspace.vue";
import {
  isPaymentStepShown,
  resolveRegistrationPaymentPolicy,
} from "../frontend-vue/app/composables/registrationCardPolicy";
import {
  firstMissingRegistrationRequirement,
  isRegistrationClosedBy,
} from "../frontend-vue/app/composables/registrationRules";
import {
  buildSessionEstablishRequest,
  SESSION_ESTABLISH_ENDPOINT,
} from "../frontend-vue/app/composables/useWorkspaceFinalization";
import {
  readApiErrorKey,
  useApiErrorMessage,
} from "../frontend-vue/app/composables/useApiErrorMessage";

interface CardConfirmResult {
  paymentMethodId?: string;
  error?: { message?: string };
}

interface FetchRequestOptions {
  method?: string;
  body?: object;
}

interface StripeElementCall {
  publishableKey: string;
  clientSecret: string;
  containerId: string;
  billingEmail: () => string;
}

let setupCounter = 0;
let paymentMethodPolicyResponse: "required" | "optional" | "none" = "required";
let confirmResult: CardConfirmResult = { paymentMethodId: "pm_123" };
let establishShouldFail = false;

const renew = vi.fn(async (_secret: string) => undefined);
const confirmAndGetPaymentMethod = vi.fn(async () => confirmResult);
const stripeElementCalls: StripeElementCall[] = [];
const fetchCalls: Array<{ url: string; method?: string }> = [];

const PublicStageStub = {
  props: ["title", "description"],
  template: `<div><h1>{{ title }}</h1><p>{{ description }}</p><slot /></div>`,
};
const RegistrationCardFieldStub = {
  props: ["error", "isVisible"],
  template: `<div data-test="card-error">{{ error }}</div>`,
};
const LegalAcceptanceStub = {
  props: ["modelValue", "error"],
  emits: ["update:modelValue"],
  template: `<input data-test="legal" type="checkbox" :checked="modelValue" @change="$emit('update:modelValue', $event.target.checked)" />`,
};

function stubGlobals(): void {
  const publicFetchFn = vi.fn(
    async (url: string, opts?: FetchRequestOptions) => {
      fetchCalls.push({ url, method: opts?.method });
      if (url === "/api/saas/register/pending") {
        return {
          email: "alice@example.test",
          name: "Alice",
          provider: "google",
        };
      }
      if (url === "/api/saas/register/setup-intent") {
        setupCounter += 1;
        return { clientSecret: `seti_secret_${setupCounter}` };
      }
      return {};
    },
  );
  const sessionFetchFn = Object.assign(
    vi.fn(async (url: string, opts?: FetchRequestOptions) => {
      fetchCalls.push({ url, method: opts?.method });
      if (url === SESSION_ESTABLISH_ENDPOINT && establishShouldFail) {
        throw new Error("establish failed");
      }
      return {};
    }),
    { create: () => publicFetchFn },
  );
  const globals = {
    useDmsRoute: () => ({ query: { token: "tok_abc" } }),
    useDmsRuntimeConfig: () => ({
      public: {
        dms: { baseURL: "", oauthProviders: [] },
        dmsSaas: {
          stripePublishableKey: "pk_test_123",
          registrationPaymentMethod: paymentMethodPolicyResponse,
        },
      },
    }),
    useI18n: () => ({
      t: (key: string) => key,
      te: () => false,
      locale: ref("en"),
    }),
    useApiErrorPresenter: () => ({
      resolveError: (_error: Error, options: { fallbackKey: string }) => ({
        message: `resolved:${options.fallbackKey}`,
      }),
    }),
    useApiErrorMessage,
    useSaasRegistrationPlan: () => ({
      summary: ref({
        plan: { _id: "free", name: "Free", price: 0 },
        requestedPlan: null,
        features: [],
        rules: { maxFreeWorkspacesPerCard: 1 },
        paymentMethod: paymentMethodPolicyResponse,
      }),
      isLoading: ref(false),
      loadError: ref<string | null>(null),
      load: vi.fn(async () => undefined),
    }),
    useStripePaymentElement: (opts: StripeElementCall) => {
      stripeElementCalls.push(opts);
      return {
        ready: Promise.resolve(),
        confirmAndGetPaymentMethod,
        renew,
      };
    },
    isRegistrationClosedBy,
    resolveRegistrationPaymentPolicy,
    isPaymentStepShown,
    firstMissingRegistrationRequirement,
    readApiErrorKey,
    SESSION_ESTABLISH_ENDPOINT,
    buildSessionEstablishRequest,
    $fetch: sessionFetchFn,
  };
  for (const [name, value] of Object.entries(globals)) {
    vi.stubGlobal(name, value);
  }
}

function mountPage() {
  return mount(NoWorkspacePage, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        DmsSaasRegistrationClosed: true,
        PublicStage: PublicStageStub,
        DmsNoticeBanner: {
          props: ["title", "description"],
          template: `<div data-test="banner">{{ title }} {{ description }}</div>`,
        },
        UFormField: { template: `<div><slot /></div>` },
        UInput: {
          props: ["modelValue"],
          emits: ["update:modelValue"],
          template: `<input data-test="name" :value="modelValue" @input="$emit('update:modelValue', $event.target.value)" />`,
        },
        UButton: { template: `<button type="submit"><slot /></button>` },
        USkeleton: true,
        RegistrationPlanCard: true,
        RegistrationCardField: RegistrationCardFieldStub,
        LegalAcceptance: LegalAcceptanceStub,
      },
    },
  });
}

describe("no-workspace card flow", () => {
  beforeEach(() => {
    setupCounter = 0;
    paymentMethodPolicyResponse = "required";
    confirmResult = { paymentMethodId: "pm_123" };
    establishShouldFail = false;
    renew.mockClear();
    confirmAndGetPaymentMethod.mockClear();
    stripeElementCalls.length = 0;
    fetchCalls.length = 0;
    stubGlobals();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("mounts Stripe element with the pending email and renews SetupIntent when submission fails after card confirmation", async () => {
    establishShouldFail = true;
    const wrapper = mountPage();
    await flushPromises();

    expect(stripeElementCalls).toHaveLength(1);
    expect(stripeElementCalls[0]?.clientSecret).toBe("seti_secret_1");
    expect(stripeElementCalls[0]?.billingEmail()).toBe("alice@example.test");

    await wrapper.get('[data-test="name"]').setValue("Alice Space");
    await wrapper.get('[data-test="legal"]').setValue(true);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(confirmAndGetPaymentMethod).toHaveBeenCalledOnce();
    expect(renew).toHaveBeenCalledExactlyOnceWith("seti_secret_2");
    expect(wrapper.text()).toContain(
      "resolved:saas.public.register.error.failed",
    );
  });

  it("skips setup intent creation when paymentMethod policy is none", async () => {
    paymentMethodPolicyResponse = "none";
    stubGlobals();
    mountPage();
    await flushPromises();

    expect(stripeElementCalls).toHaveLength(0);
    expect(
      fetchCalls.filter(
        (call) => call.url === "/api/saas/register/setup-intent",
      ),
    ).toHaveLength(0);
  });

  it("reports card error when confirmation returns no paymentMethodId", async () => {
    confirmResult = { error: { message: "Card declined" } };
    const wrapper = mountPage();
    await flushPromises();

    await wrapper.get('[data-test="name"]').setValue("Alice Space");
    await wrapper.get('[data-test="legal"]').setValue(true);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.get('[data-test="card-error"]').text()).toBe(
      "Card declined",
    );
    expect(renew).not.toHaveBeenCalled();
  });
});
