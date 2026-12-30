import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import WorkspaceAdminCreateModal from "../frontend-vue/app/components/WorkspaceAdminCreateModal.vue";
import english from "../frontend-vue/i18n/locales/saas-operator-workspaces-en-GB.json";
import french from "../frontend-vue/i18n/locales/saas-operator-workspaces-fr-FR.json";

const CATALOGS = { en: english, fr: french };
/** Longer than the pause the form waits for before it looks an address up. */
const TYPING_PAUSE_MS = 1000;

type Locale = keyof typeof CATALOGS;

/** What the form says under an owner's address the API answers `new` for. */
async function ownerHelp(locale: Locale): Promise<string> {
  const text = CATALOGS[locale].saas.workspaces.operator_create.owner_new;
  const translate = (key: string, values: { days?: number } = {}) =>
    key === "saas.workspaces.operator_create.owner_new"
      ? text.replace("{days}", String(values.days))
      : key;
  vi.stubGlobal("useI18n", () => ({ t: translate, locale: ref(locale) }));
  vi.stubGlobal("useOnDemandRead", (url: () => string | null) => ({
    read: async () =>
      url()?.endsWith("/owner-lookup")
        ? { kind: "new", invitationDays: 7 }
        : [],
  }));
  const form = mount(WorkspaceAdminCreateModal, {
    global: {
      mocks: { $t: translate },
      stubs: {
        FormRows: { template: "<div><slot /></div>" },
        FormFieldRow: {
          template: `<div><slot id="field" /><p><slot name="help" /></p></div>`,
        },
        DmsInputEmail: {
          emits: ["update:modelValue"],
          template: `<input type="email" @input="$emit('update:modelValue', $event.target.value)">`,
        },
        DmsInputText: true,
        DmsInputSelect: true,
        DmsChoiceCards: true,
        DmsDatePicker: true,
        DmsNoticeBanner: true,
        UAlert: true,
        UButton: true,
        UIcon: true,
        USkeleton: true,
      },
    },
  });
  await flushPromises();
  await form.get("input[type=email]").setValue("customer@example.test");
  await vi.advanceTimersByTimeAsync(TYPING_PAUSE_MS);
  await flushPromises();
  return form.text();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("usePlanPriceLabel", () => () => "");
  for (const name of [
    "useAuthFetch",
    "useToast",
    "useDmsRouter",
    "useApiErrorPresenter",
  ])
    vi.stubGlobal(name, () => ({}));
  vi.stubGlobal("useApiErrorMessage", () => () => "");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the owner's address in the form that creates a workspace", () => {
  it.each<[Locale, string]>([
    ["en", "No verified account yet · an invitation is sent, valid 7 days"],
    [
      "fr",
      "Pas encore de compte vérifié · une invitation valable 7 jours est envoyée",
    ],
  ])(
    "in %s, does not claim that an unvalidated address has no account",
    async (locale, text) => {
      expect(await ownerHelp(locale)).toBe(text);
    },
  );
});
