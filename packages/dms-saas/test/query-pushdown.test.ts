import { Query, Schema } from "@antelopejs/interface-database";
import type { QueryStage } from "@antelopejs/interface-database/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InvoiceModel } from "@antelopejs/interface-dms-saas/db/models/invoices.model";
import { isNumber, isString } from "../src/utils/primitive-guards";
import { isRecord } from "./helpers/records";

type Row = Record<string, string | Date | undefined>;
interface Expression {
  stages: QueryStage[];
}

const ROW_COUNT = 10_000;
const schema = new Schema("query-pushdown-test", {});

function isQueryStage(value: unknown): value is QueryStage {
  return isRecord(value) && isString(value.stage) && Array.isArray(value.args);
}

function isExpression(value: unknown): value is Expression {
  return (
    isRecord(value) &&
    Array.isArray(value.stages) &&
    value.stages.every(isQueryStage)
  );
}

function ownField(row: Row, name: string): Row[string] {
  return Object.hasOwn(row, name) ? row[name] : undefined;
}

function matches(row: Row, stage: QueryStage<"filter">): boolean {
  const expression: unknown = stage.args[0].args[1];
  if (!isExpression(expression)) {
    throw new Error("The filter stage carries no expression");
  }
  const [, field, compare] = expression.stages;
  const name: unknown = field.args[0];
  if (!isString(name)) throw new Error("The filter stage names no field");
  const value = ownField(row, name);
  if (compare.stage === "eq") return value === compare.args[0];
  return compare.stage === "ne" && value !== compare.args[0];
}

function requireIndex(index: string | undefined): string {
  if (index === undefined) throw new Error("The stage names no index");
  return index;
}

/** Runs one stage on the rows, as the database would. */
function runStage(rows: Row[], stage: QueryStage): Row[] {
  switch (stage.stage) {
    case "schema":
    case "instance":
    case "table":
      return rows;
    case "getAll": {
      const index = requireIndex(stage.options.index);
      return rows.filter((row) => row[index] === stage.args[0]);
    }
    case "filter":
      return rows.filter((row) => matches(row, stage));
    case "orderBy": {
      const direction = stage.options.direction === "desc" ? -1 : 1;
      const index = requireIndex(stage.options.index);
      return [...rows].sort((left, right) => {
        const a = Number(ownField(left, index));
        const b = Number(ownField(right, index));
        return (a < b ? -1 : a > b ? 1 : 0) * direction;
      });
    }
    case "slice": {
      const start: unknown = stage.args[0];
      const count: unknown = stage.args[1];
      if (!isNumber(start) || !isNumber(count)) {
        throw new Error("The slice stage carries no bounds");
      }
      return rows.slice(start, start + count);
    }
    default:
      throw new Error(`No stand-in for the ${stage.stage} stage`);
  }
}

function captureQueries(tenants: Record<string, Row[]>) {
  const instances = new Map(Object.entries(tenants));
  const queries: QueryStage[][] = [];
  const transferred: number[] = [];
  vi.spyOn(Query.prototype, "run").mockImplementation(async function (
    this: Query<unknown>,
  ) {
    queries.push(this.stages);
    const instance = this.stages.find((stage) => stage.stage === "instance");
    const id: unknown = instance?.options.id;
    const rows = this.stages.reduce(
      (rows, stage) => runStage(rows, stage),
      (isString(id) ? instances.get(id) : undefined) ?? [],
    );
    transferred.push(rows.length);
    return rows;
  });
  return { queries, transferred };
}

afterEach(() => vi.restoreAllMocks());

describe("invoice query pushdown", () => {
  it("limits after status selection and descending date ordering", async () => {
    const rows = Array.from({ length: ROW_COUNT }, (_, id) => ({
      _id: String(id),
      status: id % 2 ? "paid" : "open",
      issuedAt: new Date(id),
    }));
    const capture = captureQueries({ a: rows });
    const model = new InvoiceModel(schema.instance("a"));
    const expected = rows.filter((row) => row.status === "open").at(-1);
    expect(await model.findLatestOpen()).toEqual(expected);
    expect(capture.transferred).toEqual([1]);
    expect(capture.queries[0].slice(-3).map((stage) => stage.stage)).toEqual([
      "getAll",
      "orderBy",
      "slice",
    ]);
  });

  it("returns undefined for an empty tenant without querying another tenant", async () => {
    const capture = captureQueries({ b: [{ status: "open" }] });
    expect(
      await new InvoiceModel(schema.instance("a")).findLatestOpen(),
    ).toBeUndefined();
    expect(capture.transferred).toEqual([0]);
  });
});
