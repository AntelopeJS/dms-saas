import { Controller, type RequestContext } from "@antelopejs/interface-api";
import {
  DataController,
  type DataControllerCallback,
  RegisterDataController,
} from "@antelopejs/interface-data-api";
import type { Parameters } from "@antelopejs/interface-data-api/components";
import {
  Access,
  AccessMode,
  Filter,
  FilterValuesOf,
  type FieldFilter,
  Joined,
  Listable,
  ModelReference,
  Sortable,
} from "@antelopejs/interface-data-api/metadata";
import { CROSS_INSTANCE, ValueProxy } from "@antelopejs/interface-database";
import { GetModel, Model } from "@antelopejs/interface-database-decorators";
import { Tenant, TenantMemberModel } from "@antelopejs/interface-dms/db";
import { AuthOwnerOnly } from "@antelopejs/interface-dms/auth";
import type { User } from "@antelopejs/interface-dms/auth/db";
import {
  Column,
  DefaultDisplays,
  Exported,
  Searchable,
  Select,
  TableViewRoutes,
} from "@antelopejs/interface-dms/base";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import { Invoice, InvoiceModel } from "../../db";
import {
  BillingDocumentType,
  BillingPeriodType,
  MoneyCentsType,
  statusPillDisplay,
  statusType,
} from "../../utils";
import { HiddenStringFilter } from "@antelopejs/interface-dms-saas/hidden-filter";

const VIEWER_ID_TOKEN = /\{\{\s*user\.id\s*\}\}/g;

type InvoiceRoute = DataControllerCallback<
  Parameters.ListParameters,
  unknown,
  [RequestContext, Parameters.ListParameters, User]
>;

/** The workspaces owned by every user the filter names. */
async function ownedWorkspaceIds(
  filter: FieldFilter,
  viewerId: string,
): Promise<string[]> {
  const owned = await Promise.all(
    FilterValuesOf(filter).map(async ([value]) => {
      const userId = String(value).replace(VIEWER_ID_TOKEN, () => viewerId);
      const memberships = await GetModel(
        TenantMemberModel,
        CROSS_INSTANCE,
      ).listByUserWithTenantIds(userId);
      return memberships
        .filter(({ member }) => member.isTenantOwner)
        .map(({ tenantId }) => tenantId);
    }),
  );
  return owned.reduce((shared, ids) => shared.filter((id) => ids.includes(id)));
}

/**
 * Serves a list-like route from the invoices of the workspaces the user in
 * `filter_userId` owns, read through the `_instance` index. Rows listed
 * without a sort come in stored order, which that index does not keep.
 */
function withOwnedInvoices(route: InvoiceRoute): InvoiceRoute {
  return {
    ...route,
    func: async function (
      this: { model: InvoiceModel },
      ctx: RequestContext,
      params: Parameters.ListParameters,
      user: User,
    ) {
      const { userId, ...filters } = params.filters ?? {};
      if (!userId) return route.func.call(this, ctx, params, user);
      const workspaceIds = await ownedWorkspaceIds(userId, user._id);
      const { table } = this.model;
      const isOrderFree = !!params.sortKey || route === TableViewRoutes.Count;
      const owned = isOrderFree
        ? table.getAll(workspaceIds, "_instance")
        : table.filter((invoice) =>
            ValueProxy.constant(workspaceIds).includes(
              invoice.cast<{ _instance: string }>().key("_instance"),
            ),
          );
      const model: unknown = Object.create(this.model, {
        table: { value: owned },
      });
      const controller: unknown = Object.create(this, {
        model: { value: model },
      });
      return route.func.call(controller, ctx, { ...params, filters }, user);
    },
  };
}

/**
 * The invoices and credit notes of the workspaces a user owns: what they are
 * billed, across workspaces. A workspace they only belong to is billed to its
 * own owner.
 */
@RegisterDataController()
@AuthOwnerOnly()
export class adminUserInvoicesDataAPI extends DataController(
  Invoice,
  {
    get: TableViewRoutes.Get,
    list: withOwnedInvoices(TableViewRoutes.List),
    select: {
      ...TableViewRoutes.Select,
      callback: withOwnedInvoices(TableViewRoutes.Select.callback),
    },
    count: withOwnedInvoices(TableViewRoutes.Count),
  },
  Controller("/api/saas/admin/tables/user-invoices"),
) {
  @ModelReference()
  @Model(InvoiceModel, CROSS_INSTANCE)
  declare model: InvoiceModel;

  /** Matches no invoice: {@link withOwnedInvoices} takes it off a request. */
  @Filter(() => false)
  declare userId: string;

  @Select()
  @Listable()
  @Exported()
  @Access(AccessMode.ReadOnly)
  declare _id: string;

  @Select()
  @Listable()
  @HiddenStringFilter()
  @Access(AccessMode.ReadOnly)
  declare _instance: string;

  @Select()
  @Listable()
  @Access(AccessMode.ReadOnly)
  declare currency: string;

  @Listable(["_instance"])
  @Searchable()
  @Exported()
  @Sortable({ noIndex: true })
  @Column({
    name: "$saas.users.billing.column.workspace",
    type: new DefaultDataTypes.StringType(),
    filterable: true,
    display: new DefaultDisplays.IdentityDisplay({ icon: "i-ph-buildings" }),
  })
  @Joined({ table: Tenant, localKey: "_instance", remoteField: "name" })
  @Access(AccessMode.ReadOnly)
  declare workspaceName: string;

  @Select()
  @Listable()
  @Searchable()
  @Sortable()
  @Exported()
  @Column({
    name: "$saas.users.billing.column.number",
    type: new DefaultDataTypes.StringType(),
    filterable: true,
    display: new DefaultDisplays.MonoDisplay(),
  })
  @Access(AccessMode.ReadOnly)
  declare number: string | null;

  @Select()
  @Listable()
  @Exported()
  @Column({
    name: "$saas.users.billing.column.type",
    type: new BillingDocumentType(),
  })
  @Access(AccessMode.ReadOnly)
  declare documentType: string;

  @Select()
  @Listable()
  @Sortable()
  @Exported()
  @Column({
    name: "$saas.users.billing.column.period",
    type: new BillingPeriodType(),
  })
  @Access(AccessMode.ReadOnly)
  declare periodStart: Date | null;

  @Select()
  @Listable()
  @Sortable()
  @Exported()
  @Column({
    name: "$saas.users.billing.column.status",
    type: statusType("invoice"),
    filterable: true,
    display: statusPillDisplay("invoice"),
  })
  @Access(AccessMode.ReadOnly)
  declare status: string;

  @Select()
  @Listable()
  @Sortable()
  @Exported()
  @Column({
    name: "$saas.users.billing.column.total",
    type: new MoneyCentsType(),
  })
  @Access(AccessMode.ReadOnly)
  declare total: number;

  @Select()
  @Listable()
  @Sortable()
  @Exported()
  @Column({
    name: "$saas.users.billing.column.issued_at",
    type: new DefaultDataTypes.DateType(),
    display: new DefaultDisplays.RelativeDateDisplay({ style: "day" }),
  })
  @Access(AccessMode.ReadOnly)
  declare issuedAt: Date;

  @Select()
  @Listable()
  @Access(AccessMode.ReadOnly)
  declare hostedInvoiceUrl: string | null;

  @Select()
  @Listable()
  @Access(AccessMode.ReadOnly)
  declare invoicePdfUrl: string | null;
}
