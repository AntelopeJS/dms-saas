import { Controller, Get } from "@antelopejs/interface-api";
import { RateLimit } from "@antelopejs/interface-api-util";
import { AuthRawUser } from "@antelopejs/interface-dms/auth";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { assertAdmissionOpen } from "../../config";
import {
  assertStripeConfigured,
  type CardSetupIntent,
  createCardSetupIntent,
  withStripeAvailability,
} from "../../stripe";

/**
 * SetupIntents one user may open per window. Each one is a Stripe object; the
 * creation form asks for one when it opens and one after each refused creation.
 */
const SETUP_INTENTS_PER_WINDOW = 20;
const SETUP_INTENT_WINDOW_MS = 60_000;

/**
 * The card form of a workspace creation. The caller is a property of its own
 * controller: the API module verifies it before the handler's guards, so the
 * limit counts a verified user, and a refused token spends no one's calls.
 */
export class SaasWorkspaceSetupIntentController extends Controller(
  "/api/saas/workspaces",
) {
  @AuthRawUser()
  declare caller: User;

  @Get("/setup-intent")
  @RateLimit(SETUP_INTENTS_PER_WINDOW, SETUP_INTENT_WINDOW_MS, {
    key: (context) => context.principal?.id,
  })
  async setupIntent(): Promise<CardSetupIntent> {
    assertAdmissionOpen(this.caller.owner);
    assertStripeConfigured();
    return withStripeAvailability(createCardSetupIntent);
  }
}
