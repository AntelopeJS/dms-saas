import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { TenantMemberModel } from "@antelopejs/interface-dms/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  notifyTenantMembers,
  notifyTenantOwners,
} from "../src/notifications/recipients";
import { freeWorkspaceExpiredSubject } from "../src/notifications/subjects";
import { addTenantMember, createUser } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { implementNotificationCore } from "./helpers/notification-core";

useMongoDatabase();
const core = implementNotificationCore();

const payload = {
  eventId: "expiry:subscription-a:2026-09-10",
  icon: "i-ph-hourglass",
  title: "Expired",
  description: "Complimentary access expired.",
  linkTo: "/billing",
};

/**
 * The recipients, link and event key of each send core received, in order.
 * Recipients are sorted: a member read without `orderBy` has no row order.
 */
function keyedSends() {
  return core.sendToUsers.mock.calls.map(
    ([userIds, data, , idempotencyKey]) => ({
      userIds: userIds.toSorted(),
      linkTo: data.linkTo,
      idempotencyKey,
    }),
  );
}

function sendTo(userIds: string[]) {
  return {
    userIds: userIds.toSorted(),
    linkTo: payload.linkTo,
    idempotencyKey: payload.eventId,
  };
}

/** A workspace with two members, neither of them its owner. */
async function createWorkspace() {
  const tenantId = randomUUID();
  const members = [await createUser(), await createUser()];
  for (const member of members) await addTenantMember(tenantId, member);
  return { tenantId, memberIds: members.map((member) => member._id) };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("durable notification event forwarding", () => {
  it("forwards overlapping deliveries with the same event identity to core", async () => {
    const { tenantId, memberIds } = await createWorkspace();

    await Promise.all([
      notifyTenantMembers(tenantId, freeWorkspaceExpiredSubject, payload),
      notifyTenantMembers(tenantId, freeWorkspaceExpiredSubject, payload),
    ]);
    expect(keyedSends()).toEqual([sendTo(memberIds), sendTo(memberIds)]);
    expect(core.sendToUser).not.toHaveBeenCalled();
  });

  it("propagates partial delivery failure and retries the full recipient set", async () => {
    const { tenantId, memberIds } = await createWorkspace();
    const error = new Error("second recipient unavailable");
    core.sendToUsers.mockRejectedValueOnce(error);
    await expect(
      notifyTenantMembers(tenantId, freeWorkspaceExpiredSubject, payload),
    ).rejects.toBe(error);
    await notifyTenantMembers(tenantId, freeWorkspaceExpiredSubject, payload);
    expect(keyedSends()).toEqual([sendTo(memberIds), sendTo(memberIds)]);
  });

  it("propagates recipient resolution failure without consuming the event", async () => {
    const { tenantId } = await createWorkspace();
    const owner = await createUser();
    await addTenantMember(tenantId, owner, true);
    const error = new Error("owners unavailable");
    vi.spyOn(
      GetModel(TenantMemberModel, tenantId),
      "listOwners",
    ).mockRejectedValueOnce(error);
    await expect(
      notifyTenantOwners(tenantId, freeWorkspaceExpiredSubject, payload),
    ).rejects.toBe(error);
    expect(core.sendToUsers).not.toHaveBeenCalled();
    await notifyTenantOwners(tenantId, freeWorkspaceExpiredSubject, payload);
    expect(keyedSends()).toEqual([sendTo([owner._id])]);
  });
});
