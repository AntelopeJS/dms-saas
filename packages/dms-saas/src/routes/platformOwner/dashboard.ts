import {
  Context,
  Controller,
  Get,
  Parameter,
  type RequestContext,
} from "@antelopejs/interface-api";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { AuthOwnerOnly } from "@antelopejs/interface-dms/auth";
import type { User } from "@antelopejs/interface-dms/auth/db";
import type {
  ActivityFeedItem,
  KeyValueListItem,
  NavCardItem,
  StatGroupItem,
  TopListItem,
} from "@antelopejs/interface-dms/base";
import { getReportingCurrency } from "../../config";
import {
  InvoiceModel,
  PlanMigrationModel,
  type TenantBillingState,
} from "../../db";
import { buildActivityFeed, parseActivityKind } from "../../metrics/activity";
import {
  loadCancelledRows,
  loadDirectoryRows,
  nameWorkspaces,
  summariseDirectory,
} from "../../metrics/directory-summary";
import {
  attentionCards,
  dashboardHeadline,
  type MigrationAttention,
  type OpenInvoicesAttention,
  plansByMrrItems,
  workspacesByStatusItems,
} from "../../metrics/headline-items";
import { reportingTotal } from "../../metrics/normalised-mrr";
import {
  type ChartCardPayload,
  churnKpi,
  type KpiCardPayload,
  paidInvoicesChart,
  readPeriodQuery,
  SETTLED_DOCUMENT_FIELDS,
  type SettledDocument,
} from "../../metrics/revenue";
import { workspaceDetailPath } from "../../pages/platform/paths";
import { migrationTotals } from "../../plans/migration-detail";
import { MS_PER_DAY } from "../../utils/time";
import { loadActivitySources } from "../../metrics/activity-sources";
import type { ItemsPayload } from "./block-payloads";
import type { QueryParameterValue } from "../../utils/query-parameter";

const OPEN_STATUS = "open";
/**
 * Paid invoices are filtered on their issue date, which an invoice paid late
 * precedes: the window reaches back far enough to catch it.
 */
const LATE_PAYMENT_LOOKBACK_DAYS = 90;
const ACTIVITY_LIMIT = 8;

/** The migrations the migrations list shows as needing an operator. */
async function loadAttentionMigrations(): Promise<MigrationAttention> {
  const migrations =
    await GetModel(PlanMigrationModel).findByStage("needs_attention");
  const [first] = migrations;
  const totals = first ? migrationTotals(first) : null;
  return {
    count: migrations.length,
    firstFromPlan: first?.fromPlanName ?? "—",
    firstToPlan: first?.toPlanName ?? "—",
    firstFailed: totals?.notMoved ?? 0,
    firstTotal: totals?.captured ?? 0,
  };
}

/**
 * The open invoices of the platform: how many, and what they await in total,
 * the amounts due less what was paid on them.
 */
export async function loadOpenInvoices(
  currency: string,
): Promise<OpenInvoicesAttention> {
  const byCurrency = await GetModel(InvoiceModel, CROSS_INSTANCE)
    .table.getAll(OPEN_STATUS, "status")
    .group("currency", (invoices, invoiceCurrency) => ({
      currency: invoiceCurrency,
      count: invoices.count(),
      due: invoices.sum("amount"),
      paid: invoices.sum("amountPaid"),
      isOwing: invoices.map((invoice) => invoice.key("amount").ne(0)).max(),
    }))
    .run();
  const totals = new Map<string, number>();
  for (const group of byCurrency) {
    if (!group.isOwing || !group.currency) continue;
    const code = group.currency.toUpperCase();
    totals.set(code, (totals.get(code) ?? 0) + group.due - group.paid);
  }
  return {
    count: byCurrency.reduce((count, group) => count + group.count, 0),
    awaiting: reportingTotal(totals, currency),
  };
}

async function loadSettledDocuments(since: Date): Promise<SettledDocument[]> {
  const cutoff = new Date(
    since.getTime() - LATE_PAYMENT_LOOKBACK_DAYS * MS_PER_DAY,
  );
  return GetModel(InvoiceModel, CROSS_INSTANCE)
    .table.getAll(["paid", "issued"], "status")
    .filter((row) => row.key("issuedAt").ge(cutoff))
    .pluck(...SETTLED_DOCUMENT_FIELDS)
    .run();
}

function earliestStart(...ranges: Array<{ from: Date } | null>): Date {
  return ranges
    .filter((range): range is { from: Date } => range !== null)
    .reduce(
      (first, range) => (range.from < first ? range.from : first),
      new Date(),
    );
}

/** Platform-wide figures of the back-office dashboard. */
export class SaasDashboardController extends Controller("/api/saas/dashboard") {
  private async summary(): Promise<{
    rows: TenantBillingState[];
    currency: string;
  }> {
    return {
      rows: await loadDirectoryRows(),
      currency: getReportingCurrency(),
    };
  }

  @Get("/headline")
  async headline(
    @AuthOwnerOnly() _user: User,
  ): Promise<ItemsPayload<StatGroupItem>> {
    const { rows, currency } = await this.summary();
    const summary = summariseDirectory(rows, new Date(), currency);
    return { items: dashboardHeadline(summary) };
  }

  @Get("/attention")
  async attention(
    @AuthOwnerOnly() _user: User,
  ): Promise<ItemsPayload<NavCardItem>> {
    const { rows, currency } = await this.summary();
    const summary = summariseDirectory(rows, new Date(), currency);
    const [complimentaryEnding, migrations, openInvoices] = await Promise.all([
      nameWorkspaces(summary.complimentaryEnding),
      loadAttentionMigrations(),
      loadOpenInvoices(currency),
    ]);
    return {
      items: attentionCards({
        summary,
        complimentaryEnding,
        migrations,
        openInvoices,
      }),
    };
  }

  @Get("/churn")
  async churn(
    @AuthOwnerOnly() _user: User,
    @Context() ctx: RequestContext,
  ): Promise<KpiCardPayload> {
    const [{ rows, currency }, cancelled] = await Promise.all([
      this.summary(),
      loadCancelledRows(),
    ]);
    const mrr = summariseDirectory(rows, new Date(), currency).mrr;
    return churnKpi(cancelled, readPeriodQuery(ctx.url.searchParams), mrr);
  }

  @Get("/paid-invoices")
  async paidInvoices(
    @AuthOwnerOnly() _user: User,
    @Context() ctx: RequestContext,
  ): Promise<ChartCardPayload> {
    const { range, comparison, comparisonMode } = readPeriodQuery(
      ctx.url.searchParams,
    );
    const documents = await loadSettledDocuments(
      earliestStart(range, comparison),
    );
    return paidInvoicesChart(
      documents,
      range,
      comparison,
      getReportingCurrency(),
      comparisonMode,
    );
  }

  @Get("/workspaces-by-status")
  async workspacesByStatus(
    @AuthOwnerOnly() _user: User,
  ): Promise<ItemsPayload<KeyValueListItem>> {
    const { rows, currency } = await this.summary();
    return {
      items: workspacesByStatusItems(
        summariseDirectory(rows, new Date(), currency),
      ),
    };
  }

  @Get("/plans-by-mrr")
  async plansByMrr(
    @AuthOwnerOnly() _user: User,
  ): Promise<ItemsPayload<TopListItem>> {
    const { rows, currency } = await this.summary();
    return { items: plansByMrrItems(rows, currency) };
  }

  @Get("/activity")
  async activity(
    @AuthOwnerOnly() _user: User,
    @Parameter("kind", "query") kind: QueryParameterValue,
  ): Promise<ItemsPayload<ActivityFeedItem>> {
    const feedKind = parseActivityKind(kind);
    const sources = await loadActivitySources(null, ACTIVITY_LIMIT, feedKind);
    return {
      items: buildActivityFeed(sources, {
        kind: feedKind,
        limit: ACTIVITY_LIMIT,
        linkOf: workspaceDetailPath,
        now: new Date(),
      }),
    };
  }
}
