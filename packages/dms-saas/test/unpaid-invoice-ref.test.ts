import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, it } from "vitest";
import { toUnpaidInvoiceRef } from "../src/billing-state/recovery";
import type { Invoice } from "../src/db";

const HOSTED_URL = "https://invoice.stripe.com/i/test";

function invoice(overrides: Partial<Invoice> = {}): Invoice {
  return fromPartial<Invoice>({
    number: "INV-001",
    amount: 19602,
    total: 19602,
    currency: "eur",
    hostedInvoiceUrl: HOSTED_URL,
    ...overrides,
  });
}

describe("toUnpaidInvoiceRef", () => {
  it("carries what the settlement action needs", () => {
    expect(toUnpaidInvoiceRef(invoice())).toEqual({
      number: "INV-001",
      amount: 19602,
      currency: "eur",
      hostedInvoiceUrl: HOSTED_URL,
    });
  });

  it("asks for the amount due, not the total a customer balance reduced", () => {
    expect(
      toUnpaidInvoiceRef(invoice({ total: 10_000, amount: 6_000 })).amount,
    ).toBe(6_000);
  });

  it("leaves out what was already paid on the invoice", () => {
    expect(
      toUnpaidInvoiceRef(invoice({ amount: 6_000, amountPaid: 1_000 })).amount,
    ).toBe(5_000);
  });

  it("keeps a missing number and hosted url as null", () => {
    const ref = toUnpaidInvoiceRef(
      invoice({ number: null, hostedInvoiceUrl: null }),
    );

    expect(ref.number).toBeNull();
    expect(ref.hostedInvoiceUrl).toBeNull();
  });
});
