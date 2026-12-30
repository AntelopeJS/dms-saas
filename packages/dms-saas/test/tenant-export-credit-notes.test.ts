import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { TenantExportArchive } from "@antelopejs/interface-dms/hooks";
import { fromPartial } from "@total-typescript/shoehorn";
import { expect, it, vi } from "vitest";
import { InvoiceModel, TenantSubscriptionModel } from "../src/db";
import { exportSaasTenantData } from "../src/hooks/tenant-export";
import { buildCreditNoteParams } from "../src/operator-billing";
import { dispatchStripeWebhookEvent } from "../src/stripe/webhook-dispatch";
import type Stripe from "stripe";
import { useMongoDatabase } from "./helpers/mongo";
import { implementNotificationCore } from "./helpers/notification-core";
import { useSuiteStripe } from "./helpers/stripe";
import { insertTenant } from "./helpers/workspaces";

useMongoDatabase();
const stripe = useSuiteStripe();
implementNotificationCore();

const MEMO = "Known fraudster, do not credit again";

it("exports a credit note without its internal memo or its issuer", async () => {
  const tenantId = randomUUID();
  await insertTenant(tenantId);
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    planId: "paid",
    status: "active",
    stripeCustomerId: "cus_1",
  });
  await GetModel(InvoiceModel, tenantId).insert({
    _id: randomUUID(),
    documentType: "invoice",
    stripeInvoiceId: "in_1",
    number: "INV-1",
    status: "paid",
    total: 10_000,
    tax: 0,
    currency: "eur",
    periodStart: new Date("2026-09-01T00:00:00Z"),
    periodEnd: new Date("2026-10-01T00:00:00Z"),
    lines: [],
  });
  const { metadata } = buildCreditNoteParams(
    "in_1",
    {
      invoiceId: "row",
      amount: 1_000,
      mode: "credit_to_balance",
      reason: "goodwill",
      memo: MEMO,
      requestId: "req_1",
    },
    { _id: "operator", name: "Olivia Operator" },
  );
  const note = fromPartial<Stripe.Response<Stripe.CreditNote>>({
    id: "cn_1",
    object: "credit_note",
    invoice: "in_1",
    customer: "cus_1",
    number: "CN-1",
    amount: 1_000,
    subtotal: 1_000,
    total: 1_000,
    currency: "eur",
    status: "issued",
    type: "post_payment",
    created: 1_790_000_000,
    effective_at: null,
    voided_at: null,
    reason: null,
    memo: null,
    refunds: [],
    total_taxes: [],
    lines: { has_more: false, data: [] },
    metadata: Object.fromEntries(
      Object.entries(metadata || {}).map(([key, value]) => [
        key,
        String(value),
      ]),
    ),
  });
  vi.spyOn(stripe.write.creditNotes, "retrieve").mockResolvedValue(note);
  await dispatchStripeWebhookEvent(
    fromPartial<Stripe.CreditNoteCreatedEvent>({
      id: `evt_${randomUUID()}`,
      type: "credit_note.created",
      created: 1_790_000_000,
      data: { object: note },
    }),
  );
  const entries = new Map<string, string>();
  await exportSaasTenantData(
    tenantId,
    fromPartial<TenantExportArchive>({
      async addStream(path: string, stream: Readable): Promise<void> {
        entries.set(path, (await buffer(stream)).toString("utf-8"));
      },
    }),
    new AbortController().signal,
  );

  expect(entries.get("credit-notes.jsonl")).toContain("CN-1");
  const archive = [...entries.values()].join("\n");
  expect(archive).not.toContain(MEMO);
  expect(archive).not.toContain("Olivia Operator");
});
