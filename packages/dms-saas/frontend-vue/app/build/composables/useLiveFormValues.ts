import { isRecord } from '../type-guards'
import { onBeforeUnmount, onMounted, shallowRef } from 'vue'

/** A form value a panel can follow live: a switch, a number or a text. */
export type LiveFormScalar = boolean | number | string

/** The scalar values a form holds right now, by field name. */
export type LiveFormValues = ReadonlyMap<string, LiveFormScalar>

function readFormValues(
	event: Event,
	formId: string,
): ReadonlyMap<string, unknown> | null {
	if (!(event instanceof CustomEvent)) return null
	const detail: unknown = event.detail
	if (
		!isRecord(detail) ||
		detail.component !== formId ||
		!isRecord(detail.data)
	)
		return null
	const formValues = detail.data.formValues
	if (!isRecord(formValues) || Array.isArray(formValues)) return null
	return new Map(Object.entries(formValues))
}

function isLiveFormScalar(value: unknown): value is LiveFormScalar {
	return (
		typeof value === 'boolean' ||
		typeof value === 'number' ||
		typeof value === 'string'
	)
}

/** Whether a live form value is a switch. */
export function isLiveBoolean(value: unknown): value is boolean {
	return typeof value === 'boolean'
}

function scalarsOf(formValues: ReadonlyMap<string, unknown>): LiveFormValues {
	const scalars = new Map<string, LiveFormScalar>()
	for (const [field, value] of formValues) {
		if (isLiveFormScalar(value)) scalars.set(field, value)
	}
	return scalars
}

/**
 * What a form holds right now, read through `parse` (the DMS form broadcasts
 * each change of its values as `FormEvents.FIELD_CHANGE`), unsaved changes
 * included, for a panel drawn among its fields: `null` until the form reports
 * a change `parse` accepts.
 *
 * @param componentId Id of the form, as its fields receive it
 * @param parse Reads the form's values as a change reports them; `null`
 *   rejects the change and keeps the previous snapshot
 */
export function useLiveFormSnapshot<T>(
	componentId: () => string | undefined,
	parse: (formValues: ReadonlyMap<string, unknown>) => T | null,
) {
	const values = shallowRef<T | null>(null)

	function onFieldChange(event: Event): void {
		const formId = componentId()
		if (!formId) return
		const formValues = readFormValues(event, formId)
		if (!formValues) return
		const snapshot = parse(formValues)
		if (snapshot !== null) values.value = snapshot
	}

	onMounted(() =>
		window.addEventListener(FormEvents.FIELD_CHANGE, onFieldChange),
	)
	onBeforeUnmount(() =>
		window.removeEventListener(FormEvents.FIELD_CHANGE, onFieldChange),
	)

	return values
}

/**
 * The scalar values a form holds right now, unsaved changes included:
 * `null` until the form reports a change.
 *
 * @param componentId Id of the form, as its fields receive it
 */
export function useLiveFormValues(componentId: () => string | undefined) {
	return useLiveFormSnapshot(componentId, scalarsOf)
}

/**
 * A value of the form: the live one once the form reported a change, else
 * the one the panel loaded with.
 *
 * @param live Values the form reports, `null` before its first change
 * @param key Field name
 * @param loaded The value the panel loaded with
 * @param isValue Tells whether a live value is of the kind the panel reads
 */
export function liveValue<T extends LiveFormScalar>(
	live: LiveFormValues | null,
	key: string,
	loaded: T,
	isValue: (value: unknown) => value is T,
): T {
	const value = live?.get(key)
	return isValue(value) ? value : loaded
}
