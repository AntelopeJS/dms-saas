import { GetModel } from "@antelopejs/interface-database-decorators";
import { UserModel } from "@antelopejs/interface-dms/auth/db";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import {
  BILLING_EMAIL_MAX_AGE_MS,
  BILLING_EMAIL_MAX_ATTEMPTS,
  type BillingEmailDelivery,
  BillingEmailDeliveryModel,
  retryBillingEmails,
} from "../src/billing-emails";
import { dispatchStripeWebhookEvent } from "../src/stripe/webhook-dispatch";
import {
  billedWorkspace,
  deliveriesOf,
  destroyMailModule,
  loadMailModule,
  mailedTo,
  paymentFailedEvent,
  REFUSED,
  renderedProps,
  send,
  useBillingEmailSuite,
} from "./helpers/billing-emails";

useBillingEmailSuite();

/** Long enough for a retry run to find that no mail module answers. */
const RETRY_RUN_MS = 1_500;

/** Dispatches a payment failure whose first e-mail the mail module refuses. */
async function failFirstSend(workspace: {
  customerId: string;
  tenantId: string;
}): Promise<void> {
  await dispatchStripeWebhookEvent(paymentFailedEvent(workspace.customerId));
  await vi.waitFor(async () =>
    expect(await deliveriesOf(workspace.tenantId)).toMatchObject([
      { status: "failed", attempts: 1 },
    ]),
  );
}

async function patchDelivery(
  tenantId: string,
  patch: Partial<BillingEmailDelivery>,
): Promise<void> {
  const [delivery] = await deliveriesOf(tenantId);
  await GetModel(BillingEmailDeliveryModel)
    .table.get(delivery?._id ?? "")
    .update(patch)
    .run();
}

describe("billing e-mail retry", () => {
  it("mail an invoice.payment_failed whose send failed on the retry cron's next run, once, as first written", async () => {
    const workspace = await billedWorkspace("active");
    send.mockResolvedValueOnce(REFUSED);

    await failFirstSend(workspace);
    await Promise.all([retryBillingEmails(), retryBillingEmails()]);
    await retryBillingEmails();

    expect(mailedTo()).toEqual([workspace.owner.email, workspace.owner.email]);
    const [first, retried] = renderedProps();
    expect(retried).toEqual(first);
    expect(await deliveriesOf(workspace.tenantId)).toMatchObject([
      { status: "sent", attempts: 2 },
    ]);
  });

  it("give an e-mail up once its attempts are spent", async () => {
    const workspace = await billedWorkspace("active");
    send.mockResolvedValue(REFUSED);

    await failFirstSend(workspace);
    for (let run = 1; run < BILLING_EMAIL_MAX_ATTEMPTS; run += 1)
      await retryBillingEmails();

    expect(send).toHaveBeenCalledTimes(BILLING_EMAIL_MAX_ATTEMPTS);
    expect(await deliveriesOf(workspace.tenantId)).toMatchObject([
      { status: "abandoned", attempts: BILLING_EMAIL_MAX_ATTEMPTS },
    ]);
  });

  it("retry an attempt that never answered only once its claim lapsed", async () => {
    const workspace = await billedWorkspace("active");
    send.mockReturnValueOnce(new Promise(() => undefined));

    await dispatchStripeWebhookEvent(paymentFailedEvent(workspace.customerId));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await retryBillingEmails();
    expect(send).toHaveBeenCalledTimes(1);

    await patchDelivery(workspace.tenantId, {
      claimExpiresAt: new Date(Date.now() - 1),
    });
    await retryBillingEmails();

    expect(mailedTo()).toEqual([workspace.owner.email, workspace.owner.email]);
    expect(await deliveriesOf(workspace.tenantId)).toMatchObject([
      { status: "sent", attempts: 2 },
    ]);
  });

  it("mail an event once when the mail module comes back after several retry runs", async () => {
    const workspace = await billedWorkspace("active");
    destroyMailModule();
    const runs: Promise<void>[] = [];
    try {
      await dispatchStripeWebhookEvent(
        paymentFailedEvent(workspace.customerId),
      );
      await vi.waitFor(async () =>
        expect(await deliveriesOf(workspace.tenantId)).toHaveLength(1),
      );
      for (let run = 0; run < 2; run += 1) {
        await setTimeout(RETRY_RUN_MS);
        await patchDelivery(workspace.tenantId, {
          claimExpiresAt: new Date(Date.now() - 1),
        });
        runs.push(retryBillingEmails());
      }
      await setTimeout(RETRY_RUN_MS);
    } finally {
      loadMailModule();
    }
    await Promise.all(runs);
    await retryBillingEmails();

    expect(mailedTo()).toEqual([workspace.owner.email]);
    expect(await deliveriesOf(workspace.tenantId)).toMatchObject([
      { status: "sent", attempts: 2 },
    ]);
  });

  it("give up an e-mail older than the retry age", async () => {
    const workspace = await billedWorkspace("active");
    send.mockResolvedValueOnce(REFUSED);

    await failFirstSend(workspace);
    await patchDelivery(workspace.tenantId, {
      createdAt: new Date(Date.now() - BILLING_EMAIL_MAX_AGE_MS),
    });
    await retryBillingEmails();

    expect(send).toHaveBeenCalledTimes(1);
    expect(await deliveriesOf(workspace.tenantId)).toMatchObject([
      { status: "abandoned", attempts: 1 },
    ]);
  });

  it("give up an e-mail whose recipient left the workspace", async () => {
    const workspace = await billedWorkspace("active");
    send.mockResolvedValueOnce(REFUSED);

    await failFirstSend(workspace);
    await GetModel(UserModel).update(workspace.owner._id, {
      email: `${randomUUID()}@example.test`,
    });
    await retryBillingEmails();

    expect(send).toHaveBeenCalledTimes(1);
    expect(await deliveriesOf(workspace.tenantId)).toMatchObject([
      { status: "abandoned" },
    ]);
  });
});
