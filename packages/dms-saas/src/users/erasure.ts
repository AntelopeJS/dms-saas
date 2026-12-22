import { randomUUID } from "node:crypto";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import {
  GetModel,
  type Table as RowTable,
} from "@antelopejs/interface-database-decorators";
import type { UserDeletedHookPayload } from "@antelopejs/interface-dms/hooks";
import { recomputeTenantBillingState } from "../billing-state";
import {
  CreditNoteModel,
  InvoiceModel,
  type PlanMigration,
  PlanMigrationModel,
  PlatformNoteModel,
  TenantSubscriptionModel,
  TrialConsumptionModel,
  UserSegmentModel,
} from "../db";
import { BillingEmailDeliveryModel } from "../billing-emails/db/billing-email-delivery.model";
import { OperatorActionModel } from "../operator-actions/db/operator-action.model";
import { CREDIT_NOTE_METADATA } from "../operator-billing/credit-note-request";
import { getStripeClient } from "../stripe/client";
import { getRowInstance } from "../utils/row-instance";
import { throwRejections } from "../utils/rejection-reasons";
import { LegalAcceptanceModel } from "../workspaces/db/legal-acceptance.model";
import { ProvisioningAttemptModel } from "../workspaces/db/provisioning-attempt.model";

/**
 * What a row keeps in place of a deleted user's id, the value the DMS audit
 * trails keep for an erased actor.
 */
export const ERASED_MEMBER_ID = "erased-member";

const MIGRATION_ERASURE_ATTEMPTS = 3;

const ERASED_ISSUER = {
  [CREDIT_NOTE_METADATA.issuedBy]: ERASED_MEMBER_ID,
  [CREDIT_NOTE_METADATA.issuedByName]: "",
};

function instancesOf(parsed: readonly (RowTable | undefined)[]): string[] {
  const instances = parsed.flatMap((row) => (row ? [getRowInstance(row)] : []));
  return [...new Set(instances)];
}

type ErasureStep = (user: UserDeletedHookPayload) => Promise<void>;

async function eraseUserSegments({ userId }: UserDeletedHookPayload) {
  await GetModel(UserSegmentModel)
    .table.getAll(userId, "userId")
    .delete()
    .run();
}

async function erasePlatformNotesAboutUser({ userId }: UserDeletedHookPayload) {
  await GetModel(PlatformNoteModel)
    .table.getAll(userId, "targetId")
    .filter((row) => row.key("targetType").eq("user"))
    .delete()
    .run();
}

async function erasePlatformNoteAuthorship({ userId }: UserDeletedHookPayload) {
  await GetModel(PlatformNoteModel)
    .table.getAll(userId, "authorId")
    .update({ authorId: ERASED_MEMBER_ID })
    .run();
}

async function eraseTrialConsumptionUser({ userId }: UserDeletedHookPayload) {
  await GetModel(TrialConsumptionModel)
    .table.getAll(userId, "userId")
    .update({ userId: ERASED_MEMBER_ID })
    .run();
}

async function eraseProvisioningAttemptUser({
  userId,
}: UserDeletedHookPayload) {
  await GetModel(ProvisioningAttemptModel)
    .table.filter((row) => row.key("userId").eq(userId))
    .update({ userId: ERASED_MEMBER_ID })
    .run();
}

async function eraseLegalAcceptanceUser({ userId }: UserDeletedHookPayload) {
  await GetModel(LegalAcceptanceModel)
    .table.filter((row) => row.key("userId").eq(userId))
    .update({ userId: ERASED_MEMBER_ID })
    .run();
}

async function eraseOperatorActionActor({ userId }: UserDeletedHookPayload) {
  await GetModel(OperatorActionModel)
    .table.getAll(userId, "actorId")
    .update({ actorId: ERASED_MEMBER_ID, actorEmail: "" })
    .run();
}

async function eraseOperatorActionSubjectEmail({
  email,
}: UserDeletedHookPayload) {
  await GetModel(OperatorActionModel)
    .table.filter((row) =>
      row.key("details").key("email", "").downcase().eq(email.toLowerCase()),
    )
    .update((row) => ({ details: row.key("details").merge({ email: "" }) }))
    .run();
}

async function eraseBillingEmailRecipient({ userId }: UserDeletedHookPayload) {
  await GetModel(BillingEmailDeliveryModel)
    .table.filter((row) => row.key("userId").eq(userId))
    .delete()
    .run();
}

function namesUser(migration: PlanMigration, userId: string): boolean {
  return (
    migration.initiatedBy === userId ||
    migration.reconciledBy === userId ||
    migration.tenantOutcomes.some((outcome) => outcome.resolvedBy === userId)
  );
}

async function erasePlanMigration(
  migrationId: string,
  userId: string,
): Promise<void> {
  const model = GetModel(PlanMigrationModel);
  for (let attempt = 0; attempt < MIGRATION_ERASURE_ATTEMPTS; attempt++) {
    const migration = await model.get(migrationId);
    if (!migration || !namesUser(migration, userId)) return;
    const patch: Partial<PlanMigration> = {
      tenantOutcomes: migration.tenantOutcomes.map((tenantOutcome) =>
        tenantOutcome.resolvedBy === userId
          ? { ...tenantOutcome, resolvedBy: ERASED_MEMBER_ID }
          : tenantOutcome,
      ),
    };
    if (migration.initiatedBy === userId) patch.initiatedBy = ERASED_MEMBER_ID;
    if (migration.reconciledBy === userId) {
      patch.reconciledBy = ERASED_MEMBER_ID;
    }
    const outcome = await model.table
      .atomicMutation(migrationId, {
        type: "update",
        revisionField: "revision",
        expectedRevision: migration.revision,
        nextRevision: randomUUID(),
        patch,
      })
      .run();
    if (outcome === "applied") return;
    if (outcome === "unknown") {
      throw new Error(
        `Plan migration ${migrationId} erasure acknowledgement unknown`,
      );
    }
  }
  throw new Error(
    `Plan migration ${migrationId} kept changing during its user erasure`,
  );
}

async function erasePlanMigrationUser({ userId }: UserDeletedHookPayload) {
  const migrations = await GetModel(PlanMigrationModel).getAll();
  const results = await Promise.allSettled(
    migrations
      .filter((migration) => namesUser(migration, userId))
      .map((migration) => erasePlanMigration(migration._id, userId)),
  );
  throwRejections(results, "Plan migration erasure failed");
}

async function eraseSubscriptionUser({ userId }: UserDeletedHookPayload) {
  const rows = await GetModel(TenantSubscriptionModel, CROSS_INSTANCE)
    .table.filter((row) =>
      row
        .key("createdBy")
        .eq(userId)
        .or(row.key("deletionRequestedBy").eq(userId)),
    )
    .run();
  const tenantIds = instancesOf(
    rows.map((row) => TenantSubscriptionModel.fromDatabase(row)),
  );
  await Promise.all(
    tenantIds.map(async (tenantId) => {
      const { table } = GetModel(TenantSubscriptionModel, tenantId);
      await table
        .filter((row) => row.key("createdBy").eq(userId))
        .update({ createdBy: ERASED_MEMBER_ID })
        .run();
      await table
        .filter((row) => row.key("deletionRequestedBy").eq(userId))
        .update({ deletionRequestedBy: ERASED_MEMBER_ID })
        .run();
    }),
  );
}

async function eraseStripeCreditNoteIssuer(
  stripeCreditNoteIds: ReadonlySet<string>,
): Promise<void> {
  const results: PromiseSettledResult<unknown>[] = [];
  for (const stripeCreditNoteId of stripeCreditNoteIds) {
    results.push(
      ...(await Promise.allSettled([
        getStripeClient().creditNotes.update(stripeCreditNoteId, {
          metadata: ERASED_ISSUER,
        }),
      ])),
    );
  }
  throwRejections(results, "Stripe credit note erasure failed");
}

function eraseCreditNoteRows(tenantId: string, userId: string) {
  return GetModel(CreditNoteModel, tenantId)
    .table.filter((row) =>
      row.key("metadata").key(CREDIT_NOTE_METADATA.issuedBy, "").eq(userId),
    )
    .update((row) => ({ metadata: row.key("metadata").merge(ERASED_ISSUER) }))
    .run();
}

function eraseCreditNoteDocumentRows(tenantId: string, userId: string) {
  return GetModel(InvoiceModel, tenantId)
    .table.filter((row) =>
      row.key("metadata").key(CREDIT_NOTE_METADATA.issuedBy, "").eq(userId),
    )
    .update((row) => ({ metadata: row.key("metadata").merge(ERASED_ISSUER) }))
    .run();
}

async function eraseCreditNoteIssuer({ userId }: UserDeletedHookPayload) {
  const [creditNoteRows, documentRows] = await Promise.all([
    GetModel(CreditNoteModel, CROSS_INSTANCE)
      .table.filter((row) =>
        row.key("metadata").key(CREDIT_NOTE_METADATA.issuedBy, "").eq(userId),
      )
      .run(),
    GetModel(InvoiceModel, CROSS_INSTANCE)
      .table.filter((row) =>
        row.key("metadata").key(CREDIT_NOTE_METADATA.issuedBy, "").eq(userId),
      )
      .run(),
  ]);
  const creditNotes = creditNoteRows.map((row) =>
    CreditNoteModel.fromDatabase(row),
  );
  const documents = documentRows.map((row) => InvoiceModel.fromDatabase(row));
  const stripeCreditNoteIds = new Set(
    [...creditNotes, ...documents].flatMap((row) =>
      row?.stripeCreditNoteId ? [row.stripeCreditNoteId] : [],
    ),
  );
  const results = await Promise.allSettled([
    eraseStripeCreditNoteIssuer(stripeCreditNoteIds),
    ...instancesOf(creditNotes).map((tenantId) =>
      eraseCreditNoteRows(tenantId, userId),
    ),
    ...instancesOf(documents).map((tenantId) =>
      eraseCreditNoteDocumentRows(tenantId, userId),
    ),
  ]);
  throwRejections(results, "Credit note issuer erasure failed");
}

async function eraseWorkspaceDirectoryOwner({
  userId,
  tenantIds,
}: UserDeletedHookPayload) {
  const results = await Promise.allSettled(
    tenantIds.map((tenantId) =>
      recomputeTenantBillingState(tenantId, { userIds: [userId] }),
    ),
  );
  throwRejections(results, "Workspace directory refresh failed");
}

const ERASURE_STEPS: readonly ErasureStep[] = [
  eraseUserSegments,
  erasePlatformNotesAboutUser,
  erasePlatformNoteAuthorship,
  eraseTrialConsumptionUser,
  eraseProvisioningAttemptUser,
  eraseLegalAcceptanceUser,
  eraseOperatorActionActor,
  eraseOperatorActionSubjectEmail,
  eraseBillingEmailRecipient,
  erasePlanMigrationUser,
  eraseSubscriptionUser,
  eraseCreditNoteIssuer,
  eraseWorkspaceDirectoryOwner,
];

/**
 * Erases what the module keeps about a deleted user: their segment
 * memberships, the notes about them and the e-mail claims addressed to them
 * are deleted, and the rows that record them as an actor keep
 * {@link ERASED_MEMBER_ID} in their place. The credit notes they issued keep it
 * in their Stripe metadata too, which the mirror copies back on the next credit
 * note event. Every step is idempotent and runs even when another one fails;
 * the failures are thrown together once all ran.
 *
 * @param user The deleted user, as `Hook.USER_DELETED` hands them over
 */
export async function eraseDeletedUser(
  user: UserDeletedHookPayload,
): Promise<void> {
  const results = await Promise.allSettled(
    ERASURE_STEPS.map((step) => step(user)),
  );
  throwRejections(results, "User data erasure failed");
}
