import { randomUUID } from "node:crypto";
import type { RequestContext } from "@antelopejs/interface-api";
import { GetModel } from "@antelopejs/interface-database-decorators";
import type { User } from "@antelopejs/interface-dms/auth/db";
import { TenantModel } from "@antelopejs/interface-dms/db";
import {
  Hook,
  RegisterHook,
  UnregisterHook,
} from "@antelopejs/interface-dms/hooks";
import * as permissions from "@antelopejs/interface-dms/permissions";
import { fromAny } from "@total-typescript/shoehorn";
import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
} from "vitest";
import { LegalDocumentsModel } from "../src/db";
import { saveLegalDocuments } from "../src/operator-billing";
import { SaasWorkspacesController } from "../src/routes/tenant/workspaces";
import { LegalAcceptanceModel } from "../src/workspaces/db/legal-acceptance.model";
import {
  addTenantMember,
  createUser,
  implementWithDms,
  tenantRequest,
  useDmsAuth,
} from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { insertPlan } from "./helpers/plans";
import { useSuiteStripe } from "./helpers/stripe";
import { insertTenant } from "./helpers/workspaces";

useMongoDatabase();
useDmsAuth();
useSuiteStripe();

const FREE_PLAN_ID = "plan-free";
const FIRST_PUBLICATION = new Date("2026-03-12T10:00:00Z");
const SECOND_PUBLICATION = new Date("2026-10-07T12:00:00Z");
const LEGAL_ACCEPTANCE_REQUIRED = {
  status: 400,
  body: "saas.errors.workspace.legal_acceptance_required",
};

/** What a client may send for the checkbox, whatever the body's type says. */
type SentAcceptance = boolean | string | number | null | undefined;

let user: User;
let request: RequestContext;

beforeAll(async () => {
  implementWithDms(permissions, "implementations/dms/permissions.js");
  await insertPlan({ _id: FREE_PLAN_ID });
});

beforeEach(async () => {
  await GetModel(LegalAcceptanceModel).table.delete().run();
  const currentTenantId = randomUUID();
  await insertTenant(currentTenantId);
  user = await createUser();
  await addTenantMember(currentTenantId, user);
  request = await tenantRequest(user, currentTenantId);
});

function createWorkspace(
  hasAcceptedLegal: SentAcceptance,
  paymentMethodId?: string,
) {
  return new SaasWorkspacesController().createMine(user, request, {
    workspaceName: "Side project",
    planId: FREE_PLAN_ID,
    paymentMethodId,
    hasAcceptedLegal: fromAny(hasAcceptedLegal),
  });
}

async function workspaceCount(): Promise<number> {
  return (await GetModel(TenantModel).getAll()).length;
}

describe("the legal acceptance of a workspace created in the app", () => {
  it.each([undefined, null, false, "true", 1])(
    "refuses a creation sent with hasAcceptedLegal %j before reading its card",
    async (hasAcceptedLegal) => {
      const before = await workspaceCount();

      await expect(
        createWorkspace(hasAcceptedLegal, "pm_card"),
      ).rejects.toMatchObject(LEGAL_ACCEPTANCE_REQUIRED);

      expect(await workspaceCount()).toBe(before);
      expect(await GetModel(LegalAcceptanceModel).getAll()).toEqual([]);
    },
  );

  it("records who accepted which version of each document, when and where", async () => {
    const documents = GetModel(LegalDocumentsModel);
    await saveLegalDocuments(
      documents,
      { termsAndConditions: "Terms v1", privacyPolicy: "Privacy v1" },
      FIRST_PUBLICATION,
    );
    await saveLegalDocuments(
      documents,
      { termsAndConditions: "Terms v2" },
      SECOND_PUBLICATION,
    );
    const before = Date.now();

    const { tenantId } = await createWorkspace(true);

    const [acceptance, ...others] =
      await GetModel(LegalAcceptanceModel).getAll();
    expect(others).toEqual([]);
    expect(acceptance).toMatchObject({
      _id: tenantId,
      userId: user._id,
      source: "workspace_creation",
      documents: {
        termsAndConditions: { version: 2, publishedAt: SECOND_PUBLICATION },
        privacyPolicy: { version: 1, publishedAt: FIRST_PUBLICATION },
      },
    });
    const acceptedAt = acceptance?.acceptedAt.getTime();
    expect(acceptedAt).toBeGreaterThanOrEqual(before);
    expect(acceptedAt).toBeLessThanOrEqual(Date.now());
  });

  it("forgets the acceptance of a creation that is rolled back", async () => {
    const refuseProvisioning = async () => {
      throw new Error("the consumer's listener failed");
    };
    RegisterHook(Hook.TENANT_BEING_PROVISIONED, refuseProvisioning);
    onTestFinished(() =>
      UnregisterHook(Hook.TENANT_BEING_PROVISIONED, refuseProvisioning),
    );
    const before = await workspaceCount();

    await expect(createWorkspace(true)).rejects.toThrow(
      "the consumer's listener failed",
    );

    expect(await workspaceCount()).toBe(before);
    expect(await GetModel(LegalAcceptanceModel).getAll()).toEqual([]);
  });
});
