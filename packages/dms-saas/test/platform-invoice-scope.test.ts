import { fromPartial } from "@total-typescript/shoehorn";
import assert from "node:assert/strict";
import type { RequestContext } from "@antelopejs/interface-api";
import { GetMetadata, ImplementInterface } from "@antelopejs/interface-core";
import { GetDataControllerMeta } from "@antelopejs/interface-data-api";
import {
  Parameters,
  Query,
  Validation,
} from "@antelopejs/interface-data-api/components";
import {
  CROSS_INSTANCE,
  Schema,
  ValueProxy,
  IsValueProxy,
} from "@antelopejs/interface-database";
import * as tenantAccess from "@antelopejs/interface-dms/tenant-access";
import { TableViewMeta, TableViewRoutes } from "@antelopejs/interface-dms/base";
import {
  type RealtimePresenceContext,
  internal as tableView,
} from "@antelopejs/interface-dms/base/table-view";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import * as permissions from "@antelopejs/interface-dms/permissions";
import * as permissionsResolver from "@antelopejs/interface-dms/permissions-resolver";
import type { Invoice } from "../src/db";
import { invoicesDataAPI } from "../src/data-api/platformOwner/invoices";
import { implementWithDms } from "./helpers/dms";
import { withLocalVariables } from "./helpers/query-stages";
import { useMongoDatabase } from "./helpers/mongo";

useMongoDatabase();

/**
 * The user page's billing table lists credit notes too: only the invoices
 * table is scoped to invoices.
 */
const CONTROLLERS = [invoicesDataAPI];
const LIST_ROUTES = ["list", "select", "count"];
const OWNER = { _id: "owner", name: "Owner", owner: true };
const PRESENCE_ACQUIRE = "1";
const invoiceTable = new Schema("invoice-scope-test", {
  invoices: { fields: {}, indexes: { documentType: {} } },
})
  .instance(CROSS_INSTANCE)
  .table("invoices");
const presence = vi.fn(async (_context: RealtimePresenceContext) => {});
let current: Partial<Invoice> | undefined;
let isAllowed = true;

type ExtractedFilter = ReturnType<typeof Parameters.ExtractFilters>[string];

function isSingleFilter(
  filter: ExtractedFilter | undefined,
): filter is Exclude<ExtractedFilter, unknown[][]> {
  return filter !== undefined && !Array.isArray(filter[0]);
}

function request(query = ""): RequestContext {
  return fromPartial<RequestContext>({
    url: new URL(`https://example.test/invoices?${query}`),
    rawRequest: {},
  });
}

function prepareRead(): void {
  vi.spyOn(Query, "GetModel").mockReturnValue(
    fromPartial<ReturnType<typeof Query.GetModel>>({
      table: {},
      database: {},
      constructor: { fromDatabase: (row: typeof current) => row },
    }),
  );
  vi.spyOn(Query, "Get").mockImplementation(() =>
    fromPartial<ReturnType<typeof Query.Get>>({
      run: async () => current,
    }),
  );
  vi.spyOn(Query, "Joined").mockImplementation((_db, _meta, query) => query);
  vi.spyOn(Query, "Computed").mockImplementation((_db, _meta, query) => query);
  vi.spyOn(Query, "Foreign").mockImplementation((_db, _meta, query) => query);
  vi.spyOn(Validation, "Unlock").mockImplementation(() => {});
  vi.spyOn(Query, "ReadProperties").mockResolvedValue({ _id: "invoice" });
}

beforeAll(() => {
  implementWithDms(permissions, "implementations/dms/permissions.js");
  implementWithDms(
    permissionsResolver,
    "implementations/dms/permissions-resolver.js",
  );
  ImplementInterface(tenantAccess, {
    internal: {
      RegisterTenantAccessGate: { register() {}, unregister() {} },
    },
    EvaluateTenantAccess: async () =>
      isAllowed ? [] : [{ gateId: "test", code: "test.denied" }],
    CheckTenantAccess: async () =>
      isAllowed ? { allowed: true } : { allowed: false, code: "test.denied" },
  });
  ImplementInterface(
    { internal: tableView },
    {
      internal: {
        AcquirePresence: presence,
        PublishMutation: async () => {},
      },
    },
  );
});

beforeEach(() => {
  current = { _id: "invoice", documentType: "invoice" };
  isAllowed = true;
  presence.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each(CONTROLLERS)("%s invoice scope", (Controller) => {
  const controller = new Controller();
  const meta = GetDataControllerMeta(controller);

  it.each(LIST_ROUTES)("merges mandatory and user filters on %s", (route) => {
    const entry = meta.endpoints[route];
    const ctx = Object.assign(
      request(
        "filter_documentType=is:credit_note&filter__instance=is:workspace&filter_status=is:paid&limit=7",
      ),
      { dataAPIEntry: entry },
    );
    const params = Parameters.ExtractGeneric<Parameters.ListParameters>(
      ctx,
      meta,
      {
        filters: Parameters.ExtractFilters,
        limit: Parameters.FromSearch.int,
      },
    );

    expect(params.filters).toEqual({
      documentType: ["invoice", "eq"],
      _instance: ["workspace", "is"],
      status: ["paid", "is"],
    });
    expect(params.limit).toBe(7);
    assert(params.filters);
    params.filters.documentType[0] = "changed";
    const next = Parameters.ExtractFilters(
      Object.assign(request(), { dataAPIEntry: entry }),
      meta,
    );
    expect(next).toEqual({ documentType: ["invoice", "eq"] });
  });

  it.each([
    { route: "list", native: TableViewRoutes.List },
    { route: "select", native: TableViewRoutes.Select.callback },
    { route: "count", native: TableViewRoutes.Count },
  ])("hands $route to its native DMS callback", async ({ route, native }) => {
    const answer = {};
    const run = vi.spyOn(native, "func").mockResolvedValue(answer);
    const { callback } = meta.endpoints[route];
    const context = request("filter_status=is:paid");
    const params = { limit: 7 };

    expect({ ...callback, func: native.func }).toEqual(native);
    expect(await callback.func.call(controller, context, params)).toBe(answer);
    expect(run).toHaveBeenCalledExactlyOnceWith(context, params);
  });

  it("keeps the native DMS get and the select projection", () => {
    expect(meta.endpoints.get.callback).toBe(TableViewRoutes.Get);
    expect(meta.endpoints.select.options?.pluckMode).toBe("select");
    expect(
      GetMetadata(Controller, TableViewMeta).controllerGuards?.get,
    ).toBeTypeOf("function");
  });

  it("builds an indexed invoice query with a matching total", () => {
    const ctx = Object.assign(request("filter_status=is:paid"), {
      dataAPIEntry: meta.endpoints.list,
    });
    const filters = Parameters.ExtractFilters(ctx, meta);
    const [results, total] = Query.List(
      controller,
      meta,
      invoiceTable,
      ctx,
      undefined,
      filters,
    );

    expect(results.build()).toMatchObject([
      { stage: "schema" },
      { stage: "instance" },
      { stage: "table" },
      {
        stage: "getAll",
        options: { index: "documentType" },
        args: ["invoice"],
      },
      { stage: "filter" },
    ]);
    expect(withLocalVariables(total.build().slice(0, -1))).toEqual(
      withLocalVariables(results.build()),
    );
  });

  it("uses a native equality predicate for the mandatory filter", () => {
    const ctx = Object.assign(request(), {
      dataAPIEntry: meta.endpoints.list,
    });
    const filter = Parameters.ExtractFilters(ctx, meta).documentType;
    assert(isSingleFilter(filter));
    const row = ValueProxy.constant({ documentType: "invoice" });
    const predicate = meta.filters.documentType(
      Object.assign(ctx, { this: controller }),
      row.key("documentType"),
      "documentType",
      ...filter,
      row,
    );
    assert(IsValueProxy(predicate));
    expect(predicate.build().at(-1)).toMatchObject({
      stage: "eq",
      args: ["invoice"],
    });
  });
});

describe.each(CONTROLLERS)("%s invoice scope on reads", (Controller) => {
  const controller = new Controller();
  const meta = GetDataControllerMeta(controller);

  function expectGet() {
    const route = meta.endpoints.get.callback;
    const ctx = request();
    const args = [
      ctx,
      { id: "invoice" },
      OWNER,
      ctx,
      "session",
      PRESENCE_ACQUIRE,
      OWNER,
    ] as const;
    assert.equal(args.length, route.args.length);
    const outcome: unknown = route.func.call(controller, ...args);
    return expect(outcome);
  }

  it.each<Invoice["documentType"] | undefined>(["credit_note", undefined])(
    "rejects document type %s before projection and presence acquisition",
    async (documentType) => {
      current = { _id: "invoice", documentType };
      prepareRead();

      await expectGet().rejects.toMatchObject({
        status: 404,
        body: "saas.errors.invoice.not_found",
      });
      expect(Query.Get).toHaveBeenCalledTimes(1);
      expect(Query.ReadProperties).not.toHaveBeenCalled();
      expect(presence).not.toHaveBeenCalled();
    },
  );

  it("allows invoice rows", async () => {
    current = { _id: "invoice", documentType: "invoice" };
    prepareRead();

    await expectGet().resolves.toEqual({ _id: "invoice" });
    expect(Query.Get).toHaveBeenCalledTimes(1);
    expect(presence).toHaveBeenCalledTimes(1);
  });

  it("preserves missing-row 404s", async () => {
    current = undefined;
    prepareRead();
    await expectGet().rejects.toMatchObject({ status: 404 });
    expect(Query.ReadProperties).not.toHaveBeenCalled();
    expect(presence).not.toHaveBeenCalled();
  });

  it("checks authorization before loading a document", async () => {
    isAllowed = false;
    prepareRead();
    await expectGet().rejects.toMatchObject({ status: 403 });
    expect(Query.Get).not.toHaveBeenCalled();
    expect(presence).not.toHaveBeenCalled();
  });
});
