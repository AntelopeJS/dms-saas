<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
	isPlanFeatureValue,
	PLAN_UNLIMITED,
	type PlanFeatureValue,
} from './plan-catalog'
import { isNumber, isText } from './type-guards'

type ValueType = 'boolean' | 'number' | 'string'
type NumberMode = 'off' | 'limit' | 'unlimited'

const OFF = 0
const MIN_LIMIT = 1

const props = defineProps<{
	valueType: ValueType
	modelValue: unknown
	unit?: string | null
	disabled?: boolean
}>()

const emit = defineEmits<{ 'update:modelValue': [value: unknown] }>()

const { t, locale } = useI18n()

const current = computed<PlanFeatureValue>(() =>
	isPlanFeatureValue(props.modelValue) ? props.modelValue : null,
)

function modeOf(value: PlanFeatureValue): NumberMode {
	if (value === PLAN_UNLIMITED) return 'unlimited'
	return isNumber(value) && value !== OFF ? 'limit' : 'off'
}

/** An emptied limit is no value, but the field stays open to be filled again. */
const isLimitEmptied = ref(false)
const mode = computed<NumberMode>(() =>
	isLimitEmptied.value && current.value === null
		? 'limit'
		: modeOf(current.value),
)
const text = computed(() => (isText(current.value) ? current.value : ''))

/**
 * The last limit typed, kept while Off or Unlimited is picked, so switching
 * back to Limit restores it.
 */
const limit = ref<number | null>(
	isNumber(current.value) && current.value > OFF ? current.value : null,
)

watch(current, (value) => {
	if (isNumber(value) && value !== OFF && value !== PLAN_UNLIMITED) {
		limit.value = value
	}
})

/** A unit stored `singular | plural` reads in the form the typed limit takes. */
const unitLabel = computed(() =>
	props.unit
		? agreeUnit(props.unit, limit.value ?? MIN_LIMIT, locale.value)
		: '',
)

const limitError = computed(() =>
	mode.value === 'limit' &&
	(limit.value === null ||
		!Number.isInteger(limit.value) ||
		limit.value < MIN_LIMIT)
		? t('saas.catalog.editor.feature.limit_error')
		: null,
)

const numberModes = computed(() => [
	{ value: 'off', label: t('saas.catalog.editor.feature.off') },
	{ value: 'limit', label: t('saas.catalog.editor.feature.limit') },
	{ value: 'unlimited', label: t('saas.catalog.editor.feature.unlimited') },
])

const booleanModes = computed(() => [
	{ value: 'off', label: t('saas.catalog.editor.feature.not_included') },
	{ value: 'on', label: t('saas.catalog.editor.feature.included') },
])

function setNumberMode(next: string | number | undefined): void {
	isLimitEmptied.value = false
	if (next === 'unlimited') {
		emit('update:modelValue', PLAN_UNLIMITED)
	} else if (next === 'limit') {
		limit.value ??= MIN_LIMIT
		emit('update:modelValue', limit.value)
	} else {
		emit('update:modelValue', OFF)
	}
}

function setLimit(value: number | null | undefined): void {
	limit.value = value ?? null
	isLimitEmptied.value = limit.value === null
	emit('update:modelValue', limit.value)
}

function setBoolean(next: string | number | undefined): void {
	emit('update:modelValue', next === 'on')
}
</script>

<template>
	<div class="flex flex-col gap-1">
		<div
			v-if="valueType === 'number'"
			class="flex flex-wrap items-center gap-2"
		>
			<DmsSegmentedControl
				:model-value="mode"
				:items="numberModes"
				:disabled="disabled"
				size="xs"
				:aria-label="$t('saas.catalog.editor.feature.mode')"
				@update:model-value="setNumberMode"
			/>
			<div v-if="mode === 'limit'" class="flex items-center gap-1.5">
				<UInputNumber
					:model-value="limit ?? undefined"
					:min="MIN_LIMIT"
					:step="1"
					size="xs"
					class="w-28"
					:disabled="disabled"
					:color="limitError ? 'error' : undefined"
					:highlight="!!limitError"
					@update:model-value="setLimit"
				/>
				<span v-if="unitLabel" class="text-muted text-xs">{{ unitLabel }}</span>
			</div>
		</div>
		<DmsSegmentedControl
			v-else-if="valueType === 'boolean'"
			:model-value="current === true ? 'on' : 'off'"
			:items="booleanModes"
			:disabled="disabled"
			size="xs"
			:aria-label="$t('saas.catalog.editor.feature.mode')"
			@update:model-value="setBoolean"
		/>
		<UInput
			v-else
			:model-value="text"
			size="xs"
			class="w-full max-w-xs"
			:disabled="disabled"
			:placeholder="$t('saas.catalog.editor.feature.text_placeholder')"
			@update:model-value="(value: string) => emit('update:modelValue', value)"
		/>
		<p v-if="limitError" class="text-error text-xs">{{ limitError }}</p>
	</div>
</template>
