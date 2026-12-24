<div align="center">

# `@antelopejs/dms-saas`

<a href="https://www.npmjs.com/package/@antelopejs/dms-saas"><img alt="npm" src="https://img.shields.io/npm/v/@antelopejs/dms-saas?style=for-the-badge&labelColor=000000&color=000000" data-illustration></a>
<a href="./LICENSE"><img alt="License" src="https://img.shields.io/npm/l/@antelopejs/dms-saas?style=for-the-badge&labelColor=000000&color=000000" data-illustration></a>
<a href="https://discord.gg/g4pFt6eXqu"><img alt="Discord" src="https://img.shields.io/badge/Discord-18181B?logo=discord&style=for-the-badge&color=000000" data-illustration></a>
<a href="https://dms.antelopejs.com/docs/modules/saas"><img alt="Documentation" src="https://img.shields.io/badge/Docs-18181B?style=for-the-badge&color=000000" data-illustration></a>

Sign-up, plans, Stripe billing and a back office for a multi-tenant AntelopeJS DMS.

</div>

![The SaaS dashboard of the Helio demo: what needs attention, recurring revenue, paid invoices and workspaces by status](./docs/images/captures/dashboard.webp)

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

```ts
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

<!-- antelopejs-docs-compat:start -->

| Package                                     | Supported                                                             | Tested with                                                           |
| ------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `@antelopejs/interface-api`                 | `~0.4.0`                                                              | `0.4.0`                                                               |
| `@antelopejs/interface-api-util`            | `~0.4.0`                                                              | `0.4.0`                                                               |
| `@antelopejs/interface-core`                | `~0.5.2`                                                              | `0.5.5`                                                               |
| `@antelopejs/interface-data-api`            | `~0.9.2`                                                              | `0.9.2`                                                               |
| `@antelopejs/interface-database`            | `~0.4.6`                                                              | `0.4.6`                                                               |
| `@antelopejs/interface-database-decorators` | `~0.6.0`                                                              | `0.6.0`                                                               |
| `@antelopejs/interface-dms`                 | `https://pkg.pr.new/AntelopeJS/dms/@antelopejs/interface-dms@25436f3` | `https://pkg.pr.new/AntelopeJS/dms/@antelopejs/interface-dms@25436f3` |
| `@antelopejs/interface-dms-automation`      | `~0.7.5`                                                              | `0.7.5`                                                               |
| `@antelopejs/interface-dms-saas`            | `~0.17.0`                                                             | `0.17.0`                                                              |
| `@antelopejs/interface-email`               | `~0.2.2`                                                              | `0.2.3`                                                               |
| `@antelopejs/interface-file-storage`        | `~0.1.8`                                                              | `0.1.11`                                                              |

<!-- antelopejs-docs-compat:end -->

The module also needs a DMS backend in a release that implements the `@antelopejs/interface-dms` range in the table above, and the `@antelopejs/dms-frontend` renderer in the range its frontend module declares in `engines["@antelopejs/dms-frontend"]` of `frontend-vue/package.json`, `>=0.13.0 <0.14.0`. The `ajs dms` CLI refuses to build it with a renderer outside that range, so a project that locks `@antelopejs/dms-frontend` below 0.13.0 must raise it first (the floor was 0.11.18). The database adapter must be `@antelopejs/mongodb` 1.8.10 or later: earlier releases answer the invoice reads wrong. The module runs on the `@antelopejs/core` 1.26 line, so the project locks `@antelopejs/interface-database` 0.4.5 or later and `@antelopejs/interface-database-decorators` 0.6.0 or later.

The module calls Stripe with the API version `2026-08-26.dahlia`. Before upgrading an existing database, read [Upgrading](https://dms.antelopejs.com/docs/modules/saas/faq#upgrading).

## Documentation

- [Introduction](https://dms.antelopejs.com/docs/modules/saas/introduction)
- [Installation](https://dms.antelopejs.com/docs/modules/saas/installation)
- [Configuration](https://dms.antelopejs.com/docs/modules/saas/configuration)
- [Usage](https://dms.antelopejs.com/docs/modules/saas/usage/public-screens)
- [Extending](https://dms.antelopejs.com/docs/modules/saas/extending)
- [FAQ](https://dms.antelopejs.com/docs/modules/saas/faq)
- [Stripe](https://dms.antelopejs.com/docs/modules/saas/stripe)
- [Operations](https://dms.antelopejs.com/docs/modules/saas/operations)

The guide's sources live in [`packages/dms-saas/docs`](https://github.com/AntelopeJS/dms-saas/tree/main/packages/dms-saas/docs). The module ships the `dms-saas` Claude Code skill in [`packages/dms-saas/skills`](https://github.com/AntelopeJS/dms-saas/tree/main/packages/dms-saas/skills), declared under `antelopeJs.skills`.

## Contributing

This package lives in the [`AntelopeJS/dms-saas`](https://github.com/AntelopeJS/dms-saas) pnpm workspace, next to `@antelopejs/interface-dms-saas`. Read [CONTRIBUTING.md](https://github.com/AntelopeJS/dms-saas/blob/main/CONTRIBUTING.md) and the [repository README](https://github.com/AntelopeJS/dms-saas#contributing) for the development commands.

## License

[Apache-2.0](./LICENSE)

## Requirements

<!-- antelopejs-docs-node:start -->

This package requires Node.js `>=24`.
<!-- antelopejs-docs-node:end -->
