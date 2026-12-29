import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import {
  BillingSettings,
  billingSettingsTableName,
} from "../tables/billingSettings.table";

export class BillingSettingsModel extends BasicDataModel(
  BillingSettings,
  billingSettingsTableName,
) {}
