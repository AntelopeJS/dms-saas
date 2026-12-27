import { fromAny } from "@total-typescript/shoehorn";
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createDmsFrontendRuntime,
  provideDmsFrontendRuntime,
} from "../node_modules/@antelopejs/dms-frontend/templates/vue/frontend-runtime/state";
import { useDmsFetch } from "../node_modules/@antelopejs/dms-frontend/templates/vue/frontend-runtime/fetch";
import PlanAccessEditor from "../frontend-vue/app/components/PlanAccessEditor.vue";

const CATALOG = {
  plans: [],
  features: [],
  newPlanPermissions: ["pages.read", "pages.write"],
};
let isCatalogDown = true;

function authFetch(url: string) {
  if (url.endsWith("/permissions-tree")) return Promise.resolve([]);
  return isCatalogDown
    ? Promise.reject(new Error("offline"))
    : Promise.resolve(CATALOG);
}

beforeEach(() => {
  isCatalogDown = true;
  const read = (url: string) =>
    useDmsFetch(url, { $fetch: fromAny(authFetch) });
  vi.stubGlobal("useApiData", read);
  vi.stubGlobal("usePlanCatalog", () => read("/api/saas/plans/catalog"));
  vi.stubGlobal("useDmsRoute", () => ({ query: {} }));
  vi.stubGlobal("useI18n", () => ({ t: (key: string) => key }));
  vi.stubGlobal("useTranslation", () => ({ processI18n: String }));
  vi.stubGlobal("usePlanFeatureFormat", () => ({ formatFeatureValue: String }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("starts a new plan with every permission once a retry reads the catalogue", async () => {
  const editor = mount(PlanAccessEditor, {
    global: {
      plugins: [
        (app) => provideDmsFrontendRuntime(app, createDmsFrontendRuntime()),
      ],
      mocks: { $t: (key: string) => key },
      stubs: {
        DmsSaasLoadFailure: {
          emits: ["retry"],
          template: `<button class="retry" @click="$emit('retry')" />`,
        },
        PlanFeatureValueInput: true,
        PlanPermissionPicker: true,
        UBadge: true,
        UButton: true,
        ULink: true,
        USelect: true,
        USkeleton: true,
      },
    },
  });
  await flushPromises();
  isCatalogDown = false;
  await editor.get(".retry").trigger("click");
  await flushPromises();
  expect(editor.find(".retry").exists()).toBe(false);

  expect(editor.emitted("update:modelValue")?.at(-1)).toEqual([
    {
      parentPlanId: null,
      extraPermissions: CATALOG.newPlanPermissions,
      extraFeatures: {},
    },
  ]);
});
