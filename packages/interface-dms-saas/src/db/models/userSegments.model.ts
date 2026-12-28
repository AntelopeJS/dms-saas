import { createHash, randomUUID } from "node:crypto";
import {
  BasicDataModel,
  GetModel,
} from "@antelopejs/interface-database-decorators";
import type { Segment } from "../tables/segments.table";
import { SegmentModel, type SegmentEvaluationStats } from "./segments.model";
import {
  UserSegment,
  userSegmentsTableName,
} from "../tables/userSegments.table";

const SNAPSHOT_ATTEMPTS = 3;

function sameGenerations(before: Segment[], after: Segment[]): boolean {
  const current = new Map(
    after.map((segment) => [segment._id, segment.membershipGeneration]),
  );
  return (
    before.length === after.length &&
    before.every(
      (segment) =>
        current.has(segment._id) &&
        current.get(segment._id) === segment.membershipGeneration,
    )
  );
}

/** Data access for materialized user segment memberships. */
export class UserSegmentModel extends BasicDataModel(
  UserSegment,
  userSegmentsTableName,
) {
  /**
   * The user's published memberships, each dated by its segment's last
   * evaluation, or by its own when the segment has none.
   */
  async listByUser(userId: string): Promise<UserSegment[]> {
    const segments = GetModel(SegmentModel);
    for (let attempt = 0; attempt < SNAPSHOT_ATTEMPTS; attempt++) {
      const before = await segments.getAll();
      const rows = await this.getBy("userId", userId);
      if (!sameGenerations(before, await segments.getAll())) continue;
      const published = new Map(
        before.map((segment) => [segment._id, segment]),
      );
      return rows.flatMap((row) => {
        const segment = published.get(row.segmentId);
        if (!segment || row.generation !== segment.membershipGeneration)
          return [];
        return [
          Object.assign(row, {
            evaluatedAt: segment.lastEvaluatedAt ?? row.evaluatedAt,
          }),
        ];
      });
    }
    throw new Error("Segment publication changed while reading memberships");
  }

  async listBySegment(segmentId: string): Promise<UserSegment[]> {
    const segments = GetModel(SegmentModel);
    for (let attempt = 0; attempt < SNAPSHOT_ATTEMPTS; attempt++) {
      const before = await segments.get(segmentId);
      if (!before) return [];
      const rows = await this.getBy("segmentId", segmentId);
      const after = await segments.get(segmentId);
      if (!after || before.membershipGeneration !== after.membershipGeneration)
        continue;
      return rows.filter(
        (row) => row.generation === before.membershipGeneration,
      );
    }
    throw new Error("Segment publication changed while reading memberships");
  }

  async countBySegment(segmentId: string): Promise<number> {
    return (await this.listBySegment(segmentId)).length;
  }

  /**
   * Writes an immutable generation before atomically publishing its pointer
   * and count. When the users are exactly the members of the published
   * generation, keeps that generation and publishes only the new evaluation.
   */
  async replaceForSegment(
    segment: Segment,
    userIds: readonly string[],
    evaluatedAt: Date,
    stats: SegmentEvaluationStats = {},
  ): Promise<void> {
    const members = [...new Set(userIds)];
    if (await this.republishUnchanged(segment, members, evaluatedAt, stats))
      return;
    const generation = randomUUID();
    if (members.length > 0) {
      await this.insert(
        members.map((userId) => {
          const membership: UserSegment = {
            _id: createHash("sha256")
              .update(JSON.stringify([generation, userId]))
              .digest("hex"),
            userId,
            segmentId: segment._id,
            evaluatedAt,
            generation,
            revision: randomUUID(),
            sourceRevision: segment.revision,
          };
          return membership;
        }),
      );
    }
    await GetModel(SegmentModel).publishMemberships(
      segment,
      generation,
      members.length,
      evaluatedAt,
      stats,
    );
    await this.cleanupUnpublishable(segment._id);
  }

  /**
   * Publishes the evaluation on the published generation when `members` are
   * exactly its stored members, and tells whether they were.
   */
  private async republishUnchanged(
    segment: Segment,
    members: readonly string[],
    evaluatedAt: Date,
    stats: SegmentEvaluationStats,
  ): Promise<boolean> {
    const published = segment.membershipGeneration;
    if (published === undefined || members.length !== segment.estimatedCount)
      return false;
    const rows = await this.table
      .getAll(segment._id, "segmentId")
      .pluck("_id", "userId", "generation", "sourceRevision")
      .run();
    const stored = new Set(
      rows
        .filter((row) => row.generation === published)
        .map((row) => row.userId),
    );
    if (
      stored.size !== members.length ||
      !members.every((userId) => stored.has(userId))
    )
      return false;
    await GetModel(SegmentModel).publishMemberships(
      segment,
      published,
      members.length,
      evaluatedAt,
      stats,
    );
    await this.deleteUnpublishable(segment._id, rows);
    return true;
  }

  /** A candidate is collectible only once its source revision can no longer publish. */
  async cleanupUnpublishable(segmentId: string): Promise<void> {
    await this.deleteUnpublishable(
      segmentId,
      await this.getBy("segmentId", segmentId),
    );
  }

  /** `rows` must be read before the segment, which this reads again. */
  private async deleteUnpublishable(
    segmentId: string,
    rows: Pick<UserSegment, "_id" | "generation" | "sourceRevision">[],
  ): Promise<void> {
    const current = await GetModel(SegmentModel).get(segmentId);
    await this.deleteMembership(
      rows.filter(
        (row) =>
          !current ||
          (row.generation !== current.membershipGeneration &&
            row.sourceRevision !== current.revision),
      ),
    );
  }

  private async deleteMembership(
    rows: Pick<UserSegment, "_id">[],
  ): Promise<void> {
    if (rows.length === 0) return;
    await this.table
      .getAll(rows.map((row) => row._id))
      .delete()
      .run();
  }

  async deleteAllForUser(userId: string): Promise<void> {
    await this.deleteMembership(await this.getBy("userId", userId));
  }
}
