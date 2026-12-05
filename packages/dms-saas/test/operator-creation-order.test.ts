import { randomUUID } from "node:crypto";
import { ImplementInterface } from "@antelopejs/interface-core";
import { GetModel } from "@antelopejs/interface-database-decorators";
import * as auth from "@antelopejs/interface-dms/auth";
import {
  RoleModel,
  TenantMemberModel,
  TenantModel,
  UserInviteModel,
} from "@antelopejs/interface-dms/db";
import { IsTenantProvisioningCommitted } from "@antelopejs/interface-dms-saas/tenant-lifecycle";
import {
  Hook,
  type HookHandler,
  RegisterHook,
  UnregisterHook,
} from "@antelopejs/interface-dms/hooks";
import * as permissions from "@antelopejs/interface-dms/permissions";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CROSS_INSTANCE, Schema } from "@antelopejs/interface-database";
import { TENANT_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";
import { registerSaasHookListeners } from "../src/hooks/register";
import {
  PlanModel,
  TenantBillingStateModel,
  TenantSubscriptionModel,
} from "../src/db";
import { OperatorActionModel } from "../src/operator-actions/db/operator-action.model";
import { scheduleHardDeleteCancelled } from "../src/crons/hard-delete-cancelled";
import { LifecycleDeliveryModel } from "../src/operator-actions/db/lifecycle-delivery.model";
import { reconcileWorkspaceLifecycleDeliveries } from "../src/operator-actions/lifecycle-outbox";
import { createWorkspaceForOwner } from "../src/workspaces/operator-creation";
import { createUser, dmsImplementation } from "./helpers/dms";
import { ANY_DATE } from "./helpers/asymmetric-matchers";
import { useMemoryFileStorage } from "./helpers/file-storage";
import { useLifecycleConsumer } from "./helpers/lifecycle-consumer";
import { captureLogs } from "./helpers/logging";
import { useMongoDatabase } from "./helpers/mongo";

useMongoDatabase();
useMemoryFileStorage();
const logs = captureLogs();
const consumeCreated = useLifecycleConsumer("operator.created", ["created"]);

/** What the workspace holds so far, in the order the creation writes it. */
async function writtenSoFar(tenantId: string): Promise<string[]> {
  const [tenant, invites, roles, subscription, billing] = await Promise.all([
    GetModel(TenantModel).get(tenantId),
    GetModel(UserInviteModel, tenantId).getAll(),
    GetModel(RoleModel, tenantId).getAll(),
    GetModel(TenantSubscriptionModel, tenantId).findOne(),
    GetModel(TenantBillingStateModel).findByTenant(tenantId),
  ]);
  const steps = [
    [tenant, "tenant"],
    [invites.find((invite) => invite.asTenantOwner), "owner"],
    [roles[0], `member role (${roles[0]?.name})`],
    [subscription, `subscription (${subscription?.status})`],
    [billing, `billing state (${billing?.billingState})`],
  ] as const;
  return steps.filter(([row]) => row).map(([, step]) => step);
}

const inviteCreated: HookHandler<Hook.INVITE_CREATED>[] = [];
const provisioningListeners: HookHandler<Hook.TENANT_BEING_PROVISIONED>[] = [];
const deletionListeners: HookHandler<Hook.TENANT_DELETED>[] = [];

function listenToProvisioning(
  handler: HookHandler<Hook.TENANT_BEING_PROVISIONED>,
): void {
  RegisterHook(Hook.TENANT_BEING_PROVISIONED, handler);
  provisioningListeners.push(handler);
}

function listenToDeletion(handler: HookHandler<Hook.TENANT_DELETED>): void {
  RegisterHook(Hook.TENANT_DELETED, handler);
  deletionListeners.push(handler);
}

afterEach(() => {
  for (const handler of inviteCreated.splice(0))
    UnregisterHook(Hook.INVITE_CREATED, handler);
  for (const handler of provisioningListeners.splice(0))
    UnregisterHook(Hook.TENANT_BEING_PROVISIONED, handler);
  for (const handler of deletionListeners.splice(0))
    UnregisterHook(Hook.TENANT_DELETED, handler);
});

describe("operator workspace creation", () => {
  it("writes the plan, then e-mails the owner without waiting", async () => {
    const operator = await createUser({ language: "fr" });
    const planId = randomUUID();
    await GetModel(PlanModel).insert({ _id: planId, price: 29 });
    const observed: { at: string; written: string[] }[] = [];
    let tenantId = "";
    const onInvite: HookHandler<Hook.INVITE_CREATED> = async (invite) => {
      tenantId = invite.tenantId;
      observed.push({ at: "owner", written: await writtenSoFar(tenantId) });
    };
    RegisterHook(Hook.INVITE_CREATED, onInvite);
    inviteCreated.push(onInvite);
    listenToProvisioning(async (payload) => {
      observed.push({
        at: `provisioning (user ${payload.userId ?? "none"})`,
        written: await writtenSoFar(payload.tenantId),
      });
    });
    ImplementInterface(permissions, {
      ...dmsImplementation("implementations/dms/permissions.js"),
      GetPermissions: async () => {
        observed.push({
          at: "member role",
          written: await writtenSoFar(tenantId),
        });
        return {};
      },
    });
    let releaseEmail = (): void => {};
    const emailHeld = new Promise<void>((resolve) => {
      releaseEmail = resolve;
    });
    const sendEmail = vi.fn(async () => {
      observed.push({ at: "email", written: await writtenSoFar(tenantId) });
      await emailHeld;
    });
    ImplementInterface(auth, {
      ...dmsImplementation("implementations/dms-auth/index.js"),
      sendAdminInviteEmail: sendEmail,
    });

    const created = await createWorkspaceForOwner(
      {
        name: "Recette Op Co",
        planId,
        ownerEmail: "owner@example.com",
        access: "owner_pays",
        freeUntil: null,
      },
      operator,
    );
    await vi.waitFor(() => expect(observed).toHaveLength(4));
    releaseEmail();

    expect(observed).toEqual([
      { at: "owner", written: ["tenant", "owner"] },
      { at: "member role", written: ["tenant", "owner"] },
      {
        at: "provisioning (user none)",
        written: [
          "tenant",
          "owner",
          "member role (Membre)",
          "subscription (pending_payment)",
          "billing state (pending_payment)",
        ],
      },
      {
        at: "email",
        written: [
          "tenant",
          "owner",
          "member role (Membre)",
          "subscription (pending_payment)",
          "billing state (pending_payment)",
        ],
      },
    ]);
    expect(sendEmail).toHaveBeenCalledWith(
      "owner@example.com",
      expect.stringMatching(/^.{64}$/),
      undefined,
      expect.objectContaining({ workspaceName: "Recette Op Co" }),
    );
    expect(created).toMatchObject({
      tenantId,
      invitationEmail: "sending",
      access: "owner_pays",
    });
    await vi.waitFor(async () =>
      expect(
        await GetModel(OperatorActionModel)
          .table.filter((row) => row.key("tenantId").eq(tenantId))
          .run(),
      ).toEqual([expect.objectContaining({ status: "succeeded" })]),
    );
  });
});

async function insertPlanRow(): Promise<string> {
  const planId = randomUUID();
  await GetModel(PlanModel).insert({ _id: planId, price: 29 });
  return planId;
}

function complimentaryWorkspace(planId: string, ownerEmail: string) {
  return {
    name: "Provisioned Co",
    planId,
    ownerEmail,
    access: "complimentary" as const,
    freeUntil: null,
  };
}

const coreCleanup = z.object({ registerTenantDeletedCleanup: z.function() });

let areDeletionListenersRegistered = false;

/** Registers the DMS and SaaS tenant deletion cleanup once for the file, before the describe block that calls it. */
function useDeletionCleanup(): void {
  beforeAll(() => {
    if (areDeletionListenersRegistered) return;
    areDeletionListenersRegistered = true;
    coreCleanup
      .parse(dmsImplementation("hooks/tenant-deleted.js"))
      .registerTenantDeletedCleanup();
    registerSaasHookListeners();
  });
}

describe("operator workspace provisioning", () => {
  useDeletionCleanup();

  it("registers the workspace's tenant-schema instance", async () => {
    const operator = await createUser();

    const { tenantId } = await createWorkspaceForOwner(
      complimentaryWorkspace(await insertPlanRow(), "instance@example.com"),
      operator,
    );

    const tenantSchema = Schema.get(TENANT_SCHEMA_NAME);
    expect(await tenantSchema?.listInstances().run()).toContain(tenantId);
  });

  it("names an owner who already has an account in the provisioning payload", async () => {
    const operator = await createUser();
    const owner = await createUser();
    const userIds: (string | undefined)[] = [];
    listenToProvisioning(async (payload) => {
      userIds.push(payload.userId);
    });

    await createWorkspaceForOwner(
      complimentaryWorkspace(await insertPlanRow(), owner.email),
      operator,
    );

    expect(userIds).toEqual([owner._id]);
  });

  it("commits the creation gate and delivers created only once its listeners succeeded", async () => {
    const operator = await createUser();
    const owner = await createUser();
    const committedDuringListeners: boolean[] = [];
    listenToProvisioning(async (payload) => {
      committedDuringListeners.push(
        await IsTenantProvisioningCommitted(payload.tenantId),
      );
      expect(consumeCreated).not.toHaveBeenCalled();
    });

    const { tenantId } = await createWorkspaceForOwner(
      complimentaryWorkspace(await insertPlanRow(), owner.email),
      operator,
    );

    expect(committedDuringListeners).toEqual([false]);
    expect(await IsTenantProvisioningCommitted(tenantId)).toBe(true);
    expect(consumeCreated).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        tenantId,
        operationId: `workspace-created:${tenantId}`,
        transition: "created",
      }),
    );
  });
});

/** The workspace a refusing provisioning listener last saw. */
interface RefusedWorkspace {
  tenantId: string;
}

/** Refuses every provisioning; the returned object names the workspace refused. */
function refuseProvisioning(): RefusedWorkspace {
  const refused: RefusedWorkspace = { tenantId: "" };
  listenToProvisioning(async (payload) => {
    refused.tenantId = payload.tenantId;
    throw new Error("listener refused");
  });
  return refused;
}

/** Has a new operator create a complimentary workspace for `ownerEmail`, which fails with `body`. */
async function expectCreationFailure(
  ownerEmail: string,
  body: string,
): Promise<void> {
  const operator = await createUser();
  await expect(
    createWorkspaceForOwner(
      complimentaryWorkspace(await insertPlanRow(), ownerEmail),
      operator,
    ),
  ).rejects.toMatchObject({ body });
}

const NOT_CREATED = "saas.errors.workspace_create.provisioning_failed";
const STILL_LISTED =
  "saas.errors.workspace_create.provisioning_failed_still_listed";

describe("an operator workspace a provisioning listener refuses", () => {
  useDeletionCleanup();

  it("is unwound, its gate cancelled and no created delivered", async () => {
    const sendEmail = vi.fn(async () => undefined);
    ImplementInterface(auth, {
      ...dmsImplementation("implementations/dms-auth/index.js"),
      sendAdminInviteEmail: sendEmail,
    });
    const refused = refuseProvisioning();
    const deletions: (string | undefined)[] = [];
    listenToDeletion(async (deleted, context) => {
      if (deleted === refused.tenantId) deletions.push(context?.operationId);
    });

    await expectCreationFailure("new-owner@example.com", NOT_CREATED);
    await reconcileWorkspaceLifecycleDeliveries();

    const { tenantId } = refused;
    expect(await GetModel(TenantModel).get(tenantId)).toBeUndefined();
    expect(
      await GetModel(TenantSubscriptionModel, tenantId).findOne(),
    ).toBeUndefined();
    expect(deletions).toEqual([expect.stringContaining("retention-delete")]);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(await GetModel(UserInviteModel, tenantId).getAll()).toEqual([]);
    expect(await GetModel(RoleModel, tenantId).getAll()).toEqual([]);
    expect(
      await GetModel(TenantBillingStateModel).findByTenant(tenantId),
    ).toMatchObject({ deletedAt: ANY_DATE });
    expect(await IsTenantProvisioningCommitted(tenantId)).toBe(false);
    expect(
      await GetModel(LifecycleDeliveryModel).findByOperation(
        `workspace-created:${tenantId}`,
      ),
    ).toEqual([expect.objectContaining({ provisioningState: "cancelled" })]);
    expect(consumeCreated).not.toHaveBeenCalled();
  });

  it("loses an owner who already had an account", async () => {
    const owner = await createUser();
    const refused = refuseProvisioning();

    await expectCreationFailure(owner.email, NOT_CREATED);

    expect(refused.tenantId).not.toBe("");
    expect(
      await GetModel(TenantMemberModel, CROSS_INSTANCE).listByUserWithTenantIds(
        owner._id,
      ),
    ).toEqual([]);
  });

  it("is reported still listed when the unwinding fails before its deletion starts", async () => {
    const refused = refuseProvisioning();
    vi.spyOn(
      TenantSubscriptionModel.prototype,
      "beginTransition",
    ).mockRejectedValueOnce(new Error("subscription unavailable"));

    await expectCreationFailure("stuck@example.com", STILL_LISTED);

    const { tenantId } = refused;
    const subscription = await GetModel(
      TenantSubscriptionModel,
      tenantId,
    ).findOne();
    expect(await GetModel(TenantModel).get(tenantId)).toBeDefined();
    expect(subscription).toBeDefined();
    expect(subscription?.deletionStartedAt ?? null).toBeNull();
    expect(await IsTenantProvisioningCommitted(tenantId)).toBe(false);
    expect(logs.at("ERROR")).toContainEqual([
      `[dms-saas:provisioning-rollback] operator-created workspace ${tenantId} requires reconciliation`,
      expect.objectContaining({ message: "subscription unavailable" }),
    ]);
  });

  it("is reported still listed, and the retention cron finishes its deletion", async () => {
    const refused = refuseProvisioning();
    let deletionFailures = 1;
    listenToDeletion(async () => {
      if (deletionFailures === 0) return;
      deletionFailures -= 1;
      throw new Error("deletion unavailable");
    });

    await expectCreationFailure("late-owner@example.com", STILL_LISTED);

    const { tenantId } = refused;
    const subscriptions = GetModel(TenantSubscriptionModel, tenantId);
    expect(await subscriptions.findOne()).toMatchObject({
      deletionStartedAt: ANY_DATE,
    });
    expect(await IsTenantProvisioningCommitted(tenantId)).toBe(false);
    const task = scheduleHardDeleteCancelled();
    await task.stop();
    await task.execute();
    await vi.waitFor(async () =>
      expect(await subscriptions.findOne()).toBeUndefined(),
    );
    await task.destroy();
    expect(await GetModel(TenantModel).get(tenantId)).toBeUndefined();
    expect(await IsTenantProvisioningCommitted(tenantId)).toBe(false);
  });
});
