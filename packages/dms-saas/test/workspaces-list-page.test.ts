import { fromPartial } from "@total-typescript/shoehorn";
import { GetDataControllerMeta } from "@antelopejs/interface-data-api";
import type { ComponentFilterContext } from "@antelopejs/interface-dms/component";
import * as permissions from "@antelopejs/interface-dms/permissions";
import * as permissionsResolver from "@antelopejs/interface-dms/permissions-resolver";
import { beforeAll, describe, expect, it } from "vitest";
import { workspacesDataAPI } from "../src/data-api/platformOwner/workspaces";
import { SaasWorkspacesListController } from "../src/pages/platform/workspaces";
import { WORKSPACE_STATUS_ORDER } from "../src/utils/status-vocabulary";
import { implementWithDms } from "./helpers/dms";

beforeAll(() => {
  implementWithDms(permissions, "implementations/dms/permissions.js");
  implementWithDms(
    permissionsResolver,
    "implementations/dms/permissions-resolver.js",
  );
});

const DIRECTORY_COLUMNS = [
  "billingState",
  "planName",
  "mrrMinor",
  "ownerName",
  "ownerStatus",
  "ownerNeverJoined",
  "renewsAt",
  "renewalKind",
  "stateSince",
];

describe("workspace list", () => {
  const table = SaasWorkspacesListController.table.serializeSync();

  it("offers a tab per status, filtering on the stored billing state", () => {
    expect(table.options?.tabs?.map((tab) => tab.id)).toEqual([
      ...WORKSPACE_STATUS_ORDER,
    ]);
    expect(table.options?.tabs?.[0]?.filter).toMatchObject({
      accessorKey: "billingState",
      value: WORKSPACE_STATUS_ORDER[0],
    });
  });

  it("opens on the largest accounts first", () => {
    expect(table.options?.defaultSort).toEqual({
      field: "mrrMinor",
      desc: true,
    });
  });

  it("offers the predefined views, each filtering on stored directory fields", () => {
    const views = table.options?.views?.items ?? [];

    expect(views.map((view) => view.id)).toEqual([
      "complimentary-ending",
      "past-due-7-days",
      "trials-ending",
      "owner-never-joined",
      "mrr-over-500",
    ]);
    for (const view of views) {
      for (const filter of view.filters ?? []) {
        expect(DIRECTORY_COLUMNS).toContain(filter.accessorKey);
      }
    }
  });

  it("lays the views out as a strip of pills", () => {
    expect(table.options?.views?.layout).toBe("strip");
  });

  it("totals the listed MRR in the reporting currency", async () => {
    const filter = SaasWorkspacesListController.table.onFilterCallback;
    expect(
      await filter?.(
        new Set(),
        table.options,
        "table",
        fromPartial<ComponentFilterContext>({}),
      ),
    ).toHaveProperty("footer.summary", [
      expect.objectContaining({
        field: "reportingMrr",
        op: "sum",
        format: { style: "currency", currency: "EUR" },
      }),
    ]);
  });

  it("keeps the table's own grant checks next to the reporting currency footer", async () => {
    const served: unknown =
      await SaasWorkspacesListController.table.onFilterCallback?.(
        new Set(),
        table.options,
        "table",
        fromPartial<ComponentFilterContext>({}),
      );

    expect(served).toMatchObject({
      rowActions: { edit: false, delete: false, details: false },
      footer: {
        summary: [{ format: { style: "currency", currency: "EUR" } }],
      },
      formComponents: { new: undefined, edit: undefined, view: undefined },
    });
  });

  it("filters and sorts the directory fields on the row that stores them", () => {
    const meta = GetDataControllerMeta(new workspacesDataAPI());

    expect(
      DIRECTORY_COLUMNS.filter((column) => meta.fields[column]?.joined),
    ).toEqual([]);
    expect(Object.keys(meta.filters)).toEqual(
      expect.arrayContaining(DIRECTORY_COLUMNS),
    );
    expect(meta.fields.mrrMinor?.sortable).toMatchObject({ indexed: true });
    expect(meta.fields.renewsAt?.sortable).toMatchObject({ indexed: true });
  });
});
