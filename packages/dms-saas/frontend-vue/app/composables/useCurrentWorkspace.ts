export interface CurrentWorkspace {
	_id: string
	name: string
	retentionDays: number
}

const CURRENT_ENDPOINT = '/api/saas/workspaces/current'

/**
 * The current workspace's identity, read when a dialog needs it (the plan
 * card names it in its cancellation copy).
 */
export function useCurrentWorkspace() {
	const { data: workspace, read: load } = useOnDemandRead<CurrentWorkspace>(
		() => CURRENT_ENDPOINT,
	)

	return { workspace, load }
}
