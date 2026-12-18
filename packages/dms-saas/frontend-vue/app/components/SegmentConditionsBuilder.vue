<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { emptySegmentGroup, readSegmentGroup } from '../build/segments/tree'
import type {
	SegmentConditionGroup,
	SegmentLogical,
} from '../build/segments/types'
import { useSegmentCatalog } from '../build/segments/useSegmentCatalog'
import { useSegmentDraft } from '../build/segments/useSegmentDraft'
import { useSegmentSentence } from '../build/segments/useSegmentSentence'

const props = defineProps<{
	modelValue?: SegmentConditionGroup | string | null
	initialValue?: SegmentConditionGroup | string | null
	fieldsCatalogUrl?: string
	disabled?: boolean
}>()

const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

const catalog = useSegmentCatalog(props.fieldsCatalogUrl)
const { sentence } = useSegmentSentence(catalog)
const draft = useSegmentDraft()

const stored = readSegmentGroup(props.modelValue ?? props.initialValue)
const unreadable = ref(stored === null)
const state = ref<SegmentConditionGroup>(stored ?? emptySegmentGroup())
const counts = computed(() => draft.preview.value?.nodeCounts ?? {})
const summary = computed(() => sentence(state.value))

function publish(next: SegmentConditionGroup): void {
	state.value = next
	draft.conditions.value = next
}

function onUpdate(next: SegmentConditionGroup): void {
	publish(next)
	emit('update:modelValue', JSON.stringify(next))
}

function setLogical(logical: SegmentLogical): void {
	onUpdate({ ...state.value, logical })
}

function startOver(): void {
	unreadable.value = false
	onUpdate(emptySegmentGroup())
}

watch(
	() => props.modelValue,
	(value) => {
		const parsed = readSegmentGroup(value)
		const wasUnreadable = unreadable.value
		unreadable.value = parsed === null
		if (parsed === null) draft.conditions.value = null
		else if (
			wasUnreadable ||
			JSON.stringify(parsed) !== JSON.stringify(state.value)
		)
			publish(parsed)
	},
)

onMounted(() => {
	draft.conditions.value = unreadable.value ? null : state.value
})

onBeforeUnmount(() => {
	draft.conditions.value = null
	draft.preview.value = null
})
</script>

<template>
	<div class="flex flex-col gap-3">
		<UAlert
			v-if="unreadable"
			color="error"
			variant="subtle"
			icon="i-ph-warning-circle"
			:title="$t('saas.segments.builder.unreadable_rules')"
			:actions="
				disabled
					? []
					: [
							{
								label: $t('saas.segments.builder.start_over'),
								onClick: startOver,
							},
						]
			"
		/>
		<div v-else-if="catalog.isLoading.value" class="flex flex-col gap-2">
			<USkeleton class="h-5 w-72" />
			<USkeleton v-for="row in 3" :key="row" class="h-8 w-full" />
		</div>
		<DmsSaasLoadFailure
			v-else-if="catalog.error.value"
			:title="$t('saas.segments.builder.load_failed')"
			@retry="catalog.refresh()"
		/>
		<template v-else>
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<span>{{ $t('saas.segments.builder.lead_before') }}</span>
				<DmsSaasSegmentLogicToggle
					:model-value="state.logical"
					:disabled="disabled"
					@update:model-value="setLogical"
				/>
				<span>{{ $t('saas.segments.builder.lead_after') }}</span>
			</div>
			<DmsSaasSegmentConditionsGroup
				:group="state"
				scope="user"
				:catalog="catalog"
				path=""
				:depth="0"
				:counts="counts"
				:disabled="disabled"
				@update="onUpdate"
			/>
			<p
				class="border-default bg-elevated/50 text-toned border-thin flex gap-2 rounded-lg px-3 py-2 text-sm leading-6"
			>
				<UIcon name="i-ph-text-aa" class="text-dimmed mt-1 shrink-0" />
				<DmsSaasSegmentWords :tokens="summary" />
			</p>
		</template>
	</div>
</template>
