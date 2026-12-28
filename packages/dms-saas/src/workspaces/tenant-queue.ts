/** Runs `work` once every earlier work of the tenant in the queue has finished. */
export type TenantQueue = <T>(
  tenantId: string,
  work: () => Promise<T>,
) => Promise<T>;

/**
 * A queue per tenant: one work at a time, in the order they came, and a
 * failed one does not stop the next. It is per process: a deployment running
 * several API instances still relies on the checks each work makes.
 */
export function createTenantQueue(): TenantQueue {
  const tailByTenant = new Map<string, Promise<unknown>>();
  return async (tenantId, work) => {
    const previous = tailByTenant.get(tenantId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(work);
    const tail = run.catch(() => undefined);
    tailByTenant.set(tenantId, tail);
    try {
      return await run;
    } finally {
      if (tailByTenant.get(tenantId) === tail) tailByTenant.delete(tenantId);
    }
  };
}
