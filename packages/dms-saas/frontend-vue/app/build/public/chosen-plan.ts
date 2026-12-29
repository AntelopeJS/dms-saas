const CHOSEN_PLAN_STORAGE_KEY = 'dms-saas-chosen-plan'

/**
 * Keeps the plan chosen on Pricing across the OAuth round-trip: the provider
 * sends the visitor back to "Set up your first workspace", which has no
 * `?plan=` of its own. A full or refused storage forgets it: the visitor
 * picks the plan again on Billing.
 *
 * @param reference Slug or id of the chosen plan; null forgets it
 */
export function rememberChosenPlan(reference: string | null): void {
	try {
		if (reference)
			window.sessionStorage.setItem(CHOSEN_PLAN_STORAGE_KEY, reference)
		else window.sessionStorage.removeItem(CHOSEN_PLAN_STORAGE_KEY)
	} catch {
		return
	}
}

/** The plan chosen on Pricing earlier in this tab, if any. */
export function readChosenPlan(): string | null {
	try {
		return window.sessionStorage.getItem(CHOSEN_PLAN_STORAGE_KEY)
	} catch {
		return null
	}
}
