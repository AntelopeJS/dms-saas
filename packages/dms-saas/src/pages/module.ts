import { RegisterModule } from "@antelopejs/interface-dms/page";
import { SAAS_MODULE_DEFINITION } from "@antelopejs/interface-dms-saas/page-definitions";

export const saasModule = RegisterModule(SAAS_MODULE_DEFINITION.registration);
