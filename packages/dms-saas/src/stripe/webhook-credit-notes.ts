import { GetModel } from "@antelopejs/interface-database-decorators";
import type Stripe from "stripe";
import type {
  CreditNoteStatus,
  CreditNoteType,
  Invoice,
  InvoiceLine,
} from "../db";
import { emitAutomationEvent } from "../automation/events";
import { CREDIT_NOTE_TYPES, CreditNoteModel, InvoiceModel } from "../db";
import {
  creditNoteIssuedSubject,
  deliverBestEffort,
  notifyTenantOwners,
} from "../notifications";
import { stripeSecondsToDate as optionalStripeDate } from "../utils";
import { getStripeClient } from "./client";
import {
  readCreditNoteLineTax,
  readCreditNoteRefundId,
} from "./payload-shapes";
import {
  asCustomerId,
  findTenantByCustomerId,
  formatAmount,
  INVOICE_LINES_PAGE_SIZE,
  type MirroredCreditNote,
  NO_COLLECTION_STATE,
  upsertInvoice,
} from "./webhook-shared";
import { isString } from "../utils/primitive-guards";

const CREDIT_NOTE_ICON = "i-ph-receipt";

function resolveCreditNoteInvoiceId(
  creditNote: Stripe.CreditNote,
): string | null {
  if (isString(creditNote.invoice)) return creditNote.invoice;
  return creditNote.invoice?.id ?? null;
}

function toCreditNoteLine(
  line: Stripe.CreditNoteLineItem,
  currency: string,
): InvoiceLine {
  return {
    description: line.description ?? "",
    quantity: line.quantity,
    amount: -line.amount,
    currency,
    periodStart: null,
    periodEnd: null,
  };
}

async function resolveCreditNoteLines(
  creditNote: Stripe.CreditNote,
): Promise<InvoiceLine[]> {
  if (!creditNote.lines.has_more) {
    return creditNote.lines.data.map((line) =>
      toCreditNoteLine(line, creditNote.currency),
    );
  }
  const lines = getStripeClient().creditNotes.listLineItems(creditNote.id, {
    limit: INVOICE_LINES_PAGE_SIZE,
  });
  const allLines: InvoiceLine[] = [];
  await lines.autoPagingEach((line) => {
    allLines.push(toCreditNoteLine(line, creditNote.currency));
  });
  return allLines;
}

/**
 * Stripe types `CreditNote.type` as an open enum since SDK v22, so a value it
 * adds later must not reach the mirror's closed column. `mixed` is the type
 * that promises the least about how the credit was settled.
 */
const FALLBACK_CREDIT_NOTE_TYPE: CreditNoteType = "mixed";
const KNOWN_CREDIT_NOTE_TYPES: ReadonlySet<string> = new Set(CREDIT_NOTE_TYPES);

function isCreditNoteType(value: string): value is CreditNoteType {
  return KNOWN_CREDIT_NOTE_TYPES.has(value);
}

/**
 * How a credit note after payment reached the customer: Stripe types it
 * `post_payment` whether it refunded the card or credited the balance, and
 * operators tell the two apart.
 */
function resolveSettlementType(
  creditNote: Stripe.CreditNote,
): CreditNoteType | null {
  const isRefunded = readCreditNoteRefundId(creditNote) !== null;
  const isCredited = !!creditNote.customer_balance_transaction;
  if (isRefunded && isCredited) return "mixed";
  if (isRefunded) return "refund";
  if (isCredited) return "credit_to_balance";
  return null;
}

function resolveCreditNoteType(creditNote: Stripe.CreditNote): CreditNoteType {
  const settlement = resolveSettlementType(creditNote);
  if (settlement) return settlement;
  return isCreditNoteType(creditNote.type)
    ? creditNote.type
    : FALLBACK_CREDIT_NOTE_TYPE;
}

function resolveCreditNoteTax(creditNote: Stripe.CreditNote): number {
  return (
    readCreditNoteLineTax(creditNote) +
    (creditNote.shipping_cost?.amount_tax ?? 0)
  );
}

function resolveCreditNoteStatus(
  creditNote: Stripe.CreditNote,
): CreditNoteStatus {
  return creditNote.status === "void" ? "void" : "issued";
}

function buildCreditNotePayload(
  creditNote: Stripe.CreditNote,
  invoiceRowId: string,
) {
  return {
    invoiceId: invoiceRowId,
    stripeCreditNoteId: creditNote.id,
    number: creditNote.number,
    amount: creditNote.amount,
    currency: creditNote.currency,
    reason: creditNote.reason ?? "",
    memo: creditNote.memo,
    type: resolveCreditNoteType(creditNote),
    refundId: readCreditNoteRefundId(creditNote),
    hostedUrl: null,
    pdfUrl: creditNote.pdf ?? null,
    status: resolveCreditNoteStatus(creditNote),
    issuedAt:
      optionalStripeDate(creditNote.effective_at ?? creditNote.created) ??
      new Date(),
    voidedAt: optionalStripeDate(creditNote.voided_at),
    metadata: creditNote.metadata ?? {},
    updatedAt: new Date(),
  };
}

function buildCreditNoteInvoicePayload(
  creditNote: Stripe.CreditNote,
  invoice: Invoice,
  lines: InvoiceLine[],
) {
  const tax = resolveCreditNoteTax(creditNote);
  return {
    ...NO_COLLECTION_STATE,
    documentType: "credit_note" as const,
    stripeInvoiceId: invoice.stripeInvoiceId,
    stripeCreditNoteId: creditNote.id,
    number: creditNote.number,
    parentInvoiceNumber: invoice.number,
    amount: -creditNote.amount,
    subtotal: -creditNote.subtotal,
    tax: -tax,
    total: -creditNote.total,
    currency: creditNote.currency,
    periodStart: invoice.periodStart,
    periodEnd: invoice.periodEnd,
    lines,
    status: resolveCreditNoteStatus(creditNote),
    creditNoteReason: creditNote.reason,
    creditNoteType: resolveCreditNoteType(creditNote),
    memo: creditNote.memo,
    hostedInvoiceUrl: null,
    invoicePdfUrl: creditNote.pdf ?? null,
    metadata: creditNote.metadata ?? {},
    paidAt: null,
    voidedAt: optionalStripeDate(creditNote.voided_at),
    issuedAt:
      optionalStripeDate(creditNote.effective_at ?? creditNote.created) ??
      new Date(),
    updatedAt: new Date(),
  };
}

async function resolveMirroredInvoice(
  tenantId: string,
  stripeInvoiceId: string,
): Promise<Invoice | null> {
  const invoiceModel = GetModel(InvoiceModel, tenantId);
  const existing = await invoiceModel.findOneByStripeInvoice(stripeInvoiceId);
  if (existing?.number && existing.periodStart && existing.periodEnd) {
    return existing;
  }
  const stripeInvoice =
    await getStripeClient().invoices.retrieve(stripeInvoiceId);
  await upsertInvoice(stripeInvoice, tenantId);
  return (await invoiceModel.findOneByStripeInvoice(stripeInvoiceId)) ?? null;
}

async function upsertCreditNoteMirror(
  creditNote: Stripe.CreditNote,
  tenantId: string,
  invoice: Invoice,
): Promise<boolean> {
  const creditNoteModel = GetModel(CreditNoteModel, tenantId);
  const existing = await creditNoteModel.findOneByStripeCreditNote(
    creditNote.id,
  );
  const payload = buildCreditNotePayload(creditNote, invoice._id);
  if (existing) {
    if (creditNote.status === "void") {
      await creditNoteModel.update(existing._id, payload);
      return true;
    }
    return creditNoteModel.updateUnlessVoided(existing._id, payload);
  }
  try {
    await creditNoteModel.insert({
      ...payload,
      _id: creditNote.id,
      createdAt: new Date(),
    });
    return true;
  } catch (error) {
    if (!(await creditNoteModel.get(creditNote.id))) throw error;
  }
  return creditNoteModel.updateUnlessVoided(creditNote.id, payload);
}

async function upsertCreditNoteInvoiceRow(
  creditNote: Stripe.CreditNote,
  tenantId: string,
  invoice: Invoice,
  lines: InvoiceLine[],
): Promise<boolean> {
  const invoiceModel = GetModel(InvoiceModel, tenantId);
  const existing = await invoiceModel.findOneByStripeCreditNote(creditNote.id);
  const payload = buildCreditNoteInvoicePayload(creditNote, invoice, lines);
  if (existing) {
    if (creditNote.status === "void") {
      await invoiceModel.update(existing._id, payload);
      return true;
    }
    return invoiceModel.updateUnlessVoided(existing._id, payload);
  }
  try {
    await invoiceModel.insert({
      ...payload,
      _id: creditNote.id,
      createdAt: new Date(),
    });
    return true;
  } catch (error) {
    if (!(await invoiceModel.get(creditNote.id))) throw error;
  }
  return invoiceModel.updateUnlessVoided(creditNote.id, payload);
}

async function mirrorCreditNoteFromEvent(
  event: Stripe.CreditNoteCreatedEvent | Stripe.CreditNoteVoidedEvent,
): Promise<MirroredCreditNote | null> {
  const eventCreditNote = event.data.object;
  const customerId = asCustomerId(eventCreditNote.customer);
  if (!customerId) return null;
  const tenant = await findTenantByCustomerId(customerId);
  if (!tenant) return null;
  const creditNote = await getStripeClient().creditNotes.retrieve(
    eventCreditNote.id,
  );
  const stripeInvoiceId = resolveCreditNoteInvoiceId(creditNote);
  if (!stripeInvoiceId) {
    throw new Error(`Stripe credit note ${creditNote.id} has no invoice`);
  }
  const invoice = await resolveMirroredInvoice(tenant._id, stripeInvoiceId);
  if (!invoice) {
    throw new Error(`Could not mirror invoice ${stripeInvoiceId}`);
  }
  const lines = await resolveCreditNoteLines(creditNote);
  const canonicalUpdated = await upsertCreditNoteMirror(
    creditNote,
    tenant._id,
    invoice,
  );
  const invoiceUpdated = await upsertCreditNoteInvoiceRow(
    creditNote,
    tenant._id,
    invoice,
    lines,
  );
  return {
    creditNote,
    tenantId: tenant._id,
    invoice,
    isCurrent: canonicalUpdated && invoiceUpdated,
  };
}

export async function handleCreditNoteCreated(
  event: Stripe.CreditNoteCreatedEvent,
): Promise<void> {
  const mirrored = await mirrorCreditNoteFromEvent(event);
  if (!mirrored) return;
  const { creditNote, tenantId, invoice, isCurrent } = mirrored;
  if (creditNote.status !== "issued" || !isCurrent) return;
  emitAutomationEvent("saas.credit-note-issued", {
    tenantId,
    deliveryId: event.id,
    at: new Date().toISOString(),
    creditNoteId: creditNote.id,
    number: creditNote.number,
    invoiceId: invoice.stripeInvoiceId,
    invoiceNumber: invoice.number,
    amount: creditNote.amount,
    currency: creditNote.currency,
    type: resolveCreditNoteType(creditNote),
    reason: creditNote.reason ?? null,
    refundId: readCreditNoteRefundId(creditNote),
    pdfUrl: creditNote.pdf || null,
  });
  await deliverBestEffort(
    notifyTenantOwners(tenantId, creditNoteIssuedSubject, {
      eventId: `saas:credit-note-issued:${creditNote.id}`,
      icon: CREDIT_NOTE_ICON,
      title: "$saas.notifications.payload.credit_note_issued.title",
      description: "$saas.notifications.payload.credit_note_issued.description",
      params: { amount: formatAmount(creditNote.amount, creditNote.currency) },
    }),
  );
}

export async function handleCreditNoteVoided(
  event: Stripe.CreditNoteVoidedEvent,
): Promise<void> {
  await mirrorCreditNoteFromEvent(event);
}
