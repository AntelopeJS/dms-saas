import { fromAny } from "@total-typescript/shoehorn";
import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h, nextTick, ref, type Ref } from "vue";
import { useSegmentPreview } from "../frontend-vue/app/build/segments/useSegmentPreview";
import SegmentConditionsBuilder from "../frontend-vue/app/components/SegmentConditionsBuilder.vue";
import SegmentConditionsGroup from "../frontend-vue/app/components/SegmentConditionsGroup.vue";

type SharedState = object | boolean | null;
const states = new Map<string, Ref<SharedState>>();
const EDITED_GROUP = { logical: "or", conditions: [] };

const Group = defineComponent({
  emits: ["update"],
  setup:
    (_, { emit }) =>
    () =>
      h("button", {
        class: "edit-rules",
        onClick: () => emit("update", EDITED_GROUP),
      }),
});

/** Rules as an older API stored them, with a condition missing its value. */
interface LegacyRules {
  logical: string;
  conditions: { field: string; operator: string }[];
}

/** What a page rendered with a segment's rules knows of their matches. */
interface SavedCount {
  conditions: LegacyRules;
  preview: { matchCount: number };
}

const UNREADABLE_RULES: LegacyRules = {
  logical: "and",
  conditions: [{ field: "email", operator: "contains" }],
};

interface AlertAction {
  label: string;
  onClick: () => void;
}

function mountBuilder(modelValue: string | LegacyRules, disabled = false) {
  return mount(SegmentConditionsBuilder, {
    props: { modelValue, disabled },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        DmsSaasSegmentConditionsGroup: Group,
        DmsSaasSegmentLogicToggle: true,
        DmsSaasSegmentWords: true,
        DmsSaasLoadFailure: true,
        UAlert: defineComponent({
          props: {
            title: { type: String, required: true },
            actions: { type: Array<AlertAction>, default: () => [] },
          },
          setup: (props) => () =>
            h("div", { class: "alert" }, [
              h("span", { class: "alert-title" }, props.title),
              ...props.actions.map((action) =>
                h(
                  "button",
                  { class: "alert-action", onClick: action.onClick },
                  action.label,
                ),
              ),
            ]),
        }),
        UIcon: true,
        USkeleton: true,
      },
    },
  });
}

beforeEach(() => {
  states.clear();
  vi.stubGlobal("useDmsState", (key: string, init: () => SharedState) => {
    if (!states.has(key)) states.set(key, ref(init()));
    return states.get(key);
  });
  vi.stubGlobal("useApiData", () => ({
    data: ref({ fields: [], userFields: [], plans: [] }),
    pending: ref(false),
    status: ref("success"),
    error: ref(null),
    refresh: vi.fn(),
  }));
  vi.stubGlobal("useI18n", () => ({
    t: (key: string) => key,
    locale: ref("en"),
  }));
  vi.stubGlobal("formatDate", () => "");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SegmentConditionsBuilder", () => {
  it.each([
    ["a JSON string", JSON.stringify(UNREADABLE_RULES)],
    ["an object", UNREADABLE_RULES],
  ])(
    "offers no edit over stored rules it cannot read, as %s",
    (_form, stored) => {
      const builder = mountBuilder(stored);

      expect(builder.find(".edit-rules").exists()).toBe(false);
      expect(builder.find(".alert-title").text()).toBe(
        "saas.segments.builder.unreadable_rules",
      );
      expect(builder.emitted("update:modelValue")).toBeUndefined();
    },
  );

  it("replaces unreadable rules with an empty group when asked to start over", async () => {
    const builder = mountBuilder(UNREADABLE_RULES);

    await builder.find(".alert-action").trigger("click");

    const empty = { logical: "and", conditions: [] };
    expect(builder.find(".alert").exists()).toBe(false);
    expect(builder.find(".edit-rules").exists()).toBe(true);
    expect(builder.emitted("update:modelValue")).toEqual([
      [JSON.stringify(empty)],
    ]);
    expect(states.get("saas-segment-draft:conditions")?.value).toEqual(empty);
  });

  it("offers no start over on a disabled builder", () => {
    const builder = mountBuilder(UNREADABLE_RULES, true);

    expect(builder.find(".alert-action").exists()).toBe(false);
  });

  it("hides the editor when the rules turn unreadable, and shows it again once they are read", async () => {
    const readable = { logical: "or", conditions: [] };
    const builder = mountBuilder(JSON.stringify(readable));

    await builder.setProps({ modelValue: JSON.stringify(UNREADABLE_RULES) });
    expect(builder.find(".edit-rules").exists()).toBe(false);
    expect(states.get("saas-segment-draft:conditions")?.value).toBeNull();

    await builder.setProps({ modelValue: JSON.stringify(readable) });
    expect(builder.find(".edit-rules").exists()).toBe(true);
    expect(states.get("saas-segment-draft:conditions")?.value).toEqual(
      readable,
    );
  });

  it("publishes the edits of rules it reads", async () => {
    const builder = mountBuilder(
      JSON.stringify({ logical: "and", conditions: [] }),
    );

    await builder.find(".edit-rules").trigger("click");

    expect(builder.find(".alert").exists()).toBe(false);
    expect(builder.emitted("update:modelValue")).toEqual([
      [JSON.stringify(EDITED_GROUP)],
    ]);
  });
});

describe("useSegmentPreview", () => {
  const rulesOn = (value: string) => ({
    logical: "and",
    conditions: [{ field: "email", operator: "contains", value }],
  });

  function mountPreview(savedCount: SavedCount | null) {
    const $authFetch = vi.fn().mockResolvedValue({ matchCount: 1 });
    vi.stubGlobal("useAuthFetch", () => ({ $authFetch }));
    vi.stubGlobal("FormEvents", { SUBMIT_SUCCESS: "submit-success" });
    vi.stubGlobal("useApiData", () => {
      const data = ref(savedCount);
      return { data, clear: () => (data.value = null) };
    });
    const preview = mount(
      defineComponent({
        setup() {
          const { preview: count } = useSegmentPreview(() => "segment");
          return () => h("p", count.value?.matchCount);
        },
      }),
    );
    const conditions = states.get("saas-segment-draft:conditions");
    if (!conditions) throw new Error("the preview shares no rules");
    return { preview, conditions, $authFetch };
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts the rules at once when they load, and an edit once typing pauses", async () => {
    const { conditions, $authFetch } = mountPreview(null);

    conditions.value = rulesOn("a");
    await nextTick();
    expect($authFetch).toHaveBeenCalledTimes(1);

    conditions.value = rulesOn("ab");
    await nextTick();
    await vi.advanceTimersByTimeAsync(400);
    conditions.value = rulesOn("abc");
    await nextTick();
    await vi.advanceTimersByTimeAsync(400);
    expect($authFetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(100);
    expect($authFetch).toHaveBeenCalledTimes(2);
    expect($authFetch).toHaveBeenLastCalledWith("/api/saas/segments/preview", {
      method: "POST",
      body: { conditions: rulesOn("abc"), segmentId: "segment" },
    });
  });

  it("shows the count the page came with, and asks for one once the rules change", async () => {
    const { preview, conditions, $authFetch } = mountPreview({
      conditions: rulesOn("a"),
      preview: { matchCount: 7 },
    });
    expect(preview.text()).toBe("7");

    conditions.value = rulesOn("a");
    await vi.advanceTimersByTimeAsync(1000);
    expect(preview.text()).toBe("7");
    expect($authFetch).not.toHaveBeenCalled();

    conditions.value = rulesOn("ab");
    await vi.advanceTimersByTimeAsync(1000);
    expect($authFetch).toHaveBeenCalledTimes(1);
    expect(preview.text()).toBe("1");
  });

  it("counts loaded rules that are not the ones the page counted", async () => {
    const { preview, conditions, $authFetch } = mountPreview({
      conditions: rulesOn("a"),
      preview: { matchCount: 7 },
    });

    conditions.value = rulesOn("b");
    await vi.advanceTimersByTimeAsync(0);

    expect($authFetch).toHaveBeenCalledTimes(1);
    expect(preview.text()).toBe("1");
  });
});

it("duplicates a workspace block, then removes one of the two", async () => {
  const block = {
    kind: "workspaceRef",
    quantifier: "any",
    role: "owner",
    conditions: { logical: "and", conditions: [] },
  };
  const rules = (count: number) =>
    JSON.stringify({ logical: "and", conditions: Array(count).fill(block) });
  const builder = mount(SegmentConditionsBuilder, {
    props: { modelValue: rules(1) },
    global: {
      mocks: { $t: (key: string) => key },
      components: {
        DmsSaasSegmentConditionsGroup: fromAny(SegmentConditionsGroup),
      },
      stubs: {
        DmsSaasSegmentLogicToggle: true,
        DmsSaasSegmentWords: true,
        DmsIconWell: true,
        UButton: { template: "<button><slot /></button>" },
        UIcon: true,
        USelect: true,
      },
    },
  });
  const press = (action: string) =>
    builder
      .get(`[aria-label="saas.segments.builder.${action}"]`)
      .trigger("click");

  await press("duplicate_block");
  await press("remove_block");

  expect(builder.emitted("update:modelValue")).toEqual([
    [rules(2)],
    [rules(1)],
  ]);
});
