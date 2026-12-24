import { fromPartial } from "@total-typescript/shoehorn";
import type { RequestContext } from "@antelopejs/interface-api";
import { GetDataControllerMeta } from "@antelopejs/interface-data-api";
import { Parameters, Query } from "@antelopejs/interface-data-api/components";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { beforeAll, describe, expect, it } from "vitest";
import { invoicesDataAPI } from "../src/data-api/platformOwner/invoices";
import { InvoiceModel } from "../src/db";
import { useMongoDatabase } from "./helpers/mongo";

useMongoDatabase();

/** `acme-eu` starts with `acme`: a looser comparison than `is` would leak it. */
const INVOICES = { acme: ["a1", "a2"], "acme-eu": ["e1"], globex: ["g1"] };

beforeAll(async () => {
  for (const [tenantId, ids] of Object.entries(INVOICES))
    for (const _id of ids)
      await GetModel(InvoiceModel, tenantId).insert({
        _id,
        documentType: "invoice",
        status: "paid",
      });
});

/** Reads every workspace's invoices, as the route does, under one tenant's filter. */
async function readInvoices(tenantId: string) {
  const controller = new invoicesDataAPI();
  controller.model = GetModel(InvoiceModel, CROSS_INSTANCE);
  const meta = GetDataControllerMeta(controller);
  const context = fromPartial<RequestContext>({
    url: new URL(
      `https://example.test/invoices?filter__instance=is:${tenantId}`,
    ),
  });
  const [rows, total] = Query.List(
    controller,
    meta,
    Query.GetModel(controller, meta).table,
    context,
    undefined,
    Parameters.ExtractFilters(context, meta),
  );
  const found = await rows.run();
  const ids = new Set(found.map((row) => row["_id"]));
  return { ids, total: await total.run() };
}

describe("a hidden string filter on the tenant of a read", () => {
  it.each(Object.entries(INVOICES))(
    "returns the rows of %s and no other tenant's",
    async (tenantId, ids) => {
      expect(await readInvoices(tenantId)).toEqual({
        ids: new Set(ids),
        total: ids.length,
      });
    },
  );
});
