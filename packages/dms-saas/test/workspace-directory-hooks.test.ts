import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { UserModel } from "@antelopejs/interface-dms/auth/db";
import { USERS_TABLE_NAME } from "@antelopejs/interface-dms/auth/db/tables/users.table";
import { TenantModel, UserInviteModel } from "@antelopejs/interface-dms/db";
import { ExecuteHooks, Hook } from "@antelopejs/interface-dms/hooks";
import { describe, expect, it, vi } from "vitest";
import { recomputeAllTenantBillingStates } from "../src/billing-state";
import { registerWorkspaceDirectoryHooks } from "../src/billing-state/directory-hooks";
import { type TenantBillingState, TenantBillingStateModel } from "../src/db";
import { addTenantMember, createUser } from "./helpers/dms";
import { captureLogs } from "./helpers/logging";
import { useMongoDatabase } from "./helpers/mongo";
import { useQueryGate } from "./helpers/query-gate";

useMongoDatabase();
const gate = useQueryGate();
const logs = captureLogs();
registerWorkspaceDirectoryHooks();

const INVITEE_EMAIL = "a@b.c";
const INVITATION_LIFETIME_MS = 86_400_000;

/** Waits until the directory row the hooks publish for the tenant holds `fields`. */
async function expectDirectoryRow(
  tenantId: string,
  fields: Partial<TenantBillingState>,
): Promise<void> {
  await vi.waitFor(async () => {
    expect(
      await GetModel(TenantBillingStateModel).findByTenant(tenantId),
    ).toMatchObject(fields);
  });
}

/** Stores a pending invitation of the invitee to the tenant, as the DMS does. */
async function invite(tenantId: string): Promise<string> {
  const inviteId = randomUUID();
  const now = Date.now();
  await GetModel(UserInviteModel, tenantId).insert({
    _id: inviteId,
    createdAt: new Date(now),
    email: INVITEE_EMAIL,
    firstname: null,
    lastname: null,
    roles_ids: [],
    language: "en",
    token: randomUUID(),
    asTenantOwner: false,
    expiresAt: new Date(now + INVITATION_LIFETIME_MS),
    extensions: null,
  });
  return inviteId;
}

describe("workspace directory hooks", () => {
  it("leaves out the members being removed, at once", async () => {
    const tenantId = randomUUID();
    const departing = await createUser({ name: "Departing Owner" });
    await addTenantMember(tenantId, departing, true);
    await addTenantMember(tenantId, await createUser(), false);

    await ExecuteHooks(Hook.MEMBER_REMOVED, {
      tenantId,
      userIds: [departing._id],
    });

    await expectDirectoryRow(tenantId, {
      members: 1,
      seats: 1,
      ownerStatus: "none",
      ownerEmail: null,
    });
  });

  it("releases the seat of a cancelled invitation, not of a resent one", async () => {
    const tenantId = randomUUID();
    await addTenantMember(tenantId, await createUser(), true);
    const inviteId = await invite(tenantId);

    await ExecuteHooks(Hook.INVITE_DELETED, {
      tenantId,
      inviteId,
      email: INVITEE_EMAIL,
      reason: "cancelled",
    });
    await expectDirectoryRow(tenantId, { members: 1, seats: 1 });

    await ExecuteHooks(Hook.INVITE_DELETED, {
      tenantId,
      inviteId,
      email: INVITEE_EMAIL,
      reason: "resent",
    });
    await expectDirectoryRow(tenantId, { members: 1, seats: 2 });
  });
});

describe("the periodic recomputation", () => {
  it("reads the platform owners once for every workspace, anew on each pass", async () => {
    const admin = await createUser({ owner: true });
    const colleague = await createUser();
    const tenantIds = [randomUUID(), randomUUID(), randomUUID()];
    for (const tenantId of tenantIds) {
      await GetModel(TenantModel).insert({ _id: tenantId, name: tenantId });
      await addTenantMember(tenantId, admin);
      await addTenantMember(tenantId, colleague);
    }
    const users = gate.reads(USERS_TABLE_NAME);

    await recomputeAllTenantBillingStates();

    expect(gate.reads(USERS_TABLE_NAME) - users).toBe(1);
    for (const tenantId of tenantIds)
      await expectDirectoryRow(tenantId, { members: 1, seats: 1 });

    await GetModel(UserModel).update(colleague._id, { owner: true });
    await recomputeAllTenantBillingStates();

    for (const tenantId of tenantIds)
      await expectDirectoryRow(tenantId, { members: 0, seats: 0 });
  });

  it("publishes every other workspace when one cannot be published", async () => {
    const [stuck, next] = [randomUUID(), randomUUID()];
    const states = GetModel(TenantBillingStateModel);
    await GetModel(TenantModel).insert({ _id: stuck, name: stuck });
    await GetModel(TenantModel).insert({ _id: next, name: next });
    await states.table
      .insert({
        _id: stuck,
        tenantId: stuck,
        billingState: "active",
        deletedAt: null,
      })
      .run();

    await recomputeAllTenantBillingStates();

    expect((await states.findByTenant(next))?.billingState).toBe("free");
    expect(logs.at("ERROR")).toEqual([
      [expect.stringContaining(stuck), expect.any(Error)],
    ]);
  });
});
