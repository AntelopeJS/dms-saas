import type {
  CellTone,
  ComposedText,
  ComposedTextDateFormat,
  ComposedTextDateParam,
  ComposedTextMoneyParam,
  ComposedTextParam,
  ComposedTextRelativeDateParam,
  Tone,
} from "@antelopejs/interface-dms/base";
import { currencyMinorDigits, fromMinorUnits } from "../utils/money";
import { ownValue } from "../utils/own-value";

/** Joins two texts: `"{first} · {rest}"`, nested for longer lists. */
const DOT_LIST_KEY = "saas.text.dot_list";
/** Joins two texts: `"{first}, {rest}"`, nested for longer lists. */
const COMMA_LIST_KEY = "saas.text.comma_list";
/** Joins two amounts: `"{first} + {rest}"`, nested for longer lists. */
const SUM_LIST_KEY = "saas.text.sum_list";
/** A lone value standing as a whole text: `"{value}"`. */
const VALUE_KEY = "saas.text.value";

/** A text of `key`, with the values its message names. */
export function composed(
  key: string,
  params?: Record<string, ComposedTextParam>,
): ComposedText {
  return params ? { key, params } : { key };
}

/**
 * Decimal places the DMS reads a money param with: those of `Intl`, which
 * writes HUF or ISK without decimals where Stripe counts hundredths.
 */
function dmsMinorDigits(currency: string): number {
  const stripeDigits = currencyMinorDigits(currency);
  try {
    return (
      new Intl.NumberFormat("en", {
        style: "currency",
        currency,
      }).resolvedOptions().maximumFractionDigits ?? stripeDigits
    );
  } catch {
    return stripeDigits;
  }
}

/** An amount in Stripe's minor units of `currency`. */
export function moneyParam(
  valueMinor: number,
  currency: string,
): ComposedTextMoneyParam {
  const amount = fromMinorUnits(valueMinor, currency);
  return {
    type: "money",
    value: Math.round(amount * 10 ** dmsMinorDigits(currency)),
    currency: currency.toUpperCase(),
  };
}

/** A day, `medium` ("Oct 10, 2026") unless another format is asked. */
export function dateParam(
  date: Date | string,
  format: ComposedTextDateFormat = "medium",
): ComposedTextDateParam {
  return { type: "date", value: new Date(date).toISOString(), format };
}

/**
 * How a list writes a date: day and month alone this year ("Sep 26"), with
 * its year otherwise ("Sep 26, 2025").
 */
export function listDateFormat(date: Date, now: Date): ComposedTextDateFormat {
  return date.getUTCFullYear() === now.getUTCFullYear() ? "day" : "medium";
}

/** The distance from now when the text is drawn ("2 hours ago"). */
export function relativeParam(
  date: Date | string,
): ComposedTextRelativeDateParam {
  return { type: "relative", value: new Date(date).toISOString() };
}

/** A count, which also picks the plural form of its message. */
export function countParam(value: number) {
  return { type: "count", value } as const;
}

/** A single value standing as a text of its own: an amount, a date. */
export function valueText(value: ComposedTextParam): ComposedText {
  return composed(VALUE_KEY, { value });
}

function joinWith(
  key: string,
  parts: readonly ComposedTextParam[],
): ComposedTextParam | null {
  const [first, ...rest] = parts;
  if (first === undefined) return null;
  const tail = joinWith(key, rest);
  return tail === null ? first : composed(key, { first, rest: tail });
}

/** Lists texts with the separator a joining key writes; null for none. */
type TextList = (parts: readonly ComposedTextParam[]) => ComposedText | null;

function listJoinedBy(key: string): TextList {
  return (parts) => {
    const joined = joinWith(key, parts);
    return joined === null ? null : asText(joined);
  };
}

/** Texts listed with " · " between them. */
export const dotList = listJoinedBy(DOT_LIST_KEY);

/** Texts listed with ", " between them. */
export const commaList = listJoinedBy(COMMA_LIST_KEY);

/** Amounts added with " + " between them. */
export const sumList = listJoinedBy(SUM_LIST_KEY);

function isComposedText(value: ComposedTextParam): value is ComposedText {
  return typeof value === "object" && "key" in value;
}

/** A parameter as a text: a nested text as is, any other value wrapped. */
function asText(value: ComposedTextParam): ComposedText {
  return isComposedText(value) ? value : valueText(value);
}

/**
 * Block tones a status uses, as the text tones a table cell line takes: the
 * neutral status reads muted, as the other secondary lines of the cell.
 */
const CELL_TONES: Record<Tone, CellTone> = {
  neutral: "muted",
  primary: "primary",
  secondary: "muted",
  success: "success",
  warning: "warning",
  error: "error",
  info: "info",
};

/** The text tone of a cell line drawn in a status's tone. */
export function cellToneOf(tone: Tone): CellTone {
  return ownValue(CELL_TONES, tone);
}
