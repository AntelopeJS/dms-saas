import { BasicDataModel } from "@antelopejs/interface-database-decorators";
import { Feature, featuresTableName } from "../tables/features.table";

export class FeatureModel extends BasicDataModel(Feature, featuresTableName) {}
