/** The part of a policy's notice or refusal its sentence is built from. */
export interface TranslatableFinding {
	code: string
	params?: Record<string, string | number>
	message: string
}

/** The two lookups of the page's i18n a finding's sentence needs. */
export interface FindingTranslator {
	te: (key: string) => boolean
	t: (key: string, params: Record<string, string | number>) => string
}

/** The keys of the codes SaaS writes itself; an application's code is its own key. */
const MODULE_CODE_KEYS: ReadonlyMap<string, string> = new Map([
	['seat_limit', 'saas.tenant_billing.plan_change.review.findings.seat_limit'],
])

function translationKey(code: string): string {
	return MODULE_CODE_KEYS.get(code) ?? code
}

/**
 * The sentence the plan-change confirmation shows for a finding: the
 * translation of its code in the reader's language, filled with its params,
 * when the module or the application registered that key; its `message`
 * otherwise, as a policy written before translations sends it.
 */
export function planChangeFindingText(
	finding: TranslatableFinding,
	i18n: FindingTranslator,
): string {
	const key = translationKey(finding.code)
	return i18n.te(key) ? i18n.t(key, finding.params ?? {}) : finding.message
}
