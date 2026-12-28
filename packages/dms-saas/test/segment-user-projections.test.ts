import { randomUUID } from "node:crypto";
import { Schema } from "@antelopejs/interface-database";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { USERS_TABLE_NAME, type User } from "@antelopejs/interface-dms/auth/db";
import { TENANT_SCHEMA_NAME } from "@antelopejs/interface-dms/constants";
import { tenantMembersTableName } from "@antelopejs/interface-dms/db";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { PlanModel } from "../src/db";
import { loadAllUserProjections } from "../src/utils/segment-matching";
import { defined } from "./helpers/defined";
import { addTenantMember, createUser } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { useQueryGate } from "./helpers/query-gate";
import { insertTenant } from "./helpers/workspaces";

useMongoDatabase();
const gate = useQueryGate();

const NOW = new Date("2026-10-07T12:00:00Z");
const CREATED = new Date("2026-09-07T12:00:00Z");
const ACTIVE = new Date("2026-10-04T12:00:00Z");

let bare: User;
let active: User;
let member: User;
let owned: string;
let joined: string;

async function createWorkspace(): Promise<string> {
  const tenantId = randomUUID();
  await insertTenant(tenantId);
  await defined(Schema.get(TENANT_SCHEMA_NAME)).createInstance(tenantId).run();
  return tenantId;
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(CREATED);
  bare = await createUser({
    name: undefined,
    language: undefined,
    isValidated: false,
    lastActiveAt: null,
  });
  active = await createUser({ lastActiveAt: ACTIVE });
  member = await createUser();
  owned = await createWorkspace();
  joined = await createWorkspace();
  await addTenantMember(owned, member, true);
  await addTenantMember(joined, member);
  vi.useRealTimers();
});

async function projectionOf(user: User) {
  const projections = await loadAllUserProjections(GetModel(PlanModel), NOW);
  return defined(projections.find((p) => p._id === user._id));
}

describe("the projections of every user", () => {
  it("projects a user without a name, a language or an activity", async () => {
    expect(await projectionOf(bare)).toEqual({
      _id: bare._id,
      email: bare.email,
      name: "",
      language: "",
      createdAt: CREATED,
      ageInDays: 30,
      isValidated: false,
      daysSinceLastActive: null,
      workspacesCount: 0,
      isOwnerOfAnyWorkspace: false,
      workspaces: [],
    });
  });

  it("dates the activity of a user from their stamp alone", async () => {
    expect(await projectionOf(active)).toMatchObject({
      name: "Suite User",
      language: "en",
      isValidated: true,
      daysSinceLastActive: 3,
      workspacesCount: 0,
    });
  });

  it("projects a user in two workspaces with their role in each", async () => {
    const projection = await projectionOf(member);

    expect(projection).toMatchObject({
      workspacesCount: 2,
      isOwnerOfAnyWorkspace: true,
    });
    expect(
      new Map(projection.workspaces.map((w) => [w._id, w.isOwner])),
    ).toEqual(
      new Map([
        [owned, true],
        [joined, false],
      ]),
    );
  });

  it("reads no secret of a user and no membership field it does not test", async () => {
    await loadAllUserProjections(GetModel(PlanModel), NOW);

    expect([...gate.fieldsRead(USERS_TABLE_NAME)].sort()).toEqual([
      "_id",
      "createdAt",
      "email",
      "isValidated",
      "language",
      "lastActiveAt",
      "name",
    ]);
    const memberFields = gate.fieldsRead(tenantMembersTableName);
    expect(memberFields).toContain("isTenantOwner");
    for (const field of ["roleIds", "joinedAt", "invitedBy"]) {
      expect(memberFields).not.toContain(field);
    }
  });
});
