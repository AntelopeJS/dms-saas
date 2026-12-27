import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import CreditDialog from "../frontend-vue/app/build/workspace-detail/CreditDialog.vue";

const BALANCE_KEY = "saas.workspace_detail.credit.balance";
const Row = {
  template: `<div><slot id="field" /><slot name="after" /></div>`,
};

beforeEach(() => {
  vi.stubGlobal("useI18n", () => ({
    t: (key: string) => key,
    locale: ref("en-GB"),
  }));
  for (const name of ["useAuthFetch", "useToast", "useApiErrorPresenter"])
    vi.stubGlobal(name, () => ({}));
});

afterEach(() => vi.unstubAllGlobals());

/** The balance before and after a 20 euro credit, for a Stripe balance. */
async function balanceLine(customerBalanceCents: number): Promise<string> {
  vi.stubGlobal("useOnDemandRead", () => ({
    read: async () => ({
      currency: "EUR",
      customerBalanceCents,
      creditCeilingMinor: 100_000,
      nextInvoice: null,
    }),
  }));
  const dialog = mount(CreditDialog, {
    props: { tenantId: "acme", workspaceName: "Acme" },
    global: {
      mocks: {
        $t: (key: string, params?: { before: string; after: string }) =>
          key === BALANCE_KEY && params
            ? `${params.before} to ${params.after}`
            : "",
      },
      stubs: {
        FormRows: Row,
        FormFieldRow: Row,
        UInputNumber: {
          emits: ["update:modelValue"],
          template: `<button class="twenty" @click="$emit('update:modelValue', 20)" />`,
        },
        UButton: true,
        UAlert: true,
        USkeleton: true,
        DmsEmptyState: true,
        DmsInputTextarea: true,
        DmsNoticeBanner: true,
      },
    },
  });
  await flushPromises();
  await dialog.get(".twenty").trigger("click");
  return dialog.text();
}

it.each([
  ["owes 50 euros", 5000, "-€50.00 to -€30.00"],
  ["owes nothing", 0, "€0.00 to €20.00"],
  ["holds 50 euros", -5000, "€50.00 to €70.00"],
])("states the balance of a customer who %s", async (_name, cents, line) => {
  expect(await balanceLine(cents)).toBe(line);
});
