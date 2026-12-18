<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { SENTENCE_DAY_FORMAT } from '../build/day-formats'

/** Query parameter a delivered export link carries, set by the DMS. */
const EXPORT_JOB_QUERY_PARAM = 'exportJob'
const KEYS = 'saas.workspace.data_export'
const POLL_INTERVAL_MS = 2000
const FULL_PROGRESS = 100
/** Statuses saying the archive is gone for good, not momentarily unreachable. */
const GONE_STATUSES = new Set([404, 410])
const TIME_FORMAT: Intl.DateTimeFormatOptions = {
	hour: '2-digit',
	minute: '2-digit',
}

const { locale } = useI18n()
const { user } = useCurrentUser()
const errors = useApiErrorPresenter()
const route = useDmsRoute()
const router = useDmsRouter()
const { state, running, load, start, download } = useExportHistory()

/** The export this visit watched finish, shown until the page is left. */
const finished = ref<ExportHistoryEntry | null>(null)
/** The e-mailed link this visit came from, once the server said it is gone. */
const expiredLinkJobId = ref<string | null>(null)
const isDownloading = ref(false)
/**
 * The export being built is read again every interval, in the browser, until
 * it is done; a tick waits for a slow answer instead of piling up requests.
 */
const runningStatus = useApiData<ExportJobStatus>(
	() =>
		running.value
			? `${EXPORT_STATUS_ENDPOINT}/${encodeURIComponent(running.value.jobId)}`
			: null,
	{
		server: false,
		refreshInterval: POLL_INTERVAL_MS,
		refreshOnPageRefresh: false,
	},
)

const email = computed(() => user.value?.email ?? '')
const progress = computed(() =>
	Math.min(
		FULL_PROGRESS,
		Math.round(
			(runningStatus.placeholder.value ? null : runningStatus.data.value)
				?.progress ??
				running.value?.progress ??
				0,
		),
	),
)
const isFinishedPartial = computed(() => !!finished.value?.result?.partial)

function formatDay(value: string | undefined): string {
	return formatDate(value, locale.value, SENTENCE_DAY_FORMAT) ?? '—'
}

function formatTime(value: string | undefined): string {
	return formatDate(value, locale.value, TIME_FORMAT) ?? '—'
}

interface HttpErrorLike {
	statusCode?: unknown
	status?: unknown
}

function isHttpErrorLike(error: unknown): error is HttpErrorLike {
	return typeof error === 'object' && error !== null
}

function isStatusCode(value: unknown): value is number {
	return typeof value === 'number'
}

function errorStatus(error: HttpErrorLike): number | undefined {
	const status = error.statusCode ?? error.status
	return isStatusCode(status) ? status : undefined
}

async function requestExport(): Promise<void> {
	finished.value = null
	expiredLinkJobId.value = null
	try {
		await start()
	} catch (error) {
		errors.presentError(error, { fallbackKey: `${KEYS}.error.start` })
	}
}

async function downloadFinished(): Promise<void> {
	if (!finished.value || isDownloading.value) return
	isDownloading.value = true
	try {
		await download(finished.value.jobId, finished.value)
	} catch (error) {
		errors.presentError(error, { fallbackKey: `${KEYS}.error.download` })
	} finally {
		isDownloading.value = false
	}
}

watch(
	() => runningStatus.data.value,
	async (status) => {
		const entry = running.value
		if (!status || !entry || runningStatus.placeholder.value) return
		if (status.status === EXPORT_STATUS.pending) return
		if (finished.value?.jobId === entry.jobId) return
		finished.value = { ...entry, ...status }
		await load()
	},
)

async function clearDeliveredLink(): Promise<void> {
	const { [EXPORT_JOB_QUERY_PARAM]: _consumed, ...query } = route.query
	await router.replace({ query })
}

/**
 * The link mailed on completion lands here carrying its job id: the archive
 * sits behind an authenticated route, so the page downloads it for the
 * visitor. The parameter is dropped once the download succeeded or the
 * archive is gone for good, and kept on a transient failure so a reload
 * tries again. The history is read with the page, on the server too: the
 * browser polls the export it shows running, and downloads the archive a link
 * names.
 */
async function consumeDeliveredLink(): Promise<void> {
	const jobId = route.query[EXPORT_JOB_QUERY_PARAM]
	if (!jobId || Array.isArray(jobId)) return
	const entry = state.value.entries.find((item) => item.jobId === jobId)
	try {
		await download(jobId, entry)
		await clearDeliveredLink()
	} catch (error) {
		const isGone =
			isHttpErrorLike(error) && GONE_STATUSES.has(errorStatus(error) ?? 0)
		if (!isGone)
			return errors.presentError(error, {
				fallbackKey: `${KEYS}.error.download`,
			})
		expiredLinkJobId.value = jobId
		await clearDeliveredLink()
	}
}

onMounted(consumeDeliveredLink)
</script>

<template>
	<div class="flex flex-col gap-4">
		<DmsNoticeBanner
			v-if="expiredLinkJobId"
			tone="warning"
			icon="i-ph-link-break"
			:title="$t(`${KEYS}.expired_link.title`)"
			:description="$t(`${KEYS}.expired_link.description`)"
		>
			<template #actions>
				<UButton
					color="neutral"
					variant="outline"
					size="sm"
					:loading="state.isStarting"
					:disabled="!!running"
					@click="requestExport"
				>
					{{ $t(`${KEYS}.expired_link.action`) }}
				</UButton>
			</template>
		</DmsNoticeBanner>

		<DmsCardPanel>
			<div class="flex flex-col gap-3">
				<DmsStatusPill
					tone="info"
					icon="i-ph-scales"
					:label="$t(`${KEYS}.gdpr`)"
					class="self-start"
				/>
				<p class="text-muted text-sm">
					{{ $t(`${KEYS}.intro`, { email }) }}
				</p>
				<div class="flex flex-wrap items-center gap-3">
					<UButton
						color="primary"
						icon="i-ph-download-simple"
						:loading="state.isStarting"
						:disabled="!!running"
						@click="requestExport"
					>
						{{ $t(`${KEYS}.request`) }}
					</UButton>
					<span v-if="running" class="text-muted text-xs">
						{{ $t(`${KEYS}.request_unavailable`) }}
					</span>
				</div>
			</div>
		</DmsCardPanel>

		<DmsCardPanel v-if="running" :title="$t(`${KEYS}.in_progress.title`)">
			<div class="flex flex-col gap-2" aria-live="polite">
				<div class="flex flex-wrap items-center gap-2">
					<span class="text-highlighted text-sm font-medium">
						{{ $t(`${KEYS}.scope`) }}
					</span>
					<DmsStatusPill
						tone="info"
						dot="live"
						:label="$t(`${KEYS}.history.status.pending`)"
					/>
				</div>
				<p class="text-muted text-xs">
					{{
						$t(`${KEYS}.in_progress.requested`, {
							time: formatTime(running.createdAt),
							day: formatDay(running.createdAt),
						})
					}}
				</p>
				<div class="flex items-center gap-3">
					<UProgress :model-value="progress" class="grow" />
					<span class="text-muted font-label text-xs tabular-nums">
						{{ progress }}%
					</span>
				</div>
			</div>
		</DmsCardPanel>

		<DmsNoticeBanner
			v-else-if="finished"
			:tone="finished.status === EXPORT_STATUS.failed ? 'error' : 'success'"
			:icon="
				finished.status === EXPORT_STATUS.failed
					? 'i-ph-warning-circle'
					: 'i-ph-check-circle'
			"
			:title="
				finished.status === EXPORT_STATUS.failed
					? $t(`${KEYS}.finished.failed_title`)
					: $t(`${KEYS}.finished.title`)
			"
			:description="
				finished.status === EXPORT_STATUS.failed
					? $t(`${KEYS}.finished.failed_description`)
					: $t(
							isFinishedPartial
								? `${KEYS}.finished.partial_description`
								: `${KEYS}.finished.description`,
							{ email, date: formatDay(finished.expiresAt) },
						)
			"
		>
			<template #actions>
				<UButton
					v-if="finished.status === EXPORT_STATUS.failed"
					color="neutral"
					variant="outline"
					size="sm"
					icon="i-ph-arrow-clockwise"
					:loading="state.isStarting"
					@click="requestExport"
				>
					{{ $t(`${KEYS}.history.retry`) }}
				</UButton>
				<UButton
					v-else
					color="primary"
					size="sm"
					icon="i-ph-download-simple"
					:loading="isDownloading"
					@click="downloadFinished"
				>
					{{ $t(`${KEYS}.history.download`) }}
				</UButton>
			</template>
		</DmsNoticeBanner>
	</div>
</template>
