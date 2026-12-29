import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import {
  assertUserDataContract,
  type UserDataSubject,
} from "@antelopejs/interface-dms/user-data-contract";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { ExecuteHooks, Hook } from "@antelopejs/interface-dms/hooks";
import { fromPartial } from "@total-typescript/shoehorn";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { recomputeTenantBillingState } from "../src/billing-state";
import { BillingEmailDelivery } from "../src/billing-emails/db/billing-email-delivery.table";
import { BillingEmailDeliveryModel } from "../src/billing-emails/db/billing-email-delivery.model";
import {
  BillingSettings,
  CreditNote,
  CreditNoteModel,
  Feature,
  Invoice,
  InvoiceModel,
  LegalDocuments,
  Plan,
  PlanMigration,
  PlanMigrationModel,
  PlanModel,
  PlatformNote,
  Refund,
  RefundModel,
  Segment,
  SegmentModel,
  StripeWebhookEvent,
  TenantBillingInfo,
  TenantBillingInfoModel,
  TenantBillingState,
  TenantSubscription,
  TenantSubscriptionModel,
  TrialConsumption,
  TrialConsumptionModel,
  UserSegment,
  UserSegmentModel,
} from "../src/db";
import { registerSaasHookListeners } from "../src/hooks/register";
import { AutomationClaim } from "../src/automation/db/automation-claim.table";
import { InvoiceLineInjection } from "../src/invoice-line-items/recovery/task.table";
import { LifecycleDelivery } from "../src/operator-actions/db/lifecycle-delivery.table";
import { executeOperatorAction } from "../src/operator-actions/journal";
import { OperatorAction } from "../src/operator-actions/db/operator-action.table";
import { CREDIT_NOTE_METADATA } from "../src/operator-billing/credit-note-request";
import { addPlatformNote } from "../src/platform-notes/service";
import { UpcomingInvoicePreviewEntry } from "../src/upcoming-invoice/db/preview-cache.table";
import { ERASED_MEMBER_ID } from "../src/users/erasure";
import { hashEmail } from "../src/utils/email-hash";
import { LegalAcceptance } from "../src/workspaces/db/legal-acceptance.table";
import { WorkspaceBranding } from "../src/workspaces/db/workspace-branding.table";
import { TrialIdentity } from "../src/workspaces/db/trial-identity.table";
import { ProvisioningAttempt } from "../src/workspaces/db/provisioning-attempt.table";
import { recordLegalAcceptance } from "../src/workspaces/legal-acceptance";
import { beginProvisioningAttempt } from "../src/workspaces/provisioning-state";
import type { WorkspaceProvisioningInput } from "../src/workspaces/provisioning-types";
import { addTenantMember, createUser } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { PLAN } from "./helpers/registration";
import { useSuiteStripe } from "./helpers/stripe";
import { insertTenant } from "./helpers/workspaces";

useMongoDatabase();
const stripe = useSuiteStripe();

beforeAll(async () => {
  registerSaasHookListeners();
  await GetModel(PlanModel).insert(PlanModel.fromPlainData(PLAN));
});

beforeEach(() => {
  vi.spyOn(stripe.write.creditNotes, "update").mockResolvedValue(
    fromPartial({}),
  );
});

async function storeSegmentMembership({
  userId,
}: UserDataSubject): Promise<void> {
  const segmentId = randomUUID();
  await GetModel(SegmentModel).insert({
    _id: segmentId,
    name: "Engaged",
    description: "",
    conditions: { logical: "and", conditions: [] },
    estimatedCount: 0,
    revision: randomUUID(),
    lastEvaluatedAt: null,
    countHistory: [],
    lastEvaluationMs: null,
  });
  const segment = await GetModel(SegmentModel).get(segmentId);
  if (!segment) throw new Error("Segment fixture was not stored");
  await GetModel(UserSegmentModel).replaceForSegment(
    segment,
    [userId],
    new Date(),
  );
}

async function storePlatformNotes(
  { userId, tenantId }: UserDataSubject,
  operatorId: string,
): Promise<void> {
  await addPlatformNote({
    targetType: "user",
    targetId: userId,
    authorId: operatorId,
    content: "Asked for an invoice copy",
  });
  await addPlatformNote({
    targetType: "workspace",
    targetId: tenantId,
    authorId: userId,
    content: "Workspace checked",
  });
}

async function storeTrialConsumption({
  userId,
  email,
}: UserDataSubject): Promise<void> {
  await GetModel(TrialConsumptionModel).insert([
    {
      userId,
      emailHash: hashEmail(email),
      paymentFingerprint: "fingerprint-1",
      planId: PLAN._id,
      consumedAt: new Date(),
    },
  ]);
}

async function storeProvisioningAttempt({
  userId,
}: UserDataSubject): Promise<void> {
  await beginProvisioningAttempt(
    fromPartial<WorkspaceProvisioningInput>({ userId, handles: {} }),
    PlanModel.fromPlainData(PLAN),
  );
}

async function storeOperatorActions(
  { userId, email, tenantId }: UserDataSubject,
  operatorId: string,
): Promise<void> {
  await executeOperatorAction(
    {
      operationId: randomUUID(),
      tenantId,
      actor: { id: userId, email },
      action: "workspace.suspend",
      details: {},
    },
    async () => ({ details: {}, effectiveAt: new Date() }),
  );
  await executeOperatorAction(
    {
      operationId: randomUUID(),
      tenantId,
      actor: { id: operatorId, email: "operator@example.test" },
      action: "invitation.revoke",
      details: { inviteId: randomUUID() },
    },
    async () => ({
      details: { email: email.toUpperCase() },
      effectiveAt: new Date(),
    }),
  );
}

async function storeBillingEmailClaim({
  userId,
  tenantId,
}: UserDataSubject): Promise<void> {
  await GetModel(BillingEmailDeliveryModel).tryClaim({
    _id: randomUUID(),
    tenantId,
    eventId: "invoice.payment_failed",
    subject: "billing",
    recipientKind: "owner",
    userId,
    title: "Payment failed",
    description: "Update your card",
    params: { amount: 12 },
    linkTo: null,
  });
}

async function storePlanMigrations({
  userId,
  tenantId,
}: UserDataSubject): Promise<void> {
  await GetModel(PlanMigrationModel).insert(
    fromPartial<PlanMigration>({
      fromPlanId: "starter",
      toPlanId: "team",
      fromPlanName: "Starter",
      toPlanName: "Team",
      status: "completed",
      initiatedBy: userId,
      reconciledBy: userId,
      createdAt: new Date(),
      revision: randomUUID(),
      totalWorkspaces: 1,
      snapshot: { tenantIds: [tenantId], target: {} },
      tenantOutcomes: [
        {
          tenantId,
          status: "succeeded",
          error: null,
          seatQuantity: null,
          attempt: 1,
          updatedAt: new Date(),
          resolvedBy: userId,
        },
      ],
    }),
  );
}

async function storeSubscription({
  userId,
  tenantId,
}: UserDataSubject): Promise<void> {
  await GetModel(TenantSubscriptionModel, tenantId).insert({
    _id: tenantId,
    planId: PLAN._id,
    status: "active",
    createdBy: userId,
    deletionRequestedAt: new Date(),
    deletionRequestedBy: userId,
  });
}

async function storeCreditNote(issuer: User, tenant: string): Promise<void> {
  const creditNoteId = `cn_${randomUUID()}`;
  const metadata = {
    [CREDIT_NOTE_METADATA.issuedBy]: issuer._id,
    [CREDIT_NOTE_METADATA.issuedByName]: issuer.name,
    [CREDIT_NOTE_METADATA.reason]: "goodwill",
  };
  await GetModel(CreditNoteModel, tenant).insert({
    _id: creditNoteId,
    invoiceId: randomUUID(),
    stripeCreditNoteId: creditNoteId,
    number: "CN-0001",
    amount: 1_000,
    currency: "eur",
    reason: "other",
    type: "post_payment",
    status: "issued",
    issuedAt: new Date(),
    metadata,
  });
  await GetModel(InvoiceModel, tenant).insert({
    _id: creditNoteId,
    documentType: "credit_note",
    stripeInvoiceId: `in_${randomUUID()}`,
    stripeCreditNoteId: creditNoteId,
    number: "CN-0001",
    amount: -1_000,
    currency: "eur",
    status: "issued",
    issuedAt: new Date(),
    metadata,
  });
}

async function storeWorkspaceDirectoryOwner(
  owner: User,
  { tenantId }: UserDataSubject,
): Promise<void> {
  await addTenantMember(tenantId, owner, true);
  await recomputeTenantBillingState(tenantId);
}

async function storeUserRows(subject: UserDataSubject): Promise<void> {
  const { userId, tenantId, ...identity } = subject;
  await insertTenant(tenantId);
  const operator = await createUser();
  const user = await createUser({ _id: userId, ...identity });
  await storeSegmentMembership(subject);
  await storePlatformNotes(subject, operator._id);
  await storeTrialConsumption(subject);
  await storeProvisioningAttempt(subject);
  await recordLegalAcceptance(
    subject.tenantId,
    subject.userId,
    "workspace_creation",
  );
  await storeOperatorActions(subject, operator._id);
  await storeBillingEmailClaim(subject);
  await storePlanMigrations(subject);
  await storeSubscription(subject);
  await storeCreditNote(user, tenantId);
  await storeCreditNote(user, randomUUID());
  await storeWorkspaceDirectoryOwner(user, subject);
}

async function storeWorkspaceRows({
  tenantId,
}: UserDataSubject): Promise<void> {
  await GetModel(TenantBillingInfoModel, tenantId).insert({
    _id: tenantId,
    customerType: "business",
    companyName: "Acme",
    billingEmail: "billing@acme.example.test",
  });
  await GetModel(RefundModel, tenantId).insert({
    _id: `re_${randomUUID()}`,
    creditNoteId: `cn_${randomUUID()}`,
    stripeRefundId: `re_${randomUUID()}`,
    amount: 500,
    currency: "eur",
    status: "succeeded",
  });
}

describe("user data contract", () => {
  it("erases what the module keeps about a deleted user", async () => {
    await assertUserDataContract({
      userData: "erased",
      tables: [
        BillingEmailDelivery,
        CreditNote,
        Invoice,
        LegalAcceptance,
        OperatorAction,
        PlanMigration,
        PlatformNote,
        ProvisioningAttempt,
        TenantBillingState,
        TenantSubscription,
        TrialConsumption,
        UserSegment,
      ],
      store: storeUserRows,
    });
  });

  it("keeps no user data in the other tables", async () => {
    await assertUserDataContract({
      userData: "none",
      tables: [
        AutomationClaim,
        BillingSettings,
        Feature,
        InvoiceLineInjection,
        LegalDocuments,
        LifecycleDelivery,
        Plan,
        Refund,
        Segment,
        StripeWebhookEvent,
        TenantBillingInfo,
        TrialIdentity,
        UpcomingInvoicePreviewEntry,
        WorkspaceBranding,
      ],
      store: storeWorkspaceRows,
    });
  });
});

function newSubject() {
  const id = randomUUID();
  return {
    userId: `subject-${id}`,
    email: `subject-${id}@example.test`,
    name: `Subject ${id}`,
    tenantId: randomUUID(),
  };
}

function deleteUser({ userId, email, tenantId }: UserDataSubject) {
  return ExecuteHooks(Hook.USER_DELETED, {
    userId,
    email,
    tenantIds: [tenantId],
    reason: "self",
  });
}

async function remainingRowsOf({ userId, tenantId }: UserDataSubject) {
  const migrations = await GetModel(PlanMigrationModel).getAll();
  return {
    memberships: (await GetModel(UserSegmentModel).getBy("userId", userId))
      .length,
    migrationInitiators: migrations.filter(
      (migration) => migration.initiatedBy === userId,
    ).length,
    subscriptionCreator: (
      await GetModel(TenantSubscriptionModel, tenantId).findOne()
    )?.createdBy,
  };
}

describe("user erasure", () => {
  it("runs every step when one fails and leaves the other users' rows", async () => {
    const subject = newSubject();
    const bystander = newSubject();
    await storeUserRows(subject);
    await storeUserRows(bystander);
    vi.spyOn(PlanMigrationModel.prototype, "getAll").mockRejectedValueOnce(
      new Error("plan migrations unreadable"),
    );

    await expect(deleteUser(subject)).rejects.toThrow(
      "plan migrations unreadable",
    );

    expect(await remainingRowsOf(subject)).toEqual({
      memberships: 0,
      migrationInitiators: 1,
      subscriptionCreator: ERASED_MEMBER_ID,
    });
    expect(await remainingRowsOf(bystander)).toEqual({
      memberships: 1,
      migrationInitiators: 1,
      subscriptionCreator: bystander.userId,
    });
  });

  it("erases the credit note issuer locally when Stripe refuses the update", async () => {
    const subject = newSubject();
    await storeUserRows(subject);
    vi.spyOn(stripe.write.creditNotes, "update").mockRejectedValue(
      new Error("Stripe unavailable"),
    );

    await expect(deleteUser(subject)).rejects.toThrow(
      "Stripe credit note erasure failed",
    );

    const creditNotes = await GetModel(
      CreditNoteModel,
      subject.tenantId,
    ).getAll();
    expect(
      creditNotes.map((note) => note.metadata[CREDIT_NOTE_METADATA.issuedBy]),
    ).toEqual([ERASED_MEMBER_ID]);
  });

  it("converges when it runs again for the same user", async () => {
    const subject = newSubject();
    await storeUserRows(subject);
    await deleteUser(subject);

    await expect(deleteUser(subject)).resolves.toBeUndefined();

    expect(await remainingRowsOf(subject)).toEqual({
      memberships: 0,
      migrationInitiators: 0,
      subscriptionCreator: ERASED_MEMBER_ID,
    });
  });
});
