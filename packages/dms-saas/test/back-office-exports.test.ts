import { GetDataControllerMeta } from "@antelopejs/interface-data-api";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import * as tableView from "@antelopejs/interface-dms/base/table-view";
import { TenantModel } from "@antelopejs/interface-dms/db";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import { expect, it } from "vitest";
import {
  type ExportRun,
  generateTableViewExport,
} from "../node_modules/@antelopejs/dms/dist/implementations/dms-base/table-view.js";
import { creditNotesDataAPI } from "../src/data-api/platformOwner/credit-notes";
import { invoicesDataAPI } from "../src/data-api/platformOwner/invoices";
import { CreditNoteModel, InvoiceModel } from "../src/db";
import { CREDIT_NOTE_METADATA } from "../src/operator-billing/credit-note-request";
import { implementWithDms } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";

useMongoDatabase();
implementWithDms(tableView, "implementations/dms-base/table-view.js");

/** The rows the DMS writes to the exported file of a table. */
async function exportedRows(controller: ExportRun["controller"]) {
  const rows: Parameters<ExportRun["writer"]["appendRow"]>[1][] = [];
  const { exportStart } = GetDataControllerMeta(controller).endpoints;
  await generateTableViewExport({
    controller,
    ctx: fromAny({
      url: new URL("https://example.test/export"),
      dataAPIEntry: exportStart,
    }),
    listParams: fromPartial({ pluckMode: "export", filters: {} }),
    writer: fromPartial({
      writeHeaders: () => undefined,
      appendRow: (
        _headers: string[],
        row: Parameters<ExportRun["writer"]["appendRow"]>[1],
      ) => {
        rows.push(row);
      },
      close: () => undefined,
    }),
    ids: undefined,
    user: fromPartial({ _id: "owner", owner: true, language: "en" }),
    reportProgress: async () => undefined,
  });
  return rows;
}

it("fills the columns of an export that are computed from the row", async () => {
  await GetModel(TenantModel).insert({ _id: "acme", name: "Acme" });
  await GetModel(InvoiceModel, "acme").insert({
    _id: "invoice",
    documentType: "invoice",
    number: "INV-1",
    status: "paid",
    total: 900,
    currency: "eur",
    issuedAt: new Date("2026-11-01"),
  });
  await GetModel(CreditNoteModel, "acme").insert({
    _id: "note",
    number: "CN-1",
    invoiceId: "invoice",
    amount: 100,
    currency: "eur",
    type: "refund",
    status: "issued",
    metadata: {
      [CREDIT_NOTE_METADATA.reason]: "goodwill",
      [CREDIT_NOTE_METADATA.internalMemo]: "Outage of 3 May",
      [CREDIT_NOTE_METADATA.issuedBy]: "user",
      [CREDIT_NOTE_METADATA.issuedByName]: "Ann",
    },
    issuedAt: new Date("2026-12-01"),
  });
  const creditNotes = new creditNotesDataAPI();
  creditNotes.model = GetModel(CreditNoteModel, CROSS_INSTANCE);
  const invoices = new invoicesDataAPI();
  invoices.model = GetModel(InvoiceModel, CROSS_INSTANCE);

  expect(await exportedRows(fromAny(creditNotes))).toEqual([
    expect.objectContaining({
      invoiceNumber: "INV-1",
      reasonCode: "goodwill",
      internalMemo: "Outage of 3 May",
      issuedBy: "Ann",
    }),
  ]);
  expect(await exportedRows(fromAny(invoices))).toEqual([
    expect.objectContaining({ number: "INV-1", credited: -100 }),
  ]);
});
