import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import WorkspaceDetailHeader from "../frontend-vue/app/components/WorkspaceDetailHeader.vue";
import WorkspaceSuspendButton from "../frontend-vue/app/components/WorkspaceSuspendButton.vue";

const SUSPEND = "Suspend";
const SUSPEND_DISABLED = "Suspend (disabled)";
const REACTIVATE = "Reactivate";

/** Each state of a workspace, whether an operator holds it, and its danger actions. */
const STATES: [string, boolean, string[]][] = [
  ["active", false, [SUSPEND]],
  ["trialing", false, [SUSPEND]],
  ["past_due", false, [SUSPEND]],
  ["pending_payment", false, [SUSPEND]],
  ["cancelled", false, [SUSPEND_DISABLED]],
  ["suspended", false, [REACTIVATE, SUSPEND]],
  ["suspended", true, [REACTIVATE]],
  ["cancelled", true, [REACTIVATE]],
];

const LABELS = new Map([
  ["saas.workspace_detail.danger.suspend", SUSPEND],
  ["saas.workspace_detail.danger.reactivate", REACTIVATE],
  ["saas.workspace_detail.header.suspend", SUSPEND],
  ["saas.workspace_detail.header.reactivate", REACTIVATE],
]);
const translate = (key: string): string => LABELS.get(key) ?? key;

const Menu = {
  props: ["items"],
  template: `<div>
    <button v-for="item in items.at(-1)" :key="item.label" :disabled="item.disabled">{{ item.label }}</button>
  </div>`,
};

function dangerActions(component: typeof WorkspaceDetailHeader): string[] {
  const screen = mount(component, {
    props: { routeParams: { id: "tenant" } },
    global: {
      mocks: { $t: translate },
      stubs: {
        UButton: { template: "<button><slot /></button>" },
        UDropdownMenu: Menu,
        USkeleton: true,
        DmsIconWell: true,
        DmsStatusPill: true,
        DmsEmptyState: true,
        WorkspaceActionDialogs: true,
      },
    },
  });
  const offered = screen
    .findAll("button")
    .map((button) =>
      button.attributes("disabled") === undefined
        ? button.text()
        : `${button.text()} (disabled)`,
    );
  return offered.filter((label) => /^(Suspend|Reactivate)/.test(label));
}

beforeEach(() => {
  const unused = () => ({});
  vi.stubGlobal("useI18n", () => ({ t: translate, locale: ref("en") }));
  vi.stubGlobal("useSaasStatus", () => ({
    statusView: () => ({ label: "", tone: "neutral" }),
  }));
  vi.stubGlobal("formatDate", () => "");
  vi.stubGlobal("useDmsRoute", () => ({ query: {} }));
  vi.stubGlobal("useOnDemandRead", () => ({ read: vi.fn() }));
  for (const name of [
    "useToast",
    "useApiErrorPresenter",
    "useDmsRouter",
    "useAuthFetch",
    "useConfirm",
    "useConfirmFrom",
  ])
    vi.stubGlobal(name, unused);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the danger actions an operator is offered", () => {
  it.each(STATES)(
    "on a %s workspace, held by an operator: %s",
    (status, isSuspendedByOperator, expected) => {
      vi.stubGlobal("useApiData", () => ({
        data: ref({ name: "Acme", status, isSuspendedByOperator }),
        status: ref("success"),
        refresh: vi.fn(),
      }));

      expect
        .soft(dangerActions(WorkspaceSuspendButton), "danger zone")
        .toEqual(expected);
      expect
        .soft(dangerActions(WorkspaceDetailHeader), "header menu")
        .toEqual(expected);
    },
  );
});

it("opens one dialog when Suspend is clicked twice while its impact is read", async () => {
  const impactReads: (() => void)[] = [];
  const impact = { workspaceName: "Acme", status: "active", members: 1 };
  const confirm = vi.fn(() => Promise.resolve(false));
  vi.stubGlobal("useOnDemandRead", () => ({
    read: () =>
      new Promise((resolve) => impactReads.push(() => resolve(impact))),
  }));
  vi.stubGlobal("useConfirm", () => ({ confirm }));
  vi.stubGlobal("useApiData", () => ({
    data: ref({ name: "Acme", status: "active" }),
    status: ref("success"),
  }));
  const screen = mount(WorkspaceSuspendButton, {
    props: { routeParams: { id: "tenant" } },
    global: {
      mocks: { $t: translate },
      stubs: { UButton: { template: "<button><slot /></button>" } },
    },
  });

  const suspend = screen.get("button");
  await suspend.trigger("click");
  await suspend.trigger("click");
  for (const answer of impactReads) answer();
  await flushPromises();

  expect(confirm).toHaveBeenCalledTimes(1);
});
