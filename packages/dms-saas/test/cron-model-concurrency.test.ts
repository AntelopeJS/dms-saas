import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import {
  GetModel,
  triggerEvent,
} from "@antelopejs/interface-database-decorators";
import type { DeepPartial } from "@antelopejs/interface-database/staged-query";
import {
  Segment,
  SegmentModel,
  StripeWebhookEventModel,
  TenantBillingStateModel,
  TenantSubscriptionModel,
  UserSegmentModel,
} from "../src/db";
import { deliverSubscriptionCronNotifications } from "../src/crons/subscription-notifications";
import { freeWorkspaceExpiredSubject } from "../src/notifications/subjects";
import {
  BEFORE,
  CUTOFF,
  subscriptionFixture,
} from "./helpers/subscription-fixture";
import { implementNotificationCore } from "./helpers/notification-core";
import { defined } from "./helpers/defined";
import { useMongoDatabase } from "./helpers/mongo";
import { EMPTY_DIRECTORY } from "./helpers/workspace-directory";

useMongoDatabase();
const core = implementNotificationCore();

const CONTENDERS = 12;

afterEach(() => vi.restoreAllMocks());
beforeEach(async () => {
  await GetModel(TenantSubscriptionModel, CROSS_INSTANCE).table.delete().run();
  await GetModel(SegmentModel).table.delete().run();
  await GetModel(UserSegmentModel).table.delete().run();
  await GetModel(TenantBillingStateModel).table.delete().run();
  await GetModel(StripeWebhookEventModel).table.delete().run();
});

async function segmentFixture() {
  const model = GetModel(SegmentModel);
  const [id] = await model.insert({
    name: "Test",
    conditions: { logical: "and", conditions: [] },
    estimatedCount: 0,
    countHistory: [],
    lastEvaluationMs: null,
  });
  return defined(await model.get(id));
}

describe("subscription cron revision fencing on Mongo", () => {
  it("commits one expiry intent under overlap and replays a failed delivery", async () => {
    const { model, id, tenantId, ownerId } = await subscriptionFixture();
    await Promise.all(
      Array.from({ length: CONTENDERS }, () => model.expireFree(id, CUTOFF)),
    );
    const expired = defined(await model.get(id));
    expect(expired.status).toBe("past_due");
    expect(expired.cronNotification).toEqual({
      kind: "free_expired",
      eventId: JSON.stringify(["free_expired", id, BEFORE.toISOString()]),
    });
    core.sendToUsers.mockRejectedValueOnce(new Error("recipient failed"));
    await deliverSubscriptionCronNotifications("free_expired");
    expect((await model.get(id))?.cronNotification).toEqual(
      expired.cronNotification,
    );
    await deliverSubscriptionCronNotifications("free_expired");
    expect((await model.get(id))?.cronNotification).toBeNull();
    expect(core.sendToUsers).toHaveBeenCalledTimes(2);
    expect(core.sendToUsers.mock.calls[1]).toEqual(
      core.sendToUsers.mock.calls[0],
    );
    expect(core.sendToUsers.mock.calls[0]).toEqual([
      [ownerId],
      expect.objectContaining({ subject: freeWorkspaceExpiredSubject }),
      undefined,
      JSON.stringify([tenantId, expired.cronNotification?.eventId]),
      expect.anything(),
    ]);
  });

  it("suppresses an obsolete notice after payment rather than notifying an active tenant", async () => {
    const { model, id } = await subscriptionFixture();
    await model.expireFree(id, CUTOFF);
    await model.update(id, { status: "active", stripeSubscriptionId: "paid" });
    await deliverSubscriptionCronNotifications("free_expired");
    expect(core.sendToUsers).not.toHaveBeenCalled();
    expect((await model.get(id))?.cronNotification).toBeNull();
  });

  it("does not let a failed obsolete expiry notice block suspension", async () => {
    const { model, id } = await subscriptionFixture({
      status: "past_due",
      pastDueSince: BEFORE,
      cronNotification: { kind: "free_expired", eventId: "older-expiry" },
    });
    await model.suspendPastDue(id, CUTOFF);
    expect(await model.get(id)).toMatchObject({
      status: "suspended",
      cronNotification: { kind: "suspended" },
    });
  });

  it("does not overwrite a payment committed after the candidate reread", async () => {
    const { model, id } = await subscriptionFixture();
    const mutate = model.mutateRevision.bind(model);
    vi.spyOn(model, "mutateRevision").mockImplementationOnce(
      async (current, patch) => {
        await mutate(current, { stripeSubscriptionId: "paid" });
        return mutate(current, patch);
      },
    );
    await model.expireFree(id, CUTOFF);
    expect(await model.get(id)).toMatchObject({
      status: "active",
      stripeSubscriptionId: "paid",
      cronNotification: null,
    });
  });
});

describe("subscription cron revision fencing on Mongo", () => {
  it("retains an intent across lost acknowledgement without blindly retrying the mutation", async () => {
    const { model, id } = await subscriptionFixture();
    const mutate = model.mutateRevision.bind(model);
    const spy = vi
      .spyOn(model, "mutateRevision")
      .mockImplementationOnce(async (current, patch) => {
        await mutate(current, patch);
        return "unknown";
      });
    await expect(model.expireFree(id, CUTOFF)).rejects.toThrow("unknown");
    expect(spy).toHaveBeenCalledOnce();
    await deliverSubscriptionCronNotifications("free_expired");
    expect((await model.get(id))?.cronNotification).toBeNull();
  });

  it("checks the suspension cutoff and blocks busy or deleting subscriptions", async () => {
    const eligible = await subscriptionFixture({
      status: "past_due",
      pastDueSince: BEFORE,
    });
    const boundary = await subscriptionFixture({
      status: "past_due",
      pastDueSince: CUTOFF,
    });
    const busy = await subscriptionFixture({
      status: "past_due",
      pastDueSince: BEFORE,
      domainTransition: {
        operationId: "reactivate",
        kind: "reactivate",
        targetPlanId: null,
        requestedAt: CUTOFF,
      },
    });
    const deleting = await subscriptionFixture({
      status: "past_due",
      pastDueSince: BEFORE,
      deletionStartedAt: BEFORE,
    });
    for (const item of [eligible, boundary, busy, deleting])
      await item.model.suspendPastDue(item.id, CUTOFF);
    expect((await eligible.model.get(eligible.id))?.status).toBe("suspended");
    for (const item of [boundary, busy, deleting])
      expect((await item.model.get(item.id))?.status).toBe("past_due");
  });

  it("rediscovers an admitted deletion even after its updatedAt moves beyond retention cutoff", async () => {
    const { model, id } = await subscriptionFixture({ status: "cancelled" });
    await model.table.get(id).update({ updatedAt: BEFORE }).run();
    const admitted = await model.beginCancelledDeletion(id, CUTOFF);
    expect(admitted?.deletionStartedAt).toBeInstanceOf(Date);
    expect(
      (await model.findCancelledUpdatedBefore(BEFORE)).map((row) => row._id),
    ).toContain(id);
    await expect(model.update(id, { status: "active" })).rejects.toThrow();
    const deletion = defined(admitted);
    await model.finishDeletion(deletion);
    await model.finishDeletion(deletion);
    expect(await model.get(id)).toBeUndefined();
  });

  it("arbitrates reactivation and deletion before either can perform external effects", async () => {
    const { model, id } = await subscriptionFixture({ status: "cancelled" });
    await model.table.get(id).update({ updatedAt: BEFORE }).run();
    const snapshot = defined(await model.get(id));
    const results = await Promise.allSettled([
      model.beginCancelledDeletion(id, CUTOFF),
      model.beginTransition(snapshot, {
        operationId: "reactivate",
        kind: "reactivate",
        targetPlanId: null,
        requestedAt: CUTOFF,
      }),
    ]);
    const current = defined(await model.get(id));
    expect(Boolean(current.deletionStartedAt)).not.toBe(
      Boolean(current.domainTransition),
    );
    expect(results.some((result) => result.status === "fulfilled")).toBe(true);
  });
});

describe("billing publication and tombstones on Mongo", () => {
  it("has one canonical row under overlapping first publication", async () => {
    const model = GetModel(TenantBillingStateModel);
    const outcomes = await Promise.all(
      Array.from({ length: CONTENDERS }, () =>
        model.upsertForTenant("tenant-a", "active", undefined, EMPTY_DIRECTORY),
      ),
    );
    expect(outcomes.filter(Boolean)).toHaveLength(1);
    expect(await model.getAll()).toHaveLength(1);
    expect(await model.findByTenant("tenant-a")).toMatchObject({
      _id: "tenant-a",
      billingState: "active",
    });
    expect(await model.countByState("active")).toBe(1);
    expect(await model.countByState("suspended")).toBe(0);
  });

  it("rejects stale publication and prevents recreation after deletion", async () => {
    const model = GetModel(TenantBillingStateModel);
    await model.upsertForTenant(
      "tenant-a",
      "active",
      undefined,
      EMPTY_DIRECTORY,
    );
    const stale = await model.findByTenant("tenant-a");
    await model.upsertForTenant(
      "tenant-a",
      "suspended",
      stale,
      EMPTY_DIRECTORY,
    );
    expect(
      await model.upsertForTenant("tenant-a", "free", stale, EMPTY_DIRECTORY),
    ).toBe(false);
    await model.deleteForTenant("tenant-a");
    expect(
      await model.upsertForTenant(
        "tenant-a",
        "active",
        undefined,
        EMPTY_DIRECTORY,
      ),
    ).toBe(false);
    expect(await model.countByState("cancelled")).toBe(0);
    expect((await model.findByTenant("tenant-a"))?.deletedAt).toBeInstanceOf(
      Date,
    );
  });
});

describe("complete segment generations on Mongo", () => {
  it("seeds a revision on a segment the data API writes through the raw table", async () => {
    const model = GetModel(SegmentModel);
    const row: DeepPartial<Segment> = {
      name: "Raw",
      conditions: { logical: "and", conditions: [] },
      estimatedCount: 0,
      countHistory: [],
      lastEvaluationMs: null,
    };
    Reflect.setPrototypeOf(row, Segment.prototype);
    triggerEvent(row, "insert");
    const [id] = await model.table.insert(row).run();
    const segment = defined(await model.get(id));
    expect(segment.revision).toBeTypeOf("string");
    await GetModel(UserSegmentModel).replaceForSegment(segment, ["a"], CUTOFF);
    expect((await model.get(id))?.estimatedCount).toBe(1);
  });

  it("publishes one complete membership set and count under overlap", async () => {
    const segment = await segmentFixture();
    const links = GetModel(UserSegmentModel);
    await Promise.all([
      links.replaceForSegment(segment, ["a", "b", "c"], CUTOFF),
      links.replaceForSegment(segment, ["d"], CUTOFF),
    ]);
    const users = (await links.listBySegment(segment._id))
      .map((row) => row.userId)
      .sort();
    expect([["a", "b", "c"], ["d"]]).toContainEqual(users);
    expect(
      (await GetModel(SegmentModel).get(segment._id))?.estimatedCount,
    ).toBe(users.length);
    expect(await links.getAll()).toHaveLength(users.length);
  });

  it("keeps the published generation through partial insertion and retries", async () => {
    const segment = await segmentFixture();
    const links = GetModel(UserSegmentModel);
    await links.replaceForSegment(segment, ["old"], BEFORE);
    const current = defined(await GetModel(SegmentModel).get(segment._id));
    const insert = links.insert.bind(links);
    vi.spyOn(links, "insert").mockImplementationOnce(async (rows) => {
      await insert(Array.isArray(rows) ? rows.slice(0, 1) : rows);
      throw new Error("partial insert");
    });
    await expect(
      links.replaceForSegment(current, ["new-a", "new-b"], CUTOFF),
    ).rejects.toThrow("partial insert");
    expect(
      (await links.listBySegment(segment._id)).map((row) => row.userId),
    ).toEqual(["old"]);
    expect(await links.listByUser("new-a")).toEqual([]);
    await links.replaceForSegment(current, ["new-a", "new-b"], CUTOFF);
    expect(
      (await links.listBySegment(segment._id)).map((row) => row.userId).sort(),
    ).toEqual(["new-a", "new-b"]);
    expect(
      (await links.listByUser("new-a")).map((row) => row.segmentId),
    ).toEqual([segment._id]);
    expect(await links.listByUser("old")).toEqual([]);
    expect(await links.getAll()).toHaveLength(2);
  });
});

describe("complete segment generations on Mongo", () => {
  it("does not publish a generation based on edited conditions", async () => {
    const segment = await segmentFixture();
    const links = GetModel(UserSegmentModel);
    await GetModel(SegmentModel).update(segment._id, {
      conditions: { logical: "or", conditions: [] },
    });
    await links.replaceForSegment(segment, ["stale"], CUTOFF);
    expect(await links.listBySegment(segment._id)).toEqual([]);
    expect(await links.getAll()).toEqual([]);
  });

  it("does not publish a generation based on conditions the data API edited", async () => {
    const segment = await segmentFixture();
    const links = GetModel(UserSegmentModel);
    const model = GetModel(SegmentModel);
    const patch: DeepPartial<Segment> = {
      conditions: { logical: "or", conditions: [] },
    };
    Reflect.setPrototypeOf(patch, Segment.prototype);
    triggerEvent(patch, "update");
    await model.table.get(segment._id).update(patch).run();
    expect((await model.get(segment._id))?.revision).not.toBe(segment.revision);
    await links.replaceForSegment(segment, ["stale"], CUTOFF);
    expect(await links.listBySegment(segment._id)).toEqual([]);
    expect(await links.getAll()).toEqual([]);
  });

  it("retries a reader when publication and cleanup change its generation", async () => {
    const segment = await segmentFixture();
    const links = GetModel(UserSegmentModel);
    await links.replaceForSegment(segment, ["old"], BEFORE);
    const current = defined(await GetModel(SegmentModel).get(segment._id));
    const getBy = links.getBy.bind(links);
    vi.spyOn(links, "getBy").mockImplementationOnce(async (index, ...keys) => {
      const rows = await getBy(index, ...keys);
      await links.replaceForSegment(current, ["new"], CUTOFF);
      return rows;
    });
    expect(
      (await links.listBySegment(segment._id)).map((row) => row.userId),
    ).toEqual(["new"]);
  });

  it("does not collect generations published while the cleanup scan is in flight", async () => {
    const segment = await segmentFixture();
    const links = GetModel(UserSegmentModel);
    const getBy = links.getBy.bind(links);
    vi.spyOn(links, "getBy").mockImplementationOnce(async (index, ...keys) => {
      await links.replaceForSegment(segment, ["middle"], BEFORE);
      const current = defined(await GetModel(SegmentModel).get(segment._id));
      await links.replaceForSegment(current, ["latest"], CUTOFF);
      return getBy(index, ...keys);
    });
    await links.cleanupUnpublishable(segment._id);
    expect(
      (await links.listBySegment(segment._id)).map((row) => row.userId),
    ).toEqual(["latest"]);
  });
});

describe("unchanged segment recomputes on Mongo", () => {
  const links = () => GetModel(UserSegmentModel);
  const rowIds = async () =>
    (await links().getAll()).map((row) => row._id).sort();
  const members = async (segmentId: string) =>
    (await links().listBySegment(segmentId)).map((row) => row.userId).sort();

  async function publishedFixture(userIds: string[]) {
    const segment = await segmentFixture();
    await links().replaceForSegment(segment, userIds, BEFORE);
    return defined(await GetModel(SegmentModel).get(segment._id));
  }

  it("keeps the rows of unchanged members and publishes the new evaluation", async () => {
    const current = await publishedFixture(["a", "b"]);
    const before = await rowIds();
    await links().replaceForSegment(current, ["b", "a"], CUTOFF, {
      durationMs: 7,
    });
    expect(await rowIds()).toEqual(before);
    expect(await GetModel(SegmentModel).get(current._id)).toMatchObject({
      membershipGeneration: current.membershipGeneration,
      estimatedCount: 2,
      lastEvaluatedAt: CUTOFF,
      lastEvaluationMs: 7,
    });
    expect((await links().listByUser("a"))[0]?.evaluatedAt).toEqual(CUTOFF);
  });

  it.each([false, true])(
    "writes a new generation when another member matches at the same count (one erased: %s)",
    async (erased) => {
      const current = await publishedFixture(["a", "b"]);
      if (erased) await links().table.getAll("b", "userId").delete().run();
      await links().replaceForSegment(current, ["a", "c"], CUTOFF);
      expect(await members(current._id)).toEqual(["a", "c"]);
      expect(await links().getAll()).toHaveLength(2);
    },
  );

  it("lets an edit made during an unchanged recompute win", async () => {
    const current = await publishedFixture(["a"]);
    const segments = GetModel(SegmentModel);
    const publish = segments.publishMemberships.bind(segments);
    vi.spyOn(segments, "publishMemberships").mockImplementationOnce(
      async (...args) => {
        await segments.update(current._id, {
          conditions: { logical: "or", conditions: [] },
        });
        return publish(...args);
      },
    );
    await links().replaceForSegment(current, ["a"], CUTOFF);
    expect(await segments.get(current._id)).toMatchObject({
      conditions: { logical: "or" },
      lastEvaluatedAt: BEFORE,
    });
    expect(await members(current._id)).toEqual(["a"]);
  });

  it("collects the rows of a crashed run when the members did not change", async () => {
    const current = await publishedFixture(["a"]);
    const before = await rowIds();
    await links().insert({
      _id: "crashed",
      userId: "x",
      segmentId: current._id,
      evaluatedAt: BEFORE,
      generation: "crashed",
      revision: "crashed",
      sourceRevision: current.revision,
    });
    await links().replaceForSegment(current, ["a"], CUTOFF);
    expect(await rowIds()).toEqual(before);
  });
});

describe("terminal-only webhook cleanup on Mongo", () => {
  it("does not delete a terminal candidate modified after its reread", async () => {
    const model = GetModel(StripeWebhookEventModel);
    await model.insert({
      _id: "changed",
      result: "success",
      processedAt: BEFORE,
      revision: randomUUID(),
    });
    const get = model.get.bind(model);
    vi.spyOn(model, "get").mockImplementationOnce(async (id) => {
      const stale = await get(id);
      await model.markResult(
        id,
        defined(defined(stale).revision),
        "reconciliation_required",
        "manual review needed",
      );
      return stale;
    });
    await model.deleteProcessedBefore(CUTOFF);
    expect(await model.get("changed")).toMatchObject({
      result: "reconciliation_required",
    });
  });

  it("retains pending, unresolved and cutoff-boundary rows while overlapping cleanup is idempotent", async () => {
    const model = GetModel(StripeWebhookEventModel);
    await model.insert([
      {
        _id: "old-success",
        result: "success",
        processedAt: BEFORE,
        revision: randomUUID(),
      },
      {
        _id: "old-unresolved",
        result: "reconciliation_required",
        processedAt: BEFORE,
        revision: randomUUID(),
      },
      {
        _id: "old-pending",
        result: "pending",
        processedAt: BEFORE,
        revision: randomUUID(),
      },
      {
        _id: "boundary",
        result: "skipped",
        processedAt: CUTOFF,
        revision: randomUUID(),
      },
    ]);
    await Promise.all([
      model.deleteProcessedBefore(CUTOFF),
      model.deleteProcessedBefore(CUTOFF),
    ]);
    expect((await model.getAll()).map((row) => row._id).sort()).toEqual([
      "boundary",
      "old-pending",
      "old-unresolved",
    ]);
  });
});
