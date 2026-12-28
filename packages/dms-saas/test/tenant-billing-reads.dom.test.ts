import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h, ref, Suspense } from "vue";
import TenantBillingForm from "../frontend-vue/app/components/TenantBillingForm.vue";
import TenantPlanCard from "../frontend-vue/app/components/TenantPlanCard.vue";
import * as identity from "../frontend-vue/app/composables/useBillingIdentity";

const PLAN = {
  current: {
    _id: "pro",
    name: "Pro",
    description: "Pro plan",
    price: 10,
    currency: "EUR",
    interval: "month",
    billingMode: "flat",
    maxMembers: 5,
  },
  seats: { members: 1, pendingInvites: 0, occupied: 1 },
  available: [],
  features: [],
  status: "active",
  currentPeriodEnd: "2027-01-31T00:00:00.000Z",
};

const presentError = vi.fn();
const confirm = vi.fn(
  async (_options: { impact: { icon: string; count: string | number }[] }) =>
    false,
);
const refreshStatus = vi.fn();

const global = {
  mocks: { $t: (key: string) => key },
  stubs: {
    DmsCardPanel: {
      template: `<div><slot name="actions" /><slot /></div>`,
    },
    DmsSectionPanel: { template: "<div><slot /></div>" },
    DmsSaasLoadFailure: {
      emits: ["retry"],
      template: `<button class="retry" @click="$emit('retry')" />`,
    },
    UDropdownMenu: {
      props: ["items"],
      template: `<button v-for="item in items.flat()" @click="item.onSelect">{{ item.label }}</button>`,
    },
    DmsSaasBillingIdentityFields: true,
    DmsSaasPlanComparisonModal: true,
    DmsSaasPlanUpgradeModal: true,
    DmsSaasPendingCheckoutModal: true,
    DmsSaveBar: true,
    DmsKeyValueList: true,
    DmsMeterBar: true,
    DmsNoticeBanner: true,
    DmsStatusPill: true,
    UButton: true,
    UIcon: true,
    ULink: true,
  },
};

function answered<T>(data: T) {
  return { data: ref(data), pending: ref(false), error: ref(null) };
}

beforeEach(() => {
  const globals = {
    ...identity,
    useBillingInfo: () => answered({ missingFields: [], address: null }),
    useOnDemandRead: () => ({}),
    useAuthFetch: () => ({}),
    useToast: () => ({ add: vi.fn() }),
    useI18n: () => ({ t: (key: string) => key, locale: ref("en") }),
    useConfirm: () => ({ confirm }),
    useApiErrorPresenter: () => ({ presentError }),
    useTenantPlan: () => answered(PLAN),
    useTenantPlanChanges: () => ({}),
    useBillingStatus: () => ({
      ...answered(null),
      error: ref(new Error("offline")),
      refresh: refreshStatus,
    }),
    useNextInvoice: () => answered(null),
    useMoneyFormat: () => ({}),
    useSaasStatus: () => ({ statusView: () => ({ tone: "info", label: "" }) }),
    usePlanFeatureFormat: () => ({}),
    usePlanComparison: () => ({}),
    usePendingCheckout: () => ({
      consumeCancelledCheckout: async () => ({ released: false }),
    }),
    useMyWorkspaces: () => ({ workspaces: ref([]) }),
    usePlanIntervalLabel: () => String,
    usePlanPriceLabel: () => () => "",
    useDmsRoute: () => ({ query: {} }),
    useDmsRouter: () => ({}),
    useCurrentWorkspace: () => ({
      workspace: ref(null),
      load: () => Promise.reject(new Error("offline")),
    }),
    isBlockingSubscriptionStatus: () => false,
    readUpgradeParam: () => null,
    formatDate: () => "",
  };
  for (const [name, value] of Object.entries(globals))
    vi.stubGlobal(name, value);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("a billing status that could not be read", () => {
  const BillingForm = defineComponent({
    render: () => h(Suspense, null, { default: () => h(TenantBillingForm) }),
  });

  it.each([
    [
      "the plan card",
      () => mount(TenantPlanCard, { global }),
      "saas.tenant_billing.plan.owner_changes",
    ],
    [
      "the billing information",
      () => mount(BillingForm, { global }),
      "saas.tenant_billing.billing_info.owner_only",
    ],
  ])(
    "offers to read it again in %s, and does not call the reader a member",
    async (_name, open, memberSentence) => {
      const screen = open();
      await flushPromises();

      expect(screen.text()).not.toContain(memberSentence);
      await screen.get(".retry").trigger("click");
      expect(refreshStatus).toHaveBeenCalledTimes(1);
    },
  );
});

it.each([
  ["leaves the retention out when it could not be read", null, []],
  ["states the retention it read", { retentionDays: 30 }, ["30 days"]],
])(
  "the cancellation dialog %s",
  async (_name, currentWorkspace, statedRetention) => {
    vi.stubGlobal("useBillingStatus", () =>
      answered({ hasStripeCustomer: true, isTenantOwner: true }),
    );
    vi.stubGlobal("useCurrentWorkspace", () => ({
      workspace: ref(currentWorkspace),
      load: () =>
        currentWorkspace
          ? Promise.resolve()
          : Promise.reject(new Error("offline")),
    }));
    vi.stubGlobal("useI18n", () => ({
      t: (key: string, params?: { retention?: number }) =>
        params?.retention === undefined ? key : `${params.retention} days`,
      locale: ref("en"),
    }));
    const card = mount(TenantPlanCard, { global });
    await flushPromises();
    await card
      .findAll("button")
      .find((button) => button.text().endsWith(".cancel_subscription"))
      ?.trigger("click");
    await flushPromises();

    expect(confirm).toHaveBeenCalledTimes(1);
    const impact = confirm.mock.calls.flatMap(([options]) => options.impact);
    expect(
      impact
        .filter((line) => line.icon === "i-ph-database")
        .map((line) => line.count),
    ).toEqual(statedRetention);
  },
);

it("the plan card leaves the next invoice to the page's block on a page refresh", async () => {
  const useNextInvoice = vi.fn(() => answered(null));
  vi.stubGlobal("useNextInvoice", useNextInvoice);
  mount(TenantPlanCard, { global });
  await flushPromises();

  expect(useNextInvoice).toHaveBeenCalledWith({ refreshOnPageRefresh: false });
});
