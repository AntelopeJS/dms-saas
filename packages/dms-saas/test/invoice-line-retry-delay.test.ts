import { expect, it, vi } from "vitest";
import { reconcileInvoiceLineInjections } from "../src/invoice-line-items";
import { dispatchStripeWebhookEvent } from "../src/stripe/webhook-dispatch";
import {
  aCycleInvoice,
  invoiceCreated,
  useInvoiceLineRecovery,
  world,
} from "./helpers/invoice-line-recovery";
import { useMongoDatabase } from "./helpers/mongo";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
const stripe = useSuiteStripe();
useInvoiceLineRecovery(stripe);

const RUN_MS = 200;
const FIVE_MINUTES = 5 * 60_000;

it("asks a provider that was not ready again at the next five-minute run", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const firstRun = Date.UTC(2027, 0, 5, 12, 0, 0);
  const asked: string[] = [];
  world.resolve = () => {
    asked.push(new Date().toISOString());
    vi.setSystemTime(Date.now() + RUN_MS);
    return { status: "not_ready", reason: "usage_pending" };
  };
  const f = await aCycleInvoice();
  vi.setSystemTime(firstRun - 60 * 60_000);
  await dispatchStripeWebhookEvent(invoiceCreated(f));
  asked.length = 0;

  for (let run = 0; run < 4; run += 1) {
    vi.setSystemTime(firstRun + run * FIVE_MINUTES);
    await reconcileInvoiceLineInjections();
  }

  expect(asked).toEqual([
    "2027-01-05T12:00:00.000Z",
    "2027-01-05T12:05:00.000Z",
    "2027-01-05T12:10:00.000Z",
    "2027-01-05T12:15:00.000Z",
  ]);
});
