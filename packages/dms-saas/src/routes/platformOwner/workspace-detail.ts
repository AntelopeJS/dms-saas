import { Controller, Get, Parameter } from "@antelopejs/interface-api";
import { ValueProxy } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { TenantMemberModel } from "@antelopejs/interface-dms/db";
import { AuthOwnerOnly } from "@antelopejs/interface-dms/auth";
import type { User } from "@antelopejs/interface-dms/auth/db";
import type {
  ActivityFeedItem,
  KeyValueListItem,
  StatGroupItem,
} from "@antelopejs/interface-dms/base";
import { fetchDefaultPaymentMethod } from "../../billing-state";
import { getReportingCurrency } from "../../config";
import { CreditNoteModel, InvoiceModel, PLAN_UNLIMITED } from "../../db";
import {
  buildActivityFeed,
  isFlatFeed,
  parseActivityKind,
} from "../../metrics/activity";
import { loadActivitySources } from "../../metrics/activity-sources";
import {
  loadDirectoryRows,
  nameWorkspaces,
  summariseDirectory,
} from "../../metrics/directory-summary";
import { workspacesHeadline } from "../../metrics/headline-items";
import { safeUpcomingInvoice } from "../../operator-actions/previews";
import { withStripeAvailability } from "../../stripe/availability";
import { isStripeConfigured } from "../../stripe/client";
import { retrieveStripeCustomerBalance } from "../../stripe/customer-balance";
import { stripeObjectUrl } from "../../stripe/dashboard-links";
import {
  billingInfoItems,
  type PaidInvoiceTotal,
  upcomingTimelineItems,
  workspaceFacts,
} from "../../workspaces/detail-items";
import { loadWorkspaceOperatorView } from "../../workspaces/operator-view";
import { fromMinorUnits } from "../../utils/money";
import type { ItemsPayload } from "./block-payloads";
import type { QueryParameterValue } from "../../utils/query-parameter";

/** The header of a workspace's detail page. */
interface WorkspaceOverview {
  _id: string;
  name: string;
  createdAt: Date;
  status: string;
  /** Holds a cancelled workspace closed too, until an operator reactivates it. */
  isSuspendedByOperator: boolean;
  planName: string | null;
  isComplimentary: boolean;
  freeUntil: Date | null;
  ownerName: string | null;
  ownerEmail: string | null;
  ownerStatus: string;
  membership: { role: "owner" | "member" | "support"; joinedAt: Date } | null;
  stripeCustomerId: string | null;
  stripeCustomerUrl: string | null;
  hasStripeSubscription: boolean;
  members: number;
  /** Platform admins who joined to support the workspace: they hold no seat. */
  platformSupport: number;
  pendingInvitations: number;
  seats: number;
  maxMembers: number | null;
}

const ACTIVITY_LIMIT = 30;
const OVERVIEW_ACTIVITY_LIMIT = 4;
const TIMELINE_HISTORY_LIMIT = 4;

const PAID_STATUS = "paid";
const INVOICE_DOCUMENT_TYPE = "invoice";

async function loadPaidInvoiceTotals(
  tenantId: string,
): Promise<PaidInvoiceTotal[]> {
  const groups = await GetModel(InvoiceModel, tenantId)
    .table.getAll(PAID_STATUS, "status")
    .filter((invoice) => invoice.key("documentType").eq(INVOICE_DOCUMENT_TYPE))
    .group("currency", (invoices, currency) => ({
      currency,
      count: invoices.count(),
      totalMinor: invoices
        .map((invoice) =>
          ValueProxy.constant([
            invoice.key("total").default(0),
            invoice.key("amount"),
          ])
            .cast<number[]>()
            .filter((minor) => minor.ne(0))
            .index(0),
        )
        .sum(),
      firstIssuedAt: invoices.min("issuedAt"),
    }))
    .run();
  return groups.map((group) => ({
    ...group,
    firstIssuedAt: new Date(group.firstIssuedAt),
  }));
}

/** The detail page of one workspace, and the workspace list's headline. */
export class SaasWorkspaceDetailController extends Controller(
  "/api/saas/workspaces",
) {
  @Get("/directory-headline")
  async directoryHeadline(
    @AuthOwnerOnly() _user: User,
  ): Promise<ItemsPayload<StatGroupItem>> {
    const summary = summariseDirectory(
      await loadDirectoryRows(),
      new Date(),
      getReportingCurrency(),
    );
    const endings = await nameWorkspaces(summary.complimentaryEnding);
    return {
      items: workspacesHeadline(summary, endings),
    };
  }

  @Get("/:tenantId/overview")
  async overview(
    @AuthOwnerOnly() user: User,
    @Parameter("tenantId", "param") tenantId: string,
  ): Promise<WorkspaceOverview> {
    const view = await loadWorkspaceOperatorView(tenantId);
    const membership = await GetModel(TenantMemberModel, tenantId).getByUser(
      user._id,
    );
    const customerId = view.subscription?.stripeCustomerId ?? null;
    const maxMembers = view.plan?.maxMembers ?? PLAN_UNLIMITED;
    return {
      _id: view.tenant._id,
      name: view.tenant.name,
      createdAt: view.tenant.createdAt,
      status: view.billingState,
      isSuspendedByOperator: !!view.subscription?.operatorSuspendedAt,
      planName: view.directory.planName,
      isComplimentary: view.directory.isComplimentary,
      freeUntil: view.subscription?.freeUntil ?? null,
      ownerName: view.directory.ownerName,
      ownerEmail: view.directory.ownerEmail,
      ownerStatus: view.directory.ownerStatus,
      membership: membership
        ? {
            role: membership.isTenantOwner
              ? "owner"
              : view.seats.platformSupport.some(
                    (member) => member.userId === user._id,
                  )
                ? "support"
                : "member",
            joinedAt: membership.joinedAt,
          }
        : null,
      stripeCustomerId: customerId,
      stripeCustomerUrl: customerId
        ? stripeObjectUrl("customers", customerId)
        : null,
      hasStripeSubscription: !!view.subscription?.stripeSubscriptionId,
      members: view.seats.members,
      platformSupport: view.seats.platformSupport.length,
      pendingInvitations: view.seats.pendingInvites,
      seats: view.seats.occupied,
      maxMembers: maxMembers === PLAN_UNLIMITED ? null : maxMembers,
    };
  }

  @Get("/:tenantId/facts")
  async facts(
    @AuthOwnerOnly() _user: User,
    @Parameter("tenantId", "param") tenantId: string,
  ): Promise<ItemsPayload<StatGroupItem>> {
    const view = await loadWorkspaceOperatorView(tenantId);
    const customerId = view.subscription?.stripeCustomerId;
    const [preview, card, paidInvoices] = await Promise.all([
      safeUpcomingInvoice(tenantId),
      customerId ? fetchDefaultPaymentMethod(customerId) : null,
      loadPaidInvoiceTotals(tenantId),
    ]);
    return {
      items: workspaceFacts({ view, preview, card, paidInvoices }),
    };
  }

  @Get("/:tenantId/billing-info")
  async billingInfo(
    @AuthOwnerOnly() _user: User,
    @Parameter("tenantId", "param") tenantId: string,
  ): Promise<ItemsPayload<KeyValueListItem>> {
    const view = await loadWorkspaceOperatorView(tenantId);
    return { items: billingInfoItems(view.billingInfo) };
  }

  /** The coming milestone, then the latest billing and lifecycle events. */
  @Get("/:tenantId/subscription-timeline")
  async subscriptionTimeline(
    @AuthOwnerOnly() _user: User,
    @Parameter("tenantId", "param") tenantId: string,
  ): Promise<ItemsPayload<ActivityFeedItem>> {
    const [view, preview, sources] = await Promise.all([
      loadWorkspaceOperatorView(tenantId),
      safeUpcomingInvoice(tenantId),
      loadActivitySources(tenantId, TIMELINE_HISTORY_LIMIT),
    ]);
    const history = buildActivityFeed(sources, {
      kind: "all",
      limit: TIMELINE_HISTORY_LIMIT,
      now: new Date(),
    });
    return {
      items: [...upcomingTimelineItems(view, preview), ...history],
    };
  }

  @Get("/:tenantId/activity")
  async activity(
    @AuthOwnerOnly() _user: User,
    @Parameter("tenantId", "param") tenantId: string,
    @Parameter("kind", "query") kind: QueryParameterValue,
    @Parameter("limit", "query") limit: QueryParameterValue,
    @Parameter("flat", "query") flat: QueryParameterValue,
  ): Promise<ItemsPayload<ActivityFeedItem>> {
    const cut = limit === "short" ? OVERVIEW_ACTIVITY_LIMIT : ACTIVITY_LIMIT;
    const feedKind = parseActivityKind(kind);
    const sources = await loadActivitySources(tenantId, cut, feedKind);
    return {
      items: buildActivityFeed(sources, {
        kind: feedKind,
        limit: cut,
        now: isFlatFeed(flat) ? new Date() : undefined,
      }),
    };
  }

  /**
   * The counts on the detail page's tabs, by tab slot. The invoice count leaves
   * the credit notes out: they are counted from their own table.
   */
  @Get("/:tenantId/tab-counts")
  async tabCounts(
    @AuthOwnerOnly() _user: User,
    @Parameter("tenantId", "param") tenantId: string,
  ): Promise<Record<string, string | number>> {
    const [view, invoices, creditNotes] = await Promise.all([
      loadWorkspaceOperatorView(tenantId),
      GetModel(InvoiceModel, tenantId)
        .table.getAll(INVOICE_DOCUMENT_TYPE, "documentType")
        .count()
        .run(),
      GetModel(CreditNoteModel, tenantId).table.count().run(),
    ]);
    const { members, pendingInvites } = view.seats;
    return {
      invoices,
      creditNotes,
      members: pendingInvites > 0 ? `${members} + ${pendingInvites}` : members,
    };
  }

  /** The credit on the Stripe customer balance, used on the next invoices. */
  @Get("/:tenantId/available-credit")
  async availableCredit(
    @AuthOwnerOnly() _user: User,
    @Parameter("tenantId", "param") tenantId: string,
  ): Promise<ItemsPayload<KeyValueListItem>> {
    const view = await loadWorkspaceOperatorView(tenantId);
    const customerId = view.subscription?.stripeCustomerId;
    if (!customerId || !isStripeConfigured()) return { items: [] };
    const balance = await withStripeAvailability(() =>
      retrieveStripeCustomerBalance(customerId),
    );
    if (balance.status !== "available") return { items: [] };
    const currency = (
      balance.currency ??
      view.directory.currency ??
      ""
    ).toUpperCase();
    return {
      items: [
        {
          id: "available_credit",
          label: "$saas.workspace_detail.credit.available",
          value: fromMinorUnits(
            Math.max(0, -balance.balanceMinorUnits),
            currency,
          ),
          type: "money",
          currency,
        },
      ],
    };
  }
}
