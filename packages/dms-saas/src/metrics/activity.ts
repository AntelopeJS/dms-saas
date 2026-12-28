import type {
  ActivityFeedItem,
  BlockText,
  Tone,
} from "@antelopejs/interface-dms/base";
import type { BillingDocumentStatus, Invoice } from "../db";
import {
  dateParam,
  listDateFormat,
  moneyParam,
  valueText,
} from "../i18n/composed-text";
import type { OperatorAction } from "../operator-actions/db/operator-action.table";
import type { WorkspaceOperatorAction } from "../operator-actions/types";
import { BILLING_DOCUMENT_STATUSES } from "../utils/billing-document-status";
import { getRowInstance } from "../utils/row-instance";
import { MS_PER_DAY } from "../utils/time";
import { isNumber, isString } from "../utils/primitive-guards";
import type { QueryParameterValue } from "../utils/query-parameter";

/** The activity feeds offered: everything, money movements, or lifecycle. */
export const ACTIVITY_KINDS = ["all", "billing", "lifecycle"] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

type EntryKind = Exclude<ActivityKind, "all">;

/** A workspace as the activity feed names it. */
export interface ActivityWorkspace {
  _id: string;
  name: string;
  createdAt: Date;
}

/** Everything an activity feed is built from. */
export interface ActivitySources {
  documents: Invoice[];
  actions: OperatorAction[];
  workspaces: ActivityWorkspace[];
  /** Workspace names by id, for documents and actions. */
  names: ReadonlyMap<string, string>;
}

/** How a feed is built: which entries, how many, where they link. */
export interface ActivityOptions {
  kind: ActivityKind;
  limit: number;
  /** Detail page of a workspace; left out on that page itself. */
  linkOf?: (tenantId: string) => string;
  /**
   * When the feed is read, for a feed drawn without day separators: an entry
   * older than a day then trails with its day ("Sep 26"), which the block
   * would otherwise write as a numeric date and time. Newer entries keep the
   * block's relative time ("12 minutes ago").
   */
  now?: Date;
}

interface ActivityEntry {
  kind: EntryKind;
  at: Date;
  item: ActivityFeedItem & { id: string };
}

interface DocumentLook {
  icon: string;
  tone: Tone;
  title: string;
}

interface ActionLook {
  kind: EntryKind;
  icon: string;
  tone: Tone;
  title: string;
}

const KEY_PREFIX = "$saas.activity";
/**
 * A platform feed, which links each entry to its workspace, names the
 * workspace in the title; a workspace's own feed does not repeat it.
 */
const PLATFORM_TITLES = "platform";
const WORKSPACE_TITLES = "workspace";

const DOCUMENT_LOOKS: Partial<Record<BillingDocumentStatus, DocumentLook>> = {
  paid: { icon: "i-ph-check-circle", tone: "success", title: "invoice_paid" },
  open: { icon: "i-ph-hourglass", tone: "warning", title: "invoice_open" },
  uncollectible: {
    icon: "i-ph-warning-octagon",
    tone: "error",
    title: "invoice_uncollectible",
  },
  issued: {
    icon: "i-ph-arrow-u-down-left",
    tone: "info",
    title: "credit_note_issued",
  },
};

/** An action of one kind whose look depends on the action's details. */
interface ActionLookOf {
  kind: EntryKind;
  of: (action: OperatorAction) => DocumentLook;
}

const INVITATION_SENT_LOOK: DocumentLook = {
  icon: "i-ph-envelope-simple",
  tone: "neutral",
  title: "invitation_sent",
};

const INVITATION_SEND_LOOKS = new Map<string, DocumentLook>([
  ["sent", INVITATION_SENT_LOOK],
  [
    "failed",
    {
      icon: "i-ph-warning",
      tone: "warning",
      title: "invitation_email_failed",
    },
  ],
]);

/**
 * The first e-mail of an owner invitation reads by its outcome: the operator
 * learns from the feed too whether the owner was told.
 */
const invitationSendLook: ActionLookOf = {
  kind: "lifecycle",
  of: (action) =>
    INVITATION_SEND_LOOKS.get(detailString(action, "emailDelivery")) ??
    INVITATION_SENT_LOOK,
};

const ACTION_LOOKS: Partial<
  Record<WorkspaceOperatorAction, ActionLook | ActionLookOf>
> = {
  "workspace.complimentary_grant": {
    kind: "billing",
    icon: "i-ph-gift",
    tone: "success",
    title: "complimentary_access_granted",
  },
  "workspace.support_join": {
    kind: "lifecycle",
    icon: "i-ph-user-plus",
    tone: "neutral",
    title: "support_joined",
  },
  "workspace.suspend": {
    kind: "lifecycle",
    icon: "i-ph-prohibit",
    tone: "error",
    title: "workspace_suspended",
  },
  "workspace.unsuspend": {
    kind: "lifecycle",
    icon: "i-ph-play-circle",
    tone: "success",
    title: "workspace_reactivated",
  },
  "subscription.upgrade": {
    kind: "billing",
    icon: "i-ph-arrow-circle-up",
    tone: "primary",
    title: "subscription_upgraded",
  },
  "customer_balance.credit": {
    kind: "billing",
    icon: "i-ph-coins",
    tone: "info",
    title: "balance_credited",
  },
  "invitation.send": invitationSendLook,
  "invitation.resend": {
    kind: "lifecycle",
    icon: "i-ph-envelope-simple",
    tone: "neutral",
    title: "invitation_resent",
  },
};

function isLookOf(look: ActionLook | ActionLookOf): look is ActionLookOf {
  return "of" in look;
}

function lookOf(action: OperatorAction): ActionLook | undefined {
  const look = ACTION_LOOKS[action.action];
  return look !== undefined && isLookOf(look)
    ? { kind: look.kind, ...look.of(action) }
    : look;
}

/** What a feed of one kind can show, so its sources are read already cut. */
export interface ActivityFeedScope {
  /** The statuses of the billing documents the feed shows. */
  documentStatuses: BillingDocumentStatus[];
  /** The operator actions the feed shows, once they succeeded. */
  actions: string[];
}

/** The billing documents and operator actions a feed of a kind shows. */
export function activityFeedScope(kind: ActivityKind): ActivityFeedScope {
  const shows = (entryKind: EntryKind): boolean =>
    kind === "all" || kind === entryKind;
  return {
    documentStatuses: shows("billing")
      ? BILLING_DOCUMENT_STATUSES.filter((status) => DOCUMENT_LOOKS[status])
      : [],
    actions: Object.entries(ACTION_LOOKS)
      .filter(([, look]) => look !== undefined && shows(look.kind))
      .map(([action]) => action),
  };
}

function key(name: string): string {
  return `${KEY_PREFIX}.${name}`;
}

function titleKey(options: ActivityOptions, name: string): string {
  const titles = options.linkOf ? PLATFORM_TITLES : WORKSPACE_TITLES;
  return key(`${titles}.${name}`);
}

function linkTo(
  options: ActivityOptions,
  tenantId: string,
): string | undefined {
  return options.linkOf?.(tenantId);
}

function documentEntry(
  document: Invoice,
  sources: ActivitySources,
  options: ActivityOptions,
): ActivityEntry | null {
  const look = DOCUMENT_LOOKS[document.status];
  if (!look) return null;
  const tenantId = getRowInstance(document);
  const at = new Date(document.paidAt ?? document.issuedAt);
  const amount = document.total || document.amount;
  return {
    kind: "billing",
    at,
    item: {
      id: `document-${document._id}`,
      icon: look.icon,
      tone: look.tone,
      title: titleKey(options, look.title),
      meta: [valueText(moneyParam(amount, document.currency))],
      params: {
        number: document.number ?? "—",
        workspace: sources.names.get(tenantId) ?? "—",
      },
      date: at.toISOString(),
      to: linkTo(options, tenantId),
    },
  };
}

function detailString(action: OperatorAction, field: string): string {
  const { details } = action;
  const value =
    details && Object.hasOwn(details, field) ? details[field] : undefined;
  return isString(value) ? value : "—";
}

function actionMeta(action: OperatorAction): BlockText[] {
  const amount = action.details?.amountCents;
  const currency = action.details?.currency;
  const money =
    isNumber(amount) && isString(currency)
      ? [valueText(moneyParam(amount, currency))]
      : [];
  return [...money, key("by_operator")];
}

function actionEntry(
  action: OperatorAction,
  sources: ActivitySources,
  options: ActivityOptions,
): ActivityEntry | null {
  const look = lookOf(action);
  if (!look || action.status !== "succeeded") return null;
  const at = new Date(action.effectiveAt ?? action.createdAt);
  return {
    kind: look.kind,
    at,
    item: {
      id: `action-${action._id}`,
      icon: look.icon,
      tone: look.tone,
      title: titleKey(options, look.title),
      meta: actionMeta(action),
      params: {
        workspace: sources.names.get(action.tenantId) ?? "—",
        operator: action.actorEmail,
        from: detailString(action, "previousPlanName"),
        to: detailString(action, "targetPlanName"),
        email: detailString(action, "email"),
      },
      date: at.toISOString(),
      to: linkTo(options, action.tenantId),
    },
  };
}

function workspaceEntry(
  workspace: ActivityWorkspace,
  options: ActivityOptions,
): ActivityEntry {
  const at = new Date(workspace.createdAt);
  return {
    kind: "lifecycle",
    at,
    item: {
      id: `workspace-${workspace._id}`,
      icon: "i-ph-buildings",
      tone: "primary",
      title: titleKey(options, "workspace_created"),
      params: { workspace: workspace.name },
      date: at.toISOString(),
      to: linkTo(options, workspace._id),
    },
  };
}

function trailingDay(at: Date, now: Date): BlockText {
  return valueText(dateParam(at, listDateFormat(at, now)));
}

function withTrailingDay(entry: ActivityEntry, now?: Date): ActivityFeedItem {
  if (!now || now.getTime() - entry.at.getTime() < MS_PER_DAY)
    return entry.item;
  return { ...entry.item, time: trailingDay(entry.at, now) };
}

/**
 * The feed, newest first then by entry id, of the kind asked, cut at the
 * limit.
 */
export function buildActivityFeed(
  sources: ActivitySources,
  options: ActivityOptions,
): ActivityFeedItem[] {
  const entries = [
    ...sources.documents.map((doc) => documentEntry(doc, sources, options)),
    ...sources.actions.map((action) => actionEntry(action, sources, options)),
    ...sources.workspaces.map((workspace) =>
      workspaceEntry(workspace, options),
    ),
  ];
  return entries
    .filter((entry): entry is ActivityEntry => entry !== null)
    .filter((entry) => options.kind === "all" || entry.kind === options.kind)
    .sort(
      (left, right) =>
        right.at.getTime() - left.at.getTime() ||
        left.item.id.localeCompare(right.item.id),
    )
    .slice(0, options.limit)
    .map((entry) => withTrailingDay(entry, options.now));
}

/** Whether a query asks for a feed drawn without day separators. */
export function isFlatFeed(value: QueryParameterValue): boolean {
  return value === "true";
}

/** The feed kind a query names, `all` when it names none it knows. */
export function parseActivityKind(value: QueryParameterValue): ActivityKind {
  return ACTIVITY_KINDS.find((kind) => kind === value) ?? "all";
}
