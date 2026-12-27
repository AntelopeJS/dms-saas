import type { Ref } from 'vue'
import type { UseApiDataOptions } from '#dms-core/app/composables/auth/useApiData'

/** A backend URL to read, or nothing to read while it is null or undefined. */
export type OnDemandUrl = () => string | null | undefined

/** Query parameters of an on-demand read, read again for each request. */
type OnDemandQuery = UseApiDataOptions<unknown>['query']

export interface OnDemandReadOptions {
	query?: OnDemandQuery
	/** How many times a failed read is asked again by itself; one by default. */
	retry?: number
}

export interface OnDemandRead<T> {
	/** The last answer to the current URL, null until one came. */
	data: Readonly<Ref<T | null>>
	pending: Readonly<Ref<boolean>>
	/**
	 * Reads the URL now; rejects with the failure. A call made before the last
	 * one answered supersedes it, and both settle with the newest answer.
	 */
	read: () => Promise<T>
}

/** What makes a read wait for `read()`: never on a server, never on its own. */
const ON_DEMAND = {
	immediate: false,
	server: false,
	watch: false,
	refreshOnPageRefresh: false,
} as const

/**
 * A read a component makes when it needs it (a dialog or a drawer opening, a
 * lookup, a preview), through `useApiData` as every read of the module: in
 * the browser only, outside the page's refreshes, and afresh on each `read()`.
 * The URL and the query may change between reads: each `read()` asks for the
 * current ones.
 */
export function useOnDemandRead<T>(
	url: OnDemandUrl,
	options: OnDemandReadOptions = {},
): OnDemandRead<T> {
	const request = useApiData<T>(url, {
		query: options.query,
		retry: options.retry,
		...ON_DEMAND,
	})

	let latest: Promise<void>

	async function read(): Promise<T> {
		latest = request.execute()
		let settled: Promise<void>
		do {
			settled = latest
			await settled
		} while (settled !== latest)
		if (request.status.value === 'error') throw request.error.value
		const answer = request.data.value
		if (answer === null || answer === undefined) {
			throw new Error('Empty on-demand read')
		}
		return answer
	}

	return { data: request.data, pending: request.pending, read }
}
