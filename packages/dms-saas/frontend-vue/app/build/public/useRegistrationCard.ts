import { computed, ref } from 'vue'
import {
	REGISTRATION_CARD_REQUIRED_KEY,
	REGISTRATION_LOAD_ERROR_KEY,
} from './registration-errors'

interface SetupIntentResponse {
	clientSecret: string | null
}

const SETUP_INTENT_ENDPOINT = '/api/saas/register/setup-intent'

export interface RegistrationCardOptions {
	paymentElementId: string
	stripePublishableKey: string | undefined
	fetchSetupIntent: () => Promise<SetupIntentResponse>
	billingEmail: () => string
	onCardError: (message: string) => void
	onLoadError: (message: string) => void
}

/**
 * The card field's Stripe wiring shared by public registration and OAuth
 * workspace finalization. A setup intent is not a `useApiData` read: each call
 * creates one, whose client secret is the card form's alone, never cached nor
 * shared. A refusal after the card was confirmed leaves its SetupIntent spent,
 * so `renewCard` puts a fresh one behind the field.
 */
export function useRegistrationCard(options: RegistrationCardOptions) {
	const errorMessageOf = useApiErrorMessage()
	const stripeHandle = ref<ReturnType<typeof useStripePaymentElement> | null>(
		null,
	)
	const isPaymentReady = computed(() => stripeHandle.value !== null)

	async function createSetupIntent(): Promise<string | undefined> {
		const setup = await options.fetchSetupIntent()
		return setup.clientSecret || undefined
	}

	async function mountPaymentElement(): Promise<void> {
		const publishableKey = options.stripePublishableKey
		if (!publishableKey) return
		const clientSecret = await createSetupIntent()
		if (!clientSecret) return
		const handle = useStripePaymentElement({
			publishableKey,
			clientSecret,
			containerId: options.paymentElementId,
			billingEmail: options.billingEmail,
		})
		await handle.ready
		stripeHandle.value = handle
	}

	async function confirmPaymentMethod(): Promise<string | null> {
		const confirmation = await stripeHandle.value?.confirmAndGetPaymentMethod()
		if (confirmation?.paymentMethodId) return confirmation.paymentMethodId
		options.onCardError(
			confirmation?.error?.message ?? REGISTRATION_CARD_REQUIRED_KEY,
		)
		return null
	}

	async function renewCard(): Promise<void> {
		try {
			const clientSecret = await createSetupIntent()
			if (clientSecret) await stripeHandle.value?.renew(clientSecret)
		} catch (error) {
			options.onLoadError(errorMessageOf(error, REGISTRATION_LOAD_ERROR_KEY))
		}
	}

	return {
		isPaymentReady,
		mountPaymentElement,
		confirmPaymentMethod,
		renewCard,
	}
}

export { SETUP_INTENT_ENDPOINT, type SetupIntentResponse }
