import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { hasSegmentConditions, readSegmentGroup } from './tree'
import type {
	SegmentConditionGroup,
	SegmentPreview,
	StoredSegmentRules,
} from './types'
import { useSegmentDraft } from './useSegmentDraft'

const SEGMENTS_URL = '/api/saas/segments'
const PREVIEW_URL = `${SEGMENTS_URL}/preview`
const RECOUNT_DELAY_MS = 500

/** A segment's saved rules and what they match. */
interface SavedCount {
	conditions: SegmentConditionGroup
	preview: SegmentPreview
}

/**
 * Recounts the rules being edited, without saving them: as soon as they are
 * known, on each edit once typing pauses, and after the form saved (the saved
 * version changed). A server render counts the saved rules, and the browser
 * shows that count instead of asking for it again. A count answered after the
 * rules changed, or after the editor closed, is dropped.
 */
export function useSegmentPreview(segmentId: () => string | undefined) {
	const { $authFetch } = useAuthFetch()
	const draft = useSegmentDraft()
	const hasFailed = ref(false)
	const recountedAt = ref<Date | null>(null)
	let timer: ReturnType<typeof setTimeout> | null = null
	let latestRequest = 0

	const saved = useApiData<SavedCount | null>(
		() => (segmentId() ? `saas:segment-count:${segmentId()}` : null),
		async ({ $authFetch, signal }) => {
			const segment = await $authFetch<{ conditions: StoredSegmentRules }>(
				`${SEGMENTS_URL}/${segmentId()}`,
				{ signal },
			)
			const conditions = readSegmentGroup(segment.conditions)
			if (!conditions || !hasSegmentConditions(conditions)) return null
			const preview = await $authFetch<SegmentPreview>(PREVIEW_URL, {
				method: 'POST',
				body: { conditions, segmentId: segmentId() },
				signal,
			})
			return { conditions, preview }
		},
		{ immediate: typeof window === 'undefined', refreshOnPageRefresh: false },
	)
	const shownRules = computed(
		() => draft.conditions.value ?? saved.data.value?.conditions ?? null,
	)
	const shownCount = computed(
		() => draft.preview.value ?? saved.data.value?.preview ?? null,
	)

	const hasRules = computed(
		() => !!shownRules.value && hasSegmentConditions(shownRules.value),
	)

	function show(count: SegmentPreview): void {
		draft.preview.value = count
		recountedAt.value = new Date()
		hasFailed.value = false
	}

	async function recount(): Promise<void> {
		const request = ++latestRequest
		const conditions = draft.conditions.value
		if (!conditions || !hasSegmentConditions(conditions)) {
			draft.preview.value = null
			draft.isRecounting.value = false
			return
		}
		const count = saved.data.value
		saved.clear()
		if (
			count &&
			JSON.stringify(count.conditions) === JSON.stringify(conditions)
		) {
			show(count.preview)
			draft.isRecounting.value = false
			return
		}
		draft.isRecounting.value = true
		try {
			const preview = await $authFetch<SegmentPreview>(PREVIEW_URL, {
				method: 'POST',
				body: { conditions, segmentId: segmentId() },
			})
			if (request === latestRequest) show(preview)
		} catch {
			if (request === latestRequest) hasFailed.value = true
		} finally {
			if (request === latestRequest) draft.isRecounting.value = false
		}
	}

	function scheduleRecount(): void {
		if (timer) clearTimeout(timer)
		draft.isRecounting.value = hasRules.value
		timer = setTimeout(() => void recount(), RECOUNT_DELAY_MS)
	}

	const onSaved = () => void recount()

	onMounted(() => {
		window.addEventListener(FormEvents.SUBMIT_SUCCESS, onSaved)
		watch(
			() => draft.conditions.value && JSON.stringify(draft.conditions.value),
			(_rules, previous) => {
				if (previous) scheduleRecount()
				else void recount()
			},
			{ immediate: true },
		)
	})
	onBeforeUnmount(() => {
		if (timer) clearTimeout(timer)
		latestRequest++
		draft.isRecounting.value = false
		window.removeEventListener(FormEvents.SUBMIT_SUCCESS, onSaved)
	})

	return {
		preview: shownCount,
		isRecounting: draft.isRecounting,
		conditions: shownRules,
		hasRules,
		hasFailed,
		recountedAt,
		recount,
	}
}
