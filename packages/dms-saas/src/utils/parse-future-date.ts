import { assert } from "@antelopejs/interface-api-util";
import type { JsonValue } from "@antelopejs/interface-dms-saas/json";
import { isString } from "./primitive-guards";

const HTTP_BAD_REQUEST = 400;
const PAST_DATE_ERROR_KEY = "saas.errors.workspace_create.free_until_past";

/**
 * Parses an optional future date. Returns null only when no value is provided
 * (meaning "no expiry"); a value that is actually supplied but malformed or in
 * the past is rejected with a 400 — so a corrupt or stale date is never
 * silently coerced into unlimited access.
 */
export function parseFutureDate(value: JsonValue | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null;
  assert(isString(value), HTTP_BAD_REQUEST, PAST_DATE_ERROR_KEY);
  const parsed = new Date(value);
  assert(
    !Number.isNaN(parsed.getTime()),
    HTTP_BAD_REQUEST,
    PAST_DATE_ERROR_KEY,
  );
  assert(parsed.getTime() > Date.now(), HTTP_BAD_REQUEST, PAST_DATE_ERROR_KEY);
  return parsed;
}
