import type { User } from "@antelopejs/interface-dms/auth/db";
import { fromPartial } from "@total-typescript/shoehorn";
import { describe, expect, it } from "vitest";
import type { InvoiceModel } from "../src/db";
import { SaasBillingSettingsController } from "../src/routes/platformOwner/billing-settings";
import { SaasCreditNotesIssueController } from "../src/routes/platformOwner/credit-notes-issue";
import { httpRefusal } from "./helpers/refusal";

const ADMIN = fromPartial<User>({ _id: "user_1" });

describe("a body the platform owner routes refuse", () => {
  it("answers the credit note refusal as zod's issues in JSON", async () => {
    const controller = new SaasCreditNotesIssueController();
    const error = await httpRefusal(
      controller.issue(
        ADMIN,
        { invoiceId: "", amount: 0, mode: "nope" },
        fromPartial<InvoiceModel>({}),
      ),
    );

    expect(error.getStatus()).toBe(400);
    expect(error.getContentType()).toBe("application/json");
    expect(JSON.parse(error.getBody())).toEqual([
      expect.objectContaining({ path: ["invoiceId"] }),
      expect.objectContaining({
        path: ["amount"],
        message: "$saas.errors.credit_note.amount_positive",
      }),
      expect.objectContaining({ path: ["mode"] }),
      expect.objectContaining({ path: ["reason"] }),
      expect.objectContaining({ path: ["requestId"] }),
    ]);
  });

  it("answers the billing rules refusal as zod's issues in JSON", async () => {
    const controller = new SaasBillingSettingsController();
    const error = await httpRefusal(
      controller.update(ADMIN, {
        autoSuspendDelayDays: 0,
        moneyBackGuaranteeMode: "nope",
      }),
    );

    expect(error.getStatus()).toBe(400);
    expect(error.getContentType()).toBe("application/json");
    expect(JSON.parse(error.getBody())).toEqual([
      expect.objectContaining({
        path: ["autoSuspendDelayDays"],
        message: "$saas.errors.billing_rules.suspension_days",
      }),
      expect.objectContaining({ path: ["moneyBackGuaranteeMode"] }),
    ]);
  });
});
