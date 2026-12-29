import { LABEL_DATE_FORMAT, LABEL_DAY_FORMAT } from './day-formats'

/** Builds the `Intl.DateTimeFormat` a period is written with. */
export type DateFormatFactory = (
	locale: string,
	options: Intl.DateTimeFormatOptions,
) => Intl.DateTimeFormat

const YEAR_FORMAT: Intl.DateTimeFormatOptions = { year: 'numeric' }

/**
 * Thin and narrow no-break spaces. Recent ICU data (Node 24) puts thin spaces
 * around a range's dash ("15 oct. – 15 nov.") where a browser's
 * older data puts plain ones, so a server-rendered period would not hydrate.
 */
const ICU_SPACES = /[\u2009\u202F]/g

/**
 * "Sep 29 – Oct 28", with the years once the period spans two; a lone start
 * when the end is unknown. Written the same by every ICU version, so a server
 * render and the browser agree.
 *
 * @param from Start of the period
 * @param to End of the period, null when unknown
 * @param locale Locale the period is written in
 * @param createFormat Builds the formatters; the console passes the one that
 * applies the reader's time zone, so the year test runs in that zone too
 */
export function formatPeriodRange(
	from: Date,
	to: Date | null,
	locale: string,
	createFormat: DateFormatFactory,
): string {
	const text = to
		? formatRange(from, to, locale, createFormat)
		: createFormat(locale, LABEL_DAY_FORMAT).format(from)
	return text.replace(ICU_SPACES, ' ')
}

function formatRange(
	from: Date,
	to: Date,
	locale: string,
	createFormat: DateFormatFactory,
): string {
	const year = createFormat(locale, YEAR_FORMAT)
	const isSameYear = year.format(from) === year.format(to)
	const format = isSameYear ? LABEL_DAY_FORMAT : LABEL_DATE_FORMAT
	return createFormat(locale, format).formatRange(from, to)
}
