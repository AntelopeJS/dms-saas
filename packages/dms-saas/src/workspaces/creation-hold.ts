import { assert } from "@antelopejs/interface-api-util";

const HTTP_CONFLICT = 409;

const creationsInFlight = new Set<string>();

/**
 * Runs a creation while holding what it must not share with another one, such
 * as its card or its account. The hold is per process: a deployment running
 * several API instances still relies on the checks the creation makes.
 *
 * @param key What is held; null holds nothing
 * @param refusal Error key answered while another creation holds it
 * @throws 409 with `refusal`
 */
export async function withCreationHold<T>(
  key: string | null,
  refusal: string,
  work: () => Promise<T>,
): Promise<T> {
  if (!key) return work();
  assert(!creationsInFlight.has(key), HTTP_CONFLICT, refusal);
  creationsInFlight.add(key);
  try {
    return await work();
  } finally {
    creationsInFlight.delete(key);
  }
}
