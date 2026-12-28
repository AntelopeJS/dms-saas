import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import Stripe from "stripe";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  PlanModel,
  TenantBillingInfoModel,
  TenantSubscriptionModel,
  TrialConsumptionModel,
} from "../src/db";
import { SaasTenantBillingController } from "../src/routes/tenant/tenant-billing";
import { startPaidCheckout } from "../src/routes/tenant/tenant-plan-checkout";
import { dispatchStripeWebhookEvent } from "../src/stripe/webhook-dispatch";
import { hashEmail } from "../src/utils";
import { useDmsAuth } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { useSuiteStripe } from "./helpers/stripe";
import {
  allowCheckoutRedirects,
  createOwnedWorkspace,
  type OwnedWorkspace,
} from "./helpers/workspaces";

useMongoDatabase();
useDmsAuth();
const stripe = useSuiteStripe();

const VAT_NUMBER = "FR40303265045";
const BILLING_EMAIL = "billing@acme.test";
const TRIAL_DAYS = 7;

/** The customer Stripe holds, made of what the module sent for it. */
let customer: Stripe.Customer;
let customerTaxIds: { value: string }[];
let session: Stripe.Checkout.Session;

function holdCustomer(
  sent: Stripe.CustomerCreateParams | Stripe.RequestOptions | undefined,
) {
  const params: Stripe.CustomerCreateParams = fromAny(sent ?? {});
  customer = fromAny({ ...params, id: `cus_${randomUUID()}` });
  customerTaxIds = (params.tax_id_data ?? []).map(({ value }) => ({ value }));
  return fromPartial<Stripe.Response<Stripe.Customer>>(customer);
}

function stubStripe() {
  vi.spyOn(stripe.write.customers, "update").mockResolvedValue(fromPartial({}));
  vi.spyOn(stripe.read.customers, "listTaxIds").mockImplementation(() =>
    fromPartial(Promise.resolve({ data: customerTaxIds })),
  );
  vi.spyOn(stripe.write.checkout.sessions, "create").mockImplementation(
    async (params) => {
      session = fromPartial({
        id: `cs_${randomUUID()}`,
        url: "https://checkout.example.test/session",
        mode: "subscription",
        subscription: "sub_first",
        metadata: Object.fromEntries(
          Object.entries(params?.metadata ?? {}).map(([key, value]) => [
            key,
            String(value),
          ]),
        ),
        customer_details: { email: customer.email },
      });
      return fromPartial(session);
    },
  );
  return {
    createCustomer: vi
      .spyOn(stripe.write.customers, "create")
      .mockImplementation(async (params) => holdCustomer(params)),
  };
}

let api: ReturnType<typeof stubStripe>;

beforeAll(allowCheckoutRedirects);
beforeEach(() => {
  api = stubStripe();
});

/** A business on the free plan that saved its billing identity. */
async function businessWorkspace(): Promise<OwnedWorkspace> {
  const workspace = await createOwnedWorkspace();
  await GetModel(TenantSubscriptionModel, workspace.tenantId).insert({
    _id: workspace.tenantId,
    planId: "free",
    status: "active",
    isComplimentary: false,
    paidUsagePeriods: [],
    createdBy: workspace.owner._id,
  });
  await new SaasTenantBillingController().updateBillingInfo(
    workspace.request,
    workspace.owner,
    {
      customerType: "business",
      companyName: "Acme SAS",
      vatNumber: VAT_NUMBER,
      billingEmail: BILLING_EMAIL,
      address: {
        country: "FR",
        line1: "1 rue de la Paix",
        postalCode: "75002",
        city: "Paris",
      },
    },
  );
  return workspace;
}

async function checkout({ tenantId, owner }: OwnedWorkspace, trialDays = 0) {
  const model = GetModel(TenantSubscriptionModel, tenantId);
  return startPaidCheckout({
    tenantId,
    tenantSubscriptionModel: model,
    subscription: await model.findOne(),
    user: owner,
    newPlan: PlanModel.fromPlainData({
      _id: "team",
      billingMode: "flat",
      trialDays,
      paymentProviderRefs: { stripePriceId: "price_team" },
    }),
    body: {
      planId: "team",
      successUrl: "https://example.test/success",
      cancelUrl: "https://example.test/cancel",
    },
  });
}

async function completeCheckout(status: Stripe.Subscription.Status) {
  vi.spyOn(stripe.write.subscriptions, "retrieve").mockResolvedValue(
    fromPartial({
      id: "sub_first",
      customer: customer.id,
      status,
      items: { data: [{ current_period_end: 1_900_000_000 }] },
    }),
  );
  await dispatchStripeWebhookEvent(
    fromPartial<Stripe.CheckoutSessionCompletedEvent>({
      id: `evt_${randomUUID()}`,
      type: "checkout.session.completed",
      data: { object: session },
    }),
  );
}

function customerUpdated() {
  return dispatchStripeWebhookEvent(
    fromPartial<Stripe.CustomerUpdatedEvent>({
      id: `evt_${randomUUID()}`,
      type: "customer.updated",
      data: { object: customer },
    }),
  );
}

it("keeps the billing identity the workspace saved through its first Checkout", async () => {
  const workspace = await businessWorkspace();

  await checkout(workspace);
  await completeCheckout("active");
  await customerUpdated();

  expect(
    await GetModel(TenantBillingInfoModel, workspace.tenantId).findOne(),
  ).toMatchObject({
    billingEmail: BILLING_EMAIL,
    companyName: "Acme SAS",
    vatNumber: VAT_NUMBER,
    address: { line1: "1 rue de la Paix", city: "Paris" },
  });
});

it("opens Checkout without a VAT number Stripe finds malformed", async () => {
  const workspace = await businessWorkspace();
  api.createCustomer.mockRejectedValueOnce(
    new Stripe.errors.StripeInvalidRequestError({
      message: "Invalid value for eu_vat.",
      code: "tax_id_invalid",
      type: "invalid_request_error",
      statusCode: 400,
    }),
  );

  await expect(checkout(workspace)).resolves.toMatchObject({
    checkoutUrl: "https://checkout.example.test/session",
  });
  expect(customer).toMatchObject({ email: BILLING_EMAIL, name: "Acme SAS" });
  expect(customerTaxIds).toEqual([]);
});

it("records the trial used by the owner, not by the billing e-mail", async () => {
  const workspace = await businessWorkspace();
  const consumptions = GetModel(TrialConsumptionModel);

  await checkout(workspace, TRIAL_DAYS);
  await completeCheckout("trialing");

  const ownerHash = hashEmail(workspace.owner.email);
  expect(await consumptions.existsForIdentity(ownerHash, null)).toBe(true);
  expect(
    await consumptions.existsForIdentity(hashEmail(BILLING_EMAIL), null),
  ).toBe(false);
});
