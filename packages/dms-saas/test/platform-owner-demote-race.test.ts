import { GetModel } from "@antelopejs/interface-database-decorators";
import { UserModel } from "@antelopejs/interface-dms/auth/db";
import { describe, expect, it, vi } from "vitest";
import { SaasPlatformOwnersController } from "../src/routes/platformOwner/platform-owners";
import { createUser, useDmsAuth } from "./helpers/dms";
import { useMongoDatabase } from "./helpers/mongo";
import { implementNotificationCore } from "./helpers/notification-core";

useMongoDatabase();
useDmsAuth();
implementNotificationCore();

const REQUESTS = 2;

/** Holds the first count of each request until both have counted. */
function countTogether(userModel: UserModel): void {
  const count = userModel.countOwnersExcluding.bind(userModel);
  let counted = 0;
  let release: () => void = () => undefined;
  const both = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.spyOn(userModel, "countOwnersExcluding").mockImplementation(
    async (excluded) => {
      const others = await count(excluded);
      counted += 1;
      if (counted === REQUESTS) release();
      if (counted <= REQUESTS) await both;
      return others;
    },
  );
}

describe("two platform admins demoting each other at once", () => {
  it("leaves the platform one admin", async () => {
    const first = await createUser({ owner: true });
    const second = await createUser({ owner: true });
    const userModel = GetModel(UserModel);
    countTogether(userModel);
    const controller = Object.assign(new SaasPlatformOwnersController(), {
      userModel,
    });

    await Promise.allSettled([
      controller.demote(first, second._id),
      controller.demote(second, first._id),
    ]);

    expect(await userModel.countOwnersExcluding([])).toBeGreaterThanOrEqual(1);
  });
});
