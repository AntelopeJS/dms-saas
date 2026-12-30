import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import AccessTimeline from "../frontend-vue/app/build/public/AccessTimeline.vue";
import LegalLayout from "../frontend-vue/app/components/LegalLayout.vue";
import { formatDate } from "../node_modules/@antelopejs/dms/frontend-vue/layers/dms-core/app/utils/formatter";
import { setRegionalPreferencesSource } from "../node_modules/@antelopejs/dms/frontend-vue/layers/dms-core/app/utils/regional";

/** Already 1 February in Auckland. */
const INSTANT = "2027-01-31T20:00:00.000Z";

beforeEach(() => {
  setRegionalPreferencesSource(() => ({
    timeZone: "Pacific/Auckland",
    dateFormat: "numeric",
  }));
  const globals = {
    formatDate,
    useI18n: () => ({
      t: (key: string, params?: { date?: string }) =>
        `${key} ${params?.date ?? ""}`,
      locale: ref("en"),
    }),
    useMoneyFormat: () => ({ formatMinorUnits: String }),
    useDmsRoute: () => ({ query: {} }),
    useApiErrorPresenter: () => ({}),
    useApiErrorMessage: () => () => "",
    useDmsRuntimeConfig: () => ({ public: { dms: { baseURL: "" } } }),
    $fetch: {
      create: () => async () => ({
        termsOfUse: "<p>Terms</p>",
        versions: Object.fromEntries(
          ["termsOfUse", "termsAndConditions", "privacyPolicy"].map((field) => [
            field,
            { version: 1, publishedAt: INSTANT },
          ]),
        ),
      }),
    },
  };
  for (const [name, value] of Object.entries(globals))
    vi.stubGlobal(name, value);
});

afterEach(() => {
  setRegionalPreferencesSource(() => ({}));
  vi.unstubAllGlobals();
});

it("dates the blocked-workspace timeline in the reader's zone and format", () => {
  const timeline = mount(AccessTimeline, {
    props: {
      entries: [{ kind: "suspended", at: INSTANT, isUpcoming: false }],
      invoice: null,
    },
    global: { stubs: { DmsIconWell: true } },
  });

  expect(timeline.text()).toContain("02/01/2027");
});

it("dates a legal document in the reader's zone and format", async () => {
  const page = mount(LegalLayout, {
    props: { documentField: "termsOfUse" },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        PublicStage: { template: `<div><slot name="eyebrow" /><slot /></div>` },
        UButton: true,
        UIcon: true,
        ULink: true,
        USkeleton: true,
        DmsEmptyState: true,
        DmsSaasLoadFailure: true,
      },
    },
  });
  await flushPromises();

  expect(page.html()).toContain("saas.public.legal.last_updated 02/01/2027");
});
