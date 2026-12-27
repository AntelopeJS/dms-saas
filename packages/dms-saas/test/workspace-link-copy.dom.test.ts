import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import WorkspaceDetailHeader from "../frontend-vue/app/components/WorkspaceDetailHeader.vue";

afterEach(() => vi.unstubAllGlobals());

it("hands the workspace's link over when the browser refuses to copy it", async () => {
  const add = vi.fn();
  const globals = {
    navigator: {
      clipboard: { writeText: () => Promise.reject(new Error("refused")) },
    },
    useI18n: () => ({ t: (key: string) => key, locale: ref("en") }),
    useToast: () => ({ add }),
    useSaasStatus: () => ({
      statusView: () => ({ label: "", tone: "neutral" }),
    }),
    formatDate: () => "",
    useDmsRoute: () => ({ query: {} }),
    useOnDemandRead: () => ({ read: vi.fn() }),
    useApiData: () => ({
      data: ref({ name: "Acme", status: "active" }),
      status: ref("success"),
      refresh: vi.fn(),
    }),
    useApiErrorPresenter: () => ({}),
    useDmsRouter: () => ({}),
    useAuthFetch: () => ({}),
    useConfirm: () => ({}),
    useConfirmFrom: () => ({}),
  };
  for (const [name, value] of Object.entries(globals))
    vi.stubGlobal(name, value);
  const header = mount(WorkspaceDetailHeader, {
    props: { routeParams: { id: "acme" } },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        DmsEmptyState: true,
        DmsStatusPill: true,
        UBadge: true,
        UButton: true,
        UDropdownMenu: {
          props: ["items"],
          template:
            '<div><button v-for="item in items.flat()" @click="item.onSelect">{{ item.label }}</button></div>',
        },
        USkeleton: true,
        WorkspaceActionDialogs: true,
      },
    },
  });

  await header
    .findAll("button")
    .find((button) => button.text().endsWith(".copy_link"))
    ?.trigger("click");
  await flushPromises();

  expect(add).toHaveBeenCalledTimes(1);
  expect(add).toHaveBeenCalledWith(
    expect.objectContaining({
      color: "warning",
      description: window.location.href,
    }),
  );
});
