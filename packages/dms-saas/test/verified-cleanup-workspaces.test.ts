import { randomUUID } from "node:crypto";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { TenantModel } from "@antelopejs/interface-dms/db";
import { fromPartial } from "@total-typescript/shoehorn";
import type Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setRuntimeConfig } from "../src/config";
import {
  PlanMigrationModel,
  PlanModel,
  PlatformNoteModel,
  TenantBillingInfoModel,
  TenantSubscriptionModel,
} from "../src/db";
import { fitsWithinSeatLimit } from "../src/plans/seat-capacity";
import { SaasPlatformNotesController } from "../src/routes/platformOwner/platform-notes";
import { SaasWorkspaceInvitationsController } from "../src/routes/platformOwner/workspace-invitations";
import { SaasWorkspaceOperatorActionsController } from "../src/routes/platformOwner/workspace-operator-actions";
import { SaasWorkspacesAdminController } from "../src/routes/platformOwner/workspaces-admin";
import { SaasRegisterApiController } from "../src/routes/public/register";
import { SaasTenantPlanController } from "../src/routes/tenant/tenant-plan";
import {
  toStripeAddress,
  toTenantBillingAddress,
} from "../src/stripe/customer-billing";
import { SegmentConditionsType } from "../src/utils/segment-conditions-type";
import {
  loadAllTenantProjections,
  loadWorkspaceProjection,
} from "../src/utils/segment-matching";
import { resolveBillingProfileForNewWorkspace } from "../src/workspaces/billing-profile";
import { ProvisioningAttemptModel } from "../src/workspaces/db/provisioning-attempt.model";
import { TrialIdentityModel } from "../src/workspaces/db/trial-identity.model";
import { loadWorkspaceOperatorView } from "../src/workspaces/operator-view";
import {
  beginProvisioningAttempt,
  reserveTrialIdentities,
} from "../src/workspaces/provisioning-state";
import { resolveCardDetails } from "../src/workspaces/provisioning";
import type { WorkspaceProvisioningHandles } from "../src/workspaces/provisioning-types";
import { defined } from "./helpers/defined";
import { useDmsAuth } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { implementNotificationCore } from "./helpers/notification-core";
import { insertPlan } from "./helpers/plans";
import { SUITE_STRIPE_KEYS, useSuiteStripe } from "./helpers/stripe";
import { createOwnedWorkspace } from "./helpers/workspaces";

useMongoDatabase();
const stripe = useSuiteStripe();
useDmsAuth();
implementNotificationCore();

const ADMIN_USER = fromPartial<User>({
  _id: "admin-verified-cleanup",
  email: "admin@example.test",
  name: "Admin",
  owner: true,
});

beforeEach(() => {
  setRuntimeConfig({ stripe: SUITE_STRIPE_KEYS });
});

describe("SegmentConditionsType and back-office workspace guards", () => {
  it("validates condition groups and serializes the builder component", () => {
    const withDefault = new SegmentConditionsType();
    const validation = withDefault.getValidation();
    expect(validation.parse("")).toEqual({ logical: "and", conditions: [] });
    expect(
      validation.parse(
        JSON.stringify({
          logical: "or",
          conditions: [{ field: "planId", operator: "eq", value: "p1" }],
        }),
      ),
    ).toEqual({
      logical: "or",
      conditions: [{ field: "planId", operator: "eq", value: "p1" }],
    });
    expect(JSON.stringify(withDefault.inputComponent())).toContain(
      "DmsSaasSegmentConditionsBuilder",
    );
  });

  it("answers 404 workspace.not_found across back-office controllers and operator view", async () => {
    const missing = `missing-${randomUUID()}`;

    await expect(
      new SaasWorkspaceInvitationsController().revoke(
        ADMIN_USER,
        missing,
        "inv-1",
      ),
    ).rejects.toMatchObject({
      status: 404,
      body: "saas.errors.workspace.not_found",
    });

    await expect(
      new SaasWorkspaceOperatorActionsController().unsuspend(
        ADMIN_USER,
        missing,
        { operationId: "op-1" },
      ),
    ).rejects.toMatchObject({
      status: 404,
      body: "saas.errors.workspace.not_found",
    });

    await expect(
      new SaasWorkspacesAdminController().joinAsMember(ADMIN_USER, missing),
    ).rejects.toMatchObject({
      status: 404,
      body: "saas.errors.workspace.not_found",
    });

    await expect(loadWorkspaceOperatorView(missing)).rejects.toMatchObject({
      status: 404,
      body: "saas.errors.workspace.not_found",
    });
  });
});

describe("billing address mapping, seat limits, notes, and operator options", () => {
  it("preserves nullable address fields through card details and workspace billing profile", async () => {
    vi.spyOn(stripe.write.paymentMethods, "retrieve").mockResolvedValueOnce(
      fromPartial<Stripe.Response<Stripe.PaymentMethod>>({
        card: { fingerprint: "fp_1" },
        billing_details: {
          address: {
            line1: "1 Rue",
            line2: null,
            postal_code: "75001",
            city: "Paris",
            state: null,
            country: "FR",
          },
        },
      }),
    );

    const card = await resolveCardDetails("pm_1");
    expect(toStripeAddress(card.billingAddress)).toEqual({
      line1: "1 Rue",
      line2: undefined,
      postal_code: "75001",
      city: "Paris",
      state: undefined,
      country: "FR",
    });
    expect(toTenantBillingAddress(card.billingAddress)).toEqual({
      line1: "1 Rue",
      line2: null,
      postalCode: "75001",
      city: "Paris",
      state: null,
      country: "FR",
    });

    const { tenantId, owner } = await createOwnedWorkspace();
    await GetModel(TenantBillingInfoModel, tenantId).insert({
      _id: tenantId,
      customerType: "business",
      companyName: "Acme",
      vatNumber: "FR123",
      address: {
        line1: "2 Rue",
        line2: null,
        postalCode: "69001",
        city: "Lyon",
        state: null,
        country: "FR",
      },
    });
    const profile = await resolveBillingProfileForNewWorkspace(
      owner._id,
      card,
      tenantId,
    );
    expect(toTenantBillingAddress(profile.address)).toEqual({
      line1: "2 Rue",
      line2: null,
      postalCode: "69001",
      city: "Lyon",
      state: null,
      country: "FR",
    });
  });
});

describe("seat limits, notes, and operator options", () => {
  it("checks seat limits, platform note deletion, and operator options from workspace view", async () => {
    expect(fitsWithinSeatLimit(-1, 100)).toBe(true);
    expect(fitsWithinSeatLimit(3, 2 + 1)).toBe(true);
    expect(fitsWithinSeatLimit(3, 3 + 1)).toBe(false);

    const notesController = new SaasPlatformNotesController();
    notesController.noteModel = GetModel(PlatformNoteModel);
    const [noteId] = await notesController.noteModel.insert({
      targetType: "workspace",
      targetId: "t-notes",
      authorId: "other-owner",
      content: "Internal note",
    });
    expect(await notesController.remove(ADMIN_USER, noteId)).toEqual({
      _id: noteId,
    });
    await expect(
      notesController.remove(ADMIN_USER, noteId),
    ).rejects.toMatchObject({
      status: 404,
      body: "saas.errors.platform_notes.not_found",
    });

    const { tenantId } = await createOwnedWorkspace();
    const starter = await insertPlan({
      _id: randomUUID(),
      name: "Starter",
      price: 10,
      currency: "eur",
      interval: "month",
      isActive: true,
      isDeleted: false,
      paymentProviderRefs: { stripePriceId: "price_starter" },
    });
    const growth = await insertPlan({
      _id: randomUUID(),
      name: "Growth",
      price: 30,
      currency: "eur",
      interval: "month",
      isActive: true,
      isDeleted: false,
      paymentProviderRefs: { stripePriceId: "price_growth" },
    });
    await GetModel(TenantSubscriptionModel, tenantId).insert({
      _id: tenantId,
      planId: starter._id,
      status: "active",
      stripeCustomerId: "cus_opt_1",
      stripeSubscriptionId: "sub_opt_1",
    });
    await GetModel(TenantBillingInfoModel, tenantId).insert({
      _id: tenantId,
      customerType: "business",
    });
    const mockCustomer = fromPartial<Stripe.Response<Stripe.Customer>>({
      id: "cus_opt_1",
      balance: -500,
      currency: "eur",
    });
    vi.spyOn(stripe.read.customers, "retrieve").mockResolvedValue(mockCustomer);
    vi.spyOn(stripe.write.customers, "retrieve").mockResolvedValue(
      mockCustomer,
    );
    vi.spyOn(stripe.read.subscriptions, "retrieve").mockRejectedValue(
      new Error("upcoming preview skipped"),
    );
    vi.spyOn(stripe.write.subscriptions, "retrieve").mockRejectedValue(
      new Error("upcoming preview skipped"),
    );

    const options =
      await new SaasWorkspaceOperatorActionsController().getOptions(
        ADMIN_USER,
        tenantId,
      );
    expect(options.currentPlanId).toBe(starter._id);
    expect(options.hasStripeCustomer).toBe(true);
    expect(options.hasStripeSubscription).toBe(true);
    expect(options.eligibleUpgradePlans.map((p) => p.id)).toContain(growth._id);
  });
});

describe("projections, trial identities, requested plans, and past-due downgrades", () => {
  it("keeps loadWorkspaceProjection and loadAllTenantProjections identical", async () => {
    const { tenantId } = await createOwnedWorkspace();
    const tenant = defined(await GetModel(TenantModel).get(tenantId));
    const now = new Date("2026-08-01T00:00:00Z");
    const single = await loadWorkspaceProjection(
      tenant,
      GetModel(PlanModel),
      now,
    );
    const all = await loadAllTenantProjections(GetModel(PlanModel), now);
    expect(all.find((p) => p._id === tenantId)).toEqual(single);
  });

  it("reserves trial identities and cleans up on conflict", async () => {
    const plan = await insertPlan({
      _id: randomUUID(),
      price: 0,
      name: "Free",
    });
    const handles1: WorkspaceProvisioningHandles = {};
    await beginProvisioningAttempt(
      fromPartial({ userId: "u-1", handles: handles1 }),
      plan,
    );
    const emailHash = `hash-${randomUUID()}`;
    const cardFp = `fp-${randomUUID()}`;
    expect(await reserveTrialIdentities(handles1, emailHash, cardFp)).toBe(
      true,
    );
    const attempt1 = await GetModel(ProvisioningAttemptModel).get(
      defined(handles1.tenantId),
    );
    expect(attempt1?.trialIdentityIds).toHaveLength(2);

    const handles2: WorkspaceProvisioningHandles = {};
    await beginProvisioningAttempt(
      fromPartial({ userId: "u-2", handles: handles2 }),
      plan,
    );
    const freshEmailHash = `hash-${randomUUID()}`;
    expect(await reserveTrialIdentities(handles2, freshEmailHash, cardFp)).toBe(
      false,
    );
    const attempt2 = await GetModel(ProvisioningAttemptModel).get(
      defined(handles2.tenantId),
    );
    expect(attempt2?.trialIdentityIds).toEqual([]);
    expect(
      await GetModel(TrialIdentityModel).get(`email:${freshEmailHash}`),
    ).toBeUndefined();
  });
});

describe("requested plans and past-due downgrades", () => {
  it("resolves active and replacement requested paid plans on GET /register/plan", async () => {
    await insertPlan({
      _id: randomUUID(),
      name: "Default Free",
      price: 0,
      isActive: true,
      isPublic: true,
      isDeleted: false,
    });
    const activePaid = await insertPlan({
      _id: randomUUID(),
      name: "Pro Paid",
      slug: `pro-${randomUUID().slice(0, 6)}`,
      price: 25,
      isActive: true,
      isPublic: true,
      isDeleted: false,
      paymentProviderRefs: { stripePriceId: "price_pro_reg" },
    });
    const retiredPaid = await insertPlan({
      _id: randomUUID(),
      name: "Legacy Paid",
      slug: `legacy-${randomUUID().slice(0, 6)}`,
      price: 20,
      isActive: false,
      isPublic: true,
      isDeleted: true,
      paymentProviderRefs: { stripePriceId: "price_legacy_reg" },
    });
    await GetModel(PlanMigrationModel).insert({
      _id: `mig-retire-${randomUUID()}`,
      fromPlanId: retiredPaid._id,
      toPlanId: activePaid._id,
      status: "completed",
      createdAt: new Date(),
    });
    const controller = new SaasRegisterApiController();
    controller.planModel = GetModel(PlanModel);

    const resActive = await controller.describeRegistrationPlan(
      activePaid.slug,
      "en",
    );
    expect(resActive.plan.price).toBe(0);
    expect(resActive.requestedPlan?._id).toBe(activePaid._id);

    const resRetired = await controller.describeRegistrationPlan(
      retiredPaid._id,
      "en",
    );
    expect(resRetired.requestedPlan?._id).toBe(activePaid._id);

    const resMissing = await controller.describeRegistrationPlan(
      "nonexistent-plan",
      "en",
    );
    expect(resMissing.requestedPlan).toBeNull();
  });

  it("refuses past_due downgrade through resolvePlanChangeKind", async () => {
    const { tenantId, owner, request } = await createOwnedWorkspace();
    const pro = await insertPlan({
      _id: randomUUID(),
      name: "Pro PD",
      price: 50,
      isActive: true,
      isPublic: true,
      paymentProviderRefs: { stripePriceId: "price_pro_pd" },
    });
    const starter = await insertPlan({
      _id: randomUUID(),
      name: "Starter PD",
      price: 10,
      isActive: true,
      isPublic: true,
      paymentProviderRefs: { stripePriceId: "price_starter_pd" },
    });
    await GetModel(TenantBillingInfoModel, tenantId).insert({
      _id: tenantId,
      customerType: "business",
    });
    await GetModel(TenantSubscriptionModel, tenantId).insert({
      _id: tenantId,
      planId: pro._id,
      status: "past_due",
      stripeCustomerId: "cus_pd",
      stripeSubscriptionId: "sub_pd",
    });
    vi.spyOn(stripe.write.customers, "update").mockResolvedValue(
      fromPartial<Stripe.Response<Stripe.Customer>>({ id: "cus_pd" }),
    );
    const planController = new SaasTenantPlanController();
    planController.tenantModel = GetModel(TenantModel);
    planController.planModel = GetModel(PlanModel);
    await expect(
      planController.changePlan(owner, { planId: starter._id }, request),
    ).rejects.toMatchObject({
      status: 409,
      body: "saas.errors.plan.unpaid_invoice_blocks_downgrade",
    });
  });
});
