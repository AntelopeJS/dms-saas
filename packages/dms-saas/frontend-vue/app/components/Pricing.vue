<script setup lang="ts">
import { computed, ref } from 'vue'
import PricingComparison from '../build/public/PricingComparison.vue'
import PricingFaq from '../build/public/PricingFaq.vue'
import {
	findParentPlan,
	paidIntervals,
	planReference,
	plansForInterval,
	type PublicPricing,
	sharedCurrency,
} from '../build/public/pricing'
import {
	isSelfRegistrationOpen,
	LOGIN_PATH,
	registerPathFor,
} from '../build/public/routes'
import type { PlanInterval } from '../composables/usePlanIntervalLabel'
import { readDmsSaasPublicConfig } from '../build/saas-public-config'

defineOptions({ name: 'DmsSaasPricing' })

const SKELETON_CARDS = 3

const { t } = useI18n()
const errors = useApiErrorPresenter()
const config = useDmsRuntimeConfig()
const published = config.public.dmsSaas
const saasConfig = readDmsSaasPublicConfig(published)

const pricingRead = usePublicPricing()
/** The plans on sale and the billing answers, once the public read answered. */
const pricing = computed<PublicPricing | null>(() => pricingRead.data.value)
/** A retry shows the skeleton again, not the failure it replaces. */
const isLoading = computed(
	() =>
		!pricing.value &&
		(pricingRead.status.value === 'pending' || !pricingRead.error.value),
)
const loadError = computed(() =>
	pricingRead.error.value
		? (errors.resolveError(pricingRead.error.value, {
				fallbackKey: 'saas.public.pricing.load_error',
			})?.message ?? '')
		: null,
)
const canRegister = isSelfRegistrationOpen(saasConfig)

const intervals = computed(() => paidIntervals(pricing.value?.plans ?? []))
const chosenInterval = ref<PlanInterval>('month')
/** The chosen interval, or the first one sold when no plan has it. */
const interval = computed(() => {
	const [first] = intervals.value
	return !first || intervals.value.includes(chosenInterval.value)
		? chosenInterval.value
		: first
})
const intervalItems = computed(() =>
	intervals.value.map((value) => ({
		value,
		label: t(`saas.public.pricing.interval.${value}`),
	})),
)
const shownPlans = computed(() =>
	plansForInterval(pricing.value?.plans ?? [], interval.value),
)
const currency = computed(() => sharedCurrency(shownPlans.value))
const freePlan = computed(
	() => shownPlans.value.find((plan) => plan.price <= 0) ?? null,
)

const reassurances = computed(() => {
	const guarantee = pricing.value?.rules.moneyBackGuarantee
	return [
		{
			icon: 'i-ph-receipt',
			label: currency.value
				? t('saas.public.pricing.reassurance.currency', {
						currency: currency.value,
					})
				: t('saas.public.pricing.reassurance.vat'),
		},
		...(guarantee
			? [
					{
						icon: 'i-ph-arrow-counter-clockwise',
						label: t('saas.public.pricing.reassurance.money_back', {
							days: String(guarantee.windowDays),
						}),
					},
				]
			: []),
		{ icon: 'i-ph-swap', label: t('saas.public.pricing.reassurance.cancel') },
		{
			icon: 'i-ph-lock-key',
			label: t('saas.public.pricing.reassurance.stripe'),
		},
	]
})

function selectInterval(value: string | number | undefined): void {
	const chosen = intervals.value.find((entry) => entry === value)
	if (chosen) chosenInterval.value = chosen
}

function loadPricing(): void {
	void pricingRead.refresh()
}
</script>

<template>
	<div class="mx-auto flex w-full max-w-6xl flex-col gap-10 py-4">
		<header
			class="mx-auto flex max-w-2xl flex-col items-center gap-3 text-center"
		>
			<DmsEyebrowLabel
				as="span"
				tone="primary"
				:label="$t('saas.public.pricing.eyebrow')"
			/>
			<h1 class="text-highlighted text-3xl font-semibold tracking-tight">
				{{ $t('saas.public.pricing.title') }}
			</h1>
			<p class="text-muted">{{ $t('saas.public.pricing.subtitle') }}</p>
			<DmsSegmentedControl
				v-if="intervalItems.length > 1"
				:model-value="interval"
				:items="intervalItems"
				:aria-label="$t('saas.public.pricing.interval.label')"
				size="md"
				class="mt-2"
				@update:model-value="selectInterval"
			/>
		</header>

		<div v-if="isLoading" class="grid gap-4 md:grid-cols-3" aria-busy="true">
			<USkeleton
				v-for="index in SKELETON_CARDS"
				:key="index"
				class="h-96 rounded-xl"
			/>
		</div>

		<DmsCardPanel v-else-if="loadError">
			<DmsEmptyState
				variant="error"
				:title="$t('saas.public.pricing.load_error')"
				:description="loadError"
				:actions="[
					{
						label: $t('saas.public.common.retry'),
						icon: 'i-ph-arrows-clockwise',
						onClick: loadPricing,
					},
				]"
			/>
		</DmsCardPanel>

		<DmsCardPanel v-else-if="!shownPlans.length">
			<DmsEmptyState
				:title="$t('saas.public.pricing.empty_title')"
				:description="$t('saas.public.pricing.empty_description')"
				icon="i-ph-tag"
				:actions="[
					{ label: $t('saas.public.pricing.sign_in'), to: LOGIN_PATH },
				]"
			/>
		</DmsCardPanel>

		<template v-else-if="pricing">
			<!-- Wrapped and centred: a catalogue of five does not leave one card
			alone on the left of a second row. -->
			<div class="flex flex-wrap items-stretch justify-center gap-4">
				<DmsSaasPlanCardPublic
					v-for="plan in shownPlans"
					:key="plan._id"
					class="max-w-sm min-w-60 flex-[1_1_15rem]"
					:plan="plan"
					:features="pricing.features"
					:parent="findParentPlan(plan, shownPlans)"
					:to="registerPathFor(planReference(plan, pricing.plans))"
				/>
			</div>

			<ul
				class="text-muted text-md flex flex-wrap justify-center gap-x-6 gap-y-2"
			>
				<li
					v-for="item in reassurances"
					:key="item.label"
					class="flex items-center gap-1.5"
				>
					<UIcon :name="item.icon" class="text-primary size-4" />
					{{ item.label }}
				</li>
			</ul>

			<PricingComparison
				:plans="shownPlans"
				:public-plans="pricing.plans"
				:features="pricing.features"
				:rules="pricing.rules"
			/>

			<PricingFaq :plans="shownPlans" :rules="pricing.rules" />

			<DmsCardPanel
				v-if="freePlan && canRegister"
				class="flex flex-wrap items-center justify-between gap-4"
			>
				<div>
					<h2 class="text-highlighted font-semibold">
						{{ $t('saas.public.pricing.closing.title') }}
					</h2>
					<p class="text-muted text-md">
						{{
							$t('saas.public.pricing.closing.description', {
								plan: freePlan.name,
							})
						}}
					</p>
				</div>
				<UButton
					:to="registerPathFor(planReference(freePlan, pricing.plans))"
					:label="$t('saas.public.pricing.card.cta_free')"
				/>
			</DmsCardPanel>
		</template>
	</div>
</template>
