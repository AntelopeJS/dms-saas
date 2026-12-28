/** The variable ids a `func` stage declares and an `arg` stage reads. */
const VARIABLE_IDS = /"stage":"(?:arg|func)","args":\[\[?([\d,]+)/g;

/**
 * Query stages as JSON, their lambda variables numbered from 0 in the order
 * the stages name them. The database numbers every variable from one
 * process-wide counter, so two builds of the same query only compare equal
 * once renumbered.
 *
 * @param stages What a query, stream or datum's `build()` returned
 */
export function withLocalVariables(stages: object[]): string {
  const numbers = new Map<string, number>();
  const local = (id: string): number => {
    const known = numbers.get(id);
    if (known !== undefined) return known;
    numbers.set(id, numbers.size);
    return numbers.size - 1;
  };
  return JSON.stringify(stages).replace(VARIABLE_IDS, (stage, ids: string) =>
    stage.replace(ids, ids.split(",").map(local).join(",")),
  );
}
