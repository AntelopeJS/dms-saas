import type { RequestContext } from "@antelopejs/interface-api";
import { ImplementInterface } from "@antelopejs/interface-core";
import { GetDataControllerMeta } from "@antelopejs/interface-data-api";
import { Parameters } from "@antelopejs/interface-data-api/components";
import { GetModel } from "@antelopejs/interface-database-decorators";
import * as tableView from "@antelopejs/interface-dms/base/table-view";
import { TenantModel, tenantsTableName } from "@antelopejs/interface-dms/db";
import * as permissions from "@antelopejs/interface-dms/permissions";
import * as permissionsResolver from "@antelopejs/interface-dms/permissions-resolver";
import * as tenantAccess from "@antelopejs/interface-dms/tenant-access";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeAll, describe, expect, it } from "vitest";
import { workspacesDataAPI } from "../src/data-api/platformOwner/workspaces";
import { type BillingState, TenantBillingStateModel } from "../src/db";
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
});
