import type { Table } from "@antelopejs/interface-database-decorators";

type DatedRow = Table & { updatedAt?: Date | null };

function updateTime({ updatedAt }: DatedRow): number {
  return updatedAt ? new Date(updatedAt).getTime() : -Infinity;
}

function isNewer(row: DatedRow, other: DatedRow): boolean {
  const time = updateTime(row);
  const otherTime = updateTime(other);
  return time === otherTime ? row._id < other._id : time > otherTime;
}

/**
 * The row last updated, on every database: a row with no `updatedAt` is the
 * oldest, and the lowest `_id` wins a tie.
 */
export function lastUpdated<Row extends DatedRow>(
  rows: readonly Row[],
): Row | undefined {
  return rows.reduce<Row | undefined>(
    (newest, row) => (!newest || isNewer(row, newest) ? row : newest),
    undefined,
  );
}
