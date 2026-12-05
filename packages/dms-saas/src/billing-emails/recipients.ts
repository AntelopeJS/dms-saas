import { GetModel } from "@antelopejs/interface-database-decorators";
import { TenantMemberModel } from "@antelopejs/interface-dms/db";
import { UserModel } from "@antelopejs/interface-dms/auth/db";
import type { BillingEmailLocale } from "@antelopejs/interface-dms-saas/billing-emails";
import { TenantBillingInfoModel } from "@antelopejs/interface-dms-saas/db";
import type { BillingEmailRecipientKind } from "./db";
import { billingEmailLocale } from "./subject-lines";

/** An address a billing e-mail goes to, in the language it is written in. */
export interface BillingEmailRecipient {
  address: string;
  kind: BillingEmailRecipientKind;
  userId: string | null;
  locale: BillingEmailLocale;
}

/** Addresses compare without case or surrounding spaces. */
export function normalizedAddress(address: string): string {
  return address.trim().toLowerCase();
}

async function ownerRecipients(
  tenantId: string,
): Promise<BillingEmailRecipient[]> {
  const owners = await GetModel(TenantMemberModel, tenantId).listOwners();
  const userModel = GetModel(UserModel);
  const recipients: BillingEmailRecipient[] = [];
  for (const owner of owners) {
    const user = await userModel.get(owner.userId);
    if (!user?.email?.trim()) continue;
    recipients.push({
      address: user.email.trim(),
      kind: "owner",
      userId: user._id,
      locale: billingEmailLocale(user.language),
    });
  }
  return recipients;
}

/**
 * The owners of the workspace, then its billing contact unless an owner has
 * the same address. The billing contact has no account, so it reads the
 * first owner's language, the one Stripe already writes to it in.
 */
export async function resolveBillingEmailRecipients(
  tenantId: string,
): Promise<BillingEmailRecipient[]> {
  const owners = await ownerRecipients(tenantId);
  const info = await GetModel(TenantBillingInfoModel, tenantId).findOne();
  const billingEmail = info?.billingEmail?.trim();
  if (!billingEmail) return owners;
  const taken = new Set(
    owners.map((owner) => normalizedAddress(owner.address)),
  );
  if (taken.has(normalizedAddress(billingEmail))) return owners;
  return [
    ...owners,
    {
      address: billingEmail,
      kind: "billing_contact",
      userId: null,
      locale: owners[0]?.locale ?? "en",
    },
  ];
}
