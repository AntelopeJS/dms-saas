import { createTenantQueue } from "./tenant-queue";

/**
 * Runs `work` once every earlier holder of the tenant's billing identity has
 * finished. Saving the identity updates the Stripe customer, whose
 * `customer.updated` echo comes back while the save still runs: without the
 * queue the echo reads the row before the save writes it and puts the old
 * company name and VAT number back.
 */
export const withBillingIdentityLock = createTenantQueue();
