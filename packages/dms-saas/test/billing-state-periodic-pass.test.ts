import { randomUUID } from "node:crypto";
import { CROSS_INSTANCE, Schema } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { UserModel } from "@antelopejs/interface-dms/auth/db";
import { USERS_TABLE_NAME } from "@antelopejs/interface-dms/auth/db/tables/users.table";
import { TENANT_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";
import {
  TenantMemberModel,
  tenantMembersTableName,
  TenantModel,
  tenantsTableName,
  type UserInvite,
  UserInviteModel,
} from "@antelopejs/interface-dms/db";
import { USER_INVITES_TABLE_NAME } from "@antelopejs/interface-dms/db/tables/user_invites.table";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { registerAutomationNodes } from "../src/automation";
import {
  recomputeAllTenantBillingStates,
  recomputeTenantBillingState,
} from "../src/billing-state";
import {
  billingSettingsTableName,
  type Invoice,
  InvoiceModel,
  invoicesTableName,
  plansTableName,
  type TenantBillingState,
  TenantBillingStateModel,
  tenantBillingStateTableName,
  type TenantSubscription,
  TenantSubscriptionModel,
  tenantSubscriptionsTableName,
} from "../src/db";
import { armTrigger, implementAutomationCatalog } from "./helpers/automation";
import { defined } from "./helpers/defined";
import { createUser } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { useQueryGate } from "./helpers/query-gate";
import { insertPlatformOwner } from "./helpers/seat-users";
import { insertTenant } from "./helpers/workspaces";
import { EMPTY_DIRECTORY } from "./helpers/workspace-directory";

useMongoDatabase();
const gate = useQueryGate();
const automation = implementAutomationCatalog();
await registerAutomationNodes();

const DAY_MS = 86_400_000;
/** Long enough for a read that does not wait for the rows to reach the database. */
const SETTLE_MS = 50;
const NOW = new Date("2026-11-20T12:00:00Z");
const SEAT_PLAN = "seat-plan";
const FLAT_PLAN = "flat-plan";
const SEAT_PRICE_MINOR = 1_000;
const FLAT_PRICE_MINOR = 5_000;

const day = (offset: number): Date => new Date(NOW.getTime() + offset * DAY_MS);

beforeAll(async () => {
  await insertPlan({
    _id: SEAT_PLAN,
    name: "Seats",
    price: 10,
    billingMode: "seat",
  });
  await insertPlan({ _id: FLAT_PLAN, name: "Flat", price: 50 });
});

afterEach(() => vi.restoreAllMocks());
beforeEach(async () => {
  await GetModel(TenantModel).table.delete().run();
  await GetModel(TenantBillingStateModel).table.delete().run();
  await GetModel(TenantSubscriptionModel, CROSS_INSTANCE).table.delete().run();
  await GetModel(UserModel).table.delete().run();
});

async function workspace(): Promise<string> {
  const tenantId = randomUUID();
  await insertTenant(tenantId);
  await defined(Schema.get(TENANT_SCHEMA_NAME)).createInstance(tenantId).run();
  return tenantId;
}

/** Stores a subscription as is: the model would date it now. */
async function subscribe(
  tenantId: string,
  fields: Partial<TenantSubscription> = {},
): Promise<void> {
  await GetModel(TenantSubscriptionModel, tenantId)
    .table.insert({
      _id: tenantId,
      planId: SEAT_PLAN,
      status: "active",
      stripeSubscriptionId: `sub_${tenantId}`,
      currentPeriodEnd: day(10),
      updatedAt: day(-5),
      revision: randomUUID(),
      ...fields,
    })
    .run();
}

async function subscribed(
  fields: Partial<TenantSubscription> = {},
): Promise<string> {
  const tenantId = await workspace();
  await subscribe(tenantId, fields);
  return tenantId;
}

/** Stores a membership as is: the model would date it now. */
async function join(
  tenantId: string,
  userId: string,
  isTenantOwner: boolean,
  joinedAt: Date,
): Promise<void> {
  await GetModel(TenantMemberModel, tenantId)
    .table.insert({
      _id: randomUUID(),
      userId,
      roleIds: [],
      isTenantOwner,
      joinedAt,
      invitedBy: null,
    })
    .run();
}

/** Stores an invitation as is: the model would date it now. */
async function invite(
  tenantId: string,
  email: string,
  fields: Partial<UserInvite> = {},
): Promise<void> {
  await GetModel(UserInviteModel, tenantId)
    .table.insert({
      _id: randomUUID(),
      createdAt: day(-1),
      email,
      roles_ids: [],
      language: "en",
      token: randomUUID(),
      asTenantOwner: false,
      expiresAt: day(3),
      ...fields,
    })
    .run();
}

async function bill(
  tenantId: string,
  fields: Partial<Invoice> = {},
): Promise<void> {
  await GetModel(InvoiceModel, tenantId)
    .table.insert({
      _id: randomUUID(),
      documentType: "invoice",
      status: "paid",
      total: 900,
      ...fields,
    })
    .run();
}

async function publishedAs(
  tenantId: string,
  fields: Partial<TenantBillingState>,
): Promise<void> {
  await GetModel(TenantBillingStateModel).insert({
    ...EMPTY_DIRECTORY,
    _id: tenantId,
    tenantId,
    billingState: "active",
    updatedAt: day(-2),
    revision: randomUUID(),
    deletedAt: null,
    stateSince: day(-30),
    ...fields,
  });
}

const rowOf = (tenantId: string) =>
  GetModel(TenantBillingStateModel).findByTenant(tenantId);

/** Every published row, without the revision each publication draws. */
async function publishedRows() {
  const rows = await GetModel(TenantBillingStateModel).getAll();
  return new Map(rows.map(({ revision: _, ...row }) => [row._id, row]));
}

/** A workspace for each rule that selects what a directory row is derived from. */
async function everyRule() {
  const [first, second, noName] = [
    await createUser({ name: "First Owner" }),
    await createUser({ name: "Second Owner" }),
    await createUser({ name: "" }),
  ];
  const support = await insertPlatformOwner();
  const customer = await insertPlatformOwner();

  const newestSubscription = await workspace();
  await subscribe(newestSubscription, { _id: "s0", planId: FLAT_PLAN });
  await subscribe(newestSubscription, { _id: "s2", updatedAt: day(-1) });
  await subscribe(newestSubscription, {
    _id: "s1",
    planId: FLAT_PLAN,
    updatedAt: day(-1),
  });

  const owners = await subscribed({
    status: "past_due",
    pastDueSince: day(-3),
  });
  await join(owners, second._id, true, day(-10));
  await join(owners, first._id, true, day(-20));
  await join(owners, support._id, false, day(-30));
  await join(owners, noName._id, false, day(-40));
  await invite(owners, "earlier@acme.test", { asTenantOwner: true });

  const platformOwnerOwned = await subscribed();
  await join(platformOwnerOwned, customer._id, true, day(-10));
  await join(platformOwnerOwned, support._id, false, day(-9));

  const nameless = await subscribed();
  await join(nameless, noName._id, true, day(-10));
  const accountGone = await subscribed();
  await join(accountGone, randomUUID(), true, day(-10));

  const expiredOwner = await subscribed();
  await invite(expiredOwner, "newer@acme.test", { asTenantOwner: true });
  await invite(expiredOwner, "older@acme.test", {
    asTenantOwner: true,
    createdAt: day(-9),
    expiresAt: day(-2),
  });

  const invitees = await subscribed();
  await invite(invitees, "resent@acme.test");
  await invite(invitees, "resent@acme.test", {
    creationResolutionId: randomUUID(),
  });
  await invite(invitees, "expired@acme.test", { expiresAt: day(-1) });
  await invite(invitees, support.email);
  await invite(invitees, customer.email, { asTenantOwner: true });

  const paidThenCancelled = await subscribed({ status: "cancelled" });
  await join(paidThenCancelled, first._id, true, day(-10));
  await bill(paidThenCancelled);
  const neverPaid = await subscribed({ status: "suspended" });
  await join(neverPaid, first._id, true, day(-10));
  await bill(neverPaid, { documentType: "credit_note" });
  await bill(neverPaid, { total: 0 });
  await bill(neverPaid, { status: "open" });

  const churned = await subscribed({ status: "cancelled" });
  await publishedAs(churned, { mrrMinor: 7_700 });
  await bill(churned);

  const deleting = await subscribed({ deletionStartedAt: day(-1) });
  const deleted = await subscribed();
  await publishedAs(deleted, {
    billingState: "cancelled",
    deletedAt: day(-1),
  });

  return {
    newestSubscription,
    owners,
    platformOwnerOwned,
    nameless,
    accountGone,
    expiredOwner,
    invitees,
    paidThenCancelled,
    neverPaid,
    churned,
    deleting,
    deleted,
    complimentary: await subscribed({
      planId: FLAT_PLAN,
      stripeSubscriptionId: null,
      isComplimentary: true,
      freeUntil: day(4),
      pendingPlanId: SEAT_PLAN,
    }),
    planGone: await subscribed({ planId: "gone" }),
    unsubscribed: await workspace(),
  };
}

describe("the periodic recomputation", () => {
  it("publishes the rows the recomputation of each workspace publishes", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    try {
      const ids = await everyRule();
      const model = GetModel(TenantBillingStateModel);
      const before = await model.getAll();

      await recomputeAllTenantBillingStates();
      const inBulk = await publishedRows();
      await model.table.delete().run();
      await model.insert(before);
      for (const tenantId of Object.values(ids))
        await recomputeTenantBillingState(tenantId);

      expect(inBulk).toEqual(await publishedRows());
      expect(inBulk.has(ids.deleting)).toBe(false);
      const expected: [string, Partial<TenantBillingState>][] = [
        [ids.newestSubscription, { planName: "Flat", ownerStatus: "none" }],
        [ids.owners, { ownerName: "First Owner", members: 3, seats: 4 }],
        [ids.platformOwnerOwned, { ownerName: "Invitee", members: 1 }],
        [ids.nameless, { ownerStatus: "joined", ownerName: null }],
        [ids.accountGone, { ownerStatus: "joined", ownerEmail: null }],
        [
          ids.expiredOwner,
          { ownerStatus: "expired", ownerEmail: "older@acme.test", seats: 1 },
        ],
        [ids.invitees, { members: 0, seats: 2, ownerStatus: "invited" }],
        [ids.paidThenCancelled, { previousMrrMinor: SEAT_PRICE_MINOR }],
        [ids.neverPaid, { previousMrrMinor: 0 }],
        [ids.churned, { previousMrrMinor: 7_700, stateSince: NOW }],
        [ids.deleted, { deletedAt: day(-1), updatedAt: day(-2) }],
        [ids.complimentary, { billingState: "free", renewsAt: day(4) }],
        [ids.planGone, { billingState: "active", planId: null }],
        [ids.unsubscribed, { billingState: "free", stateSince: NOW }],
      ];
      for (const [tenantId, fields] of expected)
        expect(inBulk.get(tenantId)).toMatchObject(fields);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks as many queries for ten workspaces as for two", async () => {
    const tables = [
      tenantsTableName,
      tenantBillingStateTableName,
      USERS_TABLE_NAME,
      tenantSubscriptionsTableName,
      tenantMembersTableName,
      USER_INVITES_TABLE_NAME,
      plansTableName,
      billingSettingsTableName,
      invoicesTableName,
    ];
    const passQueries = async (): Promise<number[]> => {
      const before = tables.map((table) => gate.reads(table));
      await recomputeAllTenantBillingStates();
      return tables.map((table, at) => gate.reads(table) - (before[at] ?? 0));
    };
    const add = async (count: number): Promise<void> => {
      for (let i = 0; i < count; i++) await subscribed();
      await recomputeAllTenantBillingStates();
    };

    await add(2);
    const forTwo = await passQueries();
    await add(8);

    expect(await passQueries()).toEqual(forTwo);
  });

  it("leaves an unchanged row alone and publishes a changed one with its events", async () => {
    const unchanged = await subscribed();
    const changed = await subscribed();
    await recomputeAllTenantBillingStates();
    const [kept, replaced] = [await rowOf(unchanged), await rowOf(changed)];
    const states = await armTrigger(automation, "saas.billing-state-changed");
    const plans = await armTrigger(automation, "saas.plan-changed");

    await GetModel(TenantSubscriptionModel, changed).update(changed, {
      status: "past_due",
      planId: FLAT_PLAN,
    });
    await recomputeAllTenantBillingStates();

    expect(await rowOf(unchanged)).toEqual(kept);
    expect(await rowOf(changed)).toMatchObject({
      billingState: "past_due",
      planId: FLAT_PLAN,
      mrrMinor: FLAT_PRICE_MINOR,
    });
    expect((await rowOf(changed))?.revision).not.toBe(replaced?.revision);
    expect(states).toEqual([
      expect.objectContaining({
        tenantId: changed,
        fromState: "active",
        toState: "past_due",
      }),
    ]);
    expect(plans).toEqual([
      expect.objectContaining({ tenantId: changed, direction: "upgrade" }),
    ]);
  });

  it("publishes a row whose deletion date is missing, which readers skip", async () => {
    const tenantId = await subscribed();
    await recomputeAllTenantBillingStates();
    const { deletedAt: _, ...undated } = defined(await rowOf(tenantId));
    const { table } = GetModel(TenantBillingStateModel);
    await table.get(tenantId).delete().run();
    await table.insert(undated).run();

    await recomputeAllTenantBillingStates();

    expect((await rowOf(tenantId))?.deletedAt).toBeNull();
  });
});

describe("the periodic recomputation beside other writers", () => {
  it("reads the published rows before anything they are derived from", async () => {
    await subscribed();
    const sources = [
      tenantSubscriptionsTableName,
      tenantMembersTableName,
      USER_INVITES_TABLE_NAME,
      USERS_TABLE_NAME,
      plansTableName,
      billingSettingsTableName,
    ];
    const readsOf = (tables: string[]): number[] =>
      tables.map((table) => gate.reads(table));
    const [rowReads = 0] = readsOf([tenantBillingStateTableName]);
    const before = readsOf(sources);
    const rows = gate.hold(tenantBillingStateTableName);

    const pass = recomputeAllTenantBillingStates();
    await vi.waitFor(() => {
      expect(gate.reads(tenantBillingStateTableName)).toBe(rowReads + 1);
    });
    await new Promise<void>((resolve) => setTimeout(resolve, SETTLE_MS));
    const early = readsOf(sources);
    rows.release();
    await pass;

    expect(early).toEqual(before);
  });

  it("keeps a publication that lands before its own write", async () => {
    const tenantId = await subscribed();
    await recomputeAllTenantBillingStates();
    const subscriptions = GetModel(TenantSubscriptionModel, tenantId);
    await subscriptions.update(tenantId, { status: "past_due" });
    const events = await armTrigger(automation, "saas.billing-state-changed");
    const model = GetModel(TenantBillingStateModel);
    const upsert = model.upsertForTenant.bind(model);
    vi.spyOn(model, "upsertForTenant").mockImplementationOnce(
      async (...publication) => {
        await subscriptions.update(tenantId, { status: "suspended" });
        await recomputeTenantBillingState(tenantId);
        return upsert(...publication);
      },
    );

    await recomputeAllTenantBillingStates();

    expect((await rowOf(tenantId))?.billingState).toBe("suspended");
    expect(events).toEqual([
      expect.objectContaining({ fromState: "active", toState: "suspended" }),
    ]);
  });

  it("neither publishes nor announces a workspace already deleted", async () => {
    const tenantId = await subscribed();
    await publishedAs(tenantId, {
      billingState: "cancelled",
      deletedAt: day(-1),
    });
    const tombstone = await rowOf(tenantId);
    const events = await armTrigger(automation, "saas.billing-state-changed");

    await recomputeAllTenantBillingStates();

    expect(await rowOf(tenantId)).toEqual(tombstone);
    expect(events).toEqual([]);
  });

  it("does not bring back a workspace deleted before its first publication", async () => {
    const tenantId = await subscribed();
    const model = GetModel(TenantBillingStateModel);
    const upsert = model.upsertForTenant.bind(model);
    vi.spyOn(model, "upsertForTenant").mockImplementationOnce(
      async (...publication) => {
        await model.deleteForTenant(tenantId);
        return upsert(...publication);
      },
    );

    await recomputeAllTenantBillingStates();

    const row = await rowOf(tenantId);
    expect(row?.billingState).toBe("cancelled");
    expect(row?.deletedAt).toBeInstanceOf(Date);
  });
});
