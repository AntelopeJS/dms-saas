import { randomUUID } from "node:crypto";
import { ImplementInterface } from "@antelopejs/interface-core";
import { Schema } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { TENANT_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";
import { TenantMemberModel, TenantModel } from "@antelopejs/interface-dms/db";
import * as notifications from "@antelopejs/interface-dms/notifications";
import {
  SessionModel,
  type User,
  UserExternalIdentityModel,
  UserModel,
} from "@antelopejs/interface-dms/auth/db";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  InvoiceModel,
  type InvoiceStatus,
  type SegmentConditionGroup,
  SegmentModel,
  TenantBillingStateModel,
  TenantSubscriptionModel,
  UserSegmentModel,
} from "../src/db";
import {
  createSegment,
  duplicateSegment,
  evaluateSegment,
  previewSegment,
  saveSegment,
} from "../src/segments";
import { SaasPlatformOwnersController } from "../src/routes/platformOwner/platform-owners";
import {
  loadUserDetail,
  loadUserSegmentMatches,
  sumPaidInvoices,
} from "../src/users";
import { defined } from "./helpers/defined";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { useSuiteStripe } from "./helpers/stripe";
import { EMPTY_DIRECTORY } from "./helpers/workspace-directory";

const stripe = useSuiteStripe();
const sendToUser = vi.fn<typeof notifications.internal.SendToUser>();

ImplementInterface(notifications, {
  internal: {
    SupportsIdempotency: async () => true,
    RegisterNotificationCategory: {
      register: () => undefined,
      unregister: () => undefined,
    },
    RegisterNotificationSubject: {
      register: () => undefined,
      unregister: () => undefined,
    },
    RegisterNotificationEmailChannel: {
      register: () => undefined,
      unregister: () => undefined,
    },
    SendToUser: sendToUser,
    SendToUsers: vi.fn(),
    SendToRoles: vi.fn(),
    SendToAll: vi.fn(),
  },
});

const VERIFIED: SegmentConditionGroup = {
  logical: "and",
  conditions: [{ field: "isValidated", operator: "eq", value: true }],
};
const PAST_DUE_OWNERS: SegmentConditionGroup = {
  logical: "and",
  conditions: [
    {
      kind: "workspaceRef",
      quantifier: "any",
      role: "owner",
      conditions: {
        logical: "and",
        conditions: [{ field: "status", operator: "in", value: ["past_due"] }],
      },
    },
  ],
};

useMongoDatabase();

beforeAll(async () => {
  await insertPlan({
    _id: "seat-plan",
    billingMode: "seat",
    price: 10,
    paymentProviderRefs: { stripePriceId: "price_seat" },
  });
});

beforeEach(async () => {
  sendToUser.mockClear();
  await GetModel(UserModel).table.delete().run();
  await GetModel(TenantModel).table.delete().run();
  await GetModel(SessionModel).table.delete().run();
  await GetModel(UserExternalIdentityModel).table.delete().run();
  await GetModel(SegmentModel).table.delete().run();
  await GetModel(UserSegmentModel).table.delete().run();
  await GetModel(TenantBillingStateModel).table.delete().run();
});

async function insertUser(patch: Partial<User> = {}): Promise<User> {
  const _id = randomUUID();
  await GetModel(UserModel).insert({
    _id,
    email: `${_id}@example.test`,
    name: `User ${_id.slice(0, 4)}`,
    language: "en",
    owner: false,
    isValidated: true,
    ...patch,
  });
  return defined(await GetModel(UserModel).get(_id));
}

interface WorkspaceFixture {
  name: string;
  owner: User;
  members?: User[];
  billingState?: "active" | "past_due";
}

async function insertWorkspace(fixture: WorkspaceFixture): Promise<string> {
  const tenantId = randomUUID();
  await defined(Schema.get(TENANT_SCHEMA_NAME)).createInstance(tenantId).run();
  await GetModel(TenantModel).insert({
    _id: tenantId,
    name: fixture.name,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const members = GetModel(TenantMemberModel, tenantId);
  await members.insert([
    {
      userId: fixture.owner._id,
      isTenantOwner: true,
      roleIds: [],
      joinedAt: new Date(),
    },
    ...(fixture.members ?? []).map((member) => ({
      userId: member._id,
      isTenantOwner: false,
      roleIds: [],
      joinedAt: new Date(),
    })),
  ]);
  await GetModel(TenantBillingStateModel).upsertForTenant(
    tenantId,
    fixture.billingState ?? "active",
    undefined,
    EMPTY_DIRECTORY,
  );
  return tenantId;
}

describe("segments whose evaluation fails or starts from an old row", () => {
  it("warns that a saved segment kept its members when the evaluation failed", async () => {
    await insertUser();
    const created = await createSegment({
      name: "Verified",
      description: "",
      conditions: VERIFIED,
    });
    vi.spyOn(
      UserSegmentModel.prototype,
      "replaceForSegment",
    ).mockRejectedValueOnce(new Error("database down"));

    expect(created).not.toHaveProperty("warning");
    expect(await saveSegment(created._id, { name: "Renamed" })).toMatchObject({
      estimatedCount: 1,
      warning: "$saas.segments.evaluation_failed",
    });
  });

  it("evaluates a segment stored before counts had a history", async () => {
    await insertUser();
    const id = randomUUID();
    await GetModel(SegmentModel).insert({
      _id: id,
      name: "Old",
      description: "",
      conditions: VERIFIED,
      estimatedCount: 0,
      lastEvaluatedAt: null,
    });

    expect(await evaluateSegment(id)).toMatchObject({
      estimatedCount: 1,
      evaluationFailed: false,
    });
    expect((await GetModel(SegmentModel).get(id))?.countHistory).toHaveLength(
      1,
    );
  });
});

describe("segments saved from the editor", () => {
  it("evaluates a new segment and records its first count", async () => {
    await insertUser();
    await insertUser({ isValidated: false });

    const created = await createSegment({
      name: "Verified",
      description: "",
      conditions: VERIFIED,
    });
    const stored = await GetModel(SegmentModel).get(created._id);

    expect(created).toMatchObject({
      estimatedCount: 1,
      evaluationFailed: false,
    });
    expect(stored?.countHistory).toHaveLength(1);
    expect(stored?.countHistory?.[0]?.count).toBe(1);
    expect(stored?.lastEvaluationMs).toBeTypeOf("number");
  });

  it("saves only the fields an edit sends, then re-evaluates", async () => {
    await insertUser();
    const created = await createSegment({
      name: "Verified",
      description: "Kept",
      conditions: VERIFIED,
    });
    await insertUser();

    const saved = await saveSegment(created._id, { name: "Renamed" });
    const stored = await GetModel(SegmentModel).get(created._id);

    expect(saved.estimatedCount).toBe(2);
    expect(stored).toMatchObject({
      name: "Renamed",
      description: "Kept",
      conditions: VERIFIED,
    });
  });

  it("re-evaluates on demand and duplicates with the rules", async () => {
    const created = await createSegment({
      name: "Verified",
      description: "",
      conditions: VERIFIED,
    });
    await insertUser();

    expect((await evaluateSegment(created._id)).estimatedCount).toBe(1);
    const copy = await duplicateSegment(created._id);
    expect(copy._id).not.toBe(created._id);
    expect(await GetModel(SegmentModel).get(copy._id)).toMatchObject({
      name: "Verified (copy)",
      conditions: VERIFIED,
      estimatedCount: 1,
    });
  });

  it("refuses to save or evaluate a segment that does not exist", async () => {
    await expect(saveSegment("missing", { name: "x" })).rejects.toMatchObject({
      body: "saas.errors.segments.not_found",
    });
    await expect(evaluateSegment("missing")).rejects.toMatchObject({
      body: "saas.errors.segments.not_found",
    });
  });

  it("previews draft rules against the saved members without saving", async () => {
    const kept = await insertUser();
    const unverified = await insertUser({ isValidated: false });
    const created = await createSegment({
      name: "Verified",
      description: "",
      conditions: VERIFIED,
    });

    const preview = await previewSegment(
      {
        logical: "or",
        conditions: [
          { field: "isValidated", operator: "eq", value: false },
          { field: "email", operator: "eq", value: kept.email },
        ],
      },
      created._id,
    );

    expect(preview).toMatchObject({
      matchCount: 2,
      savedCount: 1,
      addedCount: 1,
      removedCount: 0,
      signals: [
        { path: "0", count: 1 },
        { path: "1", count: 1 },
      ],
    });
    expect(preview.sample[0]?._id).toBe(unverified._id);
    expect(preview.savedEvaluatedAt).toBeInstanceOf(Date);
    expect((await GetModel(SegmentModel).get(created._id))?.conditions).toEqual(
      VERIFIED,
    );
  });
});

describe("the user page", () => {
  it("explains a user's segments with the workspaces meeting the rules", async () => {
    const owner = await insertUser();
    await insertWorkspace({ name: "Initech", owner, billingState: "past_due" });
    await insertWorkspace({ name: "Hooli", owner });
    await createSegment({
      name: "Past due owners",
      description: "",
      conditions: PAST_DUE_OWNERS,
    });

    const [match] = await loadUserSegmentMatches(owner._id);

    expect(match).toMatchObject({
      name: "Past due owners",
      matchesNow: true,
      explanation: {
        conditions: [{ kind: "workspaceRef", workspaceNames: ["Initech"] }],
      },
    });
  });

  it("describes the user from what the DMS stores of them", async () => {
    const owner = await insertUser({
      password: "hash",
      twoFactorMethods: ["totp"],
      twoFactorBackupCodes: ["a", "b"],
      twoFactorBackupCodesGeneratedAt: new Date(),
    });
    const member = await insertUser();
    await insertWorkspace({ name: "Initech", owner, members: [member] });
    await GetModel(UserExternalIdentityModel).insert({
      _id: `google:${owner._id}`,
      userId: owner._id,
      provider: "google",
      providerAccountId: owner._id,
      email: owner.email,
    });

    const detail = await loadUserDetail(owner._id, member._id);

    expect(detail).toMatchObject({
      isSelf: false,
      isPlatformAdmin: false,
      workspaces: [{ name: "Initech", isTenantOwner: true }],
      security: {
        signInMethods: ["password", "google"],
        twoFactorMethods: ["totp"],
        backupCodesLeft: 2,
        isEmailVerified: true,
      },
    });
  });

  it("sums the paid invoices of owned workspaces per currency", async () => {
    const owner = await insertUser();
    const tenantId = await insertWorkspace({ name: "Initech", owner });
    const invoices = GetModel(InvoiceModel, tenantId);
    const invoice = (
      status: InvoiceStatus,
      total: number,
      currency: string,
    ) => ({
      documentType: "invoice" as const,
      stripeInvoiceId: randomUUID(),
      status,
      total,
      amount: total,
      currency,
      issuedAt: new Date(),
    });
    await invoices.insert([
      invoice("paid", 4900, "eur"),
      invoice("paid", 100, "EUR"),
      invoice("open", 9999, "eur"),
      invoice("paid", 2000, "usd"),
    ]);

    expect(await sumPaidInvoices([tenantId])).toEqual([
      { currency: "EUR", amount: 5000 },
      { currency: "USD", amount: 2000 },
    ]);
  });
});

describe("platform role changes", () => {
  function controller(): SaasPlatformOwnersController {
    const instance = new SaasPlatformOwnersController();
    instance.userModel = GetModel(UserModel);
    return instance;
  }

  it("words the promotion with what the role grants and the seats it frees", async () => {
    const admin = await insertUser({ owner: true });
    const owner = await insertUser();
    const member = await insertUser({ name: "Margaux" });
    await insertWorkspace({ name: "Initech", owner, members: [member] });

    const dialog = await controller().promoteConfirm(admin, member._id);

    expect(dialog).toMatchObject({
      title: "$saas.users.platform_role.promote_title",
      params: { name: "Margaux" },
      color: "primary",
    });
    expect(dialog.impact?.at(-1)).toMatchObject({
      label: "$saas.users.platform_role.frees_seats",
      count: "Initech",
    });
  });

  it("explains instead of confirming a demotion of oneself or of the last admin", async () => {
    const admin = await insertUser({ owner: true });

    expect(await controller().demoteConfirm(admin, admin._id)).toMatchObject({
      title: "$saas.users.platform_role.demote_blocked_self_title",
      blocked: true,
    });
    const other = await insertUser();
    const lone = await insertUser({ owner: true });
    await GetModel(UserModel).update(admin._id, { owner: false });
    expect(await controller().demoteConfirm(other, lone._id)).toMatchObject({
      title: "$saas.users.platform_role.demote_blocked_last_title",
      blocked: true,
    });
  });

  it("refuses a self demotion on the server", async () => {
    const admin = await insertUser({ owner: true });
    await insertUser({ owner: true });

    await expect(controller().demote(admin, admin._id)).rejects.toMatchObject({
      body: "saas.errors.platform_owner.cannot_demote_self",
    });
  });

  it("syncs the billed seats of the workspaces the user supports", async () => {
    const admin = await insertUser({ owner: true });
    const owner = await insertUser();
    const member = await insertUser();
    const tenantId = await insertWorkspace({
      name: "Initech",
      owner,
      members: [member],
    });
    await GetModel(TenantSubscriptionModel, tenantId).insert({
      _id: tenantId,
      planId: "seat-plan",
      status: "active",
      stripeSubscriptionId: "sub_seats",
    });
    vi.spyOn(stripe.write.subscriptions, "retrieve").mockResolvedValue(
      fromPartial({ items: { data: [{ id: "si_seat" }] } }),
    );
    const update = vi
      .spyOn(stripe.write.subscriptions, "update")
      .mockResolvedValue(fromPartial({}));

    await controller().promote(admin, member._id);
    expect((await GetModel(UserModel).get(member._id))?.owner).toBe(true);
    await controller().demote(admin, member._id);

    expect((await GetModel(UserModel).get(member._id))?.owner).toBe(false);
    const seatSync = (quantity: number) => [
      "sub_seats",
      {
        items: [{ id: "si_seat", quantity }],
        proration_behavior: "create_prorations",
      },
    ];
    expect(update.mock.calls.map(([id, params]) => [id, params])).toEqual([
      seatSync(1),
      seatSync(2),
    ]);
    expect(
      sendToUser.mock.calls.map(([userId, data]) => [
        userId,
        data.subject.id,
        data.title,
        data.params,
      ]),
    ).toEqual([
      [
        admin._id,
        "saas.platform_owner_added",
        "$saas.notifications.payload.platform_owner_added.title",
        { email: member.email },
      ],
      [
        admin._id,
        "saas.platform_owner_removed",
        "$saas.notifications.payload.platform_owner_removed.title",
        { email: member.email },
      ],
    ]);
  });
});
