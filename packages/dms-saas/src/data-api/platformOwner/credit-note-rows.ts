import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { type CreditNote, InvoiceModel } from "../../db";
import {
  CREDIT_NOTE_METADATA,
  CREDIT_REASONS,
} from "../../operator-billing/credit-note-request";
import { AUTO_PRORATA_METADATA_KEY } from "../../stripe/cancellation-prorata";
import { isString } from "../../utils/primitive-guards";
import { INSTANCE_FIELD } from "../../utils/row-instance";
import { batchRead } from "../../utils/shared-read";

interface CreditNoteRowInstance {
  table: CreditNote;
}

/** The row a data controller getter is computed for. */
export function creditNoteRow(self: CreditNoteRowInstance): CreditNote {
  return self.table;
}

/**
 * Every reason a credit note can be listed with: the operator's, those of
 * the automatic flows, and Stripe's own where the module has no word.
 */
export const CREDIT_NOTE_REASONS = [
  ...CREDIT_REASONS,
  "money_back_guarantee",
  "prorated_cancellation",
  "order_change",
] as const;

/** Stripe's own reasons, worded with the module's reasons where they agree. */
const STRIPE_REASONS = new Map([
  ["duplicate", "duplicate"],
  ["fraudulent", "fraudulent"],
  ["order_change", "order_change"],
  ["product_unsatisfactory", "service_issue"],
]);

function metadataText(
  metadata: CreditNote["metadata"] | null | undefined,
  key: string,
): string | null {
  const value =
    metadata && Object.hasOwn(metadata, key) ? metadata[key] : undefined;
  return isString(value) && value.length > 0 ? value : null;
}

/**
 * Why a credit note was issued: the reason the operator picked, the automatic
 * flow that issued it, or Stripe's own reason; null when nothing says.
 *
 * @param row The credit note
 */
export function creditNoteReason(
  row: Pick<CreditNote, "metadata" | "reason">,
): string | null {
  const picked = metadataText(row.metadata, CREDIT_NOTE_METADATA.reason);
  if (picked) return picked;
  if (metadataText(row.metadata, AUTO_PRORATA_METADATA_KEY)) {
    return "prorated_cancellation";
  }
  return STRIPE_REASONS.get(row.reason) ?? null;
}

/**
 * The note shown under the reason: the operator's internal memo, else the
 * memo Stripe printed on the credit note.
 *
 * @param row The credit note
 */
export function creditNoteMemo(
  row: Pick<CreditNote, "metadata" | "memo">,
): string | null {
  return (
    metadataText(row.metadata, CREDIT_NOTE_METADATA.internalMemo) ??
    (row.memo || null)
  );
}

/**
 * The platform admin who issued the credit note; null for one the module
 * issued on its own (a cancellation's prorated refund, a money-back refund).
 *
 * @param row The credit note
 */
export function creditNoteIssuer(
  row: Pick<CreditNote, "metadata">,
): string | null {
  if (!metadataText(row.metadata, CREDIT_NOTE_METADATA.issuedBy)) return null;
  return metadataText(row.metadata, CREDIT_NOTE_METADATA.issuedByName) ?? "";
}

interface CreditedInvoice {
  tenantId: string;
  number: string | null;
}

const readCreditedInvoice = batchRead(async (invoiceIds) => {
  const workspaces = await GetModel(InvoiceModel, CROSS_INSTANCE)
    .table.getAll(invoiceIds)
    .group(INSTANCE_FIELD, (invoices, tenantId) => ({
      tenantId: tenantId.cast<string>(),
      invoices: invoices.pluck("_id", "number"),
    }))
    .run();
  return new Map<string, CreditedInvoice>(
    workspaces.flatMap(({ tenantId, invoices }) =>
      invoices.map(({ _id, number }) => [_id, { tenantId, number }]),
    ),
  );
});

/**
 * The number of the invoice a credit note corrects.
 *
 * @param tenantId The credit note's workspace
 * @param invoiceId The invoice row
 */
export async function creditedInvoiceNumber(
  tenantId: string,
  invoiceId: string,
): Promise<string | null> {
  const invoice = await readCreditedInvoice(invoiceId);
  if (invoice?.tenantId !== tenantId) return null;
  return invoice.number ?? null;
}
