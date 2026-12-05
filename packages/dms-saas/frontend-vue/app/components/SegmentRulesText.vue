<script setup lang="ts">
import { computed } from 'vue'
import { hasSegmentConditions, parseSegmentGroup } from '../build/segments/tree'
import type { StoredSegmentRules } from '../build/segments/types'
import { useSegmentCatalog } from '../build/segments/useSegmentCatalog'
import { useSegmentWords } from '../build/segments/useSegmentWords'

const props = withDefaults(
	defineProps<{
		/** The rules, as the JSON string or the object a row holds. */
		conditions?: StoredSegmentRules
		mode?: 'compact' | 'full'
		fieldsCatalogUrl?: string
	}>(),
	{ mode: 'compact', fieldsCatalogUrl: undefined },
)

const catalog = useSegmentCatalog(props.fieldsCatalogUrl)
const words = useSegmentWords(catalog)

const group = computed(() => parseSegmentGroup(props.conditions))
const parts = computed(() => words.groupParts(group.value, 'user', props.mode))
</script>

<template>
	<USkeleton v-if="catalog.isLoading.value" class="h-4 w-48" />
	<UButton
		v-else-if="catalog.error.value"
		color="error"
		variant="link"
		size="xs"
		icon="i-ph-arrow-clockwise"
		class="h-auto gap-1 p-0 font-normal"
		@click="catalog.refresh()"
	>
		{{ $t('saas.segments.rules.load_failed') }}
	</UButton>
	<span v-else-if="!hasSegmentConditions(group)" class="text-dimmed text-xs">
		{{ $t('saas.segments.rules.none') }}
	</span>
	<span v-else class="text-toned text-xs leading-6">
		<template v-for="(part, index) in parts" :key="index">
			<template v-if="index > 0">{{ ' ' }}</template>
			<UBadge
				v-if="part.kind === 'join'"
				:label="part.text"
				color="neutral"
				variant="outline"
				size="sm"
				class="text-3xs font-mono"
			/>
			<DmsSaasSegmentWords v-else :tokens="part.tokens" />
		</template>
	</span>
</template>
