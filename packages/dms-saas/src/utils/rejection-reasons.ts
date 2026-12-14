/** The reasons of the rejected results of a `Promise.allSettled`, in order. */
export function rejectionReasons(
  results: readonly PromiseSettledResult<unknown>[],
): unknown[] {
  const reasons: unknown[] = [];
  for (const result of results) {
    if (result.status === "rejected") reasons.push(result.reason);
  }
  return reasons;
}

/**
 * Throws what the rejected results of a `Promise.allSettled` failed with: the
 * one reason as is, or an `AggregateError` of several under `message`.
 * Returns when none rejected.
 */
export function throwRejections(
  results: readonly PromiseSettledResult<unknown>[],
  message: string,
): void {
  const failures = rejectionReasons(results);
  if (failures.length === 0) return;
  if (failures.length === 1) throw failures[0];
  throw new AggregateError(failures, message);
}
