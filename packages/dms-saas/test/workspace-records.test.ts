import { randomUUID } from "node:crypto";
import { ImplementInterface } from "@antelopejs/interface-core";
import { IsQuery, Schema } from "@antelopejs/interface-database";
import {
  IsQueryStage,
  type QueryStage,
} from "@antelopejs/interface-database/common";
import { GetModel } from "@antelopejs/interface-database-decorators";
import * as queries from "@antelopejs/interface-database/query";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { TENANT_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";
import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, it } from "vitest";
import {
  type BillingDocumentStatus,
  type Invoice,
  InvoiceModel,
  TenantBillingInfoModel,
  TenantSubscriptionModel,
} from "../src/db";
import { loadOpenInvoices } from "../src/routes/platformOwner/dashboard";
import { SaasWorkspaceDetailController } from "../src/routes/platformOwner/workspace-detail";
import {
  loadInvoiceSummary,
  loadWorkspaceRecords,
} from "../src/utils/workspace-records";
import { defined } from "./helpers/defined";
import { useMongoDatabase } from "./helpers/mongo";
import { mongoQueries } from "./helpers/query-gate";
import { isRecord } from "./helpers/records";
import { insertTenant } from "./helpers/workspaces";

useMongoDatabase();

const OLDER = new Date("2026-11-01T00:00:00Z");
const NEWER = new Date("2026-11-09T00:00:00Z");
const BEFORE_EPOCH = new Date("1969-01-01T00:00:00Z");

type DatedSeed = [id: string, updatedAt?: Date];

async function createWorkspace(seeds: readonly DatedSeed[]): Promise<string> {
  const tenantId = randomUUID();
  await defined(Schema.get(TENANT_SCHEMA_NAME)).createInstance(tenantId).run();
  for (const [id, updatedAt] of seeds) {
    const row = { _id: `${tenantId}/${id}`, updatedAt };
    await GetModel(TenantSubscriptionModel, tenantId).table.insert(row).run();
    await GetModel(TenantBillingInfoModel, tenantId).table.insert(row).run();
  }
  return tenantId;
}

async function insertInvoice(
  tenantId: string,
  status: BillingDocumentStatus,
  amount: number,
  issuedAt: Date,
): Promise<void> {
  await GetModel(InvoiceModel, tenantId)
    .table.insert({
      _id: randomUUID(),
      documentType: "invoice",
      status,
      amount,
      issuedAt,
    })
    .run();
}

const SQL_GROUP_STAGES = new Set([
  "map",
  "distinct",
  "count",
  "sum",
  "avg",
  "min",
  "max",
]);

function refuseAsSqlAdapters(stages: QueryStage[]): void {
  for (const stage of stages) {
    if (!IsQueryStage(stage, "group")) continue;
    const [[rows], result] = stage.args[0].args;
    const members: unknown[] = isRecord(result) ? Object.values(result) : [];
    for (const member of [result, ...members].filter(IsQuery)) {
      const [source, ...applied] = member.build();
      if (source?.args[0] !== rows) continue;
      for (const { stage: name } of applied) {
        if (!SQL_GROUP_STAGES.has(name))
          throw new Error(`'${name}' cannot appear in a group's sub-stream`);
      }
    }
  }
}

describe("the records of every workspace", () => {
  it("load where a group refuses to sort or filter its rows, as the SQL adapters do", async () => {
    const tenantId = await createWorkspace([["only", NEWER]]);
    await insertInvoice(tenantId, "paid", 500, OLDER);
    await insertInvoice(tenantId, "open", 70, NEWER);
    const unpaid = await createWorkspace([["only", OLDER]]);
    await insertInvoice(unpaid, "open", 30, OLDER);
    ImplementInterface(queries, {
      ...mongoQueries,
      RunQuery: async (stages) => {
        refuseAsSqlAdapters(stages);
        const result: unknown = await mongoQueries.RunQuery(stages);
        return result;
      },
    });

    const [records, alone] = await Promise.all([
      loadWorkspaceRecords(),
      loadInvoiceSummary(tenantId),
    ]).finally(() => ImplementInterface(queries, mongoQueries));

    expect(records.subscriptions.get(tenantId)?._id).toBe(`${tenantId}/only`);
    expect(records.billingInfos.get(tenantId)?._id).toBe(`${tenantId}/only`);
    expect(records.invoiceSummaries).toEqual(
      new Map([
        [tenantId, { paidAmount: 500, lastIssuedAt: NEWER }],
        [unpaid, { paidAmount: 0, lastIssuedAt: OLDER }],
      ]),
    );
    expect(alone).toEqual({ paidAmount: 500, lastIssuedAt: NEWER });
  });

  it.each<[string, DatedSeed[], string]>([
    [
      "the lowest id of the rows sharing the newest date",
      [
        ["b", NEWER],
        ["0", OLDER],
        ["a", NEWER],
        ["c", NEWER],
      ],
      "a",
    ],
    [
      "a dated row over the rows with no date, however old it is",
      [["0"], ["dated", BEFORE_EPOCH], ["1"]],
      "dated",
    ],
    ["the lowest id of rows with no date", [["b"], ["a"], ["c"]], "a"],
  ])("pick %s", async (_rule, seeds, picked) => {
    const tenantId = await createWorkspace(seeds);

    const records = await loadWorkspaceRecords();

    const expected = `${tenantId}/${picked}`;
    expect(records.subscriptions.get(tenantId)?._id).toBe(expected);
    expect(records.billingInfos.get(tenantId)?._id).toBe(expected);
  });
});

async function readAsOnSql<T>(read: () => Promise<T>): Promise<T> {
  ImplementInterface(queries, {
    ...mongoQueries,
    RunQuery: async (stages) => {
      refuseAsSqlAdapters(stages);
      const result: unknown = await mongoQueries.RunQuery(stages);
      return result;
    },
  });
  return read().finally(() => ImplementInterface(queries, mongoQueries));
}

type BilledSeed = Pick<Invoice, "amount" | "issuedAt"> &
  Partial<Pick<Invoice, "currency" | "total">>;

async function insertBilled(
  tenantId: string,
  status: BillingDocumentStatus,
  seeds: readonly BilledSeed[],
): Promise<void> {
  for (const seed of seeds) {
    await GetModel(InvoiceModel, tenantId)
      .table.insert({
        _id: randomUUID(),
        documentType: "invoice",
        status,
        ...seed,
      })
      .run();
  }
}

describe("the invoice totals of the platform owner's pages", () => {
  it("count and sum the open invoices of every workspace per currency", async () => {
    const before = await loadOpenInvoices("XTS");
    const issuedAt = OLDER;
    const first = await createWorkspace([]);
    await insertBilled(first, "open", [
      { currency: "xts", amount: 100, total: 1, issuedAt },
      { currency: "xaa", amount: 0, total: 1, issuedAt },
      { currency: "xbb", amount: 0, total: 1, issuedAt },
      { currency: "xbb", amount: 30, issuedAt },
      { amount: 7_000, total: 1, issuedAt },
    ]);
    const second = await createWorkspace([]);
    await insertBilled(second, "open", [
      { currency: "XTS", amount: 20, total: 1, issuedAt },
      { currency: "xcc", amount: 500, total: 1, issuedAt },
      { currency: "xcc", amount: -500, total: 1, issuedAt },
    ]);

    const open = await readAsOnSql(async () => loadOpenInvoices("XTS"));

    expect(open.count - before.count).toBe(8);
    expect(open.awaiting.amountMinor).toBe(120);
    expect(open.awaiting.otherCurrencies).toEqual([
      { currency: "XBB", amountMinor: 30 },
      { currency: "XCC", amountMinor: 0 },
    ]);
  });

  it("sum a workspace's paid invoices per currency, the amount standing for a total of 0 or none", async () => {
    const tenantId = await createWorkspace([]);
    const other = await createWorkspace([]);
    await insertTenant(tenantId);
    await insertBilled(other, "paid", [
      { currency: "eur", amount: 1, total: 9_000_000, issuedAt: OLDER },
    ]);
    await insertBilled(tenantId, "paid", [
      { currency: "eur", amount: 3, total: 1_000, issuedAt: OLDER },
      { currency: "eur", amount: 200, total: 0, issuedAt: NEWER },
      { currency: "eur", amount: 40, issuedAt: NEWER },
      { currency: "eur", amount: 0, total: 0, issuedAt: NEWER },
      { currency: "EUR", amount: 1, total: 50_000, issuedAt: NEWER },
      { currency: "usd", amount: 700, total: 700, issuedAt: NEWER },
    ]);

    const { items } = await readAsOnSql(async () =>
      new SaasWorkspaceDetailController().facts(
        fromPartial<User>({ _id: "operator" }),
        tenantId,
      ),
    );

    expect(items.find(({ id }) => id === "lifetime")).toMatchObject({
      value: {
        key: "saas.text.sum_list",
        params: {
          first: { currency: "EUR", value: 51_240 },
          rest: { currency: "USD", value: 700 },
        },
      },
      detail: {
        params: {
          count: { value: 6 },
          since: { value: OLDER.toISOString() },
        },
      },
    });
  });
});

describe("a workspace's own subscription and billing details", () => {
  it.each<[string, DatedSeed[], string]>([
    [
      "a dated row over the rows with no date",
      [["0"], ["dated", BEFORE_EPOCH], ["1"]],
      "dated",
    ],
    [
      "the newest of the dated rows",
      [
        ["new", NEWER],
        ["old", OLDER],
      ],
      "new",
    ],
    [
      "the lowest id of the rows sharing the newest date",
      [
        ["b", NEWER],
        ["0", OLDER],
        ["a", NEWER],
        ["c", NEWER],
      ],
      "a",
    ],
    ["the lowest id of rows with no date", [["b"], ["a"], ["c"]], "a"],
  ])("are %s", async (_rule, seeds, picked) => {
    const tenantId = await createWorkspace(seeds);

    const [subscription, billingInfo] = await Promise.all([
      GetModel(TenantSubscriptionModel, tenantId).findOne(),
      GetModel(TenantBillingInfoModel, tenantId).findOne(),
    ]);

    expect(subscription?._id).toBe(`${tenantId}/${picked}`);
    expect(billingInfo?._id).toBe(`${tenantId}/${picked}`);
  });
});
