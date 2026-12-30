import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import WorkspaceDangerZone from "../frontend-vue/app/components/WorkspaceDangerZone.vue";
import { useTenantSwitch } from "../frontend-vue/app/composables/useTenantSwitch";

afterEach(() => vi.unstubAllGlobals());

it("goes home after a deletion when the next workspace cannot be opened", async () => {
  const location = { href: "/settings/workspace" };
  const confirmed = vi.fn();
  const refused = vi.fn();
  const globals = {
    location,
    useTenantSwitch,
    $fetch: () => Promise.reject(new Error("offline")),
    useAuthFetch: () => ({ $authFetch: async () => ({}) }),
    useI18n: () => ({ t: (key: string) => key, locale: ref("en") }),
    useConfirm: () => ({
      confirm: ({ onConfirm }: { onConfirm: () => Promise<void> }) =>
        onConfirm().then(confirmed, refused),
    }),
    useApiErrorPresenter: () => ({}),
    useApiErrorMessage: () => () => "",
    useToast: () => ({ add: vi.fn() }),
    formatDate: () => "",
    useWorkspaceOverview: () => ({
      data: ref({
        name: "Acme",
        plan: null,
        seats: { members: 1, pendingInvites: 0 },
        nextWorkspace: { _id: "other", name: "Other" },
      }),
      status: ref("success"),
    }),
  };
  for (const [name, value] of Object.entries(globals))
    vi.stubGlobal(name, value);
  const zone = mount(WorkspaceDangerZone, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        DmsFieldRow: { template: "<div><slot /></div>" },
        UButton: { template: "<button><slot /></button>" },
      },
    },
  });

  await zone.findAll("button").at(-1)?.trigger("click");
  await flushPromises();

  expect(refused).not.toHaveBeenCalled();
  expect(confirmed).toHaveBeenCalledTimes(1);
  expect(location.href).toBe("/");
});
