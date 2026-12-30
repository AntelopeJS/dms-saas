import { isRecord, isText } from '../build/type-guards'

function readKey(data: unknown): string | undefined {
	if (isText(data)) return data
	if (isRecord(data)) return isText(data.message) ? data.message : undefined
	return undefined
}

/** The i18n key the server answered a failed `$authFetch` with, if any. */
export function readApiErrorKey(error: unknown): string | undefined {
	return isRecord(error) ? readKey(error.data) : undefined
}

type ResolvableError = Parameters<
	ReturnType<typeof useApiErrorPresenter>['resolveError']
>[0]

/** Resolves an API error into a localized message string, or empty when none resolves. */
export function useApiErrorMessage() {
	const errors = useApiErrorPresenter()
	return (error: ResolvableError, fallbackKey: string): string =>
		errors.resolveError(error, { fallbackKey })?.message ?? ''
}
