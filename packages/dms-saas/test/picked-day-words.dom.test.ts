import { flushPromises, mount } from "@vue/test-utils";
import { fromPartial } from "@total-typescript/shoehorn";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { useSegmentWords } from "../frontend-vue/app/build/segments/useSegmentWords";
import WorkspaceAdminCreateModal from "../frontend-vue/app/components/WorkspaceAdminCreateModal.vue";
import { formatDate } from "../node_modules/@antelopejs/dms/frontend-vue/layers/dms-core/app/utils/formatter";
import { setRegionalPreferencesSource } from "../node_modules/@antelopejs/dms/frontend-vue/layers/dms-core/app/utils/regional";

const PLAN = { _id: "pro", name: "Pro", isActive: true, isDeleted: false };
const Slotted = { template: `<div><slot id="field" /></div>` };
const input = (name: string) => ({
  emits: ["update:modelValue"],
  template: `<input class="${name}" @input="$emit('update:modelValue', $event.target.value)">`,
});

beforeEach(() => {
  setRegionalPreferencesSource(() => ({ timeZone: "America/New_York" }));
  vi.stubGlobal("formatDate", formatDate);
  vi.stubGlobal("useI18n", () => ({
    t: (key: string, params?: { date?: string }) => params?.date ?? key,
    locale: ref("en-GB"),
  }));
});

afterEach(() => {
  setRegionalPreferencesSource(() => ({}));
  vi.unstubAllGlobals();
});

describe("a picked day, read by an operator west of UTC", () => {
  it("is the day of a segment's rule in its words", () => {
    const { valueTokens } = useSegmentWords(fromPartial({}));

    expect(valueTokens(fromPartial({ type: "date" }), "2026-03-01")).toEqual([
      { text: "1 Mar 2026" },
    ]);
  });

  it("is the day free access ends in what creating a workspace does", async () => {
    vi.stubGlobal("countDaysUntil", () => 1);
    vi.stubGlobal("usePlanPriceLabel", () => () => "");
    vi.stubGlobal("useOnDemandRead", () => ({ read: async () => [PLAN] }));
    for (const name of [
      "useAuthFetch",
      "useToast",
      "useDmsRouter",
      "useApiErrorPresenter",
    ])
      vi.stubGlobal(name, () => ({}));
    vi.stubGlobal("useApiErrorMessage", () => () => "");
    const form = mount(WorkspaceAdminCreateModal, {
      global: {
        mocks: { $t: (key: string) => key },
        stubs: {
          FormRows: Slotted,
          FormFieldRow: Slotted,
          DmsInputText: input("name"),
          DmsInputSelect: input("plan"),
          DmsDatePicker: input("day"),
          DmsNoticeBanner: {
            props: ["description"],
            template: `<p class="happens">{{ description }}</p>`,
          },
          DmsInputEmail: true,
          DmsChoiceCards: true,
          UButton: true,
        },
      },
    });
    await flushPromises();
    await form.get(".name").setValue("Acme");
    await form.get(".plan").setValue("pro");
    await form.get(".day").setValue("2027-01-15");

    expect(form.get(".happens").text()).toBe("15 Jan 2027");
  });
});
