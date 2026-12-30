import { mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import Pricing from "../frontend-vue/app/components/Pricing.vue";

afterEach(() => vi.unstubAllGlobals());

it("lists a catalogue sold by the year only when the page renders with its data", () => {
  const yearly = {
    _id: "pro-yearly",
    name: "Pro yearly",
    price: 100,
    currency: "EUR",
    interval: "year",
  };
  const globals = {
    useI18n: () => ({ t: (key: string) => key }),
    useApiErrorPresenter: () => ({}),
    useApiErrorMessage: () => () => "",
    useDmsRuntimeConfig: () => ({ public: { dmsSaas: {} } }),
    usePublicPricing: () => ({
      data: ref({ plans: [yearly], features: [], rules: {} }),
      status: ref("success"),
      error: ref(null),
    }),
  };
  for (const [name, value] of Object.entries(globals))
    vi.stubGlobal(name, value);

  const page = mount(Pricing, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        DmsCardPanel: { template: "<div><slot /></div>" },
        DmsEmptyState: true,
        DmsEyebrowLabel: true,
        DmsSegmentedControl: true,
        DmsSaasPlanCardPublic: {
          props: ["plan"],
          template: `<div class="card">{{ plan.name }}</div>`,
        },
        PricingComparison: true,
        PricingFaq: true,
        UButton: true,
        UIcon: true,
        USkeleton: true,
      },
    },
  });

  expect(page.findAll(".card").map((card) => card.text())).toEqual([
    "Pro yearly",
  ]);
});
