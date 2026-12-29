import type { Plan, TenantSubscription } from "../db";
import { isStripeConfigured } from "../stripe/client";
import { isComplimentarySubscription } from "@antelopejs/interface-dms-saas/billing";
import { isFreePlan } from "../workspaces/free-plan";
import { absent, type PreviewOutcome, unavailable } from "./outcomes";

/** A subscription Stripe can preview the next invoice of. */
export interface PreviewableSubscription {
  subscription: TenantSubscription;
  customerId: string;
  subscriptionId: string;
}

/** Local state lets Stripe be asked for the next invoice. */
interface PreviewableEligibility {
  isPreviewable: true;
  target: PreviewableSubscription;
}

/** Local state already answers: there is nothing Stripe could price. */
interface SettledEligibility {
  isPreviewable: false;
  outcome: PreviewOutcome;
}

/** What the local billing state says about the workspace's next invoice. */
export type PreviewEligibility = PreviewableEligibility | SettledEligibility;

function settled(outcome: PreviewOutcome): SettledEligibility {
  return { isPreviewable: false, outcome };
}

/**
 * Decide from local state alone whether Stripe has a next invoice to price,
 * so free, gifted and unconfigured workspaces never cost a Stripe call.
 * Evaluated in order: a gift is reported as such whatever plan it carries, and
 * a free plan before the Stripe objects a free workspace never has.
 */
export function resolvePreviewEligibility(
  subscription: TenantSubscription | undefined,
  plan: Plan | undefined,
): PreviewEligibility {
  if (!subscription) return settled(absent("subscription_not_configured"));
  if (isComplimentarySubscription(subscription))
    return settled(absent("complimentary"));
  if (!plan) return settled(absent("subscription_not_configured"));
  if (isFreePlan(plan)) return settled(absent("free_plan"));
  const { stripeCustomerId, stripeSubscriptionId } = subscription;
  if (!stripeCustomerId) return settled(absent("customer_not_configured"));
  if (!stripeSubscriptionId)
    return settled(absent("subscription_not_configured"));
  if (!isStripeConfigured())
    return settled(unavailable("stripe_not_configured"));
  return {
    isPreviewable: true,
    target: {
      subscription,
      customerId: stripeCustomerId,
      subscriptionId: stripeSubscriptionId,
    },
  };
}
