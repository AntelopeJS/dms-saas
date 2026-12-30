import { GetModel } from "@antelopejs/interface-database-decorators";
import type Stripe from "stripe";
import { emitAutomationEvent } from "../automation/events";
import type { TenantSubscriptionStatus } from "../db";
import { InvoiceModel, TenantSubscriptionModel } from "../db";
import {
  deliverBestEffort,
  notifyTenantOwners,
  workspaceReactivatedSubject,
} from "../notifications";
import { requireInvoiceId } from "./payload-shapes";
import {
  ACTIVE_STATUS,
  formatAmount,
  mirrorInvoiceFromEvent,
  PAST_DUE_STATUS,
  updateSubscriptionStatus,
} from "./webhook-shared";

const REACTIVATABLE_STATUSES = new Set<TenantSubscriptionStatus>([
  PAST_DUE_STATUS,
  "suspended",
]);
const PAYMENT_REACTIVATED_ICON = "i-ph-check-circle";

/**
 * Only the payment that clears the last open invoice lifts the block: a small
 * proration or one-off paid while the renewal invoice stays open must not
 * reactivate, as each lift would also restamp pastDueSince on the next
 * failure, pushing the suspension deadline out forever. A workspace an
 * operator suspended keeps the payment on its invoice and stays closed until
 * the operator reactivates it.
 */
export async function handleInvoicePaid(
  event: Stripe.InvoicePaidEvent,
): Promise<void> {
  const mirrored = await mirrorInvoiceFromEvent(event);
  if (!mirrored) return;
  const { invoice, tenantId } = mirrored;
  const reactivated = await reactivateOnLastOpenInvoicePaid(tenantId);
  if (reactivated)
    await deliverBestEffort(
      notifyTenantOwners(tenantId, workspaceReactivatedSubject, {
        eventId: `saas:payment-reactivated:${event.id}`,
        icon: PAYMENT_REACTIVATED_ICON,
        title: "$saas.notifications.payload.payment_reactivated.title",
        description:
          "$saas.notifications.payload.payment_reactivated.description",
        params: {
          invoice: invoice.number ?? requireInvoiceId(invoice),
          amount: formatAmount(invoice.amount_paid, invoice.currency),
        },
      }),
    );
  emitAutomationEvent("saas.invoice-paid", {
    tenantId,
    deliveryId: event.id,
    at: new Date().toISOString(),
    invoiceId: requireInvoiceId(invoice),
    invoiceNumber: invoice.number ?? null,
    amountPaid: invoice.amount_paid,
    currency: invoice.currency,
    billingReason: invoice.billing_reason ?? null,
    hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
    reactivated,
  });
}

/** @returns Whether the payment lifted a past due or suspended workspace. */
async function reactivateOnLastOpenInvoicePaid(
  tenantId: string,
): Promise<boolean> {
  const subscription = await GetModel(
    TenantSubscriptionModel,
    tenantId,
  ).findOne();
  if (!subscription || !REACTIVATABLE_STATUSES.has(subscription.status))
    return false;
  if (await GetModel(InvoiceModel, tenantId).findLatestOpen()) return false;
  return updateSubscriptionStatus(tenantId, ACTIVE_STATUS);
}
