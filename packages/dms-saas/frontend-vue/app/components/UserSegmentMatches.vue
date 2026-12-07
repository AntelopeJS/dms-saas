<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import { computed } from 'vue'
import type { SegmentConditionGroup } from '../build/segments/types'

const props = defineProps<{ routeParams?: Record<string, string> }>()

interface SegmentMatch {
	_id: string
	name: string
	description: string
	evaluatedAt: string
	explanation: SegmentConditionGroup
	matchesNow: boolean
}

const SEGMENTS_PAGE_URL = '/modules/saas/customers/segments'
const DAY_FORMAT: Intl.DateTimeFormatOptions = {
	day: 'numeric',
	month: 'short',
	year: 'numeric',
}
const SKELETON_ROWS = 2

const { t, locale } = useI18n()
const columns = computed<TableColumn<SegmentMatch>[]>(() => [
	{ id: 'segment', header: t('saas.users.segments.column.segment') },
	{ id: 'why', header: t('saas.users.segments.column.why') },
	{
		id: 'evaluated',
		header: t('saas.users.segments.column.evaluated'),
		meta: { class: { td: 'text-muted whitespace-nowrap' } },
	},
])
const userId = computed(() => props.routeParams?.id ?? '')
const segments = useApiData<{ items: SegmentMatch[] }>(() =>
	userId.value ? `/api/saas/users/${userId.value}/segments` : null,
)
const matches = computed(() => segments.data.value?.items ?? null)
const hasFailed = computed(() => segments.status.value === 'error')

function load(): Promise<void> {
	return segments.refresh()
}
</script>

<template>
	<DmsCardPanel :padded="false">
		<DmsSaasLoadFailure
			v-if="hasFailed"
			class="m-4"
			:title="$t('saas.users.segments.load_failed')"
			@retry="load"
		/>
		<div v-else-if="!matches" class="flex flex-col gap-3 p-4">
			<USkeleton v-for="row in SKELETON_ROWS" :key="row" class="h-10 w-full" />
		</div>
		<DmsEmptyState
			v-else-if="matches.length === 0"
			icon="i-ph-funnel"
			:title="$t('saas.users.segments.empty_title')"
			:description="$t('saas.users.segments.empty_description')"
			:actions="[
				{
					label: $t('saas.users.segments.open_segments'),
					to: SEGMENTS_PAGE_URL,
					variant: 'outline',
					color: 'neutral',
				},
			]"
		/>
		<UTable
			v-else
			:data="matches"
			:columns="columns"
			:ui="{ td: 'h-auto py-3 whitespace-normal align-top' }"
		>
			<template #segment-cell="{ row }">
				<DmsLink
					:to="`${SEGMENTS_PAGE_URL}/${row.original._id}/edit`"
					class="text-highlighted font-semibold hover:underline"
				>
					{{ row.original.name }}
				</DmsLink>
				<p v-if="row.original.description" class="text-dimmed text-xs">
					{{ row.original.description }}
				</p>
			</template>
			<template #why-cell="{ row }">
				<DmsSaasSegmentRulesText
					:conditions="row.original.explanation"
					mode="full"
				/>
				<DmsStatusPill
					v-if="!row.original.matchesNow"
					class="mt-1"
					tone="warning"
					size="sm"
					:label="$t('saas.users.segments.no_longer_matches')"
				/>
			</template>
			<template #evaluated-cell="{ row }">
				{{ formatDate(row.original.evaluatedAt, locale, DAY_FORMAT) }}
			</template>
		</UTable>
	</DmsCardPanel>
</template>
