import type { RequestContext } from "@antelopejs/interface-api";
import { GetMetadata } from "@antelopejs/interface-core";
import {
  type DataControllerCallback,
  type DataControllerCallbackWithOptions,
  type DataControllerInstance,
  DefaultRoutes,
  GetDataControllerMeta,
} from "@antelopejs/interface-data-api";
import type { Parameters } from "@antelopejs/interface-data-api/components";
import type { FilterFunction } from "@antelopejs/interface-data-api/metadata";
import { ValueProxy } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { SearchableMeta } from "@antelopejs/interface-dms/base";
import { TenantModel } from "@antelopejs/interface-dms/db";

const SEARCH_PARAM = "search";
const COUNT_QUERY_SEPARATOR = "?";
/** The length under which the DMS ignores a search, as `Searchable` documents. */
const MIN_SEARCH_LENGTH = 2;
/**
 * The most workspaces one search compares each row with. The comparison costs
 * more with each of them and the join does not, so a search that names more
 * keeps the join of the DMS search.
 */
const MAX_NAMED_WORKSPACES = 5000;
/** The filter {@link matchesWorkspaceSearch} is declared under, and the parameter its term moves to. */
const WORKSPACE_SEARCH = "workspaceSearch";
const NAMED_WORKSPACES = Symbol("workspaces each search names");

/** The ids of the workspaces whose name matches, by search term. */
type NamedWorkspaces = ReadonlyMap<string, string[]>;

interface SearchContext extends RequestContext {
  [NAMED_WORKSPACES]?: NamedWorkspaces;
}

type Route = DataControllerCallback | DataControllerCallbackWithOptions;

function searchedFields(controller: DataControllerInstance) {
  const { target, fields, filters } = GetDataControllerMeta(controller);
  return Object.entries(
    GetMetadata(target, SearchableMeta).getSearchableFields(),
  ).map(([name, mode]) => ({
    name,
    mode,
    filter: filters[name],
    joined: fields[name]?.joined,
  }));
}

/**
 * The filter a controller declares as `workspaceSearch` for
 * {@link withWorkspaceSearch}: the DMS search, with the workspace name read
 * from the workspaces found beforehand instead of a join.
 */
export const matchesWorkspaceSearch: FilterFunction<DataControllerInstance> = (
  context: SearchContext & { this: DataControllerInstance },
  ...[, , , , row]
) => {
  const term = context.url.searchParams.get(WORKSPACE_SEARCH) ?? "";
  const workspaces = context[NAMED_WORKSPACES]?.get(term);
  if (!workspaces) return true;
  return searchedFields(context.this).reduce<ValueProxy<boolean>>(
    (matches, { name, mode, filter, joined }) =>
      matches.or(
        joined
          ? ValueProxy.constant(workspaces).includes(
              row.key(joined.localKey).cast<string>(),
            )
          : filter(context, row.key(name), name, term, mode, row),
      ),
    ValueProxy.constant<boolean>(false),
  );
};

async function workspacesNamed(
  controller: DataControllerInstance,
  context: RequestContext,
  term: string,
): Promise<string[]> {
  const searched = searchedFields(controller).find(({ joined }) => joined);
  if (!searched) throw new Error("The table searches no workspace name");
  const rows = await GetModel(TenantModel)
    .table.filter((tenant) =>
      searched.filter(
        { ...context, this: controller },
        tenant.key("name"),
        searched.name,
        term,
        searched.mode,
        tenant,
      ),
    )
    .slice(0, MAX_NAMED_WORKSPACES + 1)
    .pluck("_id")
    .run();
  return rows.map(({ _id }) => _id);
}

/** Reads the workspaces of each search, leaving out one that names too many. */
async function readNamedWorkspaces(
  controller: DataControllerInstance,
  context: RequestContext,
  queries: URLSearchParams[],
): Promise<NamedWorkspaces> {
  const terms = new Set(
    queries
      .map((query) => query.get(SEARCH_PARAM) ?? "")
      .filter((term) => term.length >= MIN_SEARCH_LENGTH),
  );
  const named = await Promise.all(
    [...terms].map(
      async (term) =>
        [term, await workspacesNamed(controller, context, term)] as const,
    ),
  );
  return new Map(named.filter(([, ids]) => ids.length <= MAX_NAMED_WORKSPACES));
}

/** The query with its search moved to the filter, `undefined` when the DMS keeps it. */
function withMovedSearch(
  query: URLSearchParams,
  workspaces: NamedWorkspaces,
): URLSearchParams | undefined {
  const term = query.get(SEARCH_PARAM) ?? "";
  if (!workspaces.has(term)) return undefined;
  const moved = new URLSearchParams(query);
  moved.delete(SEARCH_PARAM);
  moved.set(WORKSPACE_SEARCH, term);
  return moved;
}

/**
 * Wraps a list-like route (`list`, `select`, `count`, `exportStart`,
 * `summary`) of a table that searches a joined workspace name. The DMS joins
 * every row to its workspace before it applies a search; the route reads the
 * matching workspaces first and hands the search to
 * {@link matchesWorkspaceSearch}, which keeps the same rows.
 */
export function withWorkspaceSearch(
  route: Route,
): DataControllerCallbackWithOptions {
  const { callback, ...entry } = DefaultRoutes.WithOptions(route);
  return {
    ...entry,
    callback: {
      ...callback,
      func: async function (
        this: DataControllerInstance,
        context: RequestContext,
        params: Parameters.ListParameters,
        ...rest: unknown[]
      ) {
        const url = new URL(context.url);
        const workspaces = await readNamedWorkspaces(this, context, [
          url.searchParams,
        ]);
        const moved = withMovedSearch(url.searchParams, workspaces);
        if (!moved) return callback.func.call(this, context, params, ...rest);
        url.search = moved.toString();
        return callback.func.call(
          this,
          { ...context, url, [NAMED_WORKSPACES]: workspaces },
          {
            ...params,
            filters: { ...params.filters, [WORKSPACE_SEARCH]: ["", "eq"] },
          },
          ...rest,
        );
      },
    },
  };
}

/** {@link withWorkspaceSearch} for `countBatch`, whose every query may carry a search. */
export function withWorkspaceSearchBatch(
  route: Route,
): DataControllerCallbackWithOptions {
  const { callback, ...entry } = DefaultRoutes.WithOptions(route);
  return {
    ...entry,
    callback: {
      ...callback,
      func: async function (
        this: DataControllerInstance,
        context: RequestContext,
        values: string[],
        ...rest: unknown[]
      ) {
        const queries = values.map((value) => {
          const start = value.indexOf(COUNT_QUERY_SEPARATOR) + 1;
          return {
            value,
            id: value.slice(0, start),
            query: new URLSearchParams(start ? value.slice(start) : ""),
          };
        });
        const workspaces = await readNamedWorkspaces(
          this,
          context,
          queries.map(({ query }) => query),
        );
        return callback.func.call(
          this,
          { ...context, [NAMED_WORKSPACES]: workspaces },
          queries.map(({ value, id, query }) => {
            const moved = withMovedSearch(query, workspaces);
            moved?.set(`filter_${WORKSPACE_SEARCH}`, "");
            return moved ? `${id}${moved}` : value;
          }),
          ...rest,
        );
      },
    },
  };
}
