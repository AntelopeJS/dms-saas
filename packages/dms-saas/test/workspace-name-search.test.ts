import type { RequestContext } from "@antelopejs/interface-api";
import { ImplementInterface } from "@antelopejs/interface-core";
import {
  type DataControllerInstance,
  GetDataControllerMeta,
} from "@antelopejs/interface-data-api";
import { Parameters as DataParameters } from "@antelopejs/interface-data-api/components";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import * as tableView from "@antelopejs/interface-dms/base/table-view";
import { TenantModel } from "@antelopejs/interface-dms/db";
import * as permissions from "@antelopejs/interface-dms/permissions";
import * as permissionsResolver from "@antelopejs/interface-dms/permissions-resolver";
import * as tenantAccess from "@antelopejs/interface-dms/tenant-access";
import { GetClient } from "@antelopejs/interface-mongodb";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeAll, describe, expect, it } from "vitest";
import { creditNotesDataAPI } from "../src/data-api/platformOwner/credit-notes";
import { invoicesDataAPI } from "../src/data-api/platformOwner/invoices";
import { workspacesDataAPI } from "../src/data-api/platformOwner/workspaces";
import {
  CreditNoteModel,
  InvoiceModel,
  TenantBillingStateModel,
} from "../src/db";
import { defined } from "./helpers/defined";
import { implementWithDms } from "./helpers/dms";
import { useMongoDatabase, workerDatabase } from "./helpers/mongo";
import { isRecord } from "./helpers/records";

useMongoDatabase();

const OWNER = { _id: "owner", name: "Owner", owner: true };
const PROFILE_ALL = 2;
const PROFILE_OFF = 0;
/** One workspace more than a search compares each row with. */
const CROWD = 5001;

/** The workspaces by id; the documents of `gone` belong to no stored one. */
const WORKSPACES = {
  cafe: "Café Élan",
  symbols: "A.B (C)* 100%",
  holdings: "DOC-2 Holdings",
  x: "x",
};

/** Each document by id, oldest first: the workspace it bills, its number and status. */
const DOCUMENTS = [
  { _id: "d1", workspace: "cafe", number: "DOC-1", status: "void" },
  { _id: "d2", workspace: "symbols", number: "DOC-2" },
  { _id: "d3", workspace: "holdings", number: "é-3", status: "void" },
  { _id: "d4", workspace: "gone", number: "DOC-4", status: "void" },
  { _id: "d5", workspace: "holdings" },
  { _id: "d6", workspace: "x", number: "AxB", status: "void" },
] as const;
const NEWEST_FIRST = ["d6", "d5", "d4", "d3", "d2", "d1"];

const invoices = new invoicesDataAPI();
const creditNotes = new creditNotesDataAPI();
const workspaces = new workspacesDataAPI();

const TABLES = [
  {
    name: "invoices",
    collection: "dms-tenant__invoices",
    controller: invoices,
  },
  {
    name: "credit notes",
    collection: "dms-tenant__credit_notes",
    controller: creditNotes,
  },
];

function endpointOf(controller: DataControllerInstance, route: string) {
  const { endpoints } = GetDataControllerMeta(controller);
  return defined(new Map(Object.entries(endpoints)).get(route), route);
}

function requestTo(
  controller: DataControllerInstance,
  route: string,
  query: Record<string, string>,
) {
  const url = new URL("https://example.test/table");
  url.search = new URLSearchParams(query).toString();
  return Object.assign(fromPartial<RequestContext>({ url }), {
    dataAPIEntry: endpointOf(controller, route),
  });
}

/** What a route found: the ids it listed, none for a count, and the total. */
interface Found {
  ids: string[];
  total: number;
}

async function found(
  controller: DataControllerInstance,
  route: string,
  query: Record<string, string>,
  paging: DataParameters.ListParameters = {},
): Promise<Found> {
  const { callback, options } = endpointOf(controller, route);
  const context = requestTo(controller, route, query);
  const answer: unknown = await callback.func.call(
    controller,
    context,
    {
      sortKey: "issuedAt",
      sortDirection: "desc",
      ...options,
      ...paging,
      filters: DataParameters.ExtractFilters(
        context,
        GetDataControllerMeta(controller),
      ),
    },
    OWNER,
  );
  if (!isRecord(answer)) throw new Error(`${route} answered no object`);
  const rows: unknown[] = Array.isArray(answer.results) ? answer.results : [];
  return {
    ids: rows.map((row) => String(isRecord(row) ? row._id : row)),
    total: Number(answer.total),
  };
}

/** The pipelines `read` runs on a collection, as the database received them. */
async function pipelinesOf(
  collection: string,
  read: () => Promise<Found>,
): Promise<string[][]> {
  const db = (await GetClient()).db(workerDatabase());
  await db.command({ profile: PROFILE_OFF });
  await db.dropCollection("system.profile");
  await db.command({ profile: PROFILE_ALL });
  try {
    await read();
  } finally {
    await db.command({ profile: PROFILE_OFF });
  }
  const operations = await db
    .collection<{ command: { pipeline?: object[] } }>("system.profile")
    .find({ ns: `${workerDatabase()}.${collection}`, op: "command" })
    .toArray();
  return operations.map(({ command }) =>
    (command.pipeline ?? []).flatMap((stage) => Object.keys(stage)),
  );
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
  invoices.model = GetModel(InvoiceModel, CROSS_INSTANCE);
  creditNotes.model = GetModel(CreditNoteModel, CROSS_INSTANCE);
  workspaces.model = GetModel(TenantBillingStateModel);
  for (const [_id, name] of Object.entries(WORKSPACES)) {
    await GetModel(TenantModel).insert({ _id, name });
  }
  for (const [day, { workspace, ...document }] of DOCUMENTS.entries()) {
    const issuedAt = new Date(Date.UTC(2026, 0, day + 1));
    await GetModel(InvoiceModel, workspace)
      .table.insert({ ...document, documentType: "invoice", issuedAt })
      .run();
    await GetModel(CreditNoteModel, workspace)
      .table.insert({ ...document, metadata: {}, issuedAt })
      .run();
  }
  await GetModel(InvoiceModel, "cafe")
    .table.insert({
      _id: "credit",
      documentType: "credit_note",
      number: "DOC-9",
      issuedAt: new Date(),
    })
    .run();
});

describe.each(TABLES)("a search of the $name table", (table) => {
  const { controller, collection } = table;

  it.each([
    { search: "OC-", ids: ["d4", "d3", "d5", "d2", "d1"], why: "part" },
    { search: "doc-2", ids: ["d5", "d3", "d2"], why: "a number and a name" },
    { search: "CAFé", ids: ["d1"], why: "case, with the same accent" },
    { search: "cafe", ids: [], why: "no accent folding" },
    { search: ".*", ids: [], why: "a pattern is text" },
    { search: "(c)*", ids: ["d2"], why: "regex characters" },
    { search: "Café É", ids: ["d1"], why: "a space" },
    { search: " Holdings", ids: ["d5", "d3"], why: "untrimmed" },
    { search: "DOC-4", ids: ["d4"], why: "a row whose workspace is gone" },
    { search: "gone", ids: [], why: "a missing workspace has no name" },
    { search: "x", ids: NEWEST_FIRST, why: "one character is ignored" },
    { search: "nothing", ids: [], why: "no match" },
  ])("finds $ids for '$search': $why", async ({ search, ids }) => {
    const newestFirst = NEWEST_FIRST.filter((id) => ids.includes(id));
    const expected = { ids: newestFirst, total: ids.length };

    expect(await found(controller, "list", { search })).toEqual(expected);
    expect(await found(controller, "select", { search })).toEqual(expected);
    expect(await found(controller, "count", { search })).toEqual({
      ids: [],
      total: ids.length,
    });
  });

  it("applies the filters, the sort and the page to the rows found", async () => {
    const query = { search: "doc", filter_status: "is:void" };

    expect(
      await found(controller, "list", query, {
        sortKey: "workspaceName",
        sortDirection: "desc",
        offset: 1,
        limit: 1,
      }),
    ).toEqual({ ids: ["d1"], total: 3 });
    expect(
      await found(controller, "list", {
        search: "doc",
        filter_workspaceName: "contains:holdings",
      }),
    ).toEqual({ ids: ["d5", "d3"], total: 2 });
  });

  it("searches each query of a batch count on its own", async () => {
    const { callback } = endpointOf(controller, "countBatch");

    const counts: unknown = await callback.func.call(
      controller,
      requestTo(controller, "countBatch", {}),
      [
        "all?",
        "short?search=x",
        "name?search=holdings",
        "void?search=doc-2&filter_status=is:void",
      ],
      OWNER,
    );

    expect(counts).toEqual({ all: 6, short: 6, name: 2, void: 1 });
  });

  it("reads the workspaces of the page, not of every row", async () => {
    const pipelines = await pipelinesOf(collection, () =>
      found(controller, "list", { search: "doc" }, { limit: 1 }),
    );

    const joining = pipelines.filter((stages) => stages.includes("$lookup"));
    expect(pipelines.length).toBeGreaterThan(joining.length);
    expect(joining).toHaveLength(1);
    expect(joining[0].indexOf("$limit")).toBeGreaterThan(-1);
    expect(joining[0].indexOf("$limit")).toBeLessThan(
      joining[0].indexOf("$lookup"),
    );
  });
});

describe("a search of the workspaces table", () => {
  beforeAll(async () => {
    const states = [
      { _id: "cafe", ownerName: "Ada", ownerEmail: "ada@one.test" },
      { _id: "holdings", ownerName: "Café Bob", ownerEmail: null },
      { _id: "gone", ownerName: null, ownerEmail: "cid@two.test" },
      { _id: "x", ownerName: "Dan", ownerEmail: null, deletedAt: new Date() },
    ];
    for (const state of states) {
      await GetModel(TenantBillingStateModel).insert({
        mrrMinor: 0,
        reportingMrr: 0,
        deletedAt: null,
        ...state,
        tenantId: state._id,
      });
    }
  });

  it.each([
    { search: "café", ids: ["cafe", "holdings"], why: "a name and an owner" },
    { search: "TWO.test", ids: ["gone"], why: "the email of a missing one" },
    { search: "dan", ids: [], why: "a deleted workspace" },
  ])("finds $ids for '$search': $why", async ({ search, ids }) => {
    const listed = await found(workspaces, "list", { search });

    expect(new Set(listed.ids)).toEqual(new Set(ids));
    expect(listed.total).toBe(ids.length);
    expect(await found(workspaces, "count", { search })).toEqual({
      ids: [],
      total: ids.length,
    });
  });

  it("counts without joining the workspaces", async () => {
    const pipelines = await pipelinesOf("dms-core__tenant_billing_state", () =>
      found(workspaces, "count", { search: "café" }),
    );

    expect(pipelines).toHaveLength(1);
    expect(pipelines[0]).not.toContain("$lookup");
  });
});

describe("a search naming more workspaces than it compares rows with", () => {
  it("still finds the invoices of the last workspace", async () => {
    const crowd = Array.from({ length: CROWD }, (_, index) => ({
      _id: `crowd-${index}`,
      name: `Crowd ${index}`,
    }));
    await GetModel(TenantModel).table.insert(crowd).run();
    await GetModel(InvoiceModel, `crowd-${CROWD - 1}`)
      .table.insert({
        _id: "last",
        documentType: "invoice",
        number: "LAST-1",
        issuedAt: new Date(),
      })
      .run();

    expect(await found(invoices, "list", { search: "crowd" })).toEqual({
      ids: ["last"],
      total: 1,
    });
  });
});
