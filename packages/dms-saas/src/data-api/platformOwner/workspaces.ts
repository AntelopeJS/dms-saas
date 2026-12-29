import { Controller } from "@antelopejs/interface-api";
import { assert } from "@antelopejs/interface-api-util";
import { GetMetadata } from "@antelopejs/interface-core";
import {
  DataController,
  RegisterDataController,
} from "@antelopejs/interface-data-api";
import {
  Access,
  AccessMode,
  Filter,
  Joined,
  Listable,
  ModelReference,
  Sortable,
} from "@antelopejs/interface-data-api/metadata";
import { Model } from "@antelopejs/interface-database-decorators";
import { Tenant } from "@antelopejs/interface-dms/db";
import { AuthOwnerOnly } from "@antelopejs/interface-dms/auth";
import {
  type CellSubline,
  Column,
  type ComposedText,
  DefaultDisplays,
  Exported,
  Searchable,
  Select,
  type TableViewGuards,
  TableViewMeta,
  TableViewRoutes,
} from "@antelopejs/interface-dms/base";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import {
  type BillingState,
  type PlanBillingMode,
  type PlanInterval,
  TenantBillingState,
  TenantBillingStateModel,
  type WorkspaceOwnerStatus,
  type WorkspaceRenewalKind,
  WORKSPACE_RENEWAL_KINDS,
} from "../../db";
import { statusPillDisplay, statusType } from "../../utils/status-vocabulary";
import { HiddenStringFilter } from "@antelopejs/interface-dms-saas/hidden-filter";
import { type TableScope, withTableScope } from "./table-scope";
import {
  workspaceMrrAmount,
  workspaceMrrNote,
  workspaceOwnerLabel,
  workspaceOwnerState,
  workspacePlanDetail,
  workspaceRenewalDate,
  workspaceRenewalSummary,
} from "./workspace-cells";
import {
  matchesWorkspaceSearch,
  withWorkspaceSearch,
  withWorkspaceSearchBatch,
} from "./workspace-search";

const COLUMN = "$saas.workspaces.column";
/**
 * Column sizes: the seven visible columns fit a 1440px screen without
 * scrolling, scrollbar included.
 */
const NAME_COLUMN_SIZE = 175;
const STATUS_COLUMN_SIZE = 130;
const PLAN_COLUMN_SIZE = 150;
const MRR_COLUMN_SIZE = 100;
const OWNER_COLUMN_SIZE = 185;
const RENEWS_COLUMN_SIZE = 170;
const CREATED_COLUMN_SIZE = 130;

const HTTP_NOT_FOUND = 404;

const LIVE_WORKSPACES_SCOPE = {
  filters: { deletedAt: ["null", "eq"] },
} satisfies TableScope;
const withLiveWorkspaces = withTableScope(LIVE_WORKSPACES_SCOPE);

const LIVE_WORKSPACE_GUARDS: TableViewGuards = {
  get(_ctx, { current }) {
    assert(
      !current.deletedAt,
      HTTP_NOT_FOUND,
      "saas.errors.workspace.not_found",
    );
  },
};

const TENANT_JOIN = {
  table: Tenant,
  localKey: "_id",
  remoteIndex: "_id",
} as const;

const RENEWAL_KIND_TYPE = new DefaultDataTypes.SelectType({
  items: WORKSPACE_RENEWAL_KINDS.map((kind) => ({
    label: `$saas.workspaces.renewal_kind.${kind}`,
    value: kind,
  })),
});

/**
 * Every customer workspace with its directory row: status, plan, MRR, owner
 * and the next date that matters, all stored so they sort and filter.
 */
@RegisterDataController()
@AuthOwnerOnly()
export class workspacesDataAPI extends DataController(
  TenantBillingState,
  {
    get: TableViewRoutes.Get,
    list: withLiveWorkspaces(withWorkspaceSearch(TableViewRoutes.List)),
    select: withLiveWorkspaces(withWorkspaceSearch(TableViewRoutes.Select)),
    count: withLiveWorkspaces(withWorkspaceSearch(TableViewRoutes.Count)),
    countBatch: withLiveWorkspaces(
      withWorkspaceSearchBatch(TableViewRoutes.CountBatch),
    ),
    summary: withLiveWorkspaces(withWorkspaceSearch(TableViewRoutes.Summary)),
  },
  Controller("/api/saas/tables/workspaces"),
) {
  static {
    GetMetadata(workspacesDataAPI, TableViewMeta).setControllerGuards(
      LIVE_WORKSPACE_GUARDS,
    );
  }

  @ModelReference()
  @Model(TenantBillingStateModel)
  declare model: TenantBillingStateModel;

  @Filter(matchesWorkspaceSearch)
  declare workspaceSearch: string;

  @Select()
  @Listable()
  @Exported()
  @Access(AccessMode.ReadOnly)
  declare _id: string;

  @Filter((_context, deletedAt) => deletedAt.default(null).eq(null))
  declare deletedAt: Date | null;

  @Select()
  @Listable(["_id"])
  @Searchable()
  @Exported()
  @Sortable({ noIndex: true })
  @Column({
    name: `${COLUMN}.workspace`,
    type: new DefaultDataTypes.StringType(),
    filterable: true,
    size: NAME_COLUMN_SIZE,
    display: new DefaultDisplays.IdentityDisplay({ subtitleField: "_id" }),
  })
  @Joined({ ...TENANT_JOIN, remoteField: "name" })
  @Access(AccessMode.ReadOnly)
  declare name: string;

  @Listable()
  @Exported()
  @Sortable()
  @Column({
    name: `${COLUMN}.status`,
    type: statusType("workspace"),
    filterable: true,
    display: statusPillDisplay("workspace"),
    size: STATUS_COLUMN_SIZE,
  })
  @Access(AccessMode.ReadOnly)
  declare billingState: BillingState;

  /** The plan's id, filtered on by the Plans page's "View workspaces" link. */
  @Listable()
  @HiddenStringFilter()
  @Access(AccessMode.ReadOnly)
  declare planId: string | null;

  @Listable()
  @Exported()
  @Sortable({ noIndex: true })
  @Column({
    name: `${COLUMN}.plan`,
    type: new DefaultDataTypes.StringType(),
    filterable: true,
    display: new DefaultDisplays.TwoLineDisplay({ subField: "planDetail" }),
    size: PLAN_COLUMN_SIZE,
  })
  @Access(AccessMode.ReadOnly)
  declare planName: string | null;

  @Listable()
  @Exported()
  @Sortable()
  @Column({
    name: `${COLUMN}.mrr`,
    type: new DefaultDataTypes.NumberType(),
    filterable: true,
    display: new DefaultDisplays.TwoLineDisplay({
      primaryField: "mrrAmount",
      subField: "mrrNote",
    }),
    size: MRR_COLUMN_SIZE,
  })
  @Access(AccessMode.ReadOnly)
  declare mrrMinor: number;

  /**
   * What the footer totals and the MRR view compares: the MRR billed in the
   * reporting currency.
   */
  @Listable()
  @Column({
    name: `${COLUMN}.reporting_mrr`,
    type: new DefaultDataTypes.NumberType(),
    filterable: true,
    isVisible: false,
  })
  @Access(AccessMode.ReadOnly)
  declare reportingMrr: number;

  @Listable()
  @Searchable()
  @Exported()
  @Sortable({ noIndex: true })
  @Column({
    name: `${COLUMN}.owner`,
    type: new DefaultDataTypes.StringType(),
    filterable: true,
    display: new DefaultDisplays.TwoLineDisplay({
      primaryField: "ownerLabel",
      subField: "ownerState",
    }),
    size: OWNER_COLUMN_SIZE,
  })
  @Access(AccessMode.ReadOnly)
  declare ownerName: string | null;

  @Listable()
  @Searchable()
  @Exported()
  @Column({
    name: `${COLUMN}.owner_email`,
    type: new DefaultDataTypes.EmailType(),
    filterable: true,
    isVisible: false,
  })
  @Access(AccessMode.ReadOnly)
  declare ownerEmail: string | null;

  @Listable()
  @Exported()
  @Column({
    name: `${COLUMN}.owner_status`,
    type: statusType("owner"),
    filterable: true,
    isVisible: false,
  })
  @Access(AccessMode.ReadOnly)
  declare ownerStatus: WorkspaceOwnerStatus;

  @Listable()
  @Column({
    name: `${COLUMN}.owner_never_joined`,
    type: new DefaultDataTypes.BooleanType(),
    filterable: true,
    isVisible: false,
  })
  @Access(AccessMode.ReadOnly)
  declare ownerNeverJoined: boolean;

  @Listable()
  @Exported()
  @Sortable()
  @Column({
    name: `${COLUMN}.renews`,
    type: new DefaultDataTypes.DateType(),
    filterable: true,
    display: new DefaultDisplays.TwoLineDisplay({
      primaryField: "renewalSummary",
      subField: "renewalDate",
    }),
    size: RENEWS_COLUMN_SIZE,
  })
  @Access(AccessMode.ReadOnly)
  declare renewsAt: Date | null;

  @Listable()
  @Column({
    name: `${COLUMN}.renewal_kind`,
    type: RENEWAL_KIND_TYPE,
    filterable: true,
    isVisible: false,
  })
  @Access(AccessMode.ReadOnly)
  declare renewalKind: WorkspaceRenewalKind | null;

  @Listable()
  @Column({
    name: `${COLUMN}.state_since`,
    type: new DefaultDataTypes.DateType(),
    filterable: true,
    isVisible: false,
  })
  @Access(AccessMode.ReadOnly)
  declare stateSince: Date | null;

  @Listable()
  @Column({
    name: `${COLUMN}.complimentary`,
    type: new DefaultDataTypes.BooleanType(),
    filterable: true,
    isVisible: false,
  })
  @Access(AccessMode.ReadOnly)
  declare isComplimentary: boolean;

  @Listable()
  @Access(AccessMode.ReadOnly)
  declare currency: string | null;

  @Listable()
  @Access(AccessMode.ReadOnly)
  declare planUnitAmountMinor: number | null;

  @Listable()
  @Access(AccessMode.ReadOnly)
  declare planInterval: PlanInterval | null;

  @Listable()
  @Access(AccessMode.ReadOnly)
  declare planBillingMode: PlanBillingMode | null;

  @Listable()
  @Access(AccessMode.ReadOnly)
  declare seats: number;

  /**
   * The two-line cells' texts, written from the directory row: the browser
   * words them in the reader's language.
   */
  @Listable(["_id"])
  @Access(AccessMode.ReadOnly)
  get planDetail(): ComposedText | null {
    return workspacePlanDetail(this);
  }

  @Listable(["_id"])
  @Access(AccessMode.ReadOnly)
  get mrrAmount(): ComposedText | null {
    return workspaceMrrAmount(this);
  }

  @Listable(["_id"])
  @Access(AccessMode.ReadOnly)
  get mrrNote(): CellSubline | null {
    return workspaceMrrNote(this);
  }

  @Listable(["_id"])
  @Access(AccessMode.ReadOnly)
  get ownerLabel(): string | null {
    return workspaceOwnerLabel(this);
  }

  @Listable(["_id"])
  @Access(AccessMode.ReadOnly)
  get ownerState(): CellSubline {
    return workspaceOwnerState(this);
  }

  @Listable(["_id"])
  @Access(AccessMode.ReadOnly)
  get renewalSummary(): ComposedText | null {
    return workspaceRenewalSummary(this);
  }

  @Listable(["_id"])
  @Access(AccessMode.ReadOnly)
  get renewalDate(): CellSubline | null {
    return workspaceRenewalDate(this);
  }

  @Select()
  @Listable(["_id"])
  @Sortable({ noIndex: true })
  @Exported()
  @Column({
    name: `${COLUMN}.created_at`,
    type: new DefaultDataTypes.DateType(),
    filterable: true,
    size: CREATED_COLUMN_SIZE,
  })
  @Joined({ ...TENANT_JOIN, remoteField: "createdAt" })
  @Access(AccessMode.ReadOnly)
  declare createdAt: Date;
}
