import { afterEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import type { SuspensionImpact } from "../frontend-vue/app/build/workspace-detail/types";
import { useWorkspaceActions } from "../frontend-vue/app/build/workspace-detail/useWorkspaceActions";
import english from "../frontend-vue/i18n/locales/saas-operator-workspaces-en-GB.json";
import french from "../frontend-vue/i18n/locales/saas-operator-workspaces-fr-FR.json";

const OPERATOR = "operator@ops.test";
const SINCE = "2026-03-09T09:00:00.000Z";
const CATALOGS = { en: english, fr: french };

type Locale = keyof typeof CATALOGS;

/** The text the Reactivate dialog opens with. */
async function dialogText(
  locale: Locale,
  suspension: Pick<SuspensionImpact, "suspendedSince" | "suspendedBy">,
): Promise<string | undefined> {
  const messages = CATALOGS[locale].saas.workspace_detail.reactivate;
  const texts = new Map<string, string>(
    Object.entries(messages).map(([key, text]) => [
      `saas.workspace_detail.reactivate.${key}`,
      text,
    ]),
  );
  const t = (key: string, values: Record<string, string> = {}): string => {
    const fills = new Map(Object.entries(values));
    return (texts.get(key) ?? key).replace(
      /\{(\w+)\}/g,
      (_, name: string) => fills.get(name) ?? "",
    );
  };
  const confirm =
    vi.fn<(dialog: { description: string }) => Promise<boolean>>();
  confirm.mockResolvedValue(false);
  const impact: SuspensionImpact = {
    workspaceName: "Acme",
    status: "suspended",
    members: 1,
    stripeSubscriptionId: null,
    nextInvoice: null,
    owner: null,
    ...suspension,
  };
  const unused = () => ({});
  vi.stubGlobal("useI18n", () => ({ t, locale: ref(locale) }));
  vi.stubGlobal("formatDate", (value: string) => value.slice(0, 10));
  vi.stubGlobal("useConfirm", () => ({ confirm }));
  vi.stubGlobal("useOnDemandRead", () => ({ read: async () => impact }));
  for (const name of [
    "useAuthFetch",
    "useConfirmFrom",
    "useToast",
    "useApiErrorPresenter",
  ])
    vi.stubGlobal(name, unused);

  await useWorkspaceActions("tenant").reactivate();
  return confirm.mock.lastCall?.[0].description;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the Reactivate dialog", () => {
  it.each<[Locale, string | null, string | null, string]>([
    ["en", SINCE, OPERATOR, `Suspended since 2026-03-09 by ${OPERATOR}.`],
    ["fr", SINCE, OPERATOR, `Suspendu depuis le 2026-03-09 par ${OPERATOR}.`],
    ["en", null, OPERATOR, `Suspended by ${OPERATOR}.`],
    ["fr", null, OPERATOR, `Suspendu par ${OPERATOR}.`],
    [
      "en",
      SINCE,
      null,
      "Suspended since 2026-03-09 by the unpaid-invoice rule.",
    ],
    ["en", null, null, "Access is restored right away."],
  ])(
    "in %s, since %s by %s, says: %s",
    async (locale, suspendedSince, suspendedBy, text) => {
      expect(await dialogText(locale, { suspendedSince, suspendedBy })).toBe(
        text,
      );
    },
  );
});
