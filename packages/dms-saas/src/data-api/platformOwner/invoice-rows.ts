import { CROSS_INSTANCE, ValueProxy } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import {
  type CreditNote,
  CreditNoteModel,
  type Invoice,
  type InvoiceLine,
  InvoiceModel,
  PlanModel,
  TenantBillingStateModel,
} from "../../db";
import { sumIssuedCredits } from "../../operator-billing/credit-allowance";
import { isString } from "../../utils/primitive-guards";
import { getRowInstance } from "../../utils/row-instance";
import { batchRead } from "../../utils/shared-read";

interface InvoiceRowInstance {
  table: Invoice;
}

/** The row a data controller getter is computed for. */
export function invoiceRow(self: InvoiceRowInstance): Invoice {
  return self.table;
}

const readPlanName = batchRead(async (tenantIds) => {
  const [workspaces, plans] = await Promise.all([
    GetModel(TenantBillingStateModel).getBy("_id", ...tenantIds),
    GetModel(PlanModel).getAll(),
  ]);
  const planNames = new Map(plans.map((plan) => [plan._id, plan.name]));
  return new Map(
    workspaces.map(({ _id, planId, deletedAt }) => [
      _id,
      planId && !deletedAt ? planNames.get(planId) : undefined,
    ]),
  );
});

/**
 * The name of the plan the workspace is on, the subtitle of its invoices.
 *
 * @param tenantId The workspace
 */
export async function workspacePlanName(
  tenantId: string,
): Promise<string | null> {
  return (await readPlanName(tenantId)) ?? null;
}

/**
 * The seats an invoice bills: the largest quantity among its charged lines,
 * none when every line bills a single unit.
 *
 * @param lines The invoice's lines
 */
export function invoiceSeats(
  lines: readonly InvoiceLine[] | null | undefined,
): number | null {
  const quantities = (lines ?? [])
    .filter((line) => line.amount > 0)
    .map((line) => line.quantity ?? 0);
  const seats = Math.max(0, ...quantities);
  return seats > 1 ? seats : null;
}

function creditNotesKey(tenantId: string, invoiceId: string): string {
  return JSON.stringify([tenantId, invoiceId]);
}

function creditNotesKeyParts(key: string): [string, string] {
  const parts: unknown = JSON.parse(key);
  if (!Array.isArray(parts) || parts.length !== 2 || !parts.every(isString))
    throw new Error(`Invalid credit notes key ${key}`);
  return [parts[0], parts[1]];
}

const readCreditNotes = batchRead(async (keys) => {
  const pairs = keys.map(creditNotesKeyParts);
  const tenantIds = [...new Set(pairs.map(([tenantId]) => tenantId))];
  const invoiceIds = [...new Set(pairs.map(([, invoiceId]) => invoiceId))];
  const rows = await GetModel(CreditNoteModel, CROSS_INSTANCE)
    .table.getAll(tenantIds, "_instance")
    .filter((note) =>
      ValueProxy.constant(invoiceIds).includes(note.key("invoiceId")),
    )
    .run();
  const notes = new Map<string, CreditNote[]>();
  for (const row of rows) {
    const note = CreditNoteModel.fromDatabase(row);
    if (!note) continue;
    const key = creditNotesKey(getRowInstance(note), note.invoiceId);
    notes.set(key, [...(notes.get(key) ?? []), note]);
  }
  return notes;
});

/**
 * What the credit notes issued against an invoice took off it, as a negative
 * amount; none when nothing was credited.
 *
 * @param tenantId The invoice's workspace
 * @param invoiceId The invoice row
 */
export async function invoiceCreditedAmount(
  tenantId: string,
  invoiceId: string,
): Promise<number | null> {
  const credited = sumIssuedCredits(
    (await readCreditNotes(creditNotesKey(tenantId, invoiceId))) ?? [],
  );
  return credited > 0 ? -credited : null;
}

/**
 * The number of the invoice that replaced this one through a revision.
 *
 * @param tenantId The invoice's workspace
 * @param revisionStripeId The Stripe id of the revision, if any
 */
export async function replacingInvoiceNumber(
  tenantId: string,
  revisionStripeId: string | null | undefined,
): Promise<string | null> {
  if (!revisionStripeId) return null;
  const revision = await GetModel(
    InvoiceModel,
    tenantId,
  ).findOneByStripeInvoice(revisionStripeId);
  return revision?.number ?? null;
}
