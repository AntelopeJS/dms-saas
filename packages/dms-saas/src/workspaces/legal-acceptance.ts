import { assert } from "@antelopejs/interface-api-util";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { LegalDocumentsModel } from "../db";
import { readLegalDocuments } from "../operator-billing";
import { LegalAcceptanceModel } from "./db/legal-acceptance.model";
import type { LegalAcceptanceSource } from "./db/legal-acceptance.table";

const HTTP_BAD_REQUEST = 400;

/**
 * Holds a creation to the legal checkbox.
 *
 * @param accepted `hasAcceptedLegal` of the body
 * @throws 400 `saas.errors.workspace.legal_acceptance_required` unless `true`
 */
export function assertLegalAccepted(accepted: boolean | undefined): void {
  assert(
    accepted === true,
    HTTP_BAD_REQUEST,
    "saas.errors.workspace.legal_acceptance_required",
  );
}

/**
 * Records that the owner accepted the terms and conditions and the privacy
 * policy: the versions published at that moment, and the server's time.
 *
 * @param tenantId The workspace the acceptance opens
 * @param userId The owner who ticked the checkbox
 * @param source The screen it was ticked on
 */
export async function recordLegalAcceptance(
  tenantId: string,
  userId: string,
  source: LegalAcceptanceSource,
): Promise<void> {
  const {
    versions: { termsAndConditions, privacyPolicy },
  } = await readLegalDocuments(GetModel(LegalDocumentsModel));
  await GetModel(LegalAcceptanceModel)
    .table.insert(
      {
        _id: tenantId,
        userId,
        source,
        documents: { termsAndConditions, privacyPolicy },
        acceptedAt: new Date(),
      },
      { conflict: "update" },
    )
    .run();
}
