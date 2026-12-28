import { localeMessage, readLocale } from "./helpers/locales";
import { describe, expect, it } from "vitest";
import { registerAutomationNodes } from "../src/automation";
import { armTrigger, implementAutomationCatalog } from "./helpers/automation";
import { captureLogs } from "./helpers/logging";

const catalog = implementAutomationCatalog();
const logs = captureLogs();

const LOCALE_PATHS = ["saas-en-GB.json", "saas-fr-FR.json"];
const LABEL_PREFIX = "$saas.automation.";

async function registeredNodes() {
  await registerAutomationNodes();
  return [
    ...catalog.triggers.values(),
    ...catalog.actions.values(),
    ...catalog.dataNodes.values(),
  ];
}

const nodes = await registeredNodes();
const labels = nodes.flatMap((node) => [node.name, node.description]);

describe("automation catalog labels", () => {
  it("registers every trigger, action and data node label as a locale key", () => {
    expect(nodes.length).toBeGreaterThan(0);
    expect(labels.filter((label) => !label.startsWith(LABEL_PREFIX))).toEqual(
      [],
    );
  });

  it.each(LOCALE_PATHS)("%s translates every catalog label", (path) => {
    const locale = readLocale(path);
    const untranslated = labels.filter(
      (label) => localeMessage(locale, label.slice(1)) === undefined,
    );

    expect(untranslated).toEqual([]);
  });

  it("warns once each time a procedure arms saas.tenant-deleted", async () => {
    await armTrigger(catalog, "saas.tenant-deleted");

    expect(logs.at("WARN")).toEqual([
      [
        "[dms-saas:automation] saas.tenant-deleted is deprecated; use dms.tenant-deleted",
      ],
    ]);
  });
});
