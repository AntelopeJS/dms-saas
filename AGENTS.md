# dms-saas

## Layout

A pnpm workspace with two published packages. The root holds the tool configs, the CI workflows and the `e2e/` suite.

| Path                             | What it is                                                                                                                  |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `packages/dms-saas`              | `@antelopejs/dms-saas`, the module: sources, Vitest suite (`test/`), skills, docs                                         |
| `packages/dms-saas/frontend-vue` | The Vue layer, shipped as source. oxlint lints it like the rest, ESLint (`antelopeNuxtConfig`) adds the Vue rules and the type-aware rules on `.vue` script blocks, `@antelopejs/dms-eslint-plugin` adds the design-system rules (`dms/*`), and Prettier formats it. Its `tsconfig.json` extends the types `pnpm --filter @antelopejs/dms-saas types:prepare` writes to `packages/dms-saas/.dms-types`. It keeps a lockfile for standalone consumers |
| `packages/dms-saas/playground`   | An AntelopeJS project that runs the module against MongoDB. Not a workspace package: it has its own lockfile and a hoisted linker, so install it with `--ignore-workspace` |
| `packages/interface-dms-saas`    | `@antelopejs/interface-dms-saas`, the extension points other modules import                                                |
| `e2e`                            | The journeys as a Playwright suite, through the kit of `@antelopejs/dms/e2e`: `journeys.config.ts` declares the run, `playground/` is the project it starts, `feature-map/` maps each feature to the source it covers |

The module's typecheck and oxlint's type-aware rules resolve the interface through its built `dist`, so the root `typecheck` script is the build of both packages, and `lint` runs after it. Type-aware lint reads the Vue layer through `.dms-types`, which `lint` writes first. `types:prepare` keeps a `.dms-types` written from the same layers and lockfile, and takes about 45 s otherwise. Run `pnpm build` and `pnpm --filter @antelopejs/dms-saas types:prepare` after `pnpm install`: without a `dist` or `.dms-types`, the pre-commit lint hook reports false type errors, `check:exports` fails, and the Vitest suites that import the Vue layer cannot load its tsconfig.

## Versioning

- The module implements the interface, so it depends on it through `>=<interface version> <0.<minor + 1>.0` (`workspace:~` packs to that). Both packages release through `release.yml`: release the interface before the module.
- `packages/dms-saas/frontend-vue/package.json` pins the `@antelopejs/dms-frontend` minor it builds against in `engines`. Move it together with the `@antelopejs/dms-frontend` range in `packages/dms-saas/package.json` and `packages/dms-saas/playground/package.json`, and the compatibility table in `README.md`.

## Invariant checks

`pnpm lint` runs `node packages/dms-saas/scripts/checks/index.mts`, the rules over many files: the locale catalogs (each key declared in one file, every locale with the reference keys and placeholders, no empty message, the keys screens read, both forms of a seat count), locale keys nothing reads, components drawing several roots without `inheritAttrs: false`, which frontend reads may hold a server render, and the feature map of `e2e/feature-map/` (every tracked user-facing file in a feature's globs, every feature with its journeys file). It prints only what failed. Add a rule there, not a test that reads sources.

`pnpm lint` then ends with the DMS's `check-api-error-presentation.mjs`, which refuses a toast that shows an API error without `useApiErrorPresenter`.

## What `pnpm run checks` does not run

- Prettier on `frontend-vue`. `pnpm format` applies it; nothing checks it.
- The documentation check: Markdown links and the code examples in the READMEs and `docs` folders, typechecked through `packages/interface-dms-saas/tsconfig.docs.json`. Only the `checks` CI job runs it, with the file list in `.github/workflows/ci.yml`.
- The test files' typecheck. `packages/dms-saas/tsconfig.json` covers `src` only, and Vitest strips types without checking them. CI runs it in the `test-types` job: build the interface, then `pnpm --dir packages/dms-saas exec antelopejs-tsc --noEmit -p test`. `test/tsconfig.json` excludes the tests that reach a frontend composable reading the DMS auto-imports, which only exist in the workspace `test:frontend` builds. `test/tsconfig.frontend-auto-imports.json`, which `test/tsconfig.json` references, lists them so type-aware lint still reads them; nothing typechecks them. A new test that reaches such a composable fails the job until it is on both lists.
- The playground's typecheck (oxlint still lints it). `pnpm --filter @antelopejs/dms-saas dev` transpiles it with `--noCheck`. CI runs it in the `playground` job. Run `pnpm build`, then `pnpm install --dir packages/dms-saas/playground --ignore-workspace --frozen-lockfile`, then `pnpm --dir packages/dms-saas/playground exec antelopejs-tsc --noEmit -p .`.

The Vitest suite's first run downloads mongod 8.0.8 (about 200 MB) into `~/.cache/mongodb-binaries`.

## Running journeys more than once

A command that runs journeys, `pnpm e2e` or `vitest run --project journeys`, starts a run of its own first, over a minute before the first test. To repeat journeys, hold one run: keep `node e2e/hold.mjs` running in another terminal (in an Amp orb, `amp orb service start journeys --command 'node e2e/hold.mjs'`), and set the `DMS_E2E_RUN` it prints for each test command.

- Run one test command at a time on a held run, and `pnpm e2e` with `--workers=1`.
- After a change in a `src` folder, run `pnpm build`: the next test starts a backend on that build. After a change in `frontend-vue` or `e2e/playground`, restart `node e2e/hold.mjs`, which keeps the dashboard and the playground it built.

<!-- antelopejs-guardrails:start -->
<!-- Managed by @antelopejs/tooling-configs. `antelopejs-sync` rewrites everything between these markers; write repository-specific guidance outside them. -->

## Guardrails

CI runs `pnpm run checks` in full on every pull request and reports what failed. The commit hook formats and lints the staged files. Locally, check only what you touched, one test file and not the suite, as the [`verify-changes`](.agents/skills/verify-changes/SKILL.md) skill says.

### Comments

Say it in code: a constraint in a type, a lint rule or a test, a public item's contract in TSDoc. Other comments are lint directives naming their rules, `@ts-expect-error <reason>`, `SAFETY: <reason>` above a type assertion, and license or tool directives. A reason states what the code does now.

### Tests

Each test names the wrong implementation it fails on, or is deleted. Drive behaviour through the public interface. An invariant over many files is a lint rule.

### Review

No tool checks these:

- A type guard checks the nested elements and values it claims.
- A no-upward import rule rejects same-tier peers; probe it with an import.
- A finding only an evasion or a patched internal can trigger goes under Attention and never blocks.

### Suppressions

`guardrails.suppressions.json` caps lint directives, `@ts-expect-error`, `SAFETY:` comments and rules a lint config turns off. Over a cap, fix the code or remove another suppression of that kind; only the operator raises a number. After removing suppressions, run `pnpm run suppressions:update` and commit the file.

### Budgets

`guardrails.budgets.json` holds performance budgets, every number a ceiling the tests read. Bring a measurement back under its budget; a pull request that raises one fails `checks` unless a commit message or the pull request body has a `Budget-Raise: <reason>` line.

<!-- antelopejs-guardrails:end -->
