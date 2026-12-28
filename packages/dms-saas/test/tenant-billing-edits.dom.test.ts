import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { defineComponent, h, ref, Suspense } from "vue";
import TenantBillingForm from "../frontend-vue/app/components/TenantBillingForm.vue";
import * as identity from "../frontend-vue/app/composables/useBillingIdentity";

const STORED = {
  customerType: "business",
  companyName: "Acme",
  vatNumber: null,
  vatVerificationStatus: null,
  billingEmail: "billing@acme.test",
  address: {
    line1: "1 Main Street",
    line2: null,
    postalCode: "1000",
    city: "Brussels",
    state: null,
    country: "BE",
  },
  missingFields: [],
  updatedAt: null,
};

afterEach(() => vi.unstubAllGlobals());

async function openForm() {
  const info = ref(STORED);
  const save = vi.fn(async (draft: identity.BillingIdentityDraft) => ({
    ...STORED,
    companyName: draft.companyName.trim(),
  }));
  const globals = {
    ...identity,
    useBillingInfo: () => ({
      data: info,
      pending: ref(false),
      error: ref(null),
    }),
    useBillingIdentity: () => ({ save }),
    useBillingStatus: () => ({
      data: ref({ isTenantOwner: true }),
      error: ref(null),
    }),
    useToast: () => ({ add: vi.fn() }),
    useI18n: () => ({ t: (key: string) => key, locale: ref("en") }),
    useApiErrorPresenter: () => ({ presentError: vi.fn() }),
    formatDate: () => "",
  };
  for (const [name, value] of Object.entries(globals))
    vi.stubGlobal(name, value);
  const field = (name: string) =>
    `<input class="${name}" :value="modelValue.${name}" @input="$emit('update:modelValue', { ...modelValue, ${name}: $event.target.value })">`;
  const screen = mount(
    defineComponent({
      render: () => h(Suspense, null, { default: () => h(TenantBillingForm) }),
    }),
    {
      global: {
        mocks: { $t: (key: string) => key },
        stubs: {
          DmsSectionPanel: { template: "<div><slot /></div>" },
          DmsSaasBillingIdentityFields: {
            props: ["modelValue"],
            emits: ["update:modelValue"],
            template: field("companyName") + field("city"),
          },
          DmsSaveBar: {
            props: ["dirty"],
            template: `<i class="dirty">{{ dirty }}</i>`,
          },
          DmsSaasLoadFailure: true,
          DmsStatusPill: true,
        },
      },
    },
  );
  await flushPromises();
  const shown = () => ({
    companyName: screen.get<HTMLInputElement>(".companyName").element.value,
    city: screen.get<HTMLInputElement>(".city").element.value,
    isDirty: screen.get(".dirty").text(),
  });
  return { info, screen, shown };
}

it("keeps an unsaved edit when the billing identity is read again", async () => {
  const { info, screen, shown } = await openForm();
  await screen.get(".companyName").setValue("Acme Europe");

  info.value = {
    ...STORED,
    address: { ...STORED.address, city: "Ghent" },
  };
  await flushPromises();

  expect(shown()).toEqual({
    companyName: "Acme Europe",
    city: "Ghent",
    isDirty: "true",
  });
});

it("shows what was stored once the edit is saved", async () => {
  const { screen, shown } = await openForm();
  await screen.get(".companyName").setValue("Acme Europe ");

  await screen.get("form").trigger("submit");
  await flushPromises();

  expect(shown()).toEqual({
    companyName: "Acme Europe",
    city: "Brussels",
    isDirty: "false",
  });
});
