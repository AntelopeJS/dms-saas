import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import {
  GetModel,
  type Table,
} from "@antelopejs/interface-database-decorators";
import { TenantMemberModel } from "@antelopejs/interface-dms/db";
import {
  InvoiceModel,
  type TenantBillingInfo,
  TenantBillingInfoModel,
  type TenantSubscription,
  TenantSubscriptionModel,
} from "../db";
import { getRowInstance } from "./row-instance";

/** The per-workspace records a segment projection reads, keyed by workspace. */
export interface WorkspaceRecords {
  subscriptions: ReadonlyMap<string, TenantSubscription>;
  billingInfos: ReadonlyMap<string, TenantBillingInfo>;
  membersCounts: ReadonlyMap<string, number>;
  invoiceSummaries: ReadonlyMap<string, InvoiceSummary>;
}

/** What a projection reads of a workspace's invoices, credit notes left out. */
export interface InvoiceSummary {
  /** The `amount` of the paid invoices, summed whatever their currency. */
  paidAmount: number;
  lastIssuedAt: Date | null;
}

const PAID_STATUS = "paid";
const INVOICE_DOCUMENT_TYPE = "invoice";

/** The invoice summary of a workspace with no invoice. */
export const NO_INVOICE: InvoiceSummary = { paidAmount: 0, lastIssuedAt: null };

const INSTANCE_FIELD = "_instance";

async function loadInvoiceSummaries(
  instance: string | typeof CROSS_INSTANCE,
): Promise<Map<string, InvoiceSummary>> {
  const { table } = GetModel(InvoiceModel, instance);
  const [issuedRows, paidRows] = await Promise.all([
    table
      .getAll(INVOICE_DOCUMENT_TYPE, "documentType")
      .group(INSTANCE_FIELD, (invoices, tenantId) => ({
        tenantId: tenantId.cast<string>(),
        lastIssuedAt: invoices.max("issuedAt"),
      }))
      .run(),
    table
      .getAll(PAID_STATUS, "status")
      .filter((invoice) =>
        invoice.key("documentType").eq(INVOICE_DOCUMENT_TYPE),
      )
      .group(INSTANCE_FIELD, (invoices, tenantId) => ({
        tenantId: tenantId.cast<string>(),
        amount: invoices.sum("amount"),
      }))
      .run(),
  ]);
  const paidAmounts = new Map(
    paidRows.map(({ tenantId, amount }) => [tenantId, amount]),
  );
  return new Map(
    issuedRows.map(({ tenantId, lastIssuedAt }) => [
      tenantId,
      {
        paidAmount: paidAmounts.get(tenantId) ?? 0,
        lastIssuedAt: new Date(lastIssuedAt),
      },
    ]),
  );
}

/** The invoice summary of one workspace. */
export async function loadInvoiceSummary(
  tenantId: string,
): Promise<InvoiceSummary> {
  return (await loadInvoiceSummaries(tenantId)).get(tenantId) ?? NO_INVOICE;
}

type DatedRow = Table & { updatedAt?: Date | null };

function updateTime({ updatedAt }: DatedRow): number {
  return updatedAt ? new Date(updatedAt).getTime() : -Infinity;
}

function isNewer(row: DatedRow, other: DatedRow): boolean {
  const time = updateTime(row);
  const otherTime = updateTime(other);
  return time === otherTime ? row._id < other._id : time > otherTime;
}

/**
 * The row each workspace updated last, through `read`. A row with no
 * `updatedAt` is the oldest, and the lowest `_id` wins a tie.
 */
export function newestByWorkspace<Row extends DatedRow, T>(
  rows: Row[],
  read: (row: Row) => T | undefined,
): Map<string, T> {
  const newest = new Map<string, Row>();
  for (const row of rows) {
    const tenantId = getRowInstance(row);
    const current = newest.get(tenantId);
    if (!current || isNewer(row, current)) newest.set(tenantId, row);
  }
  return new Map(
    [...newest].flatMap(([tenantId, row]) => {
      const value = read(row);
      return value === undefined ? [] : [[tenantId, value]];
    }),
  );
}

/**
 * Every workspace's records in a fixed number of reads, however many
 * workspaces there are: the subscription and billing details last updated,
 * the member count and the invoice summary. A row with no `updatedAt` is the
 * oldest, and the lowest `_id` wins a tie.
 */
export async function loadWorkspaceRecords(): Promise<WorkspaceRecords> {
  const [subscriptionRows, billingInfoRows, memberCounts, invoiceSummaries] =
    await Promise.all([
      GetModel(TenantSubscriptionModel, CROSS_INSTANCE).table.run(),
      GetModel(TenantBillingInfoModel, CROSS_INSTANCE).table.run(),
      GetModel(TenantMemberModel, CROSS_INSTANCE)
        .table.group(INSTANCE_FIELD, (members, tenantId) => ({
          tenantId: tenantId.cast<string>(),
          count: members.count(),
        }))
        .run(),
      loadInvoiceSummaries(CROSS_INSTANCE),
    ]);
  const membersCounts = new Map(
    memberCounts.map(({ tenantId, count }) => [tenantId, count]),
  );
  return {
    subscriptions: newestByWorkspace(subscriptionRows, (row) =>
      TenantSubscriptionModel.fromDatabase(row),
    ),
    billingInfos: newestByWorkspace(billingInfoRows, (row) =>
      TenantBillingInfoModel.fromDatabase(row),
    ),
    membersCounts,
    invoiceSummaries,
  };
}
