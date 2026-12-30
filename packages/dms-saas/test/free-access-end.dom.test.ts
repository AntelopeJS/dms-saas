import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import ComplimentaryDialog from "../frontend-vue/app/build/workspace-detail/ComplimentaryDialog.vue";
import WorkspaceAdminCreateModal from "../frontend-vue/app/components/WorkspaceAdminCreateModal.vue";
import { parseFutureDate } from "../src/utils/parse-future-date";
import { defined } from "./helpers/defined";

const Slotted = { template: `<div><slot id="field" /></div>` };
const DatePicker = {
  props: ["minDate"],
  template: `<input class="day" :min="minDate">`,
};
const global = {
  mocks: { $t: (key: string) => key },
  stubs: {
    FormRows: Slotted,
    FormFieldRow: Slotted,
    DmsDatePicker: DatePicker,
    DmsInputText: true,
    DmsInputSelect: true,
    DmsInputEmail: true,
    DmsChoiceCards: true,
    DmsNoticeBanner: true,
    UAlert: true,
    UButton: true,
    UIcon: true,
    USkeleton: true,
  },
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubGlobal("useI18n", () => ({
    t: (key: string) => key,
    locale: ref("en"),
  }));
  vi.stubGlobal("usePlanPriceLabel", () => () => "");
  vi.stubGlobal("useOnDemandRead", (url: () => string) => ({
    read: async () =>
      url().endsWith("/plans") ? [] : { plans: [], freeUntil: null },
  }));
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

const DIALOGS = {
  "that grants free access": () =>
    mount(ComplimentaryDialog, { props: { tenantId: "acme" }, global }),
  "that creates a workspace": () =>
    mount(WorkspaceAdminCreateModal, { global }),
};

it.each(Object.entries(DIALOGS))(
  "the dialog %s offers as first day the first one the API accepts",
  async (_name, open) => {
    vi.setSystemTime("2026-12-27T23:30:00Z");
    const dialog = open();
    await flushPromises();

    const firstDay = defined(dialog.get(".day").attributes("min"));

    expect(firstDay).toBe("2026-12-28");
    expect(parseFutureDate(firstDay)).toEqual(new Date("2026-12-28T00:00:00Z"));
  },
);
