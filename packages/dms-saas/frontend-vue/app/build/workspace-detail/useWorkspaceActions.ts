import { formatMinorUnits } from '../../composables/useMoneyFormat'
import type { SuspensionImpact } from './types'

const D = 'saas.workspace_detail'

/** One line of what a confirmed action changes. */
interface ImpactEntry {
	icon: string
	label: string
}

/** Suspended for an unpaid invoice: members already lost access. */
function isAlreadySuspended(impact: SuspensionImpact): boolean {
	return impact.status === 'suspended'
}

/** Words for what a confirmed action changes, in the UI locale. */
function useImpactEntries() {
	const { t, locale } = useI18n()

	function day(value: string): string {
		return formatDate(value, locale.value, { dateStyle: 'medium' }) ?? value
	}

	function money(amountMinor: number, currency: string): string {
		return formatMinorUnits(amountMinor, currency, locale.value)
	}

	function suspensionImpact(impact: SuspensionImpact): ImpactEntry[] {
		const invoice = impact.nextInvoice
		const owner = impact.owner?.name || impact.owner?.email
		const entries: Array<ImpactEntry | null> = [
			isAlreadySuspended(impact)
				? null
				: {
						icon: 'i-ph-users',
						label: t(
							`${D}.suspend.impact_members`,
							{ count: impact.members },
							impact.members,
						),
					},
			impact.stripeSubscriptionId
				? {
						icon: 'i-ph-pause-circle',
						label: t(`${D}.suspend.impact_subscription`, {
							id: impact.stripeSubscriptionId,
						}),
					}
				: null,
			invoice
				? {
						icon: 'i-ph-receipt',
						label: t(`${D}.suspend.impact_invoice`, {
							date: day(invoice.date),
							amount: money(invoice.amountMinor, invoice.currency),
						}),
					}
				: null,
			owner
				? {
						icon: 'i-ph-envelope-simple',
						label: t(`${D}.suspend.impact_owner`, { owner }),
					}
				: null,
		]
		return entries.filter((entry): entry is ImpactEntry => entry !== null)
	}

	function reactivationImpact(impact: SuspensionImpact): ImpactEntry[] {
		const invoice = impact.nextInvoice
		return [
			{
				icon: 'i-ph-users',
				label: t(
					`${D}.reactivate.impact_members`,
					{ count: impact.members },
					impact.members,
				),
			},
			{
				icon: 'i-ph-credit-card',
				label: invoice
					? t(`${D}.reactivate.impact_billing`, {
							date: day(invoice.date),
							amount: money(invoice.amountMinor, invoice.currency),
						})
					: t(`${D}.reactivate.impact_billing_plain`),
			},
		]
	}

	return { day, suspensionImpact, reactivationImpact }
}

/**
 * The operator actions confirmed in the DMS's own dialog: join as platform
 * support, suspend (impact listed, workspace name typed) and reactivate.
 * Each refreshes the page's blocks once it succeeded; a dialog that cannot be
 * prepared says so instead of opening empty (`guarded` runs one action at a
 * time and reports it: a second click while one is prepared or confirmed does
 * nothing).
 */
export function useWorkspaceActions(tenantId: string) {
	const { $authFetch } = useAuthFetch()
	const { t } = useI18n()
	const { day, suspensionImpact, reactivationImpact } = useImpactEntries()
	const { confirm } = useConfirm()
	const { confirmFrom } = useConfirmFrom()
	const toast = useToast()
	const errors = useApiErrorPresenter()
	const base = `/api/saas/workspaces/${tenantId}`
	const impactRead = useOnDemandRead<SuspensionImpact>(
		() => `${base}/suspension-impact`,
	)

	let isRunning = false

	async function guarded(action: () => Promise<boolean>, successKey: string) {
		if (isRunning) return
		isRunning = true
		try {
			if (!(await action())) return
			toast.add({
				title: t(successKey),
				color: 'success',
				icon: 'i-ph-check-circle',
			})
			void refreshPageBlocks()
		} catch (error) {
			errors.presentError(error, { fallbackKey: `${D}.error.prepare` })
		} finally {
			isRunning = false
		}
	}

	function confirmJoin(): Promise<boolean> {
		return confirmFrom(`${base}/join-confirmation`, {
			onConfirm: async () => {
				await $authFetch(`${base}/join`, { method: 'POST' })
			},
		})
	}

	async function confirmSuspend(): Promise<boolean> {
		const impact = await impactRead.read()
		const operationId = crypto.randomUUID()
		return confirm({
			title: t(`${D}.suspend.title`, { name: impact.workspaceName }),
			description: isAlreadySuspended(impact)
				? t(`${D}.suspend.unpaid_description`)
				: t(`${D}.suspend.description`),
			icon: 'i-ph-prohibit',
			color: 'error',
			confirmLabel: t(`${D}.suspend.confirm`),
			impact: suspensionImpact(impact),
			confirmText: impact.workspaceName,
			initialFocus: 'cancel',
			onConfirm: async () => {
				await $authFetch(`${base}/suspend`, {
					method: 'POST',
					body: { operationId, confirmName: impact.workspaceName },
				})
			},
		})
	}

	function reactivationText(impact: SuspensionImpact): string {
		if (impact.status === 'cancelled')
			return t(`${D}.reactivate.cancelled_description`)
		if (impact.suspendedSince)
			return t(`${D}.reactivate.suspended_since`, {
				date: day(impact.suspendedSince),
				by: impact.suspendedBy ?? t(`${D}.reactivate.automatically`),
			})
		return impact.suspendedBy
			? t(`${D}.reactivate.suspended_by`, { by: impact.suspendedBy })
			: t(`${D}.reactivate.description`)
	}

	async function confirmReactivate(): Promise<boolean> {
		const impact = await impactRead.read()
		const isCancelled = impact.status === 'cancelled'
		const operationId = crypto.randomUUID()
		return confirm({
			title: t(`${D}.reactivate.title`, { name: impact.workspaceName }),
			description: reactivationText(impact),
			icon: 'i-ph-play-circle',
			color: 'primary',
			confirmLabel: t(`${D}.reactivate.confirm`),
			impact: isCancelled ? [] : reactivationImpact(impact),
			onConfirm: async () => {
				await $authFetch(`${base}/unsuspend`, {
					method: 'POST',
					body: { operationId },
				})
			},
		})
	}

	return {
		join: () => guarded(confirmJoin, `${D}.join.success`),
		suspend: () => guarded(confirmSuspend, `${D}.suspend.success`),
		reactivate: () => guarded(confirmReactivate, `${D}.reactivate.success`),
	}
}
