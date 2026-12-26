import type { JsonObject } from "./json";

/**
 * Workspace and consumer-owned capture supplied to the listeners of the DMS
 * `Hook.TENANT_BEING_PROVISIONED`, which return `Promise<undefined>`.
 *
 * Listeners run in series, once the workspace's records exist and before its
 * first payment. One that throws cancels the registration, or the creation by
 * an operator: dms-saas removes what it wrote, not what a listener did
 * elsewhere.
 */
export interface TenantBeingProvisionedPayload {
  tenantId: string;
  /**
   * Account the workspace is provisioned for. Absent for the DMS `default`
   * tenant, created at startup, and for a workspace an operator creates for an
   * owner who has no account yet.
   */
  userId?: string;
  /**
   * Consumer-owned capture forwarded verbatim and normalized to an object.
   * dms-saas never stores or returns it.
   */
  extras?: JsonObject;
}
