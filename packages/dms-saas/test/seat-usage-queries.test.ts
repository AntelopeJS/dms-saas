/**
 * Seat usage counts in the database query, on one fixture that holds each
 * rule's edge.
 *
 * @module
 */
import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import {
  TenantMemberModel,
  type UserInvite,
  UserInviteModel,
} from "@antelopejs/interface-dms/db";
import { beforeAll, describe, expect, it } from "vitest";
import { countSeatedUsers, getSeatUsage } from "../src/plans/seat-capacity";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlatformOwner, insertUser } from "./helpers/seat-users";

useMongoDatabase();

const DAY_MS = 86_400_000;

function supportEntry(user: User) {
  return { userId: user._id, name: user.name, email: user.email };
}

interface Fixture {
  tenantId: string;
  owner: string;
  coOwner: string;
  member: string;
  support: User;
  departingSupport: User;
  customerPlatformOwner: User;
  invitedPlatformOwner: User;
}

function membership(userId: string, isTenantOwner: boolean) {
  return {
    _id: randomUUID(),
    userId,
    roleIds: [],
    isTenantOwner,
    joinedAt: new Date(),
    invitedBy: null,
  };
}

function invitation(
  email: string,
  expiresInDays: number,
  extra: Partial<UserInvite> = {},
) {
  return {
    _id: randomUUID(),
    createdAt: new Date(),
    email,
    roles_ids: [],
    language: "en",
    token: randomUUID(),
    asTenantOwner: false,
    expiresAt: new Date(Date.now() + expiresInDays * DAY_MS),
    ...extra,
  };
}

let fixture: Fixture;

beforeAll(async () => {
  const tenantId = randomUUID();
  const owner = await insertUser(`${randomUUID()}@acme.test`);
  const coOwner = await insertUser(`${randomUUID()}@acme.test`);
  const member = await insertUser(`${randomUUID()}@acme.test`);
  const support = await insertPlatformOwner();
  const departingSupport = await insertPlatformOwner();
  const customerPlatformOwner = await insertPlatformOwner();
  const invitedPlatformOwner = await insertPlatformOwner();
  const ownerInvitedPlatformOwner = await insertPlatformOwner();
  await GetModel(TenantMemberModel, tenantId).insert([
    membership(owner, true),
    membership(support._id, false),
    membership(member, false),
    membership(customerPlatformOwner._id, true),
    membership(departingSupport._id, false),
    membership(coOwner, true),
  ]);
  await GetModel(UserInviteModel, tenantId).insert([
    invitation("lea@acme.test", 3),
    invitation("resent@acme.test", 3),
    invitation("resent@acme.test", 5, { creationResolutionId: randomUUID() }),
    invitation("expired@acme.test", -1),
    invitation("released@acme.test", 2),
    invitation(invitedPlatformOwner.email, 2),
    invitation(ownerInvitedPlatformOwner.email, 2, { asTenantOwner: true }),
  ]);
  await GetModel(UserInviteModel, randomUUID()).insert([
    invitation("other-workspace@acme.test", 3),
  ]);
  fixture = {
    tenantId,
    owner,
    coOwner,
    member,
    support,
    departingSupport,
    customerPlatformOwner,
    invitedPlatformOwner,
  };
});

describe("seat usage in the database query", () => {
  it("counts the whole workspace, leaving platform support out of seats", async () => {
    const usage = await getSeatUsage(fixture.tenantId);

    expect(usage).toMatchObject({
      members: 4,
      pendingInvites: 4,
      occupied: 8,
    });
    expect(
      usage.platformSupport.toSorted((left, right) =>
        left.userId.localeCompare(right.userId),
      ),
    ).toEqual(
      [
        supportEntry(fixture.support),
        supportEntry(fixture.departingSupport),
      ].toSorted((left, right) => left.userId.localeCompare(right.userId)),
    );
  });

  it("drops a released invitee and departing members from the counts", async () => {
    const departing = [fixture.member, fixture.departingSupport._id];
    const released = " Released@ACME.test ";

    const usage = await getSeatUsage(fixture.tenantId, released, departing);

    expect(usage).toEqual({
      members: 3,
      pendingInvites: 3,
      occupied: 6,
      platformSupport: [supportEntry(fixture.support)],
    });
  });

  it("counts the seats a set of members holds, repeats included", async () => {
    const userIds = [
      fixture.owner,
      fixture.support._id,
      fixture.member,
      fixture.member,
      fixture.customerPlatformOwner._id,
      fixture.support._id,
    ];

    expect(await countSeatedUsers(fixture.tenantId, userIds)).toBe(4);
  });

  it("counts an empty workspace as holding no seat", async () => {
    const empty = randomUUID();

    expect(await getSeatUsage(empty)).toEqual({
      members: 0,
      pendingInvites: 0,
      occupied: 0,
      platformSupport: [],
    });
    expect(await countSeatedUsers(empty, [])).toBe(0);
  });
});
