import type { JsonObject } from "./json";

/**
 * Workspace and consumer-owned capture supplied to provisioning listeners.
 */
export interface TenantBeingProvisionedPayload {
  tenantId: string;
  /**
   * Account the workspace is provisioned for. Absent for the DMS `default`
   * tenant, created at startup, and for a workspace an operator creates for an
   * owner who has no account yet.
   */
  userId?: string;
  /** Consumer-owned capture forwarded verbatim and normalized to an object. */
  extras?: JsonObject;
}
