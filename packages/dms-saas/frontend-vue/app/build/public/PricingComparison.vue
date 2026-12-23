<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import type { TenantPlanFeature } from '../../composables/useTenantPlan'
import { computed, ref } from 'vue'
import {
	isPaidPlan,
	planReference,
	type PublicBillingRules,
	type PublicPlan,
	splitComparisonRows,
} from './pricing'
import { registerPathFor } from './routes'
import { usePublicPlanFormat } from './usePublicPlanFormat'
import { ownFeatureValue, PLAN_UNLIMITED } from '../plan-catalog'

interface PricingComparisonProps {
	/** The plans compared, those of the interval shown. */
	plans: PublicPlan[]
	/** Every public plan, which the sign-up links tell a plan apart from. */
	publicPlans: PublicPlan[]
	features: TenantPlanFeature[]
	rules: PublicBillingRules
}

interface ComparisonCell {
	value: string
	note: string | null
}

interface ComparisonRow {
	id: string
	label: string
	tooltip: string | null
	cells: ComparisonCell[]
}

const props = defineProps<PricingComparisonProps>()

const EMPTY_VALUE = '—'

const { t } = useI18n()
const { priceLabel } = usePublicPlanFormat()
const { formatFeatureValue } = usePlanFeatureFormat()
const { processI18n } = useTranslation()

const isDetailShown = ref(false)

function cell(value: string, note: string | null = null): ComparisonCell {
	return { value, note }
}

function membersCell(plan: PublicPlan): ComparisonCell {
	const value =
		plan.maxMembers === PLAN_UNLIMITED
			? t('saas.workspace.plan.unlimited')
			: String(plan.maxMembers)
	const note =
		plan.billingMode === 'seat'
			? t('saas.public.pricing.compare.billed_per_member')
			: null
	return cell(value, note)
}

function trialCell(plan: PublicPlan): ComparisonCell {
	if (!isPaidPlan(plan) || plan.trialDays <= 0) return cell(EMPTY_VALUE)
	return cell(
		t('saas.public.pricing.compare.days', { days: String(plan.trialDays) }),
	)
}

function guaranteeCell(plan: PublicPlan): ComparisonCell {
	const days = props.rules.moneyBackGuarantee?.windowDays
	if (!days || !isPaidPlan(plan)) return cell(EMPTY_VALUE)
	return cell(t('saas.public.pricing.compare.days', { days: String(days) }))
}

const billingRows = computed<ComparisonRow[]>(() => {
	const rows: ComparisonRow[] = [
		{
			id: 'members',
			label: t('saas.public.pricing.compare.members'),
			tooltip: null,
			cells: props.plans.map(membersCell),
		},
		{
			id: 'trial',
			label: t('saas.public.pricing.compare.trial'),
			tooltip: null,
			cells: props.plans.map(trialCell),
		},
	]
	if (!props.rules.moneyBackGuarantee) return rows
	return [
		...rows,
		{
			id: 'money-back',
			label: t('saas.public.pricing.compare.money_back'),
			tooltip: t('saas.public.pricing.compare.money_back_tooltip', {
				days: String(props.rules.moneyBackGuarantee.windowDays),
			}),
			cells: props.plans.map(guaranteeCell),
		},
	]
})

function featureRow(feature: TenantPlanFeature): ComparisonRow {
	return {
		id: feature.featureId,
		label: processI18n(feature.displayName),
		tooltip: feature.tooltip ? processI18n(feature.tooltip) : null,
		cells: props.plans.map((plan) =>
			cell(
				formatFeatureValue(
					feature,
					ownFeatureValue(plan.featureValues, feature.featureId),
					plan.currency,
				),
			),
		),
	}
}

const rows = computed(() => splitComparisonRows(props.features))
const mainRows = computed(() => [
	...billingRows.value,
	...rows.value.main.map(featureRow),
])
const detailRows = computed(() => rows.value.detail.map(featureRow))
const visibleRows = computed(() =>
	isDetailShown.value
		? [...mainRows.value, ...detailRows.value]
		: mainRows.value,
)

const columns = computed<TableColumn<ComparisonRow>[]>(() => [
	{
		id: 'feature',
		header: t('saas.public.pricing.compare.features'),
		meta: {
			class: {
				th: 'text-muted w-1/4 align-middle font-medium',
				td: 'font-medium',
			},
		},
	},
	...props.plans.map((plan) => ({
		id: plan._id,
		meta: { class: { td: 'text-highlighted tabular-nums' } },
	})),
])
</script>

<template>
	<section aria-labelledby="pricing-compare-title" class="flex flex-col gap-4">
		<header>
			<h2
				id="pricing-compare-title"
				class="text-highlighted text-lg font-semibold"
			>
				{{ $t('saas.public.pricing.compare.title') }}
			</h2>
			<p class="text-muted text-md mt-1">
				{{ $t('saas.public.pricing.compare.description') }}
			</p>
		</header>

		<DmsCardPanel :padded="false" class="overflow-x-auto">
			<UTable
				:data="visibleRows"
				:columns="columns"
				:ui="{
					base: 'w-full min-w-160',
					th: 'text-md h-auto py-3 align-top font-sans tracking-normal normal-case',
					td: 'h-auto py-2.5 whitespace-normal',
				}"
			>
				<template v-for="plan in plans" :key="plan._id" #[`${plan._id}-header`]>
					<p class="text-highlighted font-semibold">{{ plan.name }}</p>
					<p class="text-muted text-xs font-normal">
						{{ priceLabel(plan) }}
					</p>
					<UButton
						:to="registerPathFor(planReference(plan, publicPlans))"
						:label="$t('saas.public.pricing.compare.choose')"
						size="xs"
						color="neutral"
						variant="outline"
						class="mt-2"
					/>
				</template>
				<template #feature-cell="{ row }">
					<span class="inline-flex items-center gap-1.5">
						{{ row.original.label }}
						<UTooltip v-if="row.original.tooltip" :text="row.original.tooltip">
							<UIcon
								name="i-ph-info"
								class="text-dimmed size-3.5"
								:aria-label="row.original.tooltip"
							/>
						</UTooltip>
					</span>
				</template>
				<template
					v-for="(plan, index) in plans"
					:key="plan._id"
					#[`${plan._id}-cell`]="{ row }"
				>
					{{ row.original.cells[index]?.value }}
					<span
						v-if="row.original.cells[index]?.note"
						class="text-muted block text-xs"
					>
						{{ row.original.cells[index]?.note }}
					</span>
				</template>
			</UTable>
		</DmsCardPanel>

		<div class="flex flex-wrap items-center justify-between gap-2">
			<p class="text-muted text-xs">
				{{ $t('saas.public.pricing.compare.footnote') }}
			</p>
			<UButton
				v-if="detailRows.length"
				color="neutral"
				variant="ghost"
				size="sm"
				:icon="isDetailShown ? 'i-ph-caret-up' : 'i-ph-caret-down'"
				:label="
					isDetailShown
						? $t('saas.public.pricing.compare.show_less')
						: $t('saas.public.pricing.compare.show_detail', {
								count: detailRows.length,
							})
				"
				@click="isDetailShown = !isDetailShown"
			/>
		</div>
	</section>
</template>
