import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import * as tenantAccess from "@antelopejs/interface-dms/tenant-access";
import {
  observeTenantLifecycle,
  runTenantLifecycleOperation,
} from "@antelopejs/interface-dms/tenant-lifecycle";
import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, inject, it, onTestFinished } from "vitest";
import { scheduleGuardedFreeChange } from "../src/plan-changes/guarded-free";
import { reconcileGuardedFreeChange } from "../src/plan-changes/guarded-landing";
import { ANY_DATE } from "./helpers/asymmetric-matchers";
import { defined } from "./helpers/defined";
import { implementWithDms } from "./helpers/dms";
import { seedPaidWorkspace, usePlanChangePolicy } from "./helpers/guarded-free";
import { useLifecycleConsumer } from "./helpers/lifecycle-consumer";
import { useMongoDatabase, workerDatabase } from "./helpers/mongo";
import { implementNotificationCore } from "./helpers/notification-core";
import { useSuiteStripe } from "./helpers/stripe";

const LEASE = { renewEveryMs: 200, staleAfterMs: 3000 };
const SERVER = fileURLToPath(
  new URL("./helpers/inventory-server.ts", import.meta.url),
);

useMongoDatabase();
const stripe = useSuiteStripe();
const core = implementNotificationCore();
useLifecycleConsumer("guarded.stopped-server", [
  "suspended",
  "reactivation_requested",
]);
implementWithDms(tenantAccess, "implementations/dms/tenant-access.js");
const validate = usePlanChangePolicy();

/** Starts another server, in the middle of an inventory write in the workspace. */
async function startWriting(
  tenantId: string,
): Promise<ChildProcessWithoutNullStreams> {
  const server = spawn(process.execPath, [
    SERVER,
    inject("mongoUri"),
    workerDatabase(),
    tenantId,
    String(LEASE.renewEveryMs),
    String(LEASE.staleAfterMs),
  ]);
  onTestFinished(() => {
    server.kill("SIGKILL");
  });
  let log = "";
  server.stderr.on("data", (chunk) => {
    log += String(chunk);
  });
  await Promise.race([
    once(server.stdout, "data"),
    once(server, "exit").then(() => {
      throw new Error(`The server stopped before its write: ${log}`);
    }),
  ]);
  return server;
}

async function killWhileWriting(tenantId: string): Promise<void> {
  const server = await startWriting(tenantId);
  server.kill("SIGKILL");
  await once(server, "exit");
  expect(
    (await observeTenantLifecycle(tenantId)).activeAttemptIds,
  ).toHaveLength(1);
}

describe("a Free plan change after a server was killed in the middle of a write", () => {
  it("is scheduled with nobody acting, and refuses no write while it waits (fails when the dead write stays admitted, or when the wait holds the barrier)", async () => {
    const {
      tenantId,
      targetPlan: free,
      read,
    } = await seedPaidWorkspace(stripe);
    await killWhileWriting(tenantId);

    const outcomes = await Promise.allSettled([
      scheduleGuardedFreeChange(tenantId, free),
      delay(LEASE.staleAfterMs / 3).then(() =>
        runTenantLifecycleOperation(tenantId, async () => "written"),
      ),
    ]);
    expect(outcomes).toEqual([
      { status: "fulfilled", value: ANY_DATE },
      { status: "fulfilled", value: "written" },
    ]);

    expect(await read()).toMatchObject({
      pendingPlanId: free._id,
      guardedPlanChange: { phase: "scheduled" },
    });
    expect(await observeTenantLifecycle(tenantId)).toMatchObject({
      activeAttemptIds: [],
      barrierId: null,
    });
  });

  it("lands without telling the owners it is blocked (fails when only the scheduling retires the dead write)", async () => {
    const {
      tenantId,
      targetPlan: free,
      model,
      read,
      retrieve,
    } = await seedPaidWorkspace(stripe);
    await scheduleGuardedFreeChange(tenantId, free);
    const scheduled = await read();
    await model.update(scheduled._id, {
      guardedPlanChange: {
        ...defined(scheduled.guardedPlanChange),
        effectiveAt: new Date(0),
      },
    });
    retrieve.mockResolvedValue(fromPartial({ status: "canceled" }));
    await killWhileWriting(tenantId);

    await reconcileGuardedFreeChange(tenantId);

    expect(await read()).toMatchObject({
      planId: free._id,
      guardedPlanChange: null,
    });
    expect(core.sendToUsers).not.toHaveBeenCalled();
  });
});

describe("a Free plan change while another server writes", () => {
  it("is refused however long the write takes, then scheduled once it finished (fails when an old write counts as a dead one)", async () => {
    const {
      tenantId,
      targetPlan: free,
      read,
      update,
    } = await seedPaidWorkspace(stripe);
    const server = await startWriting(tenantId);
    await delay(LEASE.staleAfterMs + 500);

    await expect(scheduleGuardedFreeChange(tenantId, free)).rejects.toThrow(
      "Inventory writers have not drained",
    );
    expect(validate).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(
      (await observeTenantLifecycle(tenantId)).activeAttemptIds,
    ).toHaveLength(1);

    server.stdin.end();
    await once(server, "exit");
    await scheduleGuardedFreeChange(tenantId, free);
    expect((await read()).guardedPlanChange?.phase).toBe("scheduled");
  });
});
