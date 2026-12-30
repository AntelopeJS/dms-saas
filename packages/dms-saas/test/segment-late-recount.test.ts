import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SegmentConditionGroup } from "../frontend-vue/app/build/segments/types";
import { useSegmentDraft } from "../frontend-vue/app/build/segments/useSegmentDraft";
import { useSegmentPreview } from "../frontend-vue/app/build/segments/useSegmentPreview";
import { mountComposable } from "./helpers/frontend-vue";
import { ref } from "./helpers/vue-runtime/index.mjs";

interface Count {
  matchCount: number;
}

const answers = new Map<string, (count: Count) => void>();
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeEach(() => {
  const states = new Map<string, ReturnType<typeof ref>>();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("FormEvents", { SUBMIT_SUCCESS: "saved" });
  vi.stubGlobal("useDmsState", (key: string, init: () => null | false) => {
    const state = states.get(key) ?? ref(init());
    states.set(key, state);
    return state;
  });
  vi.stubGlobal("useApiData", () => ({ data: ref(null), clear: vi.fn() }));
  vi.stubGlobal("useAuthFetch", () => ({
    $authFetch: (_url: string, { body }: { body: { segmentId: string } }) =>
      new Promise((resolve) => answers.set(body.segmentId, resolve)),
  }));
});

afterEach(() => vi.unstubAllGlobals());

function openEditor(id: string) {
  const draft = useSegmentDraft();
  const editor = mountComposable(
    () => useSegmentPreview(() => id),
    () => null,
  );
  const rules: SegmentConditionGroup = {
    logical: "and",
    conditions: [{ field: "email", operator: "contains", value: id }],
  };
  draft.conditions.value = rules;
  return {
    state: editor.state,
    leave: () => {
      draft.conditions.value = null;
      draft.preview.value = null;
      editor.unmount();
    },
  };
}

it("keeps the open segment's count when the count of a segment left before arrives late", async () => {
  const first = openEditor("first");
  await settle();
  first.leave();
  const second = openEditor("second");
  await settle();
  answers.get("second")?.({ matchCount: 2 });
  await settle();

  answers.get("first")?.({ matchCount: 9999 });
  await settle();

  expect(second.state.preview.value).toMatchObject({ matchCount: 2 });
  expect(second.state.isRecounting.value).toBe(false);
});
