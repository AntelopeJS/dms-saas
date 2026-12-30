import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import UpgradeDialog from "../frontend-vue/app/build/workspace-detail/UpgradeDialog.vue";

const Row = { template: `<div><slot id="field" /></div>` };
const send =
  vi.fn<
    (url: string, request: { body: { operationId: string } }) => Promise<void>
  >();

beforeEach(() => {
  send.mockReset().mockRejectedValue(new Error("refused"));
  const globals = {
    useI18n: () => ({ t: (key: string) => key, locale: ref("en-GB") }),
    useAuthFetch: () => ({ $authFetch: send }),
    useToast: () => ({}),
    useApiErrorPresenter: () => ({ resolveError: () => null }),
    useApiErrorMessage: () => () => "",
    formatDate: String,
    useOnDemandRead: (url: () => string) => ({
      read: async () =>
        url().endsWith("operator-options")
          ? { eligibleUpgradePlans: [{ id: "team" }, { id: "scale" }] }
          : { lines: [], current: {}, target: {} },
    }),
  };
  for (const [name, value] of Object.entries(globals))
    vi.stubGlobal(name, value);
});

afterEach(() => vi.unstubAllGlobals());

it("sends one operation per plan, the same when a plan is sent again", async () => {
  const dialog = mount(UpgradeDialog, {
    props: { tenantId: "acme" },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        FormRows: Row,
        FormFieldRow: Row,
        DmsInputSelect: {
          emits: ["update:modelValue"],
          template: `<input @input="$emit('update:modelValue', $event.target.value)" />`,
        },
        DmsKeyValueList: true,
        DmsEmptyState: true,
        USkeleton: true,
        UAlert: true,
        UButton: { template: `<button><slot /></button>` },
      },
    },
  });
  await flushPromises();
  const upgradeTo = async (plan: string) => {
    await dialog.get("input").setValue(plan);
    await flushPromises();
    await dialog.findAll("button").at(-1)?.trigger("click");
    await flushPromises();
    return send.mock.lastCall?.[1].body.operationId;
  };

  const team = await upgradeTo("team");
  const scale = await upgradeTo("scale");

  expect(send).toHaveBeenCalledTimes(2);
  expect(scale).not.toBe(team);
  expect(await upgradeTo("team")).toBe(team);
});
