import type Stripe from "stripe";
import { CREDIT_NOTE_METADATA } from "../operator-billing/credit-note-request";
import { createTenantQueue } from "../workspaces/tenant-queue";
import { getStripeClient } from "./client";

/** Marks the credit note a cancellation's prorated refund issued, by subscription. */
export const AUTO_PRORATA_METADATA_KEY = "saasAutoProrataOf";
/** The reason a credit note of the money-back guarantee carries. */
export const MONEY_BACK_REASON = "money_back_guarantee";

const CREDIT_NOTES_PAGE_SIZE = 100;

/**
 * Runs the refund of a cancellation and the money-back guarantee of a tenant
 * one after the other: each reads what the other gave back before it refunds.
 */
export const withRefundLock = createTenantQueue();

function givesBackUnusedTime({ status, metadata }: Stripe.CreditNote): boolean {
  if (status === "void") return false;
  return (
    !!metadata?.[AUTO_PRORATA_METADATA_KEY] ||
    metadata?.[CREDIT_NOTE_METADATA.reason] === MONEY_BACK_REASON
  );
}

/**
 * What the module already gave back on an invoice for time not used, in minor
 * units: by a cancellation, or by the money-back guarantee. What an operator
 * credits is a gesture apart, and does not count.
 */
export async function readUnusedTimeRefunded(
  invoiceId: string,
): Promise<number> {
  const notes = await getStripeClient().creditNotes.list({
    invoice: invoiceId,
    limit: CREDIT_NOTES_PAGE_SIZE,
  });
  return notes.data
    .filter(givesBackUnusedTime)
    .reduce((total, note) => total + note.amount, 0);
}
