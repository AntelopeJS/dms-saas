import { GetModel } from "@antelopejs/interface-database-decorators";
import type Stripe from "stripe";
import { type TenantSubscription, TenantSubscriptionModel } from "../db";
import { loadBillingSettings } from "../operator-billing/billing-settings-store";
import { stripeSecondsToDate as optionalStripeDate } from "../utils";
import { getStripeClient } from "./client";
import { requireInvoiceId } from "./payload-shapes";
import { nowInStripeSeconds } from "./proration";
import { readInvoiceLineItems } from "./webhook-shared";

const PAID_INVOICES_PAGE_SIZE = 100;
/** Marks the credit notes a cancellation's prorated refund issued, by subscription. */
export const AUTO_PRORATA_METADATA_KEY = "saasAutoProrataOf";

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

/** The part of a line's period that comes after `endedAt`, from 0 to 1. */
function unusedShare(
  { period }: Stripe.InvoiceLineItem,
  endedAt: number,
): number {
  const length = period.end - period.start;
  if (length <= 0) return 0;
  return Math.max(0, period.end - Math.max(period.start, endedAt)) / length;
}

/**
 * What the customer paid on an invoice for the time after `endedAt`. Each line
 * counts for its own period: an upgrade in the middle of a cycle bills the rest
 * of it apart, and credits the plan it replaces. An invoice that credits more
 * than it bills went to the customer's balance, and counts below 0.
 */
async function readUnusedCents(
  invoice: Stripe.Invoice,
  endedAt: number,
): Promise<number> {
  let billed = 0;
  let unused = 0;
  for (const line of await readInvoiceLineItems(invoice)) {
    billed += line.amount;
    unused += line.amount * unusedShare(line, endedAt);
  }
  if (billed === 0) return 0;
  const settled = invoice.total < 0 ? invoice.total : invoice.amount_paid;
  return Math.round((settled * unused) / billed);
}

/**
 * Refunds a part of an invoice once. A redelivery finds the marker of the
 * credit note the first delivery issued, and the idempotency key covers two
 * deliveries at the same time.
 */
async function refundUnusedCents(
  invoiceId: string,
  amount: number,
  subscriptionId: string,
): Promise<void> {
  const { creditNotes } = getStripeClient();
  const existingNotes = await creditNotes.list({ invoice: invoiceId });
  const alreadyIssued = existingNotes.data.some(
    (note) => note.metadata?.[AUTO_PRORATA_METADATA_KEY] === subscriptionId,
  );
  if (alreadyIssued) return;
  await creditNotes.create(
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
 * Refunds the time after the cancellation on every invoice that billed it,
 * less what other invoices already credited to the customer's balance for that
 * time. The amounts are computed at the cancellation instant, not the
 * processing instant: a redelivery must compute the same ones, or the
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
  const portions: { invoice: Stripe.Invoice; cents: number }[] = [];
  for await (const invoice of getStripeClient().invoices.list({
    subscription: subscription.id,
    status: "paid",
    limit: PAID_INVOICES_PAGE_SIZE,
  }))
    portions.push({ invoice, cents: await readUnusedCents(invoice, endedAt) });

  let credited = portions.reduce(
    (total, { cents }) => total + Math.max(0, -cents),
    0,
  );
  for (const { invoice, cents } of portions) {
    if (cents <= 0) continue;
    const offset = Math.min(credited, cents);
    credited -= offset;
    const amount = Math.min(
      cents - offset,
      invoice.amount_paid - invoice.post_payment_credit_notes_amount,
    );
    if (amount <= 0) continue;
    await refundUnusedCents(requireInvoiceId(invoice), amount, subscription.id);
  }
}
