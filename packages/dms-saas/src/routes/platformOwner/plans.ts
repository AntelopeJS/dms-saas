import {
  Controller,
  Delete,
  Get,
  HTTPResult,
  JSONBody,
  Parameter,
  Post,
  Put,
} from "@antelopejs/interface-api";
import { assert } from "@antelopejs/interface-api-util";
import { Logging } from "@antelopejs/interface-core/logging";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { Model, toPlainData } from "@antelopejs/interface-database-decorators";
import { GetPermissions } from "@antelopejs/interface-dms/permissions";
import {
  GetRegisteredPageIds,
  workspaceSettingsCategory,
} from "@antelopejs/interface-dms/page";
import { AuthOwnerOnly } from "@antelopejs/interface-dms/auth";
import type { User } from "@antelopejs/interface-dms/auth/db";
import type { StatGroupItem } from "@antelopejs/interface-dms/base";
import type { Plan } from "../../db";
import {
  FeatureModel,
  PLAN_FALLBACK_LOCALE,
  PLAN_INTERVALS,
  PlanModel,
  TenantSubscriptionModel,
  PLAN_UNLIMITED,
} from "../../db";
import { localizeFeature, localizePlan } from "../../plans";
import {
  grantablePermissionIds,
  mapPlanPermissionTree,
  type PlanPermissionNode,
} from "../../plans/plan-permission-tree";
import {
  catalogueStatItems,
  summariseCatalogue,
} from "../../plans/catalogue-summary";
import { loadCatalogueUsage } from "../../plans/catalogue-usage";
import {
  DEFAULT_PLAN_BILLING_MODE,
  type PlanWrite,
  type PlanWriteBody,
  assertWritableBillingMode,
  freeSlug,
  invalidFeatureValues,
  isValidMemberCap,
  pickPlanWrite,
  perLocaleTexts,
  planTexts,
  slugify,
  toInheritance,
  toPlanRow,
} from "../../plans/plan-write";
import {
  type PlanStripeSyncState,
  archivePlanStripeProduct,
  planStripeSyncState,
  syncPlanStripeRefs,
} from "../../plans/stripe-sync";
import { stripeDashboardUrl } from "../../stripe/client";
import {
  CONTENT_LANGUAGE_HEADER,
  type RequestHeaderValue,
  requestLocale,
} from "../../utils/content-language";
import { isPlanAccess } from "../../plans/plan-access-type";
import { withDefaultPlanChange } from "../../workspaces/default-plan";

const HTTP_NOT_FOUND = 404;
const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;
const HTTP_INTERNAL_ERROR = 500;
const VALID_PLAN_INTERVALS = new Set<string>(PLAN_INTERVALS);
const STRIPE_SYNC_FIELDS = [
  "name",
  "description",
  "price",
  "currency",
  "interval",
  "billingMode",
] as const satisfies readonly (keyof Plan)[];
const PRICE_TERMS_FIELDS = [
  "price",
  "currency",
  "interval",
  "billingMode",
] as const satisfies readonly (keyof Plan)[];
const PRICE_CHANGED_NOTICE = "$saas.catalog.editor.notice.price_changed";
const STRIPE_NOT_SYNCED_NOTICE =
  "$saas.catalog.editor.notice.stripe_not_synced";
const LOG_PREFIX = "[dms-saas:plans]";
const INVALID_FEATURES_MESSAGE = "$saas.errors.plan.invalid_feature_value";
const INVALID_MEMBER_CAP_MESSAGE = "$saas.errors.plan.invalid_member_cap";
const INVALID_ACCESS_MESSAGE = "$saas.errors.plan.invalid_access";
const INHERITANCE_FIELD = "inheritance";
const MAX_MEMBERS_FIELD = "maxMembers";

function isPlanInterval(value: unknown): value is Plan["interval"] {
  return typeof value === "string" && VALID_PLAN_INTERVALS.has(value);
}

function assertPlanInterval(value: unknown): asserts value is Plan["interval"] {
  assert(
    isPlanInterval(value),
    HTTP_BAD_REQUEST,
    "saas.errors.plan.invalid_interval",
  );
}

function hasStripeSyncChanges(plan: PlanWrite): boolean {
  return STRIPE_SYNC_FIELDS.some((field) => plan[field] !== undefined);
}

function changesPriceTerms(current: Plan, write: PlanWrite): boolean {
  return PRICE_TERMS_FIELDS.some(
    (field) => write[field] !== undefined && write[field] !== current[field],
  );
}

/** A refusal the plan editor shows under the field it names. */
function fieldRefusal(field: string, message: string): HTTPResult {
  return new HTTPResult(HTTP_BAD_REQUEST, { message, field });
}

/** A write whose access the editor sent readable; refused under its field otherwise. */
function readableWrite(body: PlanWriteBody): PlanWriteBody {
  if (body.inheritance && !isPlanAccess(body.inheritance))
    throw fieldRefusal(INHERITANCE_FIELD, INVALID_ACCESS_MESSAGE);
  return body;
}

type PlanWithWorkspaceCount = Partial<Plan> & { workspaceCount: number };

/** The figures above the catalogue, as its `StatGroup` reads them. */
interface CatalogueStats {
  items: StatGroupItem[];
}

/** A plan the editor can build on, with its own and its resolved access. */
interface PlanInheritanceOption {
  _id: string;
  name: string;
  inheritsFromPlanId: string | null;
  permissions: string[];
  features: Plan["features"];
}

/** A feature of the catalogue, as the plan editor and the cards show it. */
interface PlanFeatureCatalogItem {
  _id: string;
  displayName: string;
  description: string;
  tooltip: string | null;
  valueType: string;
  unit: string | null;
  isDetailRow: boolean;
  order: number;
}

interface PlanEditCatalog {
  plans: PlanInheritanceOption[];
  features: PlanFeatureCatalogItem[];
  /** What the editor preselects for a new plan: every permission. */
  newPlanPermissions: string[];
}

/** A plan write the editor made, and what the operator should know of it. */
interface PlanWriteResult {
  _id: string;
  notice?: { title: string; description?: string; color?: string };
}

/** What the editor shows beside the form: usage and Stripe state. */
interface PlanEditorContext {
  workspaceCount: number;
  trialingCount: number;
  mrr: number;
  stripeProductId: string | null;
  stripeProductUrl: string | null;
  stripePriceId: string | null;
  syncedPrice: number | null;
  syncedCurrency: string | null;
  syncedInterval: string | null;
  syncState: PlanStripeSyncState;
  updatedAt: Date | null;
}

function toCatalogFeature(
  feature: ReturnType<typeof localizeFeature>,
): PlanFeatureCatalogItem {
  return {
    _id: feature._id,
    displayName: feature.displayName,
    description: feature.description ?? "",
    tooltip: feature.tooltip ?? null,
    valueType: feature.valueType,
    unit: feature.unit ?? null,
    isDetailRow: !!feature.isDetailRow,
    order: feature.order ?? 0,
  };
}

async function ensureInheritanceIsAcyclic(
  planModel: PlanModel,
  planId: string | null | undefined,
  parentPlanId: string | null | undefined,
): Promise<void> {
  if (!parentPlanId) return;
  const parent = await planModel.get(parentPlanId);
  assert(
    parent,
    HTTP_BAD_REQUEST,
    "saas.errors.plan.inheritance_parent_missing",
  );
  if (!planId) return;
  const chain = await planModel.resolveInheritanceChain(parent);
  const formsCycle = chain.some((link) => link._id === planId);
  assert(!formsCycle, HTTP_BAD_REQUEST, "saas.errors.plan.inheritance_cycle");
}

function priceChangeNotice(
  current: Plan,
  write: PlanWrite,
): PlanWriteResult["notice"] {
  if (!changesPriceTerms(current, write)) return undefined;
  if (!current.paymentProviderRefs?.stripePriceId) return undefined;
  return {
    title: PRICE_CHANGED_NOTICE,
    description: `${PRICE_CHANGED_NOTICE}_description`,
    color: "info",
  };
}

type PlanWriteNotice = NonNullable<PlanWriteResult["notice"]>;

/**
 * Syncs a plan just written with Stripe. The plan is stored either way: a
 * provider failure is logged and reported through the sync state, not
 * thrown, so the editor says what was saved and what was not. The next offer
 * of the plan, or the boot reconciliation, retries the sync.
 */
async function syncWrittenPlan(plan: Plan, store: PlanModel): Promise<Plan> {
  try {
    return await syncPlanStripeRefs(plan, store);
  } catch (error) {
    Logging.Error(`${LOG_PREFIX} plan '${plan._id}' Stripe sync failed`, error);
    return plan;
  }
}

/**
 * The warning a write of a plan Stripe should bill, but does not, deserves:
 * until it holds a Stripe price, no workspace can subscribe to it.
 *
 * @param syncState Where the written plan stands with Stripe
 */
export function stripeSyncNotice(
  syncState: PlanStripeSyncState,
): PlanWriteNotice | undefined {
  if (syncState === "synced" || syncState === "off_stripe") return undefined;
  return {
    title: STRIPE_NOT_SYNCED_NOTICE,
    description: `${STRIPE_NOT_SYNCED_NOTICE}_${syncState}`,
    color: "warning",
  };
}

function nextOrder(plans: Plan[]): number {
  return plans.reduce((highest, plan) => Math.max(highest, plan.order + 1), 0);
}

/** A plan's fields as a new plan starts from them, without its identity. */
function toDuplicateDraft(plan: Plan): PlanWriteBody {
  return {
    ...perLocaleTexts(planTexts(plan)),
    audience: plan.audience,
    price: plan.price,
    currency: plan.currency,
    interval: plan.interval,
    billingMode: plan.billingMode,
    trialDays: plan.trialDays,
    maxMembers: plan.maxMembers,
    isPublic: plan.isPublic,
    isActive: plan.isActive,
    borderColor: plan.borderColor,
    inheritance: toInheritance(plan),
  };
}

export class SaasPlansApiController extends Controller("/api/saas/plans") {
  @Model(PlanModel)
  declare planModel: PlanModel;

  @Model(FeatureModel)
  declare featureModel: FeatureModel;

  @Model(TenantSubscriptionModel, CROSS_INSTANCE)
  declare tenantSubscriptionModel: TenantSubscriptionModel;

  @Get("/")
  async list(
    @AuthOwnerOnly() _user: User,
    @Parameter(CONTENT_LANGUAGE_HEADER, "header") language: RequestHeaderValue,
  ): Promise<PlanWithWorkspaceCount[]> {
    const locale = requestLocale(language);
    const plans = await this.planModel.findNotDeleted();
    const counts = await Promise.all(
      plans.map((plan) => this.tenantSubscriptionModel.countByPlan(plan._id)),
    );
    return plans.map((plan, index) => ({
      ...toPlainData(localizePlan(plan, locale)),
      workspaceCount: counts[index],
    }));
  }

  /** The figures above the catalogue: plans on sale, workspaces, MRR, legacy. */
  @Get("/summary")
  async summary(@AuthOwnerOnly() _user: User): Promise<CatalogueStats> {
    const [plans, usage] = await Promise.all([
      this.planModel.findNotDeleted(),
      loadCatalogueUsage(),
    ]);
    return { items: catalogueStatItems(summariseCatalogue(plans, usage)) };
  }

  /** Plans to build on and features to set, for the plan editor and cards. */
  @Get("/catalog")
  async editCatalog(
    @AuthOwnerOnly() _user: User,
    @Parameter(CONTENT_LANGUAGE_HEADER, "header") language: RequestHeaderValue,
  ): Promise<PlanEditCatalog> {
    const locale = requestLocale(language);
    const [plans, features, permissions] = await Promise.all([
      this.planModel.findNotDeleted(),
      this.featureModel.getAll(),
      GetPermissions(),
    ]);
    const resolvedPlans = await Promise.all(
      plans.map(async (plan) => {
        const resolved = await this.planModel.resolveInheritance(plan);
        return {
          _id: plan._id,
          name: localizePlan(plan, locale).name,
          inheritsFromPlanId: plan.inheritsFromPlanId ?? null,
          permissions: resolved.permissions,
          features: resolved.features,
        };
      }),
    );
    return {
      plans: resolvedPlans,
      features: features
        .map((feature) => toCatalogFeature(localizeFeature(feature, locale)))
        .sort((left, right) => left.order - right.order),
      newPlanPermissions: grantablePermissionIds(permissions),
    };
  }

  /** Permission tree the plan editor's picker offers, grouped by page. */
  @Get("/permissions-tree")
  async permissionsTree(
    @AuthOwnerOnly() _user: User,
  ): Promise<PlanPermissionNode[]> {
    return mapPlanPermissionTree(
      await GetPermissions(),
      new Set([workspaceSettingsCategory.fullId, ...GetRegisteredPageIds()]),
    );
  }

  /** A plan's values for a new plan duplicating it (the new form loads it). */
  @Get("/:id/duplicate")
  async duplicate(
    @AuthOwnerOnly() _user: User,
    @Parameter("id") id: string,
  ): Promise<PlanWriteBody> {
    const plan = await this.planModel.get(id);
    assert(plan, HTTP_NOT_FOUND, "saas.errors.plan.not_found");
    return toDuplicateDraft(plan);
  }

  /** Usage and Stripe state shown beside the plan editor. */
  @Get("/:id/editor-context")
  async editorContext(
    @AuthOwnerOnly() _user: User,
    @Parameter("id") id: string,
  ): Promise<PlanEditorContext> {
    const plan = await this.planModel.get(id);
    assert(plan, HTTP_NOT_FOUND, "saas.errors.plan.not_found");
    const usage = (await loadCatalogueUsage()).byPlan.get(id);
    const refs = plan.paymentProviderRefs ?? {};
    const synced = refs.stripeSyncedTerms?.price;
    const syncState = await planStripeSyncState(plan);
    return {
      workspaceCount: usage?.workspaces ?? 0,
      trialingCount: usage?.trialing ?? 0,
      mrr: usage?.mrr ?? 0,
      stripeProductId: refs.stripeProductId ?? null,
      stripeProductUrl: refs.stripeProductId
        ? stripeDashboardUrl(`products/${refs.stripeProductId}`)
        : null,
      stripePriceId: refs.stripePriceId ?? null,
      syncedPrice: synced ? synced.unitAmount : null,
      syncedCurrency: synced ? synced.currency : null,
      syncedInterval: synced ? synced.interval : null,
      syncState,
      updatedAt: plan.updatedAt ?? null,
    };
  }

  /** The plan as the editor reads it, its texts unlocked in every locale. */
  @Get("/:id")
  async getOne(@AuthOwnerOnly() _user: User, @Parameter("id") id: string) {
    const plan = await this.planModel.get(id);
    assert(plan, HTTP_NOT_FOUND, "saas.errors.plan.not_found");
    planTexts(plan);
    return { ...toPlainData(plan), inheritance: toInheritance(plan) };
  }

  private async assertValidAccess(write: PlanWrite): Promise<void> {
    if (write.maxMembers !== undefined && !isValidMemberCap(write.maxMembers)) {
      throw fieldRefusal(MAX_MEMBERS_FIELD, INVALID_MEMBER_CAP_MESSAGE);
    }
    if (!write.features) return;
    const invalid = invalidFeatureValues(
      write.features,
      await this.featureModel.getAll(),
    );
    if (invalid.length > 0) {
      throw fieldRefusal(INHERITANCE_FIELD, INVALID_FEATURES_MESSAGE);
    }
  }

  /**
   * Each catalogue write (create, update, remove) may change the default plan,
   * which plan-less workspaces then receive: it runs inside
   * `withDefaultPlanChange`.
   */
  @Post("/")
  async create(
    @AuthOwnerOnly() _user: User,
    @JSONBody() body: PlanWriteBody,
  ): Promise<PlanWriteResult> {
    return withDefaultPlanChange(() => this.createPlan(body));
  }

  private async createPlan(body: PlanWriteBody): Promise<PlanWriteResult> {
    const sanitized = pickPlanWrite(readableWrite(body));
    assertPlanInterval(sanitized.interval);
    assertWritableBillingMode(sanitized.billingMode);
    await this.assertValidAccess(sanitized);
    const fallbackName = sanitized.name?.[PLAN_FALLBACK_LOCALE];
    if (!sanitized.slug && fallbackName) {
      sanitized.slug = slugify(fallbackName);
    }
    await ensureInheritanceIsAcyclic(
      this.planModel,
      null,
      sanitized.inheritsFromPlanId,
    );
    const catalogue = await this.planModel.findNotDeleted();
    if (sanitized.slug) sanitized.slug = freeSlug(sanitized.slug, catalogue);
    const inserted = await this.planModel.insert([
      toPlanRow({
        ...sanitized,
        billingMode: sanitized.billingMode ?? DEFAULT_PLAN_BILLING_MODE,
        isActive: sanitized.isActive ?? true,
        isDeleted: false,
        isPublic: sanitized.isPublic ?? true,
        maxMembers: sanitized.maxMembers ?? PLAN_UNLIMITED,
        order: sanitized.order ?? nextOrder(catalogue),
        paymentProviderRefs: {},
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    ]);
    const planId = inserted[0];
    const created = await this.planModel.get(planId);
    assert(created, HTTP_INTERNAL_ERROR, "saas.errors.plan.creation_failed");
    const synced = await syncWrittenPlan(created, this.planModel);
    return {
      _id: planId,
      notice: stripeSyncNotice(await planStripeSyncState(synced)),
    };
  }

  @Put("/:id")
  async update(
    @AuthOwnerOnly() _user: User,
    @Parameter("id") id: string,
    @JSONBody() body: PlanWriteBody,
  ): Promise<PlanWriteResult> {
    return withDefaultPlanChange(() => this.updatePlan(id, body));
  }

  /**
   * The stored texts are one object: a write keeps the ones it does not carry.
   */
  private async updatePlan(
    id: string,
    body: PlanWriteBody,
  ): Promise<PlanWriteResult> {
    const plan = await this.planModel.get(id);
    assert(plan, HTTP_NOT_FOUND, "saas.errors.plan.not_found");
    const sanitized = pickPlanWrite(readableWrite(body));
    assertWritableBillingMode(sanitized.billingMode);
    await this.assertValidAccess(sanitized);
    if (sanitized.inheritsFromPlanId !== undefined) {
      await ensureInheritanceIsAcyclic(
        this.planModel,
        id,
        sanitized.inheritsFromPlanId,
      );
    }
    if (hasStripeSyncChanges(sanitized)) {
      assertPlanInterval(sanitized.interval ?? plan.interval);
    }
    await this.planModel.update(
      id,
      toPlanRow({
        ...perLocaleTexts(planTexts(plan)),
        ...sanitized,
        updatedAt: new Date(),
      }),
    );
    const updated = await this.planModel.get(id);
    const synced = updated && (await syncWrittenPlan(updated, this.planModel));
    const syncNotice =
      synced && stripeSyncNotice(await planStripeSyncState(synced));
    return {
      _id: id,
      notice: syncNotice || priceChangeNotice(plan, sanitized),
    };
  }

  @Delete("/:id")
  async remove(@AuthOwnerOnly() _user: User, @Parameter("id") id: string) {
    return withDefaultPlanChange(() => this.removePlan(id));
  }

  /**
   * Refuses while workspaces are on the plan or a scheduled change onto it is
   * pending: only its retirement redirects such a change, and deleting the
   * plan would leave the Stripe schedule billing its archived price. Stripe is
   * archived first: a failure there leaves the plan as it was.
   */
  private async removePlan(id: string): Promise<PlanWriteResult> {
    const plan = await this.planModel.get(id);
    assert(plan, HTTP_NOT_FOUND, "saas.errors.plan.not_found");
    const [workspaceCount, scheduled] = await Promise.all([
      this.tenantSubscriptionModel.countByPlan(id),
      this.tenantSubscriptionModel.findByPendingPlan(id),
    ]);
    assert(
      workspaceCount === 0,
      HTTP_CONFLICT,
      "saas.errors.plan.has_workspaces",
    );
    assert(
      scheduled.every((subscription) => subscription.planId === id),
      HTTP_CONFLICT,
      "saas.errors.plan.has_scheduled_changes",
    );
    await archivePlanStripeProduct(plan);
    await this.planModel.update(id, {
      isDeleted: true,
      isActive: false,
      updatedAt: new Date(),
    });
    return { _id: id };
  }
}
