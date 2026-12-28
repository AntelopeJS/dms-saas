const DEFAULT_MINOR_DIGITS = 2;
const DECIMAL_BASE = 10;

/**
 * The currencies whose Stripe minor unit is not a hundredth. Stripe keeps its
 * own list, apart from ISO 4217 and `Intl`: it counts ISK and UGX in
 * hundredths. https://docs.stripe.com/currencies#zero-decimal
 */
const MINOR_DIGITS_BY_CURRENCY = new Map([
  ...[
    "BIF",
    "CLP",
    "DJF",
    "GNF",
    "JPY",
    "KMF",
    "KRW",
    "MGA",
    "PYG",
    "RWF",
    "VND",
    "VUV",
    "XAF",
    "XOF",
    "XPF",
  ].map((currency) => [currency, 0] as const),
  ...["BHD", "JOD", "KWD", "OMR", "TND"].map(
    (currency) => [currency, 3] as const,
  ),
]);

/**
 * Decimal places of a currency's minor unit, as Stripe counts them: 2 for EUR,
 * 0 for JPY. A plan row can lack its currency, and counts 2.
 */
export function currencyMinorDigits(currency: string | undefined): number {
  return (
    MINOR_DIGITS_BY_CURRENCY.get(currency?.toUpperCase() ?? "") ??
    DEFAULT_MINOR_DIGITS
  );
}

/**
 * An amount in major units (a plan's `49.5` euros) as the minor units Stripe
 * uses (`4950` cents), rounded to the currency's unit.
 */
export function toMinorUnits(
  amount: number,
  currency: string | undefined,
): number {
  return Math.round(amount * DECIMAL_BASE ** currencyMinorDigits(currency));
}

/** Minor units (`4950` cents) as the major-unit amount (`49.5` euros). */
export function fromMinorUnits(
  amount: number,
  currency: string | undefined,
): number {
  return amount / DECIMAL_BASE ** currencyMinorDigits(currency);
}
