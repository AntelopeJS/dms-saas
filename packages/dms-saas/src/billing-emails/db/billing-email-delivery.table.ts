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

/**
 * `sending` while an attempt holds the claim, `sent` once the mail module
 * accepted it, `failed` until the retry cron takes it again, `abandoned` once
 * its attempts are spent or its recipient is gone.
 */
export type BillingEmailDeliveryStatus =
  | "sending"
  | "sent"
  | "failed"
  | "abandoned";

/** Who a billing e-mail went to: an owner's account or the billing contact. */
export type BillingEmailRecipientKind = "owner" | "billing_contact";

/**
 * One billing e-mail to one address about one event. The id is a digest of
 * the workspace, the event and the address, so a replay of the event finds the
 * row and sends nothing; the address itself is not stored. The row keeps the
 * notification, so a failed send is retried without the event.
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

  /** The notification's title: a `$` translation key or a text. */
  @Field("string")
  declare title: string;

  @Field("string")
  declare description: string;

  @Field("any")
  declare params: Record<string, string | number>;

  /** The console path the e-mail links to; null for the billing page. */
  @Field("string")
  declare linkTo: string | null;

  @Index()
  @Field("string")
  declare status: BillingEmailDeliveryStatus;

  /** The attempts made so far, the one that holds the claim included. */
  @Field("number")
  declare attempts: number;

  @Field("string")
  declare revision: string;

  /** A `sending` claim past this time belongs to a dead attempt and is retried. */
  @Field("date")
  declare claimExpiresAt: Date | null;

  @CreationTime()
  @Field("date")
  declare createdAt: Date;

  @Field("date")
  declare sentAt: Date | null;
}
