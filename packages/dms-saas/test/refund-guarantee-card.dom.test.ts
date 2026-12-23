import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defineComponent, h, ref } from "vue";
import RefundButton from "../frontend-vue/app/components/RefundButton.vue";

const NOT_ENABLED = {
  isOwner: true,
  isBlocked: false,
  eligibility: { eligible: false, reason: "not_enabled" },
  retentionDays: 30,
  hasFailed: false,
};

const Panel = defineComponent({
  setup:
    (_, { slots }) =>
    () =>
      h("section", slots.default?.()),
});

function mountCard(read: typeof NOT_ENABLED) {
  const pending = ref(false);
  vi.stubGlobal("useApiData", () => ({ data: ref(read), pending }));
  const card = mount(RefundButton, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        DmsCardPanel: Panel,
        DmsSaasLoadFailure: { template: "<p>failed</p>" },
        USkeleton: { template: "<i />" },
      },
    },
  });
  return { card, pending };
}

beforeEach(() => {
  vi.stubGlobal("useAuthFetch", () => ({ $authFetch: vi.fn() }));
  vi.stubGlobal("useToast", () => ({ add: vi.fn() }));
  vi.stubGlobal("useI18n", () => ({
    t: (key: string) => key,
    locale: ref("en"),
  }));
  vi.stubGlobal("useConfirm", () => ({ confirm: vi.fn() }));
  vi.stubGlobal("useMoneyFormat", () => ({ formatMinorUnits: () => "" }));
  vi.stubGlobal("useBillingStatus", () => ({ data: ref(null) }));
  vi.stubGlobal("useTenantPlan", () => ({ data: ref(null) }));
  vi.stubGlobal("formatDate", () => "");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("stays hidden while a workspace without a guarantee is read again", async () => {
  const { card, pending } = mountCard(NOT_ENABLED);

  pending.value = true;
  await card.vm.$nextTick();

  expect(card.find("section").exists()).toBe(false);
});

it("replaces a failed read with the skeleton while it is retried", async () => {
  const { card, pending } = mountCard({ ...NOT_ENABLED, hasFailed: true });
  expect(card.text()).toBe("failed");

  pending.value = true;
  await card.vm.$nextTick();

  expect(card.text()).toBe("");
  expect(card.findAll("i")).toHaveLength(3);
});
