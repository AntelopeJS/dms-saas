import { randomUUID } from "node:crypto";
import type { AtomicMutationOutcome } from "@antelopejs/interface-database";
import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import {
  BillingEmailDelivery,
  billingEmailDeliveriesTableName,
} from "./billing-email-delivery.table";

/** The claim of a billing e-mail, written before the mail module is called. */
export type BillingEmailClaim = Omit<
  BillingEmailDelivery,
  "createdAt" | "sentAt" | "status" | "attempts" | "revision" | "claimExpiresAt"
>;

/** Attempts of one e-mail, the first included, before it is abandoned. */
export const BILLING_EMAIL_MAX_ATTEMPTS = 5;

/**
 * Past this age an e-mail is given up instead of retried: while the option is
 * off or no instance runs the jobs, its news may have gone stale.
 */
export const BILLING_EMAIL_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Longer than rendering and a mail server are expected to take, so a live
 * attempt is never retaken, and short enough that the retry cron recovers the
 * attempt of a dead process within a couple of runs.
 */
const CLAIM_LEASE_MS = 10 * 60 * 1000;

const RETRYABLE_STATUSES = ["failed", "sending"];

function isRetryable(delivery: BillingEmailDelivery, now: number): boolean {
  if (delivery.status === "failed") return true;
  return (
    delivery.status === "sending" &&
    (!delivery.claimExpiresAt || delivery.claimExpiresAt.getTime() <= now)
  );
}

function leaseFrom(now: number): Date {
  return new Date(now + CLAIM_LEASE_MS);
}

/** Billing e-mails claimed by key: the first writer sends, a replay finds the row. */
export class BillingEmailDeliveryModel extends BasicDataModel(
  BillingEmailDelivery,
  billingEmailDeliveriesTableName,
) {
  /**
   * Inserts the claim under its key, as the first attempt.
   *
   * @returns The claimed row; null when a row already exists
   */
  async tryClaim(
    claim: BillingEmailClaim,
  ): Promise<BillingEmailDelivery | null> {
    const now = Date.now();
    const row: Omit<BillingEmailDelivery, "createdAt"> = {
      ...claim,
      status: "sending",
      attempts: 1,
      revision: randomUUID(),
      claimExpiresAt: leaseFrom(now),
      sentAt: null,
    };
    try {
      await this.insert(row);
    } catch (error) {
      if (await this.get(claim._id)) return null;
      throw error;
    }
    return BillingEmailDeliveryModel.fromDatabase(row) ?? null;
  }

  /** Failed e-mails, and claims whose attempt died; another retrier can still win one. */
  async findRetryable(): Promise<BillingEmailDelivery[]> {
    const rows = await this.table.getAll(RETRYABLE_STATUSES, "status").run();
    const now = Date.now();
    return rows
      .map((row) => BillingEmailDeliveryModel.fromDatabase(row))
      .filter(
        (row): row is BillingEmailDelivery => !!row && isRetryable(row, now),
      );
  }

  /**
   * Takes a retryable e-mail for one more attempt, or abandons it once its
   * attempts are spent or it is older than {@link BILLING_EMAIL_MAX_AGE_MS}.
   *
   * @returns The row as claimed; null when it was abandoned or another retrier won it
   */
  async claimRetry(
    delivery: BillingEmailDelivery,
  ): Promise<BillingEmailDelivery | null> {
    const now = Date.now();
    if (!isRetryable(delivery, now)) return null;
    if (
      delivery.attempts >= BILLING_EMAIL_MAX_ATTEMPTS ||
      delivery.createdAt.getTime() <= now - BILLING_EMAIL_MAX_AGE_MS
    ) {
      await this.abandon(delivery);
      return null;
    }
    const patch: Partial<BillingEmailDelivery> = {
      status: "sending",
      attempts: delivery.attempts + 1,
      claimExpiresAt: leaseFrom(now),
    };
    const revision = randomUUID();
    if ((await this.mutate(delivery, patch, revision)) !== "applied")
      return null;
    return Object.assign(delivery, patch, { revision });
  }

  /** Records the send, unless a newer attempt took the claim after its lease lapsed. */
  async markSent(delivery: BillingEmailDelivery): Promise<void> {
    await this.mutate(delivery, {
      status: "sent",
      sentAt: new Date(),
      claimExpiresAt: null,
    });
  }

  /** Leaves the e-mail to the retry cron, unless a newer attempt holds it or its attempts are spent. */
  async markFailed(delivery: BillingEmailDelivery): Promise<void> {
    await this.mutate(delivery, {
      status:
        delivery.attempts >= BILLING_EMAIL_MAX_ATTEMPTS
          ? "abandoned"
          : "failed",
      claimExpiresAt: null,
    });
  }

  /** Gives the e-mail up, unless a newer attempt holds it. */
  async abandon(delivery: BillingEmailDelivery): Promise<void> {
    await this.mutate(delivery, { status: "abandoned", claimExpiresAt: null });
  }

  private mutate(
    current: BillingEmailDelivery,
    patch: Partial<BillingEmailDelivery>,
    nextRevision: string = randomUUID(),
  ): Promise<AtomicMutationOutcome> {
    return this.table
      .atomicMutation(current._id, {
        type: "update",
        revisionField: "revision",
        expectedRevision: current.revision,
        nextRevision,
        patch,
      })
      .run();
  }
}
