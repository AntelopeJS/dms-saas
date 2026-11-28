import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import {
  BillingEmailDelivery,
  billingEmailDeliveriesTableName,
} from "./billing-email-delivery.table";

/** The claim of a billing e-mail, written before the mail module is called. */
export type BillingEmailClaim = Omit<
  BillingEmailDelivery,
  "createdAt" | "sentAt" | "status"
>;

/** Billing e-mails claimed by key: the first writer sends, a replay finds the row. */
export class BillingEmailDeliveryModel extends BasicDataModel(
  BillingEmailDelivery,
  billingEmailDeliveriesTableName,
) {
  /**
   * Inserts the claim under its key.
   *
   * @returns Whether this call holds it; false when a row already exists
   */
  async tryClaim(claim: BillingEmailClaim): Promise<boolean> {
    try {
      await this.insert({ ...claim, status: "sending", sentAt: null });
      return true;
    } catch (error) {
      if (await this.get(claim._id)) return false;
      throw error;
    }
  }

  async markSent(id: string): Promise<void> {
    await this.update(id, { status: "sent", sentAt: new Date() });
  }

  /** Drops a claim whose send failed, so a replay of the event tries again. */
  async release(id: string): Promise<void> {
    await this.delete(id);
  }
}
