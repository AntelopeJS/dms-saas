import { randomUUID } from "node:crypto";
import { fromPartial } from "@total-typescript/shoehorn";
import type { RequestContext } from "@antelopejs/interface-api";
import { GetDataControllerMeta } from "@antelopejs/interface-data-api";
import { Parameters, Query } from "@antelopejs/interface-data-api/components";
import { CROSS_INSTANCE, Schema } from "@antelopejs/interface-database";
import {
  GetModel,
  RegisterSchema,
} from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import * as tableView from "@antelopejs/interface-dms/base/table-view";
import { DEFAULT_TENANT_ID } from "@antelopejs/interface-dms/constants";
import { TenantMemberModel } from "@antelopejs/interface-dms/db";
import * as permissions from "@antelopejs/interface-dms/permissions";
import * as permissionsResolver from "@antelopejs/interface-dms/permissions-resolver";
import { GetClient } from "@antelopejs/interface-mongodb";
import { assert, beforeAll, describe, expect, it } from "vitest";
import { adminUserInvoicesDataAPI } from "../src/data-api/platformOwner/admin-user-invoices";
import { InvoiceModel } from "../src/db";
import { isNumber } from "../src/utils/primitive-guards";
import {
  addTenantMember,
  createUser,
  implementWithDms,
  tenantRequest,
  useDmsAuth,
} from "./helpers/dms";
import { withLocalVariables } from "./helpers/query-stages";
import { useMongoDatabase, workerDatabase } from "./helpers/mongo";
import { isRecord } from "./helpers/records";
import { callRoute } from "./helpers/routes";
import { insertTenant } from "./helpers/workspaces";

const ROUTE = "/api/saas/admin/tables/user-invoices";
const NEWEST_FIRST = "&sortKey=issuedAt&sortDirection=desc";
const MANY = 120;
const OWNER = "user-owner";
const CO_OWNER = "user-co-owner";
const MEMBER = "user-member";
const OWNED = `filter_userId=is:${OWNER}`;

useMongoDatabase();
useDmsAuth();

const controller = new adminUserInvoicesDataAPI();
const meta = GetDataControllerMeta(controller);
const schemaName = TenantMemberModel.schemaName;
assert(schemaName !== undefined);
await RegisterSchema(schemaName);
const schema = Schema.get(schemaName);
assert(schema !== undefined);
const database = schema.instance(CROSS_INSTANCE);

function request(query: string): RequestContext {
  return fromPartial<RequestContext>({
    url: new URL(`https://example.test/invoices?${query}`),
  });
}

describe("admin user invoice filters", () => {
  it("extracts the virtual user filter alongside ordinary filters", () => {
    const filters = Parameters.ExtractFilters(
      request(
        "filter_userId=is:user&filter__instance=is:workspace&filter_status=is:paid",
      ),
      meta,
    );

    expect(filters).toEqual({
      userId: ["user", "is"],
      _instance: ["workspace", "is"],
      status: ["paid", "is"],
    });
    expect(meta.fields.userId.indexable).toBe(false);
    expect(meta.pluck.select.has("userId")).toBe(false);
    expect(meta.endpoints.select.options?.pluckMode).toBe("select");
  });

  it("applies the same filters to the result query and its total", () => {
    const ctx = request(
      "filter_userId=is:user&filter__instance=is:workspace&filter_status=is:paid",
    );
    const filters = Parameters.ExtractFilters(ctx, meta);
    const [results, total] = Query.List(
      controller,
      meta,
      database.table("invoices"),
      ctx,
      undefined,
      filters,
    );

    expect(
      results.build().filter((stage) => stage.stage === "filter"),
    ).toHaveLength(3);
    expect(withLocalVariables(total.build().slice(0, -1))).toEqual(
      withLocalVariables(results.build()),
    );
    expect(total.build().at(-1)?.stage).toBe("count");
  });

  it("lists invoices and credit notes alike", () => {
    const ctx = Object.assign(
      request("filter_userId=is:user&filter_documentType=is:credit_note"),
      {
        dataAPIEntry: meta.endpoints.list,
      },
    );
    const params = Parameters.ExtractGeneric<Parameters.ListParameters>(
      ctx,
      meta,
      {
        filters: Parameters.ExtractFilters,
      },
    );

    expect(params.filters).toEqual({ userId: ["user", "is"] });
  });
});

interface DocumentSeed {
  number: string;
  /** The day of the year it was issued on. */
  day: number;
  status?: "paid" | "open";
  documentType?: "invoice" | "credit_note";
}

async function insertDocuments(
  tenantId: string,
  documents: DocumentSeed[],
): Promise<void> {
  await GetModel(InvoiceModel, tenantId)
    .table.insert(
      documents.map(({ number, day, status, documentType }) => ({
        _id: randomUUID(),
        documentType: documentType ?? "invoice",
        stripeInvoiceId: `in_${number}`,
        stripeCreditNoteId: null,
        number,
        status: status ?? "paid",
        currency: "eur",
        amount: 1_000,
        total: 1_000,
        issuedAt: new Date(Date.UTC(2026, 0, day)),
        createdAt: new Date(Date.UTC(2026, 0, day)),
      })),
    )
    .run();
}

function numbered(prefix: string, count: number): DocumentSeed[] {
  return Array.from({ length: count }, (_, index) => ({
    number: `${prefix}-${index}`,
    day: index,
  }));
}

let platformOwner: User;

interface Answer {
  /** The document numbers listed, in order; none for a count. */
  numbers: string[];
  total: number;
}

/** What the route answers the platform owner's browser. */
async function serve(
  endpoint: "list" | "select" | "count",
  query: string,
): Promise<Answer> {
  const location = `${ROUTE}/${endpoint}`;
  const answer: unknown = await callRoute(
    "GET",
    location,
    Object.assign(await tenantRequest(platformOwner, DEFAULT_TENANT_ID), {
      url: new URL(`https://example.test${location}?${query}`),
      dataAPIEntry: meta.endpoints[endpoint],
    }),
  );
  assert(isRecord(answer));
  const { results = [], total } = answer;
  assert(Array.isArray(results) && isNumber(total));
  const rows: unknown[] = results;
  const numbers = rows.map((row) => String(isRecord(row) ? row.number : row));
  return { numbers, total };
}

/** How many invoice rows and index keys MongoDB read while `work` ran. */
async function invoiceReads(work: () => Promise<void>): Promise<number> {
  const db = (await GetClient()).db(workerDatabase());
  await db.command({ profile: 2 });
  await work().finally(async () => db.command({ profile: 0 }));
  const profile = db.collection("system.profile");
  const operations = await profile
    .find({ ns: /invoices$/, "command.aggregate": { $exists: true } })
    .toArray();
  await profile.drop();
  expect(operations).not.toHaveLength(0);
  return operations.reduce(
    (sum, { docsExamined, keysExamined }) =>
      sum + Number(docsExamined) + Number(keysExamined),
    0,
  );
}

beforeAll(async () => {
  implementWithDms(permissions, "implementations/dms/permissions.js");
  implementWithDms(
    permissionsResolver,
    "implementations/dms/permissions-resolver.js",
  );
  implementWithDms(tableView, "implementations/dms-base/table-view.js");
  platformOwner = await createUser({ owner: true });
  const owner = await createUser({ _id: OWNER });
  const coOwner = await createUser({ _id: CO_OWNER });
  const member = await createUser({ _id: MEMBER });
  await Promise.all(["zebra", "acme", "joined"].map(insertTenant));
  await addTenantMember("zebra", owner, true);
  await addTenantMember("acme", owner, true);
  await addTenantMember("joined", owner);
  await addTenantMember("acme", coOwner, true);
  await addTenantMember("joined", coOwner, true);
  await addTenantMember("zebra", member);
  await insertDocuments("zebra", [{ number: "Z-1", day: 1 }]);
  await insertDocuments("joined", [{ number: "J-1", day: 9 }]);
  await insertDocuments("acme", [
    { number: "A-1", day: 4, status: "open" },
    { number: "A-2", day: 2, documentType: "credit_note" },
  ]);
  await insertDocuments("zebra", [{ number: "Z-2", day: 3 }]);
});

describe("the invoices of the workspaces a user owns", () => {
  it("holds both owned workspaces and their credit notes, not the one only joined", async () => {
    const expected = { numbers: ["A-1", "Z-2", "A-2", "Z-1"], total: 4 };

    expect(await serve("list", OWNED + NEWEST_FIRST)).toEqual(expected);
    expect(await serve("select", OWNED + NEWEST_FIRST)).toEqual(expected);
    expect((await serve("count", OWNED)).total).toBe(4);
  });

  it("is empty for a user who owns none, instead of everyone's", async () => {
    const query = `filter_userId=is:${MEMBER}`;
    const none = { numbers: [], total: 0 };

    expect(await serve("list", query)).toEqual(none);
    expect(await serve("list", query + NEWEST_FIRST)).toEqual(none);
    expect(await serve("count", query)).toEqual(none);
  });

  it.each([
    ["filter__instance=is:acme", ["A-1", "A-2"]],
    ["filter__instance=is:joined", []],
    ["filter_status=is:paid", ["Z-2", "A-2", "Z-1"]],
    ["filter_workspaceName=is:zebra", ["Z-2", "Z-1"]],
    ["search=zebra", ["Z-2", "Z-1"]],
  ])("counts the rows it lists with %s", async (narrowing, numbers) => {
    const query = `${OWNED}&${narrowing}`;
    const total = numbers.length;

    expect(await serve("list", query + NEWEST_FIRST)).toEqual({
      numbers,
      total,
    });
    expect((await serve("count", query)).total).toBe(total);
  });

  it("pages in stored order without a sort, not workspace by workspace", async () => {
    expect((await serve("list", OWNED)).numbers).toEqual([
      "Z-1",
      "A-1",
      "A-2",
      "Z-2",
    ]);
    expect(await serve("list", `${OWNED}&offset=1&limit=2`)).toEqual({
      numbers: ["A-1", "A-2"],
      total: 4,
    });
  });

  it("keeps the workspaces every named user owns, not those of any", async () => {
    const query = `${OWNED}&filter_userId=is:${CO_OWNER}${NEWEST_FIRST}`;

    expect((await serve("list", query)).numbers).toEqual(["A-1", "A-2"]);
  });

  it("reads the signed-in user's id for its filter token", async () => {
    await addTenantMember("platform", platformOwner, true);
    await insertDocuments("platform", [{ number: "P-1", day: 1 }]);
    const query = `filter_userId=is:${encodeURIComponent("{{user.id}}")}`;

    expect((await serve("list", query)).numbers).toEqual(["P-1"]);
  });
});

describe("the user filter of the invoices", () => {
  it("leaves every workspace listed when a request has none", async () => {
    const query = `filter_number=is:J-1${NEWEST_FIRST}`;

    expect((await serve("list", query)).numbers).toEqual(["J-1"]);
  });

  it("matches nothing when the owned workspaces were not resolved", async () => {
    const [results] = Query.List(
      controller,
      meta,
      GetModel(InvoiceModel, CROSS_INSTANCE).table,
      request(""),
      undefined,
      { userId: [OWNER, "is"] },
    );

    expect(await results.run()).toEqual([]);
  });

  it("serves a user who owns more workspaces than a query can nest", async () => {
    const collector = await createUser();
    await Promise.all(
      Array.from({ length: MANY }, async (_, index) => {
        await addTenantMember(`many-${index}`, collector, true);
        await insertDocuments(`many-${index}`, numbered(`M-${index}`, 1));
      }),
    );
    const query = `filter_userId=is:${collector._id}${NEWEST_FIRST}`;

    expect((await serve("list", query)).total).toBe(MANY);
  });

  it("does not read more as other workspaces are billed", async () => {
    await insertDocuments("elsewhere", numbered("E", MANY));

    const reads = await invoiceReads(async () => {
      await serve("list", OWNED + NEWEST_FIRST);
      await serve("count", OWNED);
    });

    expect(reads).toBeLessThan(MANY);
  });
});
