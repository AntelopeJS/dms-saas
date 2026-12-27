import { GetModel } from "@antelopejs/interface-database-decorators";
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  BillingEmailDeliveryModel,
  queueBillingEmails,
  retryBillingEmails,
} from "../src/billing-emails";
import {
  deliveriesOf,
  mailedTo,
  seedWorkspace,
  send,
  useBillingEmailSuite,
} from "./helpers/billing-emails";

useBillingEmailSuite();

it("mails the billing contact too when the process stopped during the owner's send", async () => {
  const workspace = await seedWorkspace({
    billingEmail: "billing@example.test",
  });
  send.mockReturnValueOnce(new Promise(() => undefined));
  queueBillingEmails({
    tenantId: workspace.tenantId,
    subjectId: "saas.payment_failed",
    eventId: randomUUID(),
    title: "t",
    description: "d",
  });
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));

  for (const row of await deliveriesOf(workspace.tenantId))
    await GetModel(BillingEmailDeliveryModel)
      .table.get(row._id)
      .update({ claimExpiresAt: new Date(Date.now() - 1) })
      .run();
  await retryBillingEmails();
  await retryBillingEmails();

  const addresses = mailedTo();
  expect(addresses).toHaveLength(3);
  expect(new Set(addresses)).toEqual(
    new Set([workspace.owner.email, "billing@example.test"]),
  );
});
