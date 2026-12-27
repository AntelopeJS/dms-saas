import { assert } from "@antelopejs/interface-api-util";
import type { TenantSubscription } from "../db";

const HTTP_CONFLICT = 409;
const CHECKOUT_KIND = "checkout";

/**
 * Refuses a change of a workspace that has another one under way: an open
 * checkout is the owner's to finish or give up first.
 *
 * @param operationId The caller's own operation, which a retry finds open
 * @throws 409 `saas.errors.plan.checkout_in_progress` or `change_in_progress`
 */
export function assertNoOpenChange(
  subscription: TenantSubscription,
  operationId?: string,
): void {
  const open = subscription.domainTransition;
  assert(
    !open || open.operationId === operationId,
    HTTP_CONFLICT,
    open?.kind === CHECKOUT_KIND
      ? "saas.errors.plan.checkout_in_progress"
      : "saas.errors.plan.change_in_progress",
  );
}
