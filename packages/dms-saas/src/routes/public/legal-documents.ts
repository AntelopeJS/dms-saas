import { Controller, Get } from "@antelopejs/interface-api";
import { Model } from "@antelopejs/interface-database-decorators";
import { LegalDocumentsModel } from "../../db";
import {
  type PublishedLegalDocuments,
  readLegalDocuments,
} from "../../operator-billing";

/**
 * The published legal documents, readable by anyone: the three texts and,
 * under `versions`, each one's version and publication date. Platform admins
 * save them from the Billing rules & legal page.
 */
export class LegalDocumentsController extends Controller(
  "/api/saas/legal-documents",
) {
  @Model(LegalDocumentsModel)
  declare legalDocumentsModel: LegalDocumentsModel;

  @Get("/")
  get(): Promise<PublishedLegalDocuments> {
    return readLegalDocuments(this.legalDocumentsModel);
  }
}
