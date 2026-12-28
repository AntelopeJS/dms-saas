const FALLBACK_CURRENCY = 'EUR'

export interface MajorUnitsFormatOptions {
	/** Render a whole amount without decimals, e.g. `€20` instead of `€20.00`. */
	hideWholeAmountDecimals?: boolean
}

function isAmount(value: number | null | undefined): value is number {
	return typeof value === 'number'
}

export function formatMajorUnits(
	amount: number | null | undefined,
	currency: string | null | undefined,
	locale: string,
	options: MajorUnitsFormatOptions = {},
): string {
	if (!isAmount(amount)) return '—'
	const hasDecimalsToHide =
		options.hideWholeAmountDecimals === true && Number.isInteger(amount)
	return new Intl.NumberFormat(locale, {
		style: 'currency',
		currency: (currency || FALLBACK_CURRENCY).toUpperCase(),
		minimumFractionDigits: hasDecimalsToHide ? 0 : undefined,
	}).format(amount)
}

/** Amounts mirrored from a payment provider are stored in minor units. */
export function formatMinorUnits(
	amount: number | null | undefined,
	currency: string | null | undefined,
	locale: string,
): string {
	if (!isAmount(amount)) return '—'
	return formatMajorUnits(fromMinorUnits(amount, currency), currency, locale)
}

/** Locale-bound view of the formatters above, for use inside components. */
export function useMoneyFormat() {
	const { locale } = useI18n()
	return {
		formatMinorUnits: (
			amount: number | null | undefined,
			currency: string | null | undefined,
		) => formatMinorUnits(amount, currency, locale.value),
		formatMajorUnits: (
			amount: number | null | undefined,
			currency: string | null | undefined,
		) => formatMajorUnits(amount, currency, locale.value),
	}
}

const DEFAULT_FRACTION_DIGITS = 2

/**
 * The currencies whose Stripe minor unit is not a hundredth, the same list as
 * the module's `src/utils/money.ts`.
 * https://docs.stripe.com/currencies#zero-decimal
 */
const FRACTION_DIGITS_BY_CURRENCY = new Map([
	...[
		'BIF',
		'CLP',
		'DJF',
		'GNF',
		'JPY',
		'KMF',
		'KRW',
		'MGA',
		'PYG',
		'RWF',
		'VND',
		'VUV',
		'XAF',
		'XOF',
		'XPF',
	].map((currency) => [currency, 0] as const),
	...['BHD', 'JOD', 'KWD', 'OMR', 'TND'].map(
		(currency) => [currency, 3] as const,
	),
])

/** Decimal places of a currency's minor unit, as Stripe counts them: 2 for EUR, 0 for JPY. */
function currencyFractionDigits(currency: string | null | undefined): number {
	return (
		FRACTION_DIGITS_BY_CURRENCY.get(
			(currency || FALLBACK_CURRENCY).toUpperCase(),
		) ?? DEFAULT_FRACTION_DIGITS
	)
}

/**
 * An amount typed in major units (`49.5` euros) as the minor units the API and
 * Stripe use (`4950` cents), rounded to the currency's precision.
 */
export function toMinorUnits(
	amount: number,
	currency: string | null | undefined,
): number {
	return Math.round(amount * 10 ** currencyFractionDigits(currency))
}

/** Minor units (`4950`) as the major-unit amount an operator types (`49.5`). */
export function fromMinorUnits(
	amount: number,
	currency: string | null | undefined,
): number {
	return amount / 10 ** currencyFractionDigits(currency)
}
