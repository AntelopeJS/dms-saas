import {
  Field,
  RegisterTable,
  Table,
} from "@antelopejs/interface-database-decorators";
import { CORE_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";
import type { LegalDocumentVersions } from "../../db";

export const legalAcceptancesTableName = "saas_legal_acceptances";

/** The screen the owner accepted the legal documents on. */
export type LegalAcceptanceSource = "registration" | "workspace_creation";

/** The documents the legal checkbox names, at the versions published then. */
type AcceptedLegalDocuments = Pick<
  LegalDocumentVersions,
  "termsAndConditions" | "privacyPolicy"
>;

/**
 * The acceptance of the terms and conditions and the privacy policy that
 * opened a workspace, one row per workspace. A workspace an operator opens for
 * a customer has none. The row outlives the workspace, with no time limit: it
 * is the proof that its owner accepted.
 */
@RegisterTable(legalAcceptancesTableName, CORE_SCHEMA_NAME)
export class LegalAcceptance extends Table {
  /** The workspace's tenant id. */
  @Field("string")
  declare _id: string;

  /** Who ticked the checkbox, `erased-member` once their account is deleted. */
  @Field("string")
  declare userId: string;

  @Field("string")
  declare source: LegalAcceptanceSource;

  @Field("any")
  declare documents: AcceptedLegalDocuments;

  @Field("date")
  declare acceptedAt: Date;
}
