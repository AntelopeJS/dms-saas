import { setImmediate as nextTurn } from "node:timers/promises";

/**
 * A listing reads its rows side by side, each running its getters one after the
 * other. Shares one read between them: the calls made while it runs, or before
 * the event loop moves on from its result, get that result. The next request
 * reads again.
 *
 * @param read The read to share
 */
export function shareRead<T>(read: () => Promise<T>): () => Promise<T> {
  let shared: Promise<T> | undefined;
  return () => {
    shared ??= read().finally(() => {
      setImmediate(() => {
        shared = undefined;
      });
    });
    return shared;
  };
}

interface ReadBatch<T> {
  keys: Set<string>;
  answers: Promise<ReadonlyMap<string, T>>;
}

/**
 * The keyed form of {@link shareRead}: the keys a listing's rows ask for in the
 * same turn of the event loop are read together.
 *
 * @param readMany Reads the values of every key, leaving out those without one
 */
export function batchRead<T>(
  readMany: (keys: string[]) => Promise<ReadonlyMap<string, T>>,
): (key: string) => Promise<T | undefined> {
  let open: ReadBatch<T> | undefined;

  async function readOpenBatch(
    keys: Set<string>,
  ): Promise<ReadonlyMap<string, T>> {
    await nextTurn();
    open = undefined;
    return readMany([...keys]);
  }

  return async (key) => {
    if (!open) {
      const keys = new Set<string>();
      open = { keys, answers: readOpenBatch(keys) };
    }
    open.keys.add(key);
    return (await open.answers).get(key);
  };
}
