import { Controller } from "@antelopejs/interface-api";
import {
  DataController,
  RegisterDataController,
} from "@antelopejs/interface-data-api";
import {
  Access,
  AccessMode,
  Listable,
  ModelReference,
  Sortable,
} from "@antelopejs/interface-data-api/metadata";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel, Model } from "@antelopejs/interface-database-decorators";
import { AuthOwnerOnly } from "@antelopejs/interface-dms/auth";
import { User, UserModel } from "@antelopejs/interface-dms/auth/db";
import { TenantMemberModel } from "@antelopejs/interface-dms/db";
import {
  Column,
  type ComposedText,
  DefaultDisplays,
  Exported,
  Searchable,
  Select,
  TableViewRoutes,
} from "@antelopejs/interface-dms/base";
import { DefaultDataTypes } from "@antelopejs/interface-dms/base/data-types/default-types";
import { composed, countParam, dotList } from "../../i18n/composed-text";
import { segmentNamesOf } from "../../users/user-segments";
import { batchRead } from "../../utils/shared-read";

const ACTIVE_NOW_MS = 5 * 60 * 1000;
const IDENTITY_COLUMN_SIZE = 245;
/** Column sizes: the six visible columns fit a 1440px screen without scrolling. */
const ROLE_COLUMN_SIZE = 170;
const SEGMENTS_COLUMN_SIZE = 190;
const REGULAR_COLUMN_SIZE = 155;
const DATE_COLUMN_SIZE = 125;

interface UserRowInstance {
  table: { _id: string };
}

/** How many workspaces a user owns and belongs to without owning. */
interface UserWorkspaceCounts {
  owned: number;
  member: number;
}

const NO_WORKSPACE: UserWorkspaceCounts = { owned: 0, member: 0 };

function userIdOf(self: UserRowInstance): string {
  return self.table._id;
}

/** The three workspace getters read the same row, so they share one lookup. */
const countsByRow = new WeakMap<object, Promise<UserWorkspaceCounts>>();

const readWorkspaceCounts = batchRead(async (userIds) => {
  const members = await GetModel(TenantMemberModel, CROSS_INSTANCE).getBy(
    "userId",
    ...userIds,
  );
  const counts = new Map<string, UserWorkspaceCounts>();
  for (const { userId, isTenantOwner } of members) {
    const { owned, member } = counts.get(userId) ?? NO_WORKSPACE;
    counts.set(
      userId,
      isTenantOwner
        ? { owned: owned + 1, member }
        : { owned, member: member + 1 },
    );
  }
  return counts;
});

async function loadWorkspaceCounts(
  userId: string,
): Promise<UserWorkspaceCounts> {
  return (await readWorkspaceCounts(userId)) ?? NO_WORKSPACE;
}

const WORKSPACE_SPLIT_KINDS = [
  "owned",
  "member",
] as const satisfies readonly (keyof UserWorkspaceCounts)[];

const WORKSPACE_SPLIT_KEYS: Record<keyof UserWorkspaceCounts, string> = {
  owned: "saas.users.workspaces_owned",
  member: "saas.users.workspaces_member",
};

function workspaceSplit(counts: UserWorkspaceCounts): ComposedText | null {
  return dotList(
    WORKSPACE_SPLIT_KINDS.filter((kind) => counts[kind] > 0).map((kind) =>
      composed(WORKSPACE_SPLIT_KEYS[kind], {
        count: countParam(counts[kind]),
      }),
    ),
  );
}

function rowWorkspaceCounts(
  self: UserRowInstance,
): Promise<UserWorkspaceCounts> {
  let lookup = countsByRow.get(self);
  if (!lookup) {
    lookup = loadWorkspaceCounts(userIdOf(self));
    countsByRow.set(self, lookup);
  }
  return lookup;
}

@RegisterDataController()
@AuthOwnerOnly()
export class saasUsersDataAPI extends DataController(
  User,
  {
    get: TableViewRoutes.Get,
    list: TableViewRoutes.List,
    select: TableViewRoutes.Select,
    count: TableViewRoutes.Count,
    countBatch: TableViewRoutes.CountBatch,
    ...TableViewRoutes.ExportRoutes,
  },
  Controller("/api/saas/tables/users"),
) {
  @ModelReference()
  @Model(UserModel)
  declare model: UserModel;

  @Select()
  @Listable()
  @Exported()
  @Access(AccessMode.ReadOnly)
  declare _id: string;

  @Select()
  @Listable()
  @Access(AccessMode.ReadOnly)
  declare avatar: User["avatar"];

  @Select()
  @Listable()
  @Searchable()
  @Exported()
  @Sortable()
  @Column({
    name: "$saas.users.column.user",
    type: new DefaultDataTypes.StringType(),
    filterable: true,
    size: IDENTITY_COLUMN_SIZE,
    display: new DefaultDisplays.IdentityDisplay({
      avatarField: "avatar",
      subtitleField: "email",
      selfField: "_id",
      selfLabel: "$saas.users.you",
      badges: [
        {
          field: "isValidated",
          notEquals: true,
          label: "$saas.users.unverified",
          tone: "warning",
        },
      ],
    }),
  })
  @Access(AccessMode.ReadOnly)
  declare name: string;

  @Select()
  @Listable()
  @Searchable()
  @Exported()
  @Sortable()
  @Column({
    name: "$saas.users.column.email",
    type: new DefaultDataTypes.EmailType(),
    filterable: true,
    isVisible: false,
  })
  @Access(AccessMode.ReadOnly)
  declare email: string;

  @Select()
  @Listable()
  @Sortable()
  @Exported()
  @Column({
    name: "$saas.users.column.platform_admin",
    type: new DefaultDataTypes.BooleanType(),
    filterable: true,
    isVisible: false,
  })
  @Access(AccessMode.ReadOnly)
  declare owner: boolean;

  /**
   * The role reads as a pill on admins and a dash on everyone else: the pill is
   * drawn from `owner`, the getter only gives the column a value that is never
   * a pill of its own.
   */
  @Listable(["_id"])
  @Column({
    name: "$saas.users.column.platform_role",
    type: new DefaultDataTypes.StringType(),
    display: new DefaultDisplays.PillsDisplay({
      exclusive: {
        field: "owner",
        label: "$saas.status.platform_role.admin",
        icon: "i-ph-shield-check",
      },
      emptyLabel: "$saas.status.platform_role.none",
    }),
    size: ROLE_COLUMN_SIZE,
  })
  @Access(AccessMode.ReadOnly)
  get platformRole(): null {
    return null;
  }

  @Select()
  @Listable()
  @Exported()
  @Column({
    name: "$saas.users.column.email_verified",
    type: new DefaultDataTypes.BooleanType(),
    filterable: true,
    isVisible: false,
  })
  @Access(AccessMode.ReadOnly)
  declare isValidated: boolean;

  @Listable(["_id"])
  @Exported()
  @Column({
    name: "$saas.users.column.workspaces",
    type: new DefaultDataTypes.NumberType(),
    display: new DefaultDisplays.TwoLineDisplay({
      primaryField: "workspacesFigure",
      subField: "workspacesSplit",
      emptyLabel: "$saas.users.no_workspace",
    }),
    size: REGULAR_COLUMN_SIZE,
  })
  @Access(AccessMode.ReadOnly)
  get workspaces(): PromiseLike<number> {
    return rowWorkspaceCounts(this).then(({ owned, member }) => owned + member);
  }

  /** The workspace count, none for a user without a workspace. */
  @Listable(["_id"])
  @Access(AccessMode.ReadOnly)
  get workspacesFigure(): PromiseLike<number | null> {
    return rowWorkspaceCounts(this).then(
      ({ owned, member }) => owned + member || null,
    );
  }

  /** "1 owned · 2 member" under the workspace count. */
  @Listable(["_id"])
  @Access(AccessMode.ReadOnly)
  get workspacesSplit(): PromiseLike<ComposedText | null> {
    return rowWorkspaceCounts(this).then(workspaceSplit);
  }

  @Listable(["_id"])
  @Exported()
  @Column({
    name: "$saas.users.column.segments",
    type: new DefaultDataTypes.StringType(),
    display: new DefaultDisplays.PillsDisplay({
      emptyLabel: "$saas.users.no_segment",
    }),
    size: SEGMENTS_COLUMN_SIZE,
  })
  @Access(AccessMode.ReadOnly)
  get segments(): PromiseLike<string[]> {
    return segmentNamesOf(userIdOf(this)).then((names) => names ?? []);
  }

  @Select()
  @Listable()
  @Sortable()
  @Exported()
  @Column({
    name: "$saas.users.column.last_active",
    type: new DefaultDataTypes.DateType(),
    display: new DefaultDisplays.RelativeDateDisplay({
      nowWithinMs: ACTIVE_NOW_MS,
      nowLabel: "$saas.users.active_now",
      emptyLabel: "$saas.users.never_active",
      emptyTone: "dimmed",
    }),
    size: REGULAR_COLUMN_SIZE,
  })
  @Access(AccessMode.ReadOnly)
  declare lastActiveAt: Date | null;

  @Select()
  @Listable()
  @Sortable()
  @Exported()
  @Column({
    name: "$saas.users.column.created_at",
    type: new DefaultDataTypes.DateType(),
    size: DATE_COLUMN_SIZE,
  })
  @Access(AccessMode.ReadOnly)
  declare createdAt: Date;
}
