export type AccessBlockReason =
	| 'suspended'
	| 'suspended_by_operator'
	| 'pending_payment'
	| 'cancelled'
	| 'deleted'
	| 'plan_change_blocked'
	| 'complimentary_expired'

export type AccessTimelineKind =
	| 'invoice_issued'
	| 'payment_failed'
	| 'complimentary_ended'
	| 'paid_period_ended'
	| 'suspended'
	| 'suspended_by_operator'
	| 'awaiting_payment'
	| 'cancelled'
	| 'deleted'
	| 'data_deleted'

export interface AccessTimelineEntry {
	kind: AccessTimelineKind
	at: string
	isUpcoming: boolean
}

interface WorkspaceOwnerContact {
	name: string | null
	email: string
}

export interface OtherWorkspace {
	_id: string
	name: string
	planName: string | null
	status: string | null
	isTenantOwner: boolean
}

export interface UnpaidInvoiceRef {
	number: string | null
	amount: number
	currency: string
	hostedInvoiceUrl: string | null
}

interface BlockedWorkspaceSummary {
	_id: string
	name: string
	planId: string | null
	planName: string | null
	memberCount: number
}

/** `GET /api/saas/workspace-access`. */
export interface WorkspaceAccessDetails {
	blocked: boolean
	reason: AccessBlockReason | null
	workspace: BlockedWorkspaceSummary
	isTenantOwner: boolean
	owners: WorkspaceOwnerContact[]
	unpaidInvoice: UnpaidInvoiceRef | null
	canManageInStripe: boolean
	timeline: AccessTimelineEntry[]
	dataDeletionAt: string | null
	/** Who deleted the workspace, when an owner did. */
	deletion: WorkspaceDeletionView | null
	otherWorkspaces: OtherWorkspace[]
}

interface WorkspaceDeletionView {
	at: string
	isByCaller: boolean
	byName: string | null
}

export interface AccessReasonView {
	/** Status the pill shows, from the workspace status vocabulary. */
	status: string
	icon: string
}

/** The status pill and icon of each reason. */
export const ACCESS_REASON_VIEWS: Record<AccessBlockReason, AccessReasonView> =
	{
		suspended: { status: 'suspended', icon: 'i-ph-lock-simple' },
		suspended_by_operator: { status: 'suspended', icon: 'i-ph-prohibit' },
		pending_payment: { status: 'pending_payment', icon: 'i-ph-hourglass' },
		cancelled: { status: 'cancelled', icon: 'i-ph-archive' },
		deleted: { status: 'cancelled', icon: 'i-ph-trash' },
		plan_change_blocked: { status: 'suspended', icon: 'i-ph-warning' },
		complimentary_expired: { status: 'suspended', icon: 'i-ph-gift' },
	}

export interface TimelineStepView {
	icon: string
	tone: 'neutral' | 'warning' | 'error'
}

export const TIMELINE_STEP_VIEWS: Record<AccessTimelineKind, TimelineStepView> =
	{
		invoice_issued: { icon: 'i-ph-receipt', tone: 'neutral' },
		payment_failed: { icon: 'i-ph-credit-card', tone: 'error' },
		complimentary_ended: { icon: 'i-ph-gift', tone: 'warning' },
		paid_period_ended: { icon: 'i-ph-calendar-x', tone: 'warning' },
		suspended: { icon: 'i-ph-lock-simple', tone: 'error' },
		suspended_by_operator: { icon: 'i-ph-prohibit', tone: 'error' },
		awaiting_payment: { icon: 'i-ph-hourglass', tone: 'warning' },
		cancelled: { icon: 'i-ph-archive', tone: 'neutral' },
		deleted: { icon: 'i-ph-trash', tone: 'neutral' },
		data_deleted: { icon: 'i-ph-trash', tone: 'error' },
	}

const INITIALS_LENGTH = 2
const WORD_SEPARATOR = /\s+/

/** Two letters for a workspace tile: "Northwind Traders" reads "NT". */
export function workspaceInitials(name: string): string {
	const words = name.trim().split(WORD_SEPARATOR).filter(Boolean)
	const letters =
		words.length >= INITIALS_LENGTH
			? words.slice(0, INITIALS_LENGTH).map(([initial]) => initial)
			: Array.from(words[0] ?? '').slice(0, INITIALS_LENGTH)
	return letters.join('').toUpperCase()
}
