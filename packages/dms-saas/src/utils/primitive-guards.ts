export function isString(value: unknown): value is string {
  return typeof value === "string";
}

/** NaN and the infinities included. */
export function isNumber(value: unknown): value is number {
  return typeof value === "number";
}

export function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

export function isObjectOrNull(value: unknown): value is object | null {
  return typeof value === "object";
}
