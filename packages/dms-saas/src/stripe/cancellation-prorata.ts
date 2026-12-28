import { GetModel } from "@antelopejs/interface-database-decorators";
import type Stripe from "stripe";
import { type TenantSubscription, TenantSubscriptionModel } from "../db";
import { loadBillingSettings } from "../operator-billing/billing-settings-store";
import { stripeSecondsToDate as optionalStripeDate } from "../utils";
import { getStripeClient } from "./client";
import { readInvoiceSubscriptionId, requireInvoiceId } from "./payload-shapes";
import { nowInStripeSeconds } from "./proration";
import {
  AUTO_PRORATA_METADATA_KEY,
  readUnusedTimeRefunded,
} from "./unused-time-refunds";
import { readInvoiceLineItems } from "./webhook-shared";

const PAID_INVOICES_PAGE_SIZE = 100;

/**
 * Whether the money-back refund already settled this subscription. The
 * refund is recorded once per workspace, so one claimed before a cancelled
 * workspace subscribed again concerns the subscription Stripe ended then.
 */
function wasRefundedOnSubscription(
  local: TenantSubscription | undefined,
  subscription: Stripe.Subscription,
): boolean {
  if (!local?.refundRequestedAt) return false;
  const startedAt = optionalStripeDate(subscription.start_date);
  return !startedAt || new Date(local.refundRequestedAt) >= startedAt;
}

/** A paid invoice with every line of it. */
export interface PaidInvoice {
  invoice: Stripe.Invoice;
  lines: Stripe.InvoiceLineItem[];
}

interface SettledInvoice extends PaidInvoice {
  /** What the invoice gives back, in cents. */
  due: number;
  /** The part of its price that the customer's money paid, from 0 to 1. */
  paidShare: number;
  /**
   * What the invoices before it give less, in cents: what it put on the balance.
   * Negative when they give more, since it was paid from the balance.
   */
  heldBack: number;
}

function prorationOf({ parent }: Stripe.InvoiceLineItem) {
  const details =
    parent?.subscription_item_details ?? parent?.invoice_item_details;
  return details?.proration ? details : undefined;
}

/** A negative line Stripe did not compute from the subscription is a gift. */
function isGift(line: Stripe.InvoiceLineItem): boolean {
  return line.amount < 0 && !prorationOf(line);
}

/**
 * The part of a line's period that comes after `endedAt`, from 0 to 1. All of
 * it without `endedAt`: a full refund gives the time used back too.
 */
function unusedShare(
  { period }: Stripe.InvoiceLineItem,
  endedAt: number | null,
): number {
  if (endedAt === null) return 1;
  const length = period.end - period.start;
  if (length <= 0) return 0;
  return Math.max(0, period.end - Math.max(period.start, endedAt)) / length;
}

/**
 * How much of what an invoice credits the customer's money had paid. Stripe
 * names the credited invoice when it can tell. Otherwise it is the last one
 * that billed the same time. None means that nobody paid for it.
 */
function paidShareOfCredited(
  lines: Stripe.InvoiceLineItem[],
  earlier: SettledInvoice[],
): number {
  const credit = lines.find((line) => line.amount < 0 && !isGift(line));
  if (!credit) return 0;
  const named = prorationOf(credit)?.proration_details?.credited_items?.invoice;
  const { start } = credit.period;
  const credited = earlier.findLast(({ invoice, lines: billed }) =>
    named
      ? invoice.id === named
      : billed.some(
          ({ amount, period }) =>
            amount > 0 && period.start <= start && period.end > start,
        ),
  );
  return credited?.paidShare ?? 0;
}

/**
 * What each invoice gives back for the time after `endedAt`, or in full without
 * it, from the oldest invoice to the newest. The refund of a cancellation and
 * the money-back guarantee both read it, so neither pays what the other finds
 * not due. Each line counts for its own period: an upgrade in the
 * middle of a cycle bills the rest of it apart, and credits the plan it
 * replaces.
 *
 * An invoice that credits more than it bills puts the rest on the customer's
 * balance, so the invoices before it give that much less back. A later invoice
 * paid from that credit gives its unused part back like money, up to what was
 * charged on it, and the earlier invoices give back what is above. Gifts count
 * for nothing, and neither does the credit of an amount a gift had paid.
 *
 * A credit lowers the invoices of its own subscription first. Those of an
 * earlier one may be refunded already, and would hide it.
 */
export function settleInvoices(
  invoices: PaidInvoice[],
  endedAt: number | null,
): SettledInvoice[] {
  const settled: SettledInvoice[] = [];
  let onBalance = 0;
  for (const { invoice, lines } of invoices) {
    let billed = 0;
    let price = 0;
    let unused = 0;
    for (const line of lines) {
      billed += line.amount;
      if (isGift(line)) continue;
      price += line.amount;
      unused += line.amount * unusedShare(line, endedAt);
    }
    const taxAndDiscountRate = billed === 0 ? 0 : invoice.total / billed;
    let paid = invoice.amount_paid;
    let paidShare: number;
    if (price > 0) {
      const { starting_balance: before, ending_balance: after } = invoice;
      const spent = Math.min(
        onBalance,
        Math.max(0, (after ?? before) - before),
      );
      onBalance -= spent;
      paid += spent;
      paidShare =
        taxAndDiscountRate > 0
          ? Math.min(1, paid / (price * taxAndDiscountRate))
          : 0;
    } else {
      paidShare = paidShareOfCredited(lines, settled);
      paid = price * taxAndDiscountRate * paidShare;
      onBalance -= paid;
    }
    const cents = price === 0 ? 0 : Math.round((paid * unused) / price);
    const due = Math.min(Math.max(0, cents), invoice.amount_paid);
    settled.push({ invoice, lines, due, paidShare, heldBack: due - cents });
  }
  const bySubscription = Map.groupBy(settled, ({ invoice }) =>
    readInvoiceSubscriptionId(invoice),
  );
  let heldBack = 0;
  for (const entries of [...bySubscription.values()].toReversed()) {
    for (const entry of entries) heldBack += entry.heldBack;
    for (const entry of entries) {
      const offset = Math.min(Math.max(0, heldBack), entry.due);
      heldBack -= offset;
      entry.due -= offset;
    }
  }
  return settled;
}

/**
 * Refunds a part of an invoice. The idempotency key covers two deliveries at
 * the same time.
 */
async function refundUnusedCents(
  invoiceId: string,
  amount: number,
  subscriptionId: string,
): Promise<void> {
  await getStripeClient().creditNotes.create(
    {
      invoice: invoiceId,
      amount,
      refund_amount: amount,
      reason: "order_change",
      memo: "Automatic prorated refund on cancellation",
      metadata: { [AUTO_PRORATA_METADATA_KEY]: subscriptionId },
    },
    { idempotencyKey: `auto-prorata:${subscriptionId}:${invoiceId}` },
  );
}

/**
 * Refunds the time after the cancellation on every invoice that billed it, less
 * what its credit notes already gave back, by an earlier delivery or by the
 * money-back guarantee. The amounts are computed at the cancellation instant,
 * not the processing instant: a redelivery must compute the same ones, or the
 * idempotency keys would reject the replay as a changed request.
 */
export async function applyAutoProrataIfEnabled(
  tenantId: string,
  subscription: Stripe.Subscription,
): Promise<void> {
  const settings = await loadBillingSettings();
  if (!settings.autoProrataOnCancelEnabled) return;
  const tenantSubscriptionModel = GetModel(TenantSubscriptionModel, tenantId);
  const localSubscription = await tenantSubscriptionModel.findOne();
  if (wasRefundedOnSubscription(localSubscription, subscription)) return;
  const endedAt = subscription.ended_at ?? nowInStripeSeconds();
  const invoices: PaidInvoice[] = [];
  for await (const invoice of getStripeClient().invoices.list({
    subscription: subscription.id,
    status: "paid",
    limit: PAID_INVOICES_PAGE_SIZE,
  }))
    invoices.push({ invoice, lines: await readInvoiceLineItems(invoice) });

  const settled = settleInvoices(invoices.toReversed(), endedAt);
  for (const { invoice, due } of settled.toReversed()) {
    if (due === 0) continue;
    const invoiceId = requireInvoiceId(invoice);
    const amount = Math.min(
      due - (await readUnusedTimeRefunded(invoiceId)),
      invoice.amount_paid - invoice.post_payment_credit_notes_amount,
    );
    if (amount <= 0) continue;
    await refundUnusedCents(invoiceId, amount, subscription.id);
  }
}
