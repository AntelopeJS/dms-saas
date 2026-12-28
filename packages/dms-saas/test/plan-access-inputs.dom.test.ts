import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defineComponent, h, ref } from "vue";
import PlanFeatureValueInput from "../frontend-vue/app/build/PlanFeatureValueInput.vue";
import PlanPermissionPicker from "../frontend-vue/app/build/PlanPermissionPicker.vue";

const LIMIT_ERROR = "saas.catalog.editor.feature.limit_error";
const TREE = [
  {
    id: "page",
    label: "Page",
    children: [{ id: "page.edit", label: "Edit" }],
  },
];

const global = {
  mocks: {
    $t: (key: string, params?: { count?: string }) =>
      `${key} ${params?.count ?? ""}`,
  },
  stubs: {
    DmsSegmentedControl: {
      props: ["modelValue"],
      template: `<b class="mode">{{ modelValue }}</b>`,
    },
    UInputNumber: {
      props: ["modelValue"],
      emits: ["update:modelValue"],
      template: `<input class="limit" :value="modelValue" @input="$emit('update:modelValue', $event.target.value === '' ? undefined : Number($event.target.value))">`,
    },
    UModal: {
      template: `<div><slot name="body" /><slot name="footer" /></div>`,
    },
    UButton: { template: "<button><slot /></button>" },
    UCheckbox: {
      props: ["label", "modelValue"],
      emits: ["update:modelValue"],
      template: `<button :data-label="label" @click="$emit('update:modelValue', !modelValue)" />`,
    },
    UInput: true,
    UBadge: true,
  },
};

beforeEach(() => {
  vi.stubGlobal("useI18n", () => ({
    t: (key: string) => key,
    locale: ref("en"),
  }));
  vi.stubGlobal("useTranslation", () => ({ processI18n: String }));
});

afterEach(() => vi.unstubAllGlobals());

it("keeps an emptied feature limit open, and never turns the feature off", async () => {
  const value = ref<number | null>(25);
  const onUpdate = vi.fn((next: number | null) => {
    value.value = next;
  });
  const input = mount(
    defineComponent({
      render: () =>
        h(PlanFeatureValueInput, {
          valueType: "number",
          modelValue: value.value,
          "onUpdate:modelValue": onUpdate,
        }),
    }),
    { global },
  );

  await input.get(".limit").setValue("");
  expect(input.get(".mode").text()).toBe("limit");
  expect(input.text()).toContain(LIMIT_ERROR);

  await input.get(".limit").setValue("40");
  expect(input.get(".mode").text()).toBe("limit");
  expect(input.text()).not.toContain(LIMIT_ERROR);
  expect(onUpdate.mock.calls).toEqual([[null], [40]]);
});

it("leaves a feature nobody set on Off", () => {
  const input = mount(PlanFeatureValueInput, {
    props: { valueType: "number", modelValue: null },
    global,
  });

  expect(input.get(".mode").text()).toBe("off");
});

it.each([
  { inherited: ["page"], own: [], count: "+1", applied: ["page.edit"] },
  { inherited: [], own: [], count: "+2", applied: ["page", "page.edit"] },
  { inherited: ["page"], own: ["page"], count: "+1", applied: ["page.edit"] },
])(
  "counts $count permission when the parent grants $inherited and the plan $own",
  async ({ inherited, own, count, applied }) => {
    const picker = mount(PlanPermissionPicker, {
      props: {
        planName: "Pro",
        parentName: "Base",
        open: true,
        tree: TREE,
        own,
        inherited,
      },
      global,
    });
    await picker.get('[aria-label="Page"]').trigger("click");
    await picker.get('[data-label="Edit"]').trigger("click");

    expect(picker.text()).toContain(
      `saas.catalog.editor.permissions.delta ${count}`,
    );
    await picker.findAll("button").at(-1)?.trigger("click");
    const [permissions] = picker.emitted("apply")?.[0] ?? [];
    expect(permissions).toEqual(expect.arrayContaining(applied));
    expect(permissions).toHaveLength(applied.length);
  },
);
