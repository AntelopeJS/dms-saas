<script setup lang="ts">
import { computed } from 'vue'
import { useWorkspaceActions } from '../build/workspace-detail/useWorkspaceActions'
import { useWorkspaceOverview } from '../build/workspace-detail/useWorkspaceOverview'

/**
 * The danger zone's controls: "Suspend…" (impact listed, the workspace name
 * typed) until an operator holds the workspace, and the lighter "Reactivate…"
 * once it is suspended. A suspension for an unpaid invoice has both.
 */
const props = defineProps<{ routeParams?: Record<string, string> }>()

const D = 'saas.workspace_detail.danger'

const tenantId = props.routeParams?.id ?? ''
const { overview, isLoading } = useWorkspaceOverview(tenantId)
const actions = useWorkspaceActions(tenantId)

const isHeldByOperator = computed(() => !!overview.value?.isSuspendedByOperator)
const isSuspended = computed(
	() => overview.value?.status === 'suspended' || isHeldByOperator.value,
)
const isCancelled = computed(() => overview.value?.status === 'cancelled')
</script>

<template>
	<USkeleton v-if="isLoading && !overview" class="h-8 w-28" />
	<div v-else class="flex flex-wrap justify-end gap-2">
		<UButton
			v-if="isSuspended"
			color="primary"
			variant="outline"
			icon="i-ph-play-circle"
			@click="actions.reactivate"
		>
			{{ $t(`${D}.reactivate`) }}
		</UButton>
		<UButton
			v-if="!isHeldByOperator"
			color="error"
			variant="outline"
			icon="i-ph-prohibit"
			:disabled="isCancelled || !overview"
			@click="actions.suspend"
		>
			{{ $t(`${D}.suspend`) }}
		</UButton>
	</div>
</template>
