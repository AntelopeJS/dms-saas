import { randomUUID } from "node:crypto";
import { HTTPResult } from "@antelopejs/interface-api";
import { GetModel } from "@antelopejs/interface-database-decorators";
import { TenantModel } from "@antelopejs/interface-dms/db";
import {
  Hook,
  type HookHandler,
  RegisterHook,
  UnregisterHook,
} from "@antelopejs/interface-dms/hooks";
import { afterEach, describe, expect, it } from "vitest";
import { useMongoDatabase } from "./helpers/mongo";
import {
  createWorkspaceFor,
  useBackOffice,
} from "./helpers/operator-workspaces";

useMongoDatabase();
useBackOffice();

const refuse: HookHandler<Hook.INVITE_BEING_CREATED> = () => {
  throw new HTTPResult(409, "other-module.errors.domain_not_allowed");
};

afterEach(() => UnregisterHook(Hook.INVITE_BEING_CREATED, refuse));

describe("an operator workspace whose owner invitation another module refuses", () => {
  it("is not left behind", async () => {
    RegisterHook(Hook.INVITE_BEING_CREATED, refuse);

    await expect(
      createWorkspaceFor(`${randomUUID()}@example.test`),
    ).rejects.toBeDefined();

    expect(await GetModel(TenantModel).getAll()).toEqual([]);
  });
});
