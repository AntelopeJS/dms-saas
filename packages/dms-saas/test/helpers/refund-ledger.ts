import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import Stripe from "stripe";
import { vi } from "vitest";
import type { SuiteStripe } from "./stripe";

const HTTP_BAD_REQUEST = 400;

/** What Stripe answered an idempotency key first: the credit note, or its refusal. */
interface CreditNoteAnswer {
  params: string;
  note: Stripe.CreditNote | null;
}

/**
 * How a credit note fails: its request never reaches Stripe, its answer is
 * lost after Stripe issued it, or Stripe refuses it and repeats the refusal
 * for as long as it keeps the key.
 */
type CreditNoteFailure = "unreached" | "lost" | "refused";

/** What Stripe holds for one customer: their paid invoices and the credit notes on them. */
export interface RefundLedger {
  /** The paid invoices, the newest first as Stripe lists them. */
  invoices: Stripe.Invoice[];
  /** When Stripe ended the subscription, in Stripe seconds. */
  endedAt: number | null;
  /** The cents given back so far, by invoice. */
  credited(): Record<string, number>;
  /** How the credit notes of an invoice fail, by invoice. */
  failures: Map<string, CreditNoteFailure>;
  /** Stripe drops the idempotency keys it has kept for a day. */
  forgetKeys(): void;
}

/**
 * Answers the Stripe calls of a refund as Stripe does: a credit note counts on
 * its invoice, and an idempotency key answers what it answered first, or
 * refuses a request that changed.
 */
export function useRefundLedger(
  stripe: SuiteStripe,
  invoices: Stripe.Invoice[],
): RefundLedger {
  const notes: Stripe.CreditNote[] = [];
  const answers = new Map<string, CreditNoteAnswer>();
  const creditedOn = (invoice: string | undefined) =>
    notes
      .filter((note) => note.invoice === invoice)
      .reduce((total, note) => total + note.amount, 0);
  const ledger: RefundLedger = {
    invoices,
    endedAt: null,
    failures: new Map(),
    credited: () =>
      Object.fromEntries(
        ledger.invoices
          .map(({ id }): [string, number] => [id ?? "", creditedOn(id)])
          .filter(([, amount]) => amount > 0),
      ),
    forgetKeys: () => answers.clear(),
  };
  const subscription = (id: string) =>
    fromPartial<Stripe.Response<Stripe.Subscription>>({
      id,
      ended_at: ledger.endedAt,
    });
  vi.spyOn(stripe.write.subscriptions, "retrieve").mockImplementation(
    async (id) => subscription(id),
  );
  vi.spyOn(stripe.write.subscriptions, "cancel").mockImplementation(
    async (id) => {
      ledger.endedAt ??= Math.floor(Date.now() / 1000);
      return subscription(id);
    },
  );
  vi.spyOn(stripe.write.invoices, "list").mockImplementation((params) => {
    const data = ledger.invoices.slice(0, params?.limit).map((invoice) => ({
      ...invoice,
      post_payment_credit_notes_amount: creditedOn(invoice.id),
    }));
    return fromAny(
      Object.assign(Promise.resolve({ data, has_more: false }), {
        async *[Symbol.asyncIterator]() {
          yield* data;
        },
      }),
    );
  });
  vi.spyOn(stripe.write.creditNotes, "list").mockImplementation((params) =>
    fromPartial(
      Promise.resolve({
        data: notes.filter((note) => note.invoice === params?.invoice),
        has_more: false,
      }),
    ),
  );
  vi.spyOn(stripe.write.creditNotes, "create").mockImplementation(
    async (request, options) => {
      const params = JSON.stringify(request);
      const key = options?.idempotencyKey ?? "";
      const answered = answers.get(key);
      if (answered && answered.params !== params)
        throw new Stripe.errors.StripeIdempotencyError({
          message: "Keys for idempotent requests can only be used once",
          type: "idempotency_error",
          statusCode: HTTP_BAD_REQUEST,
        });
      if (answered?.note) return fromPartial(answered.note);
      const failure = answered
        ? "refused"
        : ledger.failures.get(request.invoice);
      const note = fromPartial<Stripe.CreditNote>({
        id: `cn_${notes.length + 1}`,
        invoice: request.invoice,
        amount: request.amount,
        metadata: Object.fromEntries(
          Object.entries(request.metadata || {}).map(([key, value]) => [
            key,
            String(value),
          ]),
        ),
        status: "issued",
      });
      const isIssued = !failure || failure === "lost";
      if (isIssued) notes.push(note);
      if (failure !== "unreached")
        answers.set(key, { params, note: isIssued ? note : null });
      if (failure) throw new Error(`Credit note ${failure}`);
      return fromPartial(note);
    },
  );
  return ledger;
}
