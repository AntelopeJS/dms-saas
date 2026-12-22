import { randomUUID } from "node:crypto";
import { ImplementInterface } from "@antelopejs/interface-core";
import { IsQuery, Schema } from "@antelopejs/interface-database";
import {
  IsQueryStage,
  type QueryStage,
} from "@antelopejs/interface-database/common";
import { GetModel } from "@antelopejs/interface-database-decorators";
import * as queries from "@antelopejs/interface-database/query";
import { TENANT_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";
import { describe, expect, it } from "vitest";
import {
  type BillingDocumentStatus,
  InvoiceModel,
  TenantBillingInfoModel,
  TenantSubscriptionModel,
} from "../src/db";
import {
  loadInvoiceSummary,
  loadWorkspaceRecords,
} from "../src/utils/workspace-records";
import { defined } from "./helpers/defined";
import { useMongoDatabase } from "./helpers/mongo";
import { mongoQueries } from "./helpers/query-gate";
import { isRecord } from "./helpers/records";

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
