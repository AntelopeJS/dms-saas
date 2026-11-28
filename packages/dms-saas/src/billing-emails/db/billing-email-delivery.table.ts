import {
  CreationTime,
  Field,
  Index,
  RegisterTable,
  Relation,
  Table,
} from "@antelopejs/interface-database-decorators";
import { CORE_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";
import { Tenant } from "@antelopejs/interface-dms/db/tables/tenants.table";

export const billingEmailDeliveriesTableName = "saas_billing_email_deliveries";

/** `sending` from the claim until the mail module answers, then `sent`. */
export type BillingEmailDeliveryStatus = "sending" | "sent";

/** Who a billing e-mail went to: an owner's account or the billing contact. */
export type BillingEmailRecipientKind = "owner" | "billing_contact";

/**
 * One billing e-mail to one address about one event. The id is a digest of
 * the workspace, the event and the address, so a replay of the event finds the
 * row and sends nothing; the address itself is not stored.
 */
@RegisterTable(billingEmailDeliveriesTableName, CORE_SCHEMA_NAME)
export class BillingEmailDelivery extends Table {
  @Field("string")
  declare _id: string;

  @Index()
  @Field("string")
  @Relation({ to: () => Tenant })
  declare tenantId: string;

  @Index()
  @Field("string")
  declare eventId: string;

  @Field("string")
  declare subject: string;

  @Field("string")
  declare recipientKind: BillingEmailRecipientKind;

  /** The owner's account; null for the billing contact. */
  @Field("string")
  declare userId: string | null;

  @Field("string")
  declare status: BillingEmailDeliveryStatus;

  @CreationTime()
  @Field("date")
  declare createdAt: Date;

  @Field("date")
  declare sentAt: Date | null;
}
