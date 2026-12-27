<script setup lang="ts">
import { computed, ref } from 'vue'

const KEY_PREFIX = 'saas.workspace.plan.checkout_pending'

const { t } = useI18n()
const toast = useToast()
const errors = useApiErrorPresenter()
const { prompt, resume, startOver } = usePendingCheckout()

const isRestarting = ref(false)

const open = computed({
	get: () => prompt.value !== null,
	set: (isOpen: boolean) => {
		if (!isOpen) prompt.value = null
	},
})

const pending = computed(() => prompt.value?.pending ?? null)
const canResume = computed(() => !!pending.value?.checkoutUrl)

/** A paid checkout only waits for Stripe; one still opening only for time. */
const descriptionKey = computed(() => {
	if (pending.value?.isPaid) return `${KEY_PREFIX}.description_paid`
	return canResume.value
		? `${KEY_PREFIX}.description`
		: `${KEY_PREFIX}.description_opening`
})

/** The button stays busy while the browser leaves for Stripe. */
async function restart(): Promise<void> {
	isRestarting.value = true
	try {
		const result = await startOver()
		if (result?.checkoutUrl) return
		isRestarting.value = false
		open.value = false
		toast.add({
			title: t('saas.workspace.plan.change_applied'),
			color: 'success',
			icon: 'i-ph-check-circle',
		})
		void refreshPageBlocks()
	} catch (error) {
		errors.presentError(error, { fallbackKey: `${KEY_PREFIX}.restart_error` })
		isRestarting.value = false
	}
}
</script>

<template>
	<UModal
		v-model:open="open"
		:title="$t(`${KEY_PREFIX}.title`)"
		:description="$t(descriptionKey)"
	>
		<template #footer>
			<div class="flex w-full flex-wrap justify-end gap-2">
				<UButton color="neutral" variant="subtle" @click="open = false">
					{{ $t(`${KEY_PREFIX}.close`) }}
				</UButton>
				<UButton
					v-if="canResume"
					color="neutral"
					variant="outline"
					icon="i-ph-arrow-counter-clockwise"
					:loading="isRestarting"
					@click="restart"
				>
					{{ $t(`${KEY_PREFIX}.restart`) }}
				</UButton>
				<UButton
					v-if="canResume"
					color="primary"
					icon="i-ph-lock-simple"
					:disabled="isRestarting"
					@click="resume"
				>
					{{ $t(`${KEY_PREFIX}.resume`) }}
				</UButton>
			</div>
		</template>
	</UModal>
</template>
