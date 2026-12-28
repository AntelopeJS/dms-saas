/** One run of a text, flagged when it matches the searched needle. */
export interface HighlightPart {
	text: string
	isMatch: boolean
}

const PATTERN_CHARACTERS = /[$()*+.?[\\\]^{|}]/g

/**
 * Splits a text around every case-insensitive occurrence of a needle, so a
 * search result can mark what matched.
 */
export function highlightParts(text: string, needle: string): HighlightPart[] {
	const query = needle.trim()
	if (!query) return [{ text, isMatch: false }]
	const literal = query.replace(PATTERN_CHARACTERS, String.raw`\$&`)
	return text
		.split(new RegExp(`(${literal})`, 'giu'))
		.map((part, index) => ({ text: part, isMatch: index % 2 === 1 }))
		.filter((part) => part.text)
}
