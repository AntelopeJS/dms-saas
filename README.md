<a href="https://github.com/AntelopeJS/dms"><img data-illustration src="./.github/readme/strip.svg" width="100%" alt="DMS SAAS: part of AntelopeJS DMS, the open-source back office. A glowing button reads Star AntelopeJS DMS."></a>

<div align="center">

# `@antelopejs/dms-saas`

<a href="https://www.npmjs.com/package/@antelopejs/dms-saas"><img alt="npm" src="https://img.shields.io/npm/v/@antelopejs/dms-saas?style=for-the-badge&labelColor=000000&color=000000" data-illustration></a> <a href="./LICENSE"><img alt="License" src="https://img.shields.io/npm/l/@antelopejs/dms-saas?style=for-the-badge&labelColor=000000&color=000000" data-illustration></a> <a href="https://discord.gg/g4pFt6eXqu"><img alt="Discord" src="https://img.shields.io/badge/Discord-18181B?logo=discord&style=for-the-badge&color=000000" data-illustration></a> <a href="https://dms.antelopejs.com/docs/modules/saas"><img alt="Documentation" src="https://img.shields.io/badge/Docs-18181B?style=for-the-badge&color=000000" data-illustration></a> <a href="https://github.com/AntelopeJS/dms"><img data-illustration alt="Star AntelopeJS DMS" src="https://img.shields.io/github/stars/AntelopeJS/dms?label=Star%20AntelopeJS%20DMS&style=for-the-badge&labelColor=000000&color=000000&logo=github"></a>

**Turn a multi-tenant [AntelopeJS DMS](https://github.com/AntelopeJS/dms) into a SaaS, with self-service sign-up, plans that cap what each workspace can do, and Stripe billing.**

<p align="center">
<a href="https://dms-demo.antelopejs.com/modules/saas">Try it in the live demo</a> · <a href="https://dms.antelopejs.com/docs/modules/saas">Documentation</a> · <a href="https://github.com/AntelopeJS/dms#modules">All modules</a>
</p>

</div>

![The SaaS dashboard of the Helio demo: what needs attention, recurring revenue, paid invoices and workspaces by status](./packages/dms-saas/docs/images/captures/dashboard.webp)

## What it does

- Adds public pricing and registration screens, legal pages, and a completion screen for OAuth sign-ins.
- Defines plans whose permissions cap what each workspace can do, with features, limits, trials and seat pricing.
- Bills through Stripe: checkout, subscriptions, invoices, credit notes, refunds and Stripe Tax, with plans kept in sync.
- Gives workspace owners their settings: general, members, billing and data export.
- Gives the platform owner a back office: workspaces, users, segments, plan migrations, billing rules and legal documents.

## Install

Run the AntelopeJS CLI from the root of a project that loads `@antelopejs/dms` in multi-tenant mode, with a database module, an e-mail module and a file storage:

```bash
ajs project modules add @antelopejs/dms-saas
```

## Quick start

Give the module its Stripe keys from the environment:

```ts fragment
// antelope.config.ts
import { defineConfig } from "@antelopejs/interface-core/config";

export default defineConfig({
  name: "my-saas",
  envOverrides: {
    STRIPE_SECRET_KEY: "modules.dms-saas.config.stripe.secretKey",
    STRIPE_PUBLISHABLE_KEY: "modules.dms-saas.config.stripe.publishableKey",
    STRIPE_WEBHOOK_SECRET: "modules.dms-saas.config.stripe.webhookSecret",
  },
  modules: {
    "dms-saas": {
      source: { type: "package", package: "@antelopejs/dms-saas", version: "^0.21.0" },
      config: {
        stripe: {
          secretKey: "sk_test_placeholder",
          publishableKey: "pk_test_placeholder",
          webhookSecret: "whsec_...",
        },
      },
    },
    // dms, api, mongodb, auth-jwt, nodemailer, file-storage-local, ...
  },
});
```

Then point a Stripe webhook at `https://<api>/api/saas/webhooks/stripe`, and publish a free plan in **Modules › SaaS › Plans**. Registration opens every workspace on that plan. With placeholder keys, the module still runs, and the blocks that need Stripe say so. Without a usable secret key, registration takes no card, and its screens drop their card step once they have loaded the plan.

## Compatibility

The module also needs a DMS backend in a release that implements the `@antelopejs/interface-dms` range in the [module README compatibility block](packages/dms-saas/README.md#compatibility), and the `@antelopejs/dms-frontend` renderer in the range its frontend module declares in `engines["@antelopejs/dms-frontend"]` of `packages/dms-saas/frontend-vue/package.json`. The `ajs dms` CLI refuses to build it with a renderer outside that range. The database adapter must be `@antelopejs/mongodb` 1.8.10 or later: earlier releases answer the invoice reads wrong.

The module calls Stripe with the API version `2026-08-26.dahlia`. Before upgrading an existing database, read [Upgrading](https://dms.antelopejs.com/docs/modules/saas/faq#upgrading).

## Packages

| Package | Directory | Role |
| --- | --- | --- |
| [`@antelopejs/dms-saas`](https://www.npmjs.com/package/@antelopejs/dms-saas) | [`packages/dms-saas`](./packages/dms-saas) | The module: public screens, plans, billing, workspace settings and back office. |
| [`@antelopejs/interface-dms-saas`](https://www.npmjs.com/package/@antelopejs/interface-dms-saas) | [`packages/interface-dms-saas`](./packages/interface-dms-saas) | The extension points modules use to build on `@antelopejs/dms-saas`. |

## Documentation

- [Introduction and install](https://dms.antelopejs.com/docs/modules/saas/introduction)
- [Configuration](https://dms.antelopejs.com/docs/modules/saas/configuration)
- [Workspaces and users](https://dms.antelopejs.com/docs/modules/saas/workspaces)
- [Plans and features](https://dms.antelopejs.com/docs/modules/saas/plans)
- [Stripe](https://dms.antelopejs.com/docs/modules/saas/stripe)
- [Operations](https://dms.antelopejs.com/docs/modules/saas/operations)
- [Extending](https://dms.antelopejs.com/docs/modules/saas/extending)
- [Lifecycle and usage billing](https://dms.antelopejs.com/docs/modules/saas/lifecycle-and-billing)
- [Troubleshooting](https://dms.antelopejs.com/docs/modules/saas/faq)

The guide's sources live in [`packages/dms-saas/docs`](./packages/dms-saas/docs). The module ships the `dms-saas` Claude Code skill in [`packages/dms-saas/skills`](./packages/dms-saas/skills), declared under `antelopeJs.skills`.

## Contributing

Read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull request. One install from the repository root covers the module, the interface and the shipped Vue frontend. The root lockfile covers this workspace, and the frontend keeps its own lockfile for standalone consumers. The [playground](#playground) is not a workspace package and has its own lockfile.

```bash
pnpm install --frozen-lockfile
pnpm build
# Only for local playground development:
pnpm --dir packages/dms-saas/playground install --frozen-lockfile --ignore-workspace
cd packages/dms-saas
pnpm dev            # playground backend on http://localhost:5010
pnpm frontend:dev   # dashboard on http://localhost:3001, in a second terminal
pnpm --dir ../.. run checks  # typecheck, lint, format, knip, tests, size, suppressions, sync
pnpm test:unit     # the Vitest suite, against an in-memory MongoDB
pnpm test:frontend  # builds the client, SSR and e-mail bundles with the DMS frontend source and typechecks them
```

### Playground

The playground runs the module with sample customers on every screen. It connects to MongoDB at `mongodb://localhost:27017`, unless you set `MONGO_URL` in the environment or in `packages/dms-saas/playground/.env`. The Stripe keys go in the same file, which is never committed. [`.env.example`](./packages/dms-saas/playground/.env.example) lists every variable.

On its first start against an empty database, it writes its data set from `playground/src/seed`: features, plans, workspaces in every billing state, invoices, credit notes, plan migrations, segments and legal documents. Drop the database to start over. Sign in as `admin@example.com` with the password `Playground-Admin-1!`. This account is a platform admin and owns the `acme` workspace. The other seeded accounts have the same password.

The Stripe ids of the data set are made up, so an action that calls Stripe fails on these workspaces. The scheduled jobs still apply to them: they suspend the past-due workspace and delete the cancelled one after their delays. To try the payment flows, set Stripe test keys and run `pnpm stripe:webhooks` in `packages/dms-saas`.

<details>
<summary>Repository notes</summary>

- The module registers its `frontend-vue` layer with the Vue renderer. The layer keeps the `DmsSaas*` component names, the `auth/no-workspace` page override, client-only displays, global guards and the English and French catalogs. The public module configuration is published under `public.dmsSaas`. The Stripe secret key and webhook secret never reach the frontend.
- Frontend source verification runs through `@antelopejs/dms-frontend` and the DMS frontend source shipped in the published `@antelopejs/dms` package. It needs no sibling checkout.
- Sign-in with GitHub and Google in the playground reads `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. The button of a provider appears once both of its values are set, with `http://localhost:3001/auth/oauth/<provider>/callback` as its callback URL.
- The module implements the interface, so it depends on it through `>=<interface version> <0.<minor + 1>.0`. Release the interface on its own workflow before the module.

</details>

## Part of AntelopeJS DMS

This module installs into [AntelopeJS DMS](https://github.com/AntelopeJS/dms), the open-source back office. Every module adds its pages to the same dashboard, behind the same sign-in and roles.

<!-- antelopejs-dms-modules:start -->

| Module                                                                   | What it adds                                                                                                                              |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [`dms-assistant`](https://github.com/AntelopeJS/dms-assistant)           | An assistant chat in the dashboard and its onboarding, on your own coding agent (Claude Code, Codex, Gemini CLI, Copilot CLI or OpenCode) |
| [`dms-database`](https://github.com/AntelopeJS/dms-database)             | Schemas, relation diagrams, a data browser and a query console                                                                            |
| [`dms-api`](https://github.com/AntelopeJS/dms-api)                       | API health, request logs, per-route statistics and a request tester                                                                       |
| [`dms-automation`](https://github.com/AntelopeJS/dms-automation)         | Node-graph automations on schedules, webhooks and DMS events, with a trace for every run                                                  |
| [`dms-mailing`](https://github.com/AntelopeJS/dms-mailing)               | E-mail templates in a block editor, versions, a send log and delivery metrics                                                             |
| [`dms-lang`](https://github.com/AntelopeJS/dms-lang)                     | Translation coverage, a translation matrix and a translation queue                                                                        |
| [`dms-media`](https://github.com/AntelopeJS/dms-media)                   | A media library with folders, per-folder permissions, image sizes and light editing                                                       |
| [`dms-saas`](https://github.com/AntelopeJS/dms-saas)                     | Self-service sign-up, plans that gate features, and Stripe billing                                                                        |
| [`dms-marketing`](https://github.com/AntelopeJS/dms-marketing)           | Traffic, conversion funnels with A/B splits and click heatmaps, without cookies                                                           |
| [`dms-antelope-cloud`](https://github.com/AntelopeJS/dms-antelope-cloud) | Publishes a project to Antelope Cloud                                                                                                     |
| [`dms-frontend`](https://github.com/AntelopeJS/dms-frontend)             | The `ajs dms` CLI, the Vue renderer and the SDK every frontend module builds on                                                           |

<!-- antelopejs-dms-modules:end -->

## License

[Apache-2.0](./LICENSE)

## Requirements

<!-- antelopejs-docs-node:start -->

This package requires Node.js `>=24`.
<!-- antelopejs-docs-node:end -->
