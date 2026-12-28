import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import RetirePlanModal from "../frontend-vue/app/components/RetirePlanModal.vue";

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
    useI18n: () => ({ t: (key: string) => key, locale: ref("en-GB") }),
    useAuthFetch: () => ({ $authFetch: send }),
    useToast: () => ({}),
    useApiErrorPresenter: () => ({}),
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
