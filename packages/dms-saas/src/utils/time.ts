import { isNumber } from "./primitive-guards";

export const MS_PER_DAY = 86400000;
const MS_PER_SECOND = 1000;

export function stripeSecondsToDate(
  seconds: number | null | undefined,
): Date | null {
  return isNumber(seconds) ? new Date(seconds * MS_PER_SECOND) : null;
}

export function fromStripeSeconds(seconds: number): Date {
  return new Date(seconds * MS_PER_SECOND);
}

export function toStripeSeconds(date: Date): number {
  return Math.floor(new Date(date).getTime() / MS_PER_SECOND);
}

export function latestDate(
  ...dates: readonly (Date | null | undefined)[]
): Date | null {
  const times = dates
    .filter((date): date is Date => !!date)
    .map((date) => new Date(date).getTime());
  return times.length > 0 ? new Date(Math.max(...times)) : null;
}
