import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import RetirePlanModal from "../frontend-vue/app/components/RetirePlanModal.vue";
import { useApiErrorMessage } from "../frontend-vue/app/composables/useApiErrorMessage";
import { formatDate } from "../node_modules/@antelopejs/dms/frontend-vue/layers/dms-core/app/utils/formatter";

const Row = { template: `<div><slot id="field" /></div>` };
const Field = {
  emits: ["update:modelValue"],
  template: `<input @input="$emit('update:modelValue', $event.target.value)" />`,
};
const send = vi.fn(() => new Promise<never>(() => undefined));
const plan = {
  _id: "old",
  name: "Old",
  slug: "old",
  currency: "EUR",
  price: 1,
  interval: "month",
  billingMode: "flat",
  maxMembers: 1,
};

beforeEach(() => {
  send.mockClear();
  const globals = {
    formatDate,
    useI18n: () => ({ t: (key: string) => key, locale: ref("en-GB") }),
    useAuthFetch: () => ({ $authFetch: send }),
    useToast: () => ({}),
    useApiErrorPresenter: () => ({}),
    useApiErrorMessage,
    useSaasStatus: () => ({ statusView: () => ({}) }),
    usePlanCatalog: () => ({ data: ref({ features: [] }) }),
    useOnDemandRead: (url: () => string) => ({
      read: async () =>
        url().endsWith("/impact")
          ? {
              plan,
              targets: [{ ...plan, _id: "new" }],
              rows: [],
              workspaces: 1,
              hasOpenMigration: false,
            }
          : { recipients: 1, sample: null, price: { kind: "same" } },
    }),
  };
  for (const [name, value] of Object.entries(globals))
    vi.stubGlobal(name, value);
});

afterEach(() => vi.unstubAllGlobals());

it("starts one migration when Enter is pressed twice", async () => {
  const modal = mount(RetirePlanModal, {
    props: { rowData: { _id: "old", name: "Old" } },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        FormRows: Row,
        FormFieldRow: Row,
        RetirePlanDiff: true,
        DmsInputSelect: Field,
        DmsInputText: Field,
        DmsInputSwitch: true,
        DmsStatusPill: true,
        DmsIconWell: true,
        DmsEmptyState: true,
        UIcon: true,
        UAlert: true,
        USkeleton: true,
        UButton: { template: `<button><slot /></button>` },
      },
    },
  });
  const goOn = async () => {
    await modal.findAll("button").at(-1)?.trigger("click");
    await flushPromises();
  };
  await flushPromises();
  await goOn();
  await modal.get("input").setValue("new");
  await flushPromises();
  await goOn();
  const confirmation = modal.get("input");
  await confirmation.setValue("old");

  await confirmation.trigger("keydown", { key: "Enter" });
  await confirmation.trigger("keydown", { key: "Enter" });

  expect(send).toHaveBeenCalledOnce();
});

it("formats renewal dates with the locale day format and falls back to an em dash", async () => {
  const firstRenewal = "2026-07-15T12:00:00.000Z";
  const lastRenewal = "2026-08-20T12:00:00.000Z";
  vi.stubGlobal("useI18n", () => ({
    t: (key: string, params?: Record<string, string | number>) =>
      params ? `${key}:${JSON.stringify(params)}` : key,
    locale: ref("en-GB"),
  }));
  vi.stubGlobal("useOnDemandRead", () => ({
    read: async () => ({
      plan,
      targets: [{ ...plan, _id: "new" }],
      rows: [
        {
          tenantId: "t-1",
          name: "Acme",
          members: 2,
          status: "active",
          renewsAt: firstRenewal,
        },
        {
          tenantId: "t-2",
          name: "Beta",
          members: 1,
          status: "free",
          renewsAt: null,
        },
      ],
      workspaces: 2,
      paying: 1,
      pastDue: 0,
      members: 3,
      mrr: 10,
      firstRenewal,
      lastRenewal,
      scheduled: 0,
      hasOpenMigration: false,
    }),
  }));

  const modal = mount(RetirePlanModal, {
    props: { rowData: { _id: "old", name: "Old" } },
    global: {
      mocks: {
        $t: (key: string, params?: Record<string, string | number>) =>
          params ? `${key}:${JSON.stringify(params)}` : key,
      },
      stubs: {
        FormRows: Row,
        FormFieldRow: Row,
        RetirePlanDiff: true,
        DmsCardPanel: { template: `<div><slot /></div>` },
        DmsInputSelect: Field,
        DmsInputText: Field,
        DmsInputSwitch: true,
        DmsStatusPill: true,
        DmsIconWell: true,
        DmsEmptyState: true,
        UIcon: true,
        UAlert: true,
        USkeleton: true,
        UButton: { template: `<button><slot /></button>` },
      },
    },
  });
  await flushPromises();

  const text = modal.text();
  expect(text).toContain("15 Jul");
  expect(text).toContain("20 Aug");
  expect(text).toContain("—");
});
