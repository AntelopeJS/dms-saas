import type { RequestContext } from "@antelopejs/interface-api";
import { ImplementInterface } from "@antelopejs/interface-core";
import { GetDataControllerMeta } from "@antelopejs/interface-data-api";
import { Parameters } from "@antelopejs/interface-data-api/components";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { TableViewRoutes } from "@antelopejs/interface-dms/base";
import * as tableView from "@antelopejs/interface-dms/base/table-view";
import { TenantModel, tenantsTableName } from "@antelopejs/interface-dms/db";
import * as permissions from "@antelopejs/interface-dms/permissions";
import * as permissionsResolver from "@antelopejs/interface-dms/permissions-resolver";
import * as tenantAccess from "@antelopejs/interface-dms/tenant-access";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeAll, describe, expect, it } from "vitest";
import { workspacesDataAPI } from "../src/data-api/platformOwner/workspaces";
import { type BillingState, TenantBillingStateModel } from "../src/db";
import { SaasWorkspacesListController } from "../src/pages/platform/workspaces";
import { implementWithDms } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { useQueryGate } from "./helpers/query-gate";

useMongoDatabase();
const gate = useQueryGate();

const OWNER = { _id: "owner", name: "Owner", owner: true };
const DELETED_WORKSPACE = "initech";
const HTTP_NOT_FOUND = 404;

const controller = new workspacesDataAPI();
const meta = GetDataControllerMeta(controller);
const { endpoints } = meta;

function requestTo(dataAPIEntry: typeof endpoints.list) {
  return Object.assign(
    fromPartial<RequestContext>({
      url: new URL("https://example.test/api/saas/tables/workspaces"),
      rawRequest: {},
    }),
    { dataAPIEntry },
  );
}

function viewFilters(viewId: string) {
  const { options } = SaasWorkspacesListController.table.serializeSync();
  const view = options?.views?.items.find(({ id }) => id === viewId);
  return view?.filters ?? [];
}

async function storeWorkspace(
  tenantId: string,
  billingState: BillingState,
  mrrMinor: number,
  deletedAt: Date | null = null,
): Promise<void> {
  if (!deletedAt)
    await GetModel(TenantModel).insert({
      _id: tenantId,
      name: `${tenantId} name`,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  await GetModel(TenantBillingStateModel).insert({
    _id: tenantId,
    tenantId,
    billingState,
    mrrMinor,
    deletedAt,
  });
}

beforeAll(async () => {
  implementWithDms(permissions, "implementations/dms/permissions.js");
  implementWithDms(
    permissionsResolver,
    "implementations/dms/permissions-resolver.js",
  );
  implementWithDms(tableView, "implementations/dms-base/table-view.js");
  ImplementInterface(tenantAccess, {
    internal: {
      RegisterTenantAccessGate: { register() {}, unregister() {} },
    },
    EvaluateTenantAccess: async () => [],
    CheckTenantAccess: async () => ({ allowed: true }),
  });
  controller.model = GetModel(TenantBillingStateModel);
  await storeWorkspace("acme", "active", 4900);
  await storeWorkspace("globex", "active", 9800);
  await storeWorkspace("hooli", "free", 0);
  await storeWorkspace(DELETED_WORKSPACE, "active", 0, new Date());
});

describe("the workspaces table", () => {
  it("mounts the DMS batch count route", () => {
    expect(endpoints.countBatch?.callback.args).toBe(
      TableViewRoutes.CountBatch.callback.args,
    );
    expect(endpoints.countBatch?.endpoint).toBe("/count/batch");
    expect(endpoints.countBatch?.callback.method).toBe("get");
  });

  it("counts the live workspaces of each status without reading the tenants", async () => {
    const readsBefore = gate.reads(tenantsTableName);

    const counts = await endpoints.countBatch.callback.func.call(
      controller,
      requestTo(endpoints.countBatch),
      ["all?", "active?filter_billingState=is:active"],
      OWNER,
    );

    expect(counts).toEqual({ all: 3, active: 2 });
    expect(gate.reads(tenantsTableName) - readsBefore).toBe(0);
  });

  it("lists the live workspaces under their tenant's name, largest first", async () => {
    const ctx = requestTo(endpoints.list);

    const page = await endpoints.list.callback.func.call(
      controller,
      ctx,
      {
        filters: Parameters.ExtractFilters(ctx, meta),
        sortKey: "mrrMinor",
        sortDirection: "desc",
      },
      OWNER,
    );

    expect(page).toMatchObject({
      total: 3,
      results: [
        { _id: "globex", name: "globex name" },
        { _id: "acme", name: "acme name" },
        { _id: "hooli", name: "hooli name" },
      ],
    });
  });

  it("does not find a deleted workspace", async () => {
    await expect(
      endpoints.get.callback.func.call(
        controller,
        requestTo(endpoints.get),
        { id: DELETED_WORKSPACE },
        OWNER,
      ),
    ).rejects.toMatchObject({ status: HTTP_NOT_FOUND });
  });

  it("lists under MRR over 500 only what bills more than 500 in the reporting currency", async () => {
    const states = GetModel(TenantBillingStateModel);
    await storeWorkspace("euro-501", "active", 50_100);
    await states.update("euro-501", { currency: "EUR", reportingMrr: 501 });
    await storeWorkspace("euro-500", "active", 50_000);
    await states.update("euro-500", { currency: "EUR", reportingMrr: 500 });
    await storeWorkspace("forint-600", "active", 60_000);
    await states.update("forint-600", { currency: "HUF", reportingMrr: 0 });
    const ctx = requestTo(endpoints.list);
    for (const { accessorKey, mode, value } of viewFilters("mrr-over-500"))
      ctx.url.searchParams.set(`filter_${accessorKey}`, `${mode}:${value}`);

    const page = await endpoints.list.callback.func.call(
      controller,
      ctx,
      { filters: Parameters.ExtractFilters(ctx, meta) },
      OWNER,
    );

    expect(page).toMatchObject({ total: 1, results: [{ _id: "euro-501" }] });
  });
});
