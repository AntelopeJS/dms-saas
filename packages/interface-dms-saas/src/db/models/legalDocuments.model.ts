import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import {
  LegalDocuments,
  legalDocumentsTableName,
} from "../tables/legalDocuments.table";

export class LegalDocumentsModel extends BasicDataModel(
  LegalDocuments,
  legalDocumentsTableName,
) {}
