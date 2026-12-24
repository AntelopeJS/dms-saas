import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { GetModel } from "@antelopejs/interface-database-decorators";
import * as tenantAccess from "@antelopejs/interface-dms/tenant-access";
import {
  observeTenantLifecycle,
  runTenantLifecycleOperation,
} from "@antelopejs/interface-dms/tenant-lifecycle";
import type { PlanChangePolicy } from "@antelopejs/interface-dms-saas/plan-changes";
import { fromPartial } from "@total-typescript/shoehorn";
import {
  beforeEach,
  describe,
  expect,
  inject,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { PlanModel, TenantSubscriptionModel } from "../src/db";
import { internal } from "../src/implementations/dms-saas/plan-changes";
import { scheduleGuardedFreeChange } from "../src/plan-changes/guarded-free";
import { reconcileGuardedFreeChange } from "../src/plan-changes/guarded-landing";
import { ANY_DATE } from "./helpers/asymmetric-matchers";
import { defined } from "./helpers/defined";
import { addTenantMember, createUser, implementWithDms } from "./helpers/dms";
import { useLifecycleConsumer } from "./helpers/lifecycle-consumer";
import { useMongoDatabase, workerDatabase } from "./helpers/mongo";
import { implementNotificationCore } from "./helpers/notification-core";
import { useSuiteStripe } from "./helpers/stripe";
import { insertTenant } from "./helpers/workspaces";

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

const validate = vi.fn<PlanChangePolicy["validatePlanChange"]>();

beforeEach(() => {
  validate.mockReset();
  validate.mockResolvedValue([]);
  core.sendToUsers.mockClear();
  internal.RegisterPlanChangePolicy.register("cloud", {
    name: "cloud",
    validatePlanChange: validate,
  });
});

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

async function paidWorkspace() {
  const tenantId = randomUUID();
  await insertTenant(tenantId);
  await addTenantMember(tenantId, await createUser(), true);
  const model = GetModel(TenantSubscriptionModel, tenantId);
  const periodEnd = new Date(Math.floor(Date.now() / 1000) * 1000 + 60_000);
  await model.insert({
    _id: tenantId,
    planId: "paid",
    stripeSubscriptionId: "stripe-sub",
    status: "active",
    currentPeriodEnd: periodEnd,
  });
  let cancelled = false;
  const retrieve = vi
    .spyOn(stripe.write.subscriptions, "retrieve")
    .mockImplementation(async () =>
      fromPartial({
        status: "active",
        cancel_at_period_end: cancelled,
        items: { data: [{ current_period_end: periodEnd.getTime() / 1000 }] },
      }),
    );
  const update = vi
    .spyOn(stripe.write.subscriptions, "update")
    .mockImplementation(async (_id, params) => {
      cancelled = params?.cancel_at_period_end === true;
      return fromPartial({});
    });
  const [planId] = await GetModel(PlanModel).insert({
    name: "Free",
    price: 0,
    maxMembers: 1,
  });
  const free = defined(await GetModel(PlanModel).get(planId));
  const read = async () => defined(await model.findOne());
  return { tenantId, model, read, free, retrieve, update };
}

describe("a Free plan change after a server was killed in the middle of a write", () => {
  it("is scheduled with nobody acting, and refuses no write while it waits (fails when the dead write stays admitted, or when the wait holds the barrier)", async () => {
    const { tenantId, free, read } = await paidWorkspace();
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
    const { tenantId, free, model, read, retrieve } = await paidWorkspace();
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
    const { tenantId, free, read, update } = await paidWorkspace();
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
