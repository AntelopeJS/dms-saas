import type { Component } from 'vue'

interface EmailModule {
	default: Component
}

/** The e-mails the module renders: the billing notices it sends on its own. */
export const serverEmailTemplates = import.meta.glob<EmailModule>(
	'./app/emails/**/*.vue',
)
