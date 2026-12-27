import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import TenantPlanCard from "../frontend-vue/app/components/TenantPlanCard.vue";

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
  currentPeriodEnd: null,
  canRecoverComplimentary: false,
  canResubscribe: false,
};

const global = {
  mocks: { $t: (key: string) => key },
  stubs: {
    DmsCardPanel: {
      template: `<div><slot name="actions" /><slot /></div>`,
    },
    DmsSaasPlanComparisonModal: {
      props: { isCurrentPaid: Boolean },
      template: `<div class="comparison">{{ isCurrentPaid ? "review" : "checkout" }}</div>`,
    },
    DmsSaasPlanUpgradeModal: true,
    DmsSaasPendingCheckoutModal: true,
    DmsSaasLoadFailure: true,
    DmsKeyValueList: true,
    DmsMeterBar: true,
    DmsNoticeBanner: true,
    DmsStatusPill: true,
    UButton: true,
    UDropdownMenu: true,
    UIcon: true,
    ULink: true,
  },
};

function answered<T>(data: T) {
  return { data: ref(data), pending: ref(false), error: ref(null) };
}

beforeEach(() => {
  const globals = {
    useToast: () => ({ add: vi.fn() }),
    useI18n: () => ({ t: (key: string) => key, locale: ref("en") }),
    useConfirm: () => ({ confirm: vi.fn() }),
    useApiErrorPresenter: () => ({ presentError: vi.fn() }),
    useTenantPlanChanges: () => ({}),
    useBillingStatus: () =>
      answered({ hasStripeCustomer: true, isTenantOwner: true }),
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
    useCurrentWorkspace: () => ({ workspace: ref(null), load: vi.fn() }),
    isBlockingSubscriptionStatus: () => false,
    readUpgradeParam: () => null,
    formatDate: () => "",
  };
  for (const [name, value] of Object.entries(globals))
    vi.stubGlobal(name, value);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([
  ["a paying workspace", {}, "review"],
  [
    "a workspace whose owner left a first checkout unpaid",
    { status: "pending_payment", canRecoverComplimentary: true },
    "checkout",
  ],
])(
  "comparing plans for %s leads a paid choice to the %s",
  async (_name, plan, destination) => {
    vi.stubGlobal("useTenantPlan", () => answered({ ...PLAN, ...plan }));
    const card = mount(TenantPlanCard, { global });
    await flushPromises();

    expect(card.get(".comparison").text()).toBe(destination);
  },
);
