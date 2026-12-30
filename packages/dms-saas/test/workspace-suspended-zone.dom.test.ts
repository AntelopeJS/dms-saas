import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import WorkspaceSuspended from "../frontend-vue/app/components/WorkspaceSuspended.vue";
import { formatDate } from "../node_modules/@antelopejs/dms/frontend-vue/layers/dms-core/app/utils/formatter";
import { setRegionalPreferencesSource } from "../node_modules/@antelopejs/dms/frontend-vue/layers/dms-core/app/utils/regional";

/** 1 February in Auckland, still 31 January in UTC. */
const DATA_DELETION_AT = "2027-01-31T20:00:00.000Z";

afterEach(() => {
  setRegionalPreferencesSource(() => ({}));
  vi.unstubAllGlobals();
});

it("dates the data's deletion in the reader's time zone", async () => {
  setRegionalPreferencesSource(() => ({ timeZone: "Pacific/Auckland" }));
  const globals = {
    formatDate,
    useI18n: () => ({
      t: (key: string, params: { date?: string } = {}) =>
        `${key} ${params.date ?? ""}`,
      locale: ref("en"),
    }),
    useAuthFetch: () => ({}),
    useDmsUserSession: () => ({ user: ref(null) }),
    useApiErrorPresenter: () => ({}),
    useApiErrorMessage: () => () => "",
    useMoneyFormat: () => ({ formatMinorUnits: String }),
    useSaasStatus: () => ({
      statusView: () => ({ label: "", tone: "neutral" }),
    }),
    useApiData: () => ({
      data: ref({
        blocked: true,
        reason: "cancelled",
        workspace: {
          name: "Acme",
          planId: "pro",
          planName: "Pro",
          memberCount: 1,
        },
        isTenantOwner: true,
        canManageInStripe: false,
        owners: [],
        otherWorkspaces: [],
        timeline: [],
        unpaidInvoice: null,
        deletion: null,
        dataDeletionAt: DATA_DELETION_AT,
      }),
      pending: ref(false),
      error: ref(null),
    }),
  };
  for (const [name, value] of Object.entries(globals))
    vi.stubGlobal(name, value);
  const screen = mount(WorkspaceSuspended, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        DmsCardPanel: { template: "<div><slot /></div>" },
        DmsEmptyState: true,
        DmsEyebrowLabel: true,
        DmsIconWell: true,
        DmsListRow: true,
        DmsNoticeBanner: true,
        DmsStatusPill: true,
        UButton: true,
        UIcon: true,
        USkeleton: true,
      },
    },
  });
  await flushPromises();

  expect(screen.text()).toContain("Feb 1, 2027");
});
