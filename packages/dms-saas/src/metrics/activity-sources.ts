import { CROSS_INSTANCE, ValueProxy } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { TenantModel } from "@antelopejs/interface-dms/db";
import { type Invoice, InvoiceModel } from "../db";
import { OperatorActionModel } from "../operator-actions/db/operator-action.model";
import type { OperatorAction } from "../operator-actions/db/operator-action.table";
import { getRowInstance } from "../utils/row-instance";
import {
  type ActivityFeedScope,
  type ActivityKind,
  type ActivitySources,
  type ActivityWorkspace,
  activityFeedScope,
} from "./activity";

const SUCCEEDED_STATUS = "succeeded";
const INVOICE_DOCUMENT_TYPE = "invoice";
/** The date a feed entry is ordered on, computed in the query. */
const FEED_AT = "feedAt";

/** The names of the workspaces a feed mentions. */
export async function workspaceNames(
  tenantIds: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(tenantIds)];
  if (unique.length === 0) return new Map();
  const tenants = await GetModel(TenantModel).getMany(unique);
  return new Map(tenants.map((tenant) => [tenant._id, tenant.name]));
}

function toInvoices(rows: Invoice[]): Invoice[] {
  return rows
    .map((row) => InvoiceModel.fromDatabase(row))
    .filter((row): row is Invoice => row !== undefined);
}

/**
 * The newest `limit` billing documents of the platform the feed shows, and
 * maybe older ones the feed's own sort then cuts. A document is dated by its
 * payment, or else by its issue: each date is read through its index, and an
 * unpaid document older than the last payment kept is left out.
 */
async function platformDocuments(
  scope: ActivityFeedScope,
  limit: number,
): Promise<Invoice[]> {
  if (scope.documentStatuses.length === 0) return [];
  const shown = () =>
    GetModel(InvoiceModel, CROSS_INSTANCE).table.filter((row) =>
      ValueProxy.constant(scope.documentStatuses).includes(row.key("status")),
    );
  const newest = await shown().orderBy("paidAt", "desc").slice(0, limit).run();
  const paid = newest.filter((row) => row.paidAt);
  const oldestPayment = paid.at(limit - 1)?.paidAt;
  const unpaid = await (
    oldestPayment
      ? shown().filter((row) => row.key("issuedAt").ge(oldestPayment))
      : shown()
  )
    .filter((row) => row.key("paidAt").default(null).eq(null))
    .orderBy("issuedAt", "desc")
    .slice(0, limit)
    .run();
  return toInvoices([...paid, ...unpaid]);
}

/**
 * A workspace's invoices the feed shows, in stored order, from the date of
 * the newest `limit` of them on: the feed's own sort then cuts them as it cut
 * every invoice, ties included.
 */
async function workspaceDocuments(
  tenantId: string,
  scope: ActivityFeedScope,
  limit: number,
): Promise<Invoice[]> {
  if (scope.documentStatuses.length === 0) return [];
  const shown = () =>
    GetModel(InvoiceModel, tenantId).table.filter((row) =>
      row
        .key("documentType")
        .eq(INVOICE_DOCUMENT_TYPE)
        .and(
          ValueProxy.constant(scope.documentStatuses).includes(
            row.key("status"),
          ),
        ),
    );
  const boundary = await shown()
    .map((row) => ({
      [FEED_AT]: row.key("paidAt").default(row.key("issuedAt")),
    }))
    .orderBy(FEED_AT, "desc")
    .nth(limit - 1)
    .default(null)
    .run();
  const rows = await (
    boundary
      ? shown().filter((row) =>
          row.key("paidAt").default(row.key("issuedAt")).ge(boundary[FEED_AT]),
        )
      : shown()
  ).run();
  return toInvoices(rows);
}

/**
 * The operator actions the feed shows, a workspace's or the platform's, in
 * stored order, from the date of the newest `limit` of them on: the feed's own
 * sort then cuts them as it cut every action, ties included.
 */
async function feedActions(
  tenantId: string | null,
  scope: ActivityFeedScope,
  limit: number,
): Promise<OperatorAction[]> {
  if (scope.actions.length === 0) return [];
  const shown = () => {
    const { table } = GetModel(OperatorActionModel);
    const actions = tenantId ? table.getAll(tenantId, "tenantId") : table;
    return actions.filter((row) =>
      row
        .key("status")
        .eq(SUCCEEDED_STATUS)
        .and(ValueProxy.constant(scope.actions).includes(row.key("action"))),
    );
  };
  const boundary = await shown()
    .map((row) => ({
      [FEED_AT]: row.key("effectiveAt").default(row.key("createdAt")),
    }))
    .orderBy(FEED_AT, "desc")
    .nth(limit - 1)
    .default(null)
    .run();
  return (
    boundary
      ? shown().filter((row) =>
          row
            .key("effectiveAt")
            .default(row.key("createdAt"))
            .ge(boundary[FEED_AT]),
        )
      : shown()
  ).run();
}

async function platformSources(
  limit: number,
  kind: ActivityKind,
): Promise<ActivitySources> {
  const scope = activityFeedScope(kind);
  const [documents, actions, workspaces] = await Promise.all([
    platformDocuments(scope, limit),
    feedActions(null, scope, limit),
    GetModel(TenantModel)
      .table.orderBy("createdAt", "desc")
      .slice(0, limit)
      .pluck("_id", "name", "createdAt")
      .run(),
  ]);
  const names = await workspaceNames([
    ...documents.map((document) => getRowInstance(document)),
    ...actions.map((action) => action.tenantId),
  ]);
  return { documents, actions, workspaces, names };
}

async function workspaceSources(
  tenantId: string,
  limit: number,
  kind: ActivityKind,
): Promise<ActivitySources> {
  const scope = activityFeedScope(kind);
  const [documents, actions, tenant] = await Promise.all([
    workspaceDocuments(tenantId, scope, limit),
    feedActions(tenantId, scope, limit),
    GetModel(TenantModel).get(tenantId),
  ]);
  const workspaces: ActivityWorkspace[] = tenant
    ? [{ _id: tenant._id, name: tenant.name, createdAt: tenant.createdAt }]
    : [];
  const names = new Map(tenant ? [[tenant._id, tenant.name]] : []);
  return { documents, actions, workspaces, names };
}

/**
 * What a feed is built from: one workspace's records, or the platform's.
 *
 * @param kind The feed the records are read for
 */
export async function loadActivitySources(
  tenantId: string | null,
  limit: number,
  kind: ActivityKind = "all",
): Promise<ActivitySources> {
  return tenantId
    ? workspaceSources(tenantId, limit, kind)
    : platformSources(limit, kind);
}
