import { randomUUID } from "node:crypto";
import {
  type DataControllerInstance,
  GetDataControllerMeta,
} from "@antelopejs/interface-data-api";
import { Query } from "@antelopejs/interface-data-api/components";
import { CROSS_INSTANCE } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { UserModel } from "@antelopejs/interface-dms/auth/db";
import { TenantMemberModel } from "@antelopejs/interface-dms/db";
import { tenantMembersTableName } from "@antelopejs/interface-dms/db/tables/tenantMembers.table";
import { assert, beforeAll, describe, expect, it } from "vitest";
import { creditNotesDataAPI } from "../src/data-api/platformOwner/credit-notes";
import { featuresDataAPI } from "../src/data-api/platformOwner/features";
import { invoicesDataAPI } from "../src/data-api/platformOwner/invoices";
import { saasUsersDataAPI } from "../src/data-api/platformOwner/users";
import {
  CreditNoteModel,
  type CreditNoteStatus,
  creditNotesTableName,
  FeatureModel,
  InvoiceModel,
  invoicesTableName,
  plansTableName,
  SegmentModel,
  TenantBillingStateModel,
  tenantBillingStateTableName,
  UserSegmentModel,
  userSegmentsTableName,
} from "../src/db";
import { defined } from "./helpers/defined";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { useQueryGate } from "./helpers/query-gate";

useMongoDatabase();
const gate = useQueryGate();

const PLAN_NAME_GETTERS = ["planName", "planDetail"];

async function listRows(controller: DataControllerInstance, ids: string[]) {
  const meta = GetDataControllerMeta(controller);
  const { table } = Query.GetModel(controller, meta);
  const stored = await Promise.all(ids.map((id) => Query.Get(table, id).run()));
  return Promise.all(
    stored.map((row) => {
      assert(row);
      return Query.ReadProperties(controller, meta, row, undefined, true);
    }),
  );
}

async function join(tenantId: string, userId: string, isTenantOwner: boolean) {
  await GetModel(TenantMemberModel, tenantId).insert({
    _id: randomUUID(),
    userId,
    roleIds: [],
    isTenantOwner,
    joinedAt: new Date(),
    invitedBy: null,
  });
}

async function publishSegment(name: string, userIds: string[]) {
  const segments = GetModel(SegmentModel);
  const [id] = await segments.insert({
    name,
    description: "",
    conditions: { logical: "and", conditions: [] },
    estimatedCount: 0,
    lastEvaluatedAt: null,
    lastEvaluationMs: null,
    countHistory: [],
  });
  await GetModel(UserSegmentModel).replaceForSegment(
    defined(await segments.get(defined(id))),
    userIds,
    new Date(),
  );
}

describe("the users listing", () => {
  const USERS = ["ada", "bob", "cleo"];
  const controller = new saasUsersDataAPI();

  beforeAll(async () => {
    controller.model = GetModel(UserModel);
    await GetModel(UserModel).insert(
      USERS.map((id) => ({
        _id: id,
        name: id,
        email: `${id}@example.test`,
        owner: false,
      })),
    );
    await join("acme", "ada", true);
    await join("globex", "ada", false);
    await join("acme", "bob", false);
    await publishSegment("Trialists", ["ada"]);
    await publishSegment("Admins", ["ada", "bob"]);
  });

  it("reads the memberships and segments of every row at once", async () => {
    const members = gate.reads(tenantMembersTableName);
    const links = gate.reads(userSegmentsTableName);

    const rows = await listRows(controller, USERS);

    expect(rows.map((row) => [row.workspaces, row.segments])).toEqual([
      [2, ["Admins", "Trialists"]],
      [1, ["Admins"]],
      [0, []],
    ]);
    expect(gate.reads(tenantMembersTableName) - members).toBe(1);
    expect(gate.reads(userSegmentsTableName) - links).toBe(1);
  });

  it("names only the segment of a membership stored without a generation", async () => {
    const [joined] = await GetModel(SegmentModel).insert([
      { _id: "legacy-joined", name: "Joined" },
      { _id: "legacy-other", name: "Other" },
    ]);
    await GetModel(UserSegmentModel).insert({
      userId: "legacy",
      segmentId: defined(joined),
    });
    await GetModel(UserModel).insert({ _id: "legacy", name: "legacy" });

    const [legacy] = await listRows(controller, ["legacy"]);

    expect(legacy?.segments).toEqual(["Joined"]);
  });

  it("shows a membership and an evaluation that followed an earlier listing", async () => {
    await listRows(controller, USERS);
    await join("globex", "cleo", true);
    await publishSegment("Owners", ["cleo"]);

    const [cleo] = await listRows(controller, ["cleo"]);

    expect(cleo).toMatchObject({ workspaces: 1, segments: ["Owners"] });
  });
});

describe("the features listing", () => {
  it("reads the plans once for every row", async () => {
    const controller = new featuresDataAPI();
    controller.model = GetModel(FeatureModel);
    await GetModel(FeatureModel).insert(
      ["seats", "sso"].map((id) => ({ _id: id, valueType: "boolean" })),
    );
    await insertPlan({
      _id: "team",
      features: [{ featureId: "sso", value: true }],
    });
    const plans = gate.reads(plansTableName);

    const rows = await listRows(controller, ["seats", "sso"]);

    expect(rows.map((row) => row.usedBy)).toEqual([0, 1]);
    expect(gate.reads(plansTableName) - plans).toBe(1);
  });
});

describe("the invoices listing", () => {
  it("reads the plan names of every workspace at once", async () => {
    const controller = new invoicesDataAPI();
    controller.model = GetModel(InvoiceModel, CROSS_INSTANCE);
    await insertPlan({ _id: "pro", name: "Pro" });
    await GetModel(TenantBillingStateModel).insert([
      { _id: "acme", tenantId: "acme", planId: "pro" },
      { _id: "globex", tenantId: "globex", planId: null },
      { _id: "gone", tenantId: "gone", planId: "pro", deletedAt: new Date() },
    ]);
    for (const tenantId of ["acme", "globex", "gone"])
      await GetModel(InvoiceModel, tenantId).insert({
        _id: `${tenantId}-invoice`,
        documentType: "invoice",
        status: "paid",
      });
    const workspaces = gate.reads(tenantBillingStateTableName);

    const rows = await listRows(controller, [
      "acme-invoice",
      "globex-invoice",
      "gone-invoice",
    ]);

    expect(rows.map((row) => row.planName)).toEqual(["Pro", null, null]);
    expect(gate.reads(tenantBillingStateTableName) - workspaces).toBe(
      PLAN_NAME_GETTERS.length,
    );
  });

  it("reads the credit notes of every invoice at once, each workspace its own", async () => {
    const controller = new invoicesDataAPI();
    controller.model = GetModel(InvoiceModel, CROSS_INSTANCE);
    const invoices = {
      initech: ["initech-credited", "initech-voided"],
      umbrella: ["umbrella-plain", "umbrella-credited"],
    };
    for (const [tenantId, ids] of Object.entries(invoices))
      await GetModel(InvoiceModel, tenantId).insert(
        ids.map((_id) => ({ _id, documentType: "invoice", status: "paid" })),
      );
    const note = (
      invoiceId: string,
      amount: number,
      status: CreditNoteStatus,
    ) => ({
      _id: randomUUID(),
      invoiceId,
      amount,
      status,
    });
    await GetModel(CreditNoteModel, "initech").insert([
      note("initech-credited", 500, "issued"),
      note("initech-credited", 250, "issued"),
      note("initech-credited", 1000, "void"),
      note("initech-voided", 400, "void"),
    ]);
    await GetModel(CreditNoteModel, "umbrella").insert([
      note("initech-credited", 300, "issued"),
      note("umbrella-credited", 100, "issued"),
    ]);
    const creditNotes = gate.reads(creditNotesTableName);

    const rows = await listRows(controller, Object.values(invoices).flat());

    expect(rows.map((row) => row.credited)).toEqual([-750, null, null, -100]);
    expect(gate.reads(creditNotesTableName) - creditNotes).toBe(1);
  });
});

describe("the credit notes listing", () => {
  it("reads the invoices of every row at once, each in its note's workspace", async () => {
    const controller = new creditNotesDataAPI();
    controller.model = GetModel(CreditNoteModel, CROSS_INSTANCE);
    await GetModel(InvoiceModel, "acme").insert([
      { _id: "credited", documentType: "invoice", number: "A-1" },
      { _id: "credited-draft", documentType: "invoice", number: null },
    ]);
    const notes = [
      { tenantId: "acme", _id: "acme-note", invoiceId: "credited" },
      { tenantId: "acme", _id: "draft-note", invoiceId: "credited-draft" },
      { tenantId: "globex", _id: "gone-note", invoiceId: "credited-gone" },
      { tenantId: "initech", _id: "stray-note", invoiceId: "credited" },
    ];
    for (const { tenantId, _id, invoiceId } of notes)
      await GetModel(CreditNoteModel, tenantId).insert({ _id, invoiceId });
    const invoices = gate.reads(invoicesTableName);

    const rows = await listRows(
      controller,
      notes.map(({ _id }) => _id),
    );

    expect(rows.map((row) => row.invoiceNumber)).toEqual([
      "A-1",
      null,
      null,
      null,
    ]);
    expect(gate.reads(invoicesTableName) - invoices).toBe(1);
  });
});
