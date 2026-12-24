import { once } from "node:events";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { construct } from "@antelopejs/mongodb";
import { RegisterSchema } from "@antelopejs/interface-database-decorators";
import { runTenantLifecycleOperation } from "@antelopejs/interface-dms/tenant-lifecycle";
import "@antelopejs/interface-dms/db";

/**
 * A DMS server of its own process, in the middle of one inventory write in the
 * workspace it is given. It writes `admitted` once the write is admitted, and
 * finishes the write when its standard input ends.
 */
const [url, database, tenantId, renewEveryMs, staleAfterMs] =
  process.argv.slice(2);
if (!url || !database || !tenantId) throw new Error("Missing arguments");

const require = createRequire(import.meta.url);
const dms = join(
  dirname(require.resolve("@antelopejs/dms/package.json")),
  "dist",
);

await construct({ url, database });
await RegisterSchema("dms-core");
await RegisterSchema("dms-tenant");
require(join(dms, "config/internal/state.js")).applyConfig({
  provisioningLease: {
    renewEveryMs: Number(renewEveryMs),
    staleAfterMs: Number(staleAfterMs),
  },
});
await require(join(dms, "utils/lifecycle-holder.js")).holdLifecycleAdmissions();
await runTenantLifecycleOperation(tenantId, async () => {
  process.stdout.write("admitted\n");
  await once(process.stdin.resume(), "end");
});
process.exit(0);
