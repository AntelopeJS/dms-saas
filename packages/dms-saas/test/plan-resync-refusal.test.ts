import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { fromPartial } from "@total-typescript/shoehorn";
import Stripe from "stripe";
import { expect, it, vi } from "vitest";
import {
  BillingSettingsModel,
  LegalDocumentsModel,
  PlanModel,
} from "../src/db";
import { SaasBillingSettingsController } from "../src/routes/platformOwner/billing-settings";
import { captureLogs } from "./helpers/logging";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { useSuiteStripe } from "./helpers/stripe";

useMongoDatabase();
captureLogs();
const stripe = useSuiteStripe();

it("does not answer a re-sync Stripe refused as a success", async () => {
  await insertPlan({ _id: "pro", price: 29 });
  vi.spyOn(stripe.write.products, "create").mockRejectedValue(
    new Stripe.errors.StripeAuthenticationError({
      message: "Invalid API Key provided",
      type: "authentication_error",
    }),
  );
  const controller = new SaasBillingSettingsController();
  controller.billingSettingsModel = GetModel(BillingSettingsModel);
  controller.legalDocumentsModel = GetModel(LegalDocumentsModel);
  controller.planModel = GetModel(PlanModel);

  await expect(
    controller.resyncPlans(fromPartial<User>({})),
  ).rejects.toMatchObject({
    status: 503,
    body: "saas.errors.stripe.unavailable",
  });
});
