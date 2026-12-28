import { deflateSync } from "node:zlib";
import { expect } from "@playwright/test";
import { guarded } from "../guard.mjs";
import { memberJourneys } from "./parts/workspace-members.mjs";
import { allPermissionIds, check, createPlan, holdsValue, list, pick, register, saas, text } from "../saas.mjs";

/** @typedef {import("../saas.mjs").Ctx} Ctx */

const LOGO_SIZE_PX = 16;

/**
 * A square PNG of one colour.
 *
 * @param {[number, number, number]} rgb The colour
 * @returns {Buffer} The PNG bytes
 */
function solidPng(rgb) {
  /** @type {(type: string, data: Buffer) => Buffer} */
  const chunk = (type, data) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(LOGO_SIZE_PX, 0);
  header.writeUInt32BE(LOGO_SIZE_PX, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: LOGO_SIZE_PX }, () => Buffer.from(rgb))]);
  const pixels = Buffer.concat(Array.from({ length: LOGO_SIZE_PX }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * @param {Buffer} bytes The bytes
 * @returns {number} Their CRC-32, as PNG chunks carry it
 */
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * @param {string} url A file URL
 * @returns {Promise<number>} The status it answers
 */
async function fileStatus(url) {
  const answer = await fetch(url);
  return answer.status;
}

/**
 * Waits for the sidebar's workspace switcher to draw a workspace name: its skeleton draws none.
 *
 * @param {import("../saas.mjs").Tab} tab The tab
 * @param {string} name The workspace name
 * @param {number} timeoutMs How long to wait
 * @returns {Promise<import("../saas.mjs").Check>} The check
 */
async function switcherShows(tab, name, timeoutMs) {
  const trigger = tab.locator({ role: "button", name: "Switch workspace" });
  const label = `the switcher draws ${name}`;
  try {
    await expect(trigger).toContainText(name, { timeout: timeoutMs });
    return check(label, true, name);
  } catch {
    return check(label, false, await trigger.innerText({ timeout: 1_000 }).catch(() => "no switcher, only its skeleton"));
  }
}

/** Settings › Workspace: the General page's logo, rename and deletion, the workspace list, and an operator's suspension as the workspace lives it. */
export const journeys = guarded([
  {
    id: "an-owner-sets-replaces-and-removes-the-workspace-logo",
    tag: "@smoke",
    title: "the owner uploads, replaces and removes the workspace logo on the General page, the switcher follows each save without a reload, and a replaced or removed file is deleted",
    entryPoint: "Settings › Workspace › General, PUT /api/saas/workspaces/current, GET /api/saas/workspaces/mine",
    async run(/** @type {Ctx} */ ctx) {
      await createPlan(ctx, "free", { name: { en: "Free" }, permissions: await allPermissionIds(ctx) });
      await register(ctx, "brander", { workspaceName: "Logo Co" });
      const switcherLogo = () => saas(ctx, "the switcher's workspaces", "GET", "/workspaces/mine", { as: "brander" });
      const before = await switcherLogo();
      await ctx.verify("a workspace without a logo shows its initial", [check("logoUrl is null", list(before.body).length === 1 && pick(list(before.body)[0], "logoUrl") === null, before.body)]);

      const tab = await ctx.tab("brander");
      await tab.signIn("brander");
      await tab.goto("/settings/workspace/general");
      await ctx.verify("the General page offers the logo field", [tab.shows(/Shown in the workspace switcher/, { timeoutMs: 60_000 })], { critical: true });
      await tab.page.evaluate(() => {
        document.documentElement.dataset.journeyDocument = "kept";
      });
      const trigger = tab.page.locator('button[aria-label="Switch workspace"] img');
      /** @type {(button: RegExp, name: string, rgb: [number, number, number]) => Promise<void>} */
      const chooseLogo = async (button, name, rgb) => {
        const [chooser] = await Promise.all([tab.page.waitForEvent("filechooser", { timeout: 30_000 }), tab.page.getByRole("button", { name: button }).last().click()]);
        await chooser.setFiles({ name, mimeType: "image/png", buffer: solidPng(rgb) });
      };
      /** @type {(label: string) => Promise<void>} */
      const save = async (label) => {
        await tab.click({ role: "button", name: "Save changes" });
        await ctx.verify(`${label} is saved`, [tab.shows(/Workspace saved\./)], { critical: true });
      };

      await chooseLogo(/^Drop an image/, "first.png", [13, 148, 136]);
      await save("the upload");
      const uploaded = await saas(ctx, "the workspace after the upload", "GET", "/workspaces/current", { as: "brander" });
      const firstKey = text(uploaded.body, "logo", "key");
      const firstUrl = text(list((await switcherLogo()).body)[0], "logoUrl");
      await trigger.waitFor({ state: "visible" }).catch(() => undefined);
      await ctx.verify("the upload is stored and the switcher shows it at once", [
        check("the workspace stores an image key", firstKey.startsWith("workspace-logos/"), uploaded.body),
        check("the switcher lists its URL", firstUrl.endsWith(encodeURIComponent(firstKey)) || firstUrl.endsWith(firstKey), firstUrl),
        check("the switcher draws it", (await trigger.getAttribute("src").catch(() => null)) === firstUrl, firstUrl),
        check("the file answers 200", (await fileStatus(firstUrl)) === 200, firstUrl),
      ]);

      await chooseLogo(/^Replace$/, "second.png", [234, 88, 12]);
      await save("the replacement");
      const secondUrl = text(list((await switcherLogo()).body)[0], "logoUrl");
      await tab.page.waitForFunction((url) => document.querySelector('button[aria-label="Switch workspace"] img')?.getAttribute("src") === url, secondUrl).catch(() => undefined);
      await ctx.verify("the replacement takes the logo's place and deletes the old file", [
        check("the switcher lists another URL", secondUrl !== "" && secondUrl !== firstUrl, secondUrl),
        check("the switcher draws it", (await trigger.getAttribute("src").catch(() => null)) === secondUrl, secondUrl),
        check("the replaced file answers 404", (await fileStatus(firstUrl)) === 404, firstUrl),
      ]);

      await tab.page.getByRole("button", { name: "Delete", exact: true }).last().click();
      await save("the removal");
      const removed = await saas(ctx, "the workspace after the removal", "GET", "/workspaces/current", { as: "brander" });
      const after = await switcherLogo();
      await ctx.verify("the removal brings the initial back and deletes the file", [
        check("the workspace stores no logo", pick(removed.body, "logo") === null, removed.body),
        check("the switcher lists no URL", pick(list(after.body)[0], "logoUrl") === null, after.body),
        tab.visible({ role: "button", name: "Switch workspace" }),
        check("the switcher draws no image", (await trigger.count()) === 0, await trigger.count()),
        check("the removed file answers 404", (await fileStatus(secondUrl)) === 404, secondUrl),
        check("every save kept the same document", (await tab.page.evaluate(() => document.documentElement.dataset.journeyDocument)) === "kept", "the marker set on the document before the first save"),
      ]);
    },
  },
  {
    id: "an-owner-renames-the-workspace-on-the-general-page-and-the-switcher-follows",
    tag: "@smoke",
    title: "the owner types a new name on the General page and saves it, and after a reload the form, the switcher and the workspace list read it",
    entryPoint: "Settings › Workspace › General, PUT /api/saas/workspaces/current, GET /api/saas/workspaces/mine",
    async run(/** @type {Ctx} */ ctx) {
      await createPlan(ctx, "free", { name: { en: "Free" }, permissions: await allPermissionIds(ctx) });
      const owner = await register(ctx, "form-renamer", { workspaceName: "Before Co" });
      const tab = await ctx.tab("form-renamer");
      await tab.signIn("form-renamer");
      await tab.goto("/settings/workspace/general");
      await ctx.verify("the General page offers the name field with the current name", [tab.shows(/Shown in the workspace switcher/, { timeoutMs: 60_000 }), holdsValue(tab, { role: "textbox", name: "Workspace name" }, "Before Co")], { critical: true });
      await tab.fill({ role: "textbox", name: "Workspace name" }, "After Co");
      await tab.click({ role: "button", name: "Save changes" });
      await ctx.verify("the save is acknowledged", [tab.shows(/Workspace saved\./, { timeoutMs: 30_000 })], { critical: true });
      await tab.reload();
      await ctx.verify("after a reload the page draws the new name", [tab.shows(/Download a full copy of After Co before deleting it/, { timeoutMs: 60_000 }), holdsValue(tab, { role: "textbox", name: "Workspace name" }, "After Co")]);
      const switcher = await tab.locator({ role: "button", name: "Switch workspace" }).innerText();
      const mine = await saas(ctx, "the workspaces of the account", "GET", "/workspaces/mine", { as: "form-renamer" });
      const current = await saas(ctx, "the current workspace", "GET", "/workspaces/current", { as: "form-renamer" });
      await ctx.verify("the switcher, the workspace list and the API read the new name", [
        check("the switcher draws After Co and not Before Co", switcher.includes("After Co") && !switcher.includes("Before Co"), switcher),
        check("the list holds this workspace only, as After Co", list(mine.body).length === 1 && text(list(mine.body)[0], "name") === "After Co", mine.body),
        check("the current workspace keeps its id under the new name", text(current.body, "_id") === owner.tenantId && text(current.body, "name") === "After Co", current.body),
      ]);
    },
  },
  {
    id: "an-owner-creates-a-workspace-only-after-accepting-the-legal-documents",
    tag: "@smoke",
    title: "the API refuses a creation without the acceptance, the Create workspace form opens unticked and refuses Enter and the button with a message under the checkbox, and once ticked it opens the new workspace",
    entryPoint: "Sidebar › Switch workspace › Create workspace, POST /api/saas/workspaces",
    async run(/** @type {Ctx} */ ctx) {
      const free = await createPlan(ctx, "free", { name: { en: "Free" }, permissions: await allPermissionIds(ctx) });
      await register(ctx, "founder", { workspaceName: "First Co" });
      const workspaceNames = async () => list((await saas(ctx, "the workspaces of the account", "GET", "/workspaces/mine", { as: "founder" })).body).map((workspace) => text(workspace, "name")).sort();
      const unaccepted = await saas(ctx, "create a workspace without the acceptance", "POST", "/workspaces", { as: "founder", body: { workspaceName: "Unaccepted Co", planId: free.id } });
      await ctx.verify("the API refuses a creation without the acceptance", [check("400 saas.errors.workspace.legal_acceptance_required", unaccepted.status === 400 && JSON.stringify(unaccepted.body).includes("saas.errors.workspace.legal_acceptance_required"), unaccepted.body)]);

      const tab = await ctx.tab("founder");
      await tab.signIn("founder");
      await ctx.verify("the switcher shows the first workspace", [switcherShows(tab, "First Co", 60_000)], { critical: true });
      await tab.click({ role: "button", name: "Switch workspace" });
      await tab.click({ role: "button", name: "Create workspace" });
      const dialog = { role: "dialog", name: "Create a workspace" };
      const acceptance = tab.locator({ role: "checkbox", name: /I accept the Terms and conditions and the Privacy policy/, within: dialog });
      const refusal = /You must accept the terms and conditions and the privacy policy\./;
      await tab.fill({ role: "textbox", name: "Workspace name", within: dialog }, "Second Co");
      await ctx.verify("the form opens with the checkbox unticked and no message", [check("unticked", (await acceptance.isChecked()) === false, await acceptance.isChecked()), tab.shows(refusal, { not: true })]);

      await tab.press("Enter", { role: "textbox", name: "Workspace name", within: dialog });
      await ctx.verify("Enter is refused with a message under the checkbox", [tab.shows(refusal)]);
      await tab.check({ role: "checkbox", name: /I accept/, within: dialog });
      await ctx.verify("ticking the checkbox clears the message", [tab.shows(refusal, { not: true })]);
      await acceptance.uncheck();
      await tab.click({ role: "button", name: "Create Second Co on Free", within: dialog });
      await ctx.verify("the button is refused the same way and nothing is created", [tab.shows(refusal), check("the account still has its first workspace only", (await workspaceNames()).join() === "First Co", await workspaceNames())]);

      await tab.check({ role: "checkbox", name: /I accept/, within: dialog });
      await tab.click({ role: "button", name: "Create Second Co on Free", within: dialog });
      await ctx.verify("once ticked the form opens the new workspace", [switcherShows(tab, "Second Co", 60_000)], { critical: true });
      await ctx.verify("the account has both workspaces", [check("First Co and Second Co", (await workspaceNames()).join() === "First Co,Second Co", await workspaceNames())]);
    },
  },
  {
    id: "an-account-change-in-another-tab-leaves-the-switcher-listing-the-new-accounts-workspaces",
    title: "a tab shows the first account's dashboard, a second tab of the same browser signs in a second account, and once the first tab navigates its switcher lists the second account's workspace instead of loading forever",
    entryPoint: "Sidebar › Switch workspace, Switch account › Add an account, GET /api/saas/workspaces/mine",
    async run(/** @type {Ctx} */ ctx) {
      await createPlan(ctx, "free", { name: { en: "Free" }, permissions: await allPermissionIds(ctx) });
      await register(ctx, "first-account", { workspaceName: "First Co" });
      const second = await register(ctx, "second-account", { workspaceName: "Second Co" });
      const dashboard = await ctx.tab("first-account", "dashboard tab");
      await dashboard.signIn("first-account");
      await ctx.verify("the dashboard tab's switcher shows the first account's workspace", [switcherShows(dashboard, "First Co", 60_000)], { critical: true });
      const other = await ctx.tab("first-account", "other tab");
      await other.goto("/auth?from=accounts");
      await other.fill({ role: "textbox", name: "Email address" }, second.email);
      await other.fill({ role: "textbox", name: "Password" }, second.password);
      await other.click({ role: "button", name: "Login" });
      await ctx.verify("the other tab is signed in as the second account", [switcherShows(other, "Second Co", 60_000)], { critical: true });
      await dashboard.click({ role: "link", name: /go to homepage/ });
      await ctx.verify("the dashboard tab's switcher loads the second account's workspace", [switcherShows(dashboard, "Second Co", 30_000)], { critical: true });
      await dashboard.click({ role: "button", name: "Switch workspace" });
      await ctx.verify("the switcher lists the second account's workspace", [dashboard.visible({ role: "button", name: /Second Co.*1 member/ }, { timeoutMs: 15_000 })]);
    },
  },
  ...memberJourneys,
]);
