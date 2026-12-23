import { waitForHydration } from "../../guard.mjs";
import { allPermissionIds, check, createPlan, fixture, holdsValue, list, pick, saas, text } from "../../saas.mjs";

/** @typedef {import("../../saas.mjs").Ctx} Ctx */

const INTERVAL_ATTEMPTS = 20;

/**
 * Switches Pricing to a billing interval, clicking until its plan shows: a click before the page hydrated is lost.
 *
 * @param {import("../../saas.mjs").Tab} tab The tab on Pricing
 * @param {string} interval The interval's label
 * @param {string} plan The name of a paid plan sold on that interval alone
 * @returns {Promise<import("../../saas.mjs").Check>} Whether the plan's card shows
 */
async function showsInterval(tab, interval, plan) {
  const card = { role: "link", name: `Choose ${plan}` };
  for (let attempt = 1; attempt < INTERVAL_ATTEMPTS; attempt += 1) {
    await tab.click({ role: "radio", name: interval });
    const shown = await tab.visible(card, { timeoutMs: 1500 });
    if (shown.pass) return shown;
  }
  return tab.visible(card, { timeoutMs: 1500 });
}

/** The extras, sign-in completion and pricing journeys of the public feature. */
export const moreJourneys = [
  {
    id: "a-visitor-registers-through-the-form-and-signs-in-to-the-new-workspace",
    tag: "@smoke",
    title: "a visitor fills in /register without a card, is sent to sign in, signs in with the new account and finds a workspace named after them on the free plan",
    entryPoint: "/register, POST /api/saas/register, /auth, Settings › Workspace › General",
    async run(/** @type {Ctx} */ ctx) {
      const free = await createPlan(ctx, "free", { name: { en: "Free" }, permissions: await allPermissionIds(ctx) });
      await ctx.verify("a free plan is published", [check("POST /plans answers 200", free.answer.status === 200 && free.id !== "", free.answer.body)], { critical: true });
      const email = ctx.email("form-visitor");
      const password = ctx.password();
      const tab = await ctx.tab("anon", "register form");
      await tab.goto("/register");
      await ctx.verify("the register form is drawn and is interactive", [
        tab.shows(/Create your account/, { timeoutMs: 60_000 }),
        check("the form hydrated", await waitForHydration(tab), "the Show password toggle answers"),
      ], { critical: true });
      await ctx.verify("the register form has no card step", [tab.shows(/Saved securely by Stripe/, { not: true })], { critical: true });
      await tab.fill({ role: "textbox", name: "Full name" }, "Form Visitor");
      await tab.fill({ role: "textbox", name: "Email", exact: true }, email);
      await tab.fill({ role: "textbox", name: "Password", exact: true }, password);
      await tab.check({ role: "checkbox", name: /I accept the Terms and conditions/ });
      await tab.click({ role: "button", name: "Create my account" });
      await ctx.verify("the submitted form sends the visitor to sign in", [tab.at(/^\/auth/, { timeoutMs: 60_000 })], { critical: true });
      ctx.addAccount("form-visitor", { email, password });
      const mine = await saas(ctx, "the workspaces of the new account", "GET", "/workspaces/mine", { as: "form-visitor" });
      const plan = await saas(ctx, "the plan of the new workspace", "GET", "/tenant/plan", { as: "form-visitor" });
      await ctx.verify("the account owns one workspace named after the visitor, on the free plan", [
        check("one workspace, Form Visitor's workspace, owned", list(mine.body).length === 1 && text(list(mine.body)[0], "name") === "Form Visitor's workspace" && pick(list(mine.body)[0], "isOwner") === true, mine.body),
        check("the plan is the free plan", text(plan.body, "current", "_id") === free.id, plan.body),
        check("it is active", text(plan.body, "status") === "active", plan.body),
      ]);
      await tab.signIn("form-visitor");
      await tab.goto("/settings/workspace/general");
      await ctx.verify("the signed-in visitor sees the new workspace and its plan", [
        tab.shows(/Form Visitor's workspace/, { timeoutMs: 60_000 }),
        tab.visible({ role: "link", name: /^Plan Free/ }, { timeoutMs: 15_000 }),
        tab.visible({ role: "button", name: "Form Visitor" }, { timeoutMs: 15_000 }),
      ]);
    },
  },
  {
    id: "the-no-workspace-page-opens-with-a-workspace-name-built-from-the-accounts-name",
    title: "an account without a workspace opens the sign-in completion page with the workspace name filled in from its own name, in English and in French",
    entryPoint: "/auth/no-workspace",
    async run(/** @type {Ctx} */ ctx) {
      await createPlan(ctx, "free");
      const account = await fixture(ctx, "an account without a workspace", "POST", "/account-without-workspace", { email: ctx.email("grace"), name: "Grace", password: ctx.password() });
      const tab = await ctx.tab("anon");
      for (const { locale, label, name } of [
        { locale: "en", label: "Workspace name", name: "Grace's workspace" },
        { locale: "fr", label: "Nom de l'espace de travail", name: "Espace de travail de Grace" },
      ]) {
        await tab.page.context().addCookies([{ name: "dms_locale", value: locale, url: ctx.state.webUrl }]);
        await tab.goto(`/auth/no-workspace?token=${encodeURIComponent(text(account.body, "token"))}`);
        await ctx.verify(`the page opens with the name filled in (${locale})`, [holdsValue(tab, { role: "textbox", name: label }, name)]);
      }
    },
  },
  {
    id: "pricing-lists-plans-in-catalogue-order-with-the-documented-call-to-action",
    title: "/pricing orders plans by catalogue order whatever their price, and each card says Start free, Start N-day trial or Choose followed by the plan name",
    entryPoint: "GET /api/saas/pricing, /pricing",
    async run(/** @type {Ctx} */ ctx) {
      await createPlan(ctx, "starter", { order: 0, name: { en: "Starter" } });
      await createPlan(ctx, "premium", { order: 1, price: 20, name: { en: "Premium" } });
      await createPlan(ctx, "trialed", { order: 2, price: 9, trialDays: 14, name: { en: "Trialed" } });
      await createPlan(ctx, "basic", { order: 3, price: 5, name: { en: "Basic" } });
      const api = await saas(ctx, "the public catalogue", "GET", "/pricing", { as: "anon" });
      await ctx.verify("the catalogue follows the order, not the price", [check("Starter, Premium, Trialed, Basic", JSON.stringify(list(api.body, "plans").map((plan) => text(plan, "slug"))) === JSON.stringify(["starter", "premium", "trialed", "basic"]), api.body)]);
      const tab = await ctx.tab("anon");
      await tab.goto("/pricing");
      await ctx.verify("the page shows the cards in that order with their calls to action", [
        tab.shows(/Starter[\s\S]*Premium[\s\S]*Trialed[\s\S]*Basic/, { timeoutMs: 60_000 }),
        tab.shows(/Start free/, { timeoutMs: 10_000 }),
        tab.shows(/Start 14-day trial/, { timeoutMs: 10_000 }),
        tab.shows(/Choose Premium/, { timeoutMs: 10_000 }),
        tab.shows(/Choose Basic/, { timeoutMs: 10_000 }),
      ]);
    },
  },
  {
    id: "each-plan-of-a-shared-slug-opens-its-own-sign-up",
    title: "a monthly and a yearly plan stored under one slug each open their own sign-up, from the card and from the comparison table",
    entryPoint: "/pricing, /register",
    async run(/** @type {Ctx} */ ctx) {
      await createPlan(ctx, "free");
      await createPlan(ctx, "team", { order: 1, price: 20, name: { en: "Team Monthly" } });
      const yearly = await createPlan(ctx, "team-yearly", { order: 2, price: 200, interval: "year", name: { en: "Team Yearly" } });
      const shared = await saas(ctx, "store the yearly plan under the monthly plan's slug", "PUT", `/plans/${yearly.id}`, { body: { slug: "team" } });
      await ctx.verify("the two plans share a slug", [check("PUT answers 200", shared.status === 200, shared.body)], { critical: true });
      for (const { interval, name } of [
        { interval: "Monthly", name: "Team Monthly" },
        { interval: "Yearly", name: "Team Yearly" },
      ]) {
        for (const { place, link } of [
          { place: "card", link: { role: "link", name: `Choose ${name}` } },
          { place: "comparison", link: { role: "link", name: "Choose", exact: true, nth: 1 } },
        ]) {
          const tab = await ctx.tab("anon", `${interval} ${place}`);
          await tab.goto("/pricing");
          await ctx.verify(`${interval} shows ${name}`, [showsInterval(tab, interval, name)], { critical: true });
          await tab.click(link);
          await ctx.verify("the link leads to the sign-up", [tab.at(/^\/register$/, { timeoutMs: 60_000 })], { critical: true });
          await ctx.verify(`the ${place} under ${interval} opens the sign-up of ${name}`, [tab.shows(new RegExp(`You chose ${name}`), { timeoutMs: 30_000 })]);
        }
      }
    },
  },
];
