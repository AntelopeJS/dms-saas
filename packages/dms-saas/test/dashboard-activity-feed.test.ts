import { randomUUID } from "node:crypto";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { GetClient } from "@antelopejs/interface-mongodb";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeEach, describe, expect, it } from "vitest";
import { type Invoice, InvoiceModel } from "../src/db";
import { SaasDashboardController } from "../src/routes/platformOwner/dashboard";
import { useMongoDatabase, workerDatabase } from "./helpers/mongo";
import { insertTenant } from "./helpers/workspaces";

useMongoDatabase();

const OWNER = fromPartial<User>({ _id: "operator" });
const TENANT = "tenant-a";
const HOUR = 3_600_000;
const RENEWALS = 32;
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR);

async function insertDocument(
  id: string,
  issued: number,
  overrides: Partial<Invoice>,
): Promise<void> {
  await GetModel(InvoiceModel, TENANT).insert({
    _id: id,
    documentType: "invoice",
    stripeInvoiceId: `in_${randomUUID()}`,
    number: id,
    currency: "eur",
    amount: 1_000,
    total: 1_000,
    issuedAt: hoursAgo(issued),
    paidAt: null,
    ...overrides,
  });
}

async function billingFeed() {
  const feed = await new SaasDashboardController().activity(OWNER, "billing");
  return feed.items;
}

/** How many invoices and index keys MongoDB reads for the feed. */
async function invoiceReadsOfFeed(): Promise<number> {
  const db = (await GetClient()).db(workerDatabase());
  await db.command({ profile: 2 });
  await billingFeed().finally(async () => db.command({ profile: 0 }));
  const profile = db.collection("system.profile");
  const operations = await profile
    .find({ ns: /invoices$/, "command.aggregate": { $exists: true } })
    .toArray();
  await profile.drop();
  expect(operations).not.toHaveLength(0);
  return operations.reduce(
    (sum, { docsExamined, keysExamined }) =>
      sum + Number(docsExamined) + Number(keysExamined),
    0,
  );
}

beforeEach(async () => {
  await GetModel(InvoiceModel, CROSS_INSTANCE).table.delete().run();
});

describe("the dashboard's Billing activity", () => {
  it("shows the documents behind a run of draft renewals, with their workspace", async () => {
    await insertTenant(TENANT);
    await insertDocument("paid", 3, { status: "paid", paidAt: hoursAgo(2) });
    await insertDocument("credit", 4, {
      status: "issued",
      documentType: "credit_note",
    });
    for (let renewal = 0; renewal < RENEWALS; renewal++)
      await insertDocument(`draft-${renewal}`, 0.5, { status: "draft" });

    const items = await billingFeed();

    expect(items.map((item) => item.id)).toEqual([
      "document-paid",
      "document-credit",
    ]);
    expect(items[0]?.params).toMatchObject({ workspace: TENANT });
  });

  it("opens with an overdue invoice paid just now", async () => {
    await insertDocument("overdue", 300, {
      status: "paid",
      paidAt: hoursAgo(0.1),
    });
    for (let older = 0; older < RENEWALS; older++)
      await insertDocument(`paid-${older}`, 24 + older, {
        status: "paid",
        paidAt: hoursAgo(24 + older),
      });

    const items = await billingFeed();

    expect(items[0]?.id).toBe("document-overdue");
    expect(items).toHaveLength(8);
  });

  it.each([5, 20])(
    "merges %i payments with the unpaid invoices by date",
    async (payments) => {
      const paid = Array.from({ length: payments }, (_, at) => at * 2 + 1);
      const unpaid = [2, 4, 6, 8, 10, 900];
      for (const hour of paid)
        await insertDocument(`${hour}`, 500, {
          status: "paid",
          paidAt: hoursAgo(hour),
        });
      for (const hour of unpaid)
        await insertDocument(`${hour}`, hour, { status: "open" });

      const items = await billingFeed();

      expect(items.map((item) => item.id)).toEqual(
        [1, 2, 3, 4, 5, 6, 7, 8].map((hour) => `document-${hour}`),
      );
    },
  );

  it("does not read every invoice of the platform", async () => {
    await GetModel(InvoiceModel, TENANT).insert(
      Array.from({ length: 300 }, (_, at) => ({
        _id: `paid-${at}`,
        documentType: "invoice" as const,
        stripeInvoiceId: `in_${at}`,
        currency: "eur",
        amount: 1_000,
        total: 1_000,
        status: "paid" as const,
        issuedAt: hoursAgo(at + 1),
        paidAt: hoursAgo(at),
      })),
    );

    expect(await invoiceReadsOfFeed()).toBeLessThan(100);
  });
});
