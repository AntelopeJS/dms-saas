<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import EmailButton from '#dms-layout/app/emails/components/EmailButton.vue'
import EmailLayout from '#dms-layout/app/emails/components/EmailLayout.vue'
import { emailStyles } from '#dms-layout/app/emails/components/index'

interface BillingEmailBlock {
	title?: string
	paragraphs: string[]
}

const props = defineProps<{
	subjectLine: string
	/** The in-app notification's title: a `$` translation key or a text. */
	title: string
	/** The in-app notification's description, the same way. */
	description: string
	params: Record<string, string | number>
	workspaceName: string
	actionUrl: string | null
	blocks: BillingEmailBlock[]
	recipientKind: 'owner' | 'billing_contact'
}>()

const { t, locale } = useI18n()

const TRANSLATION_KEY_PREFIX = '$'

function localized(text: string): string {
	return text.startsWith(TRANSLATION_KEY_PREFIX)
		? t(text.slice(TRANSLATION_KEY_PREFIX.length), props.params)
		: text
}

const heading = computed(() => localized(props.title))
const body = computed(() => localized(props.description))
const footer = computed(() =>
	props.recipientKind === 'owner'
		? t('saas.emails.billing.footer_owner', { workspace: props.workspaceName })
		: t('saas.emails.billing.footer_billing_contact', {
				workspace: props.workspaceName,
			}),
)
</script>

<template>
	<EmailLayout
		:title="heading"
		:lang="locale"
		:preheader="body"
		public-logo-only
	>
		<template #head>
			<title>{{ subjectLine }}</title>
		</template>

		<EText :style="emailStyles.text">
			{{ t('saas.emails.billing.greeting') }}
		</EText>
		<EText :style="emailStyles.text">
			{{ t('saas.emails.billing.workspace', { workspace: workspaceName }) }}
		</EText>
		<EText :style="emailStyles.text">{{ body }}</EText>

		<template v-for="(block, index) in blocks" :key="index">
			<EText v-if="block.title" :style="emailStyles.text">
				<strong>{{ block.title }}</strong>
			</EText>
			<EText
				v-for="(paragraph, line) in block.paragraphs"
				:key="line"
				:style="emailStyles.text"
			>
				{{ paragraph }}
			</EText>
		</template>

		<EmailButton v-if="actionUrl" :href="actionUrl">
			{{ t('saas.emails.billing.button') }}
		</EmailButton>

		<template #footer>
			<EText :style="emailStyles.footer">{{ footer }}</EText>
		</template>
	</EmailLayout>
</template>
