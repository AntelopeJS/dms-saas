# Changelog

## v0.19.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.18.0...interface-v0.19.0)

### 🚀 Enhancements

- Move to dms 0.34, with the corrections of the review ([#498](https://github.com/AntelopeJS/dms-saas/pull/498))

### 🔥 Performance

- **dms-saas:** Read the dashboard's activity through the payment date ([#476](https://github.com/AntelopeJS/dms-saas/pull/476))
- **interface-dms-saas:** Keep a segment's members when they did not change ([#481](https://github.com/AntelopeJS/dms-saas/pull/481))
- **crons:** Stop loading subscriptions that lack the field a job looks for ([#482](https://github.com/AntelopeJS/dms-saas/pull/482))

### 🩹 Fixes

- Correct the billing, sign-up and permission defects of the code review ([#468](https://github.com/AntelopeJS/dms-saas/pull/468))
- **billing:** Take Stripe events again after our own change, and refuse unpaid plan retirements ([#469](https://github.com/AntelopeJS/dms-saas/pull/469))
- **texts:** Correct six sentences and two links, publish the interface's TSDoc ([#495](https://github.com/AntelopeJS/dms-saas/pull/495))
- **back-office:** Read old rows, fill the exports, report a failed evaluation ([#493](https://github.com/AntelopeJS/dms-saas/pull/493))

### 🏡 Chore

- **deps:** Update pnpm to v10.34.10 ([#471](https://github.com/AntelopeJS/dms-saas/pull/471))

#### ⚠️ Breaking Changes

- Move to dms 0.34, with the corrections of the review ([#498](https://github.com/AntelopeJS/dms-saas/pull/498))

  - **Update this module together with `@antelopejs/dms` 0.34**,
  `@antelopejs/interface-dms` 0.24 and `@antelopejs/core` 1.27.2.
  - **Set `auth.trustedProxies` or `auth.clientIpHeader` before you update
  a project behind a proxy.** The card form now allows 20 requests a
  minute for each address. Without that setting every visitor shares the
  proxy's address, and so the same 20.

### ❤️ Contributors

- Antony Rizzitelli

## v0.18.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.17.0...interface-v0.18.0)

### 🚀 Enhancements

- **workspaces:** Record who suspended a workspace, and align plan and registration rules ([#457](https://github.com/AntelopeJS/dms-saas/pull/457))
- Run on dms 0.33.0 and interface-dms 0.23.0 ([#458](https://github.com/AntelopeJS/dms-saas/pull/458))

### 🩹 Fixes

- **workspaces:** Follow the DMS 0.33 invitation rules ([#459](https://github.com/AntelopeJS/dms-saas/pull/459))
- **interface-dms-saas:** Keep the hidden filter working when DataType.filter takes one object ([#447](https://github.com/AntelopeJS/dms-saas/pull/447))

### 📖 Documentation

- **saas:** Go from 20 pages to 12 ([#448](https://github.com/AntelopeJS/dms-saas/pull/448))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#456](https://github.com/AntelopeJS/dms-saas/pull/456))
- **interface:** Check exports with antelopejs-check-exports ([#451](https://github.com/AntelopeJS/dms-saas/pull/451))

#### ⚠️ Breaking Changes

- Run on dms 0.33.0 and interface-dms 0.23.0 ([#458](https://github.com/AntelopeJS/dms-saas/pull/458))
- **workspaces:** Follow the DMS 0.33 invitation rules ([#459](https://github.com/AntelopeJS/dms-saas/pull/459))

### ❤️ Contributors

- Antony Rizzitelli

## v0.17.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.16.2...interface-v0.17.0)

### 🚀 Enhancements

- Run on dms 0.32.0 and interface-dms 0.22.0 ([#443](https://github.com/AntelopeJS/dms-saas/pull/443))

### 🔥 Performance

- **workspaces:** Stop joining every tenant, and make listings, jobs and the segment editor faster ([#437](https://github.com/AntelopeJS/dms-saas/pull/437))

### 🩹 Fixes

- **plans:** Name the order of the reads that pick a plan ([#439](https://github.com/AntelopeJS/dms-saas/pull/439))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#428](https://github.com/AntelopeJS/dms-saas/pull/428))
- **deps:** Update antelopejs packages ([#442](https://github.com/AntelopeJS/dms-saas/pull/442))

#### ⚠️ Breaking Changes

- Run on dms 0.32.0 and interface-dms 0.22.0 ([#443](https://github.com/AntelopeJS/dms-saas/pull/443))

### ❤️ Contributors

- Antony Rizzitelli

## v0.16.2

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.16.1...interface-v0.16.2)

### 🩹 Fixes

- Design systems that restyle shape, type, shell and charts, with… ([#424](https://github.com/AntelopeJS/dms-saas/pull/424))
- **platform:** Load the owner's dashboard and workspace page on every database ([#433](https://github.com/AntelopeJS/dms-saas/pull/433))

### 📦 Build

- Build and typecheck with TypeScript 7 through antelopejs-tsc ([#429](https://github.com/AntelopeJS/dms-saas/pull/429))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#419](https://github.com/AntelopeJS/dms-saas/pull/419))
- **deps:** Update antelopejs packages ([#423](https://github.com/AntelopeJS/dms-saas/pull/423))
- **deps:** Update antelopejs packages ([#425](https://github.com/AntelopeJS/dms-saas/pull/425))
- **deps:** Update node.js types ([#426](https://github.com/AntelopeJS/dms-saas/pull/426))

### ❤️ Contributors

- Antony Rizzitelli

## v0.16.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.16.0...interface-v0.16.1)

### 💅 Refactors

- Chain the workspace filter with interface-dms chainFilter, on dms 0.31.2 ([#404](https://github.com/AntelopeJS/dms-saas/pull/404))

### ❤️ Contributors

- Antony Rizzitelli

## v0.16.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.15.0...interface-v0.16.0)

### 🩹 Fixes

- **deps:** Accept interface-dms 0.21.0 and dms 0.31.0 ([#415](https://github.com/AntelopeJS/dms-saas/pull/415))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#412](https://github.com/AntelopeJS/dms-saas/pull/412))

### ❤️ Contributors

- Antony Rizzitelli

## v0.15.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.14.0...interface-v0.15.0)

### 🏡 Chore

- **deps:** Dms, dms-frontend and api ready to release together on… ([#411](https://github.com/AntelopeJS/dms-saas/pull/411))

### ❤️ Contributors

- Antony Rizzitelli

## v0.14.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.13.1...interface-v0.14.0)

### 🩹 Fixes

- **deps:** Update antelopejs packages ([#401](https://github.com/AntelopeJS/dms-saas/pull/401))
- **deps:** Move interface-dms to ~0.19.0 and dms to ~0.28.0 ([#405](https://github.com/AntelopeJS/dms-saas/pull/405))

### ❤️ Contributors

- Antony Rizzitelli

## v0.13.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.13.0...interface-v0.13.1)

### 💅 Refactors

- Run Knip in full and remove the dead code it reports ([#400](https://github.com/AntelopeJS/dms-saas/pull/400))

### ❤️ Contributors

- Antony Rizzitelli

## v0.13.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.12.4...interface-v0.13.0)

### 🚀 Enhancements

- Require interface-database 0.4.5, move tooling-configs to 0.10.20 and sync ([#373](https://github.com/AntelopeJS/dms-saas/pull/373))
- **deps:** State the raised interface-database peer floors ([#374](https://github.com/AntelopeJS/dms-saas/pull/374))

### 🩹 Fixes

- **deps:** Restore the interface floors the sync raised and move tooling-configs to 0.10.22 ([#378](https://github.com/AntelopeJS/dms-saas/pull/378))
- **workspaces:** Run the provisioning listeners for operator-created workspaces and publish migrated workspaces right away ([#383](https://github.com/AntelopeJS/dms-saas/pull/383))
- **deps:** Depend on the stable @antelopejs/interface-data-api, @antelopejs/interface-dms, @antelopejs/interface-api, @antelopejs/interface-database and @antelopejs/interface-database-decorators

### 📦 Build

- **deps:** Move to @antelopejs/core 1.25 and dms-frontend 0.11.18 ([#371](https://github.com/AntelopeJS/dms-saas/pull/371))

### 🏡 Chore

- **deps:** Update node.js types ([#359](https://github.com/AntelopeJS/dms-saas/pull/359))
- **deps:** Update antelopejs packages ([#361](https://github.com/AntelopeJS/dms-saas/pull/361))
- Promote work/2026-12-04-design-system-rollout-land-alessaloisio-63196624 to main ([#380](https://github.com/AntelopeJS/dms-saas/pull/380))

#### ⚠️ Breaking Changes

- **deps:** State the raised interface-database peer floors ([#374](https://github.com/AntelopeJS/dms-saas/pull/374))
- **workspaces:** Run the provisioning listeners for operator-created workspaces and publish migrated workspaces right away ([#383](https://github.com/AntelopeJS/dms-saas/pull/383))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.4

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.12.3...interface-v0.12.4)

### 🚀 Enhancements

- **plan-changes:** Show a policy's notices and refusals in the reader's language ([#355](https://github.com/AntelopeJS/dms-saas/pull/355))
- **notifications:** E-mail the billing notifications once per event, with host enrichers ([#357](https://github.com/AntelopeJS/dms-saas/pull/357))

### ❤️ Contributors

- dada-sudo

## v0.12.3

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.12.2...interface-v0.12.3)

### 🏡 Chore

- **deps:** Move to @antelopejs/dms 0.25.2 and interface-dms 0.17.3 ([#352](https://github.com/AntelopeJS/dms-saas/pull/352))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.2

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.12.1...interface-v0.12.2)

### 🩹 Fixes

- Pass a compare argument to toSorted and move to dms 0.24.3 with dms-frontend 0.11.12 ([#340](https://github.com/AntelopeJS/dms-saas/pull/340))

### 🏡 Chore

- **deps:** Move to tooling-configs 0.10.7 with a 24-hour release age ([#335](https://github.com/AntelopeJS/dms-saas/pull/335))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.12.0...interface-v0.12.1)

### 🏡 Chore

- **deps:** Move to @antelopejs/interface-dms 0.17 and @antelopejs/dms 0.24 ([#333](https://github.com/AntelopeJS/dms-saas/pull/333))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.11.0...interface-v0.12.0)

### 📦 Build

- **deps:** Stable dms cleanups after the 0.22 release ([#324](https://github.com/AntelopeJS/dms-saas/pull/324))
- **deps:** Move to interface-dms 0.16, dms 0.23 and zod 4 ([#327](https://github.com/AntelopeJS/dms-saas/pull/327))

#### ⚠️ Breaking Changes

- **deps:** Move to interface-dms 0.16, dms 0.23 and zod 4 ([#327](https://github.com/AntelopeJS/dms-saas/pull/327))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.10.2...interface-v0.11.0)

### 🩹 Fixes

- **deps:** Pin the 0.15 line's interface-dms preview ([#322](https://github.com/AntelopeJS/dms-saas/pull/322))
- **deps:** Depend on the stable @antelopejs/interface-dms

### 💅 Refactors

- **interface:** Retire the whole-table invoice helper getAllInvoices ([#320](https://github.com/AntelopeJS/dms-saas/pull/320))

### ✅ Tests

- **journeys:** Run the HTTP journeys as Vitest integration tests on the dms e2e kit ([#310](https://github.com/AntelopeJS/dms-saas/pull/310))

#### ⚠️ Breaking Changes

- **interface:** Retire the whole-table invoice helper getAllInvoices ([#320](https://github.com/AntelopeJS/dms-saas/pull/320))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.2

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.10.1...interface-v0.10.2)

### 🩹 Fixes

- **deps:** Drop the interface-dms and interface-dms-builder overrides ([#306](https://github.com/AntelopeJS/dms-saas/pull/306))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.10.0...interface-v0.10.1)

### 🚀 Enhancements

- **plan-changes:** Let a plan-change policy return a non-blocking notice ([#288](https://github.com/AntelopeJS/dms-saas/pull/288))

### 🔥 Performance

- **dms-saas:** Count, sum and cut the platform reads in the query ([#302](https://github.com/AntelopeJS/dms-saas/pull/302))

### 🏡 Chore

- **deps:** Move to the batch-answering mongodb driver and the 15 November releases ([#281](https://github.com/AntelopeJS/dms-saas/pull/281))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.9.0...v0.10.0)

### 🩹 Fixes

- **playground:** Run the seed's existence reads, which interface-database 0.4.0 no longer runs ([#269](https://github.com/AntelopeJS/dms-saas/pull/269))
- **test:** Wait for the schema build before a suite's first test ([#272](https://github.com/AntelopeJS/dms-saas/pull/272))
- **test:** Run the four self-hosted Mongo suites on useMongoDatabase ([#274](https://github.com/AntelopeJS/dms-saas/pull/274))
- **frontend:** Name the DMS 0.20 components the screens draw ([#276](https://github.com/AntelopeJS/dms-saas/pull/276))

### 📦 Build

- **deps:** Move to tooling-configs 0.7 and cap @antelopejs ranges at the installed minor ([#275](https://github.com/AntelopeJS/dms-saas/pull/275))
- **deps:** ⚠️  Move every @antelopejs range to the newest released minor ([#268](https://github.com/AntelopeJS/dms-saas/pull/268))

### 🤖 CI

- **test:** Typecheck the dms-saas test files ([#273](https://github.com/AntelopeJS/dms-saas/pull/273))
- Run the CI on Windows in parallel with Linux ([#270](https://github.com/AntelopeJS/dms-saas/pull/270))

#### ⚠️ Breaking Changes

- **deps:** ⚠️  Move every @antelopejs range to the newest released minor ([#268](https://github.com/AntelopeJS/dms-saas/pull/268))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))
- Dada-sudo <damir@altab.be>

## v0.9.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.8.0...v0.9.0)

### 🩹 Fixes

- **legal:** Render legal documents through an allowlist instead of v-html ([#267](https://github.com/AntelopeJS/dms-saas/pull/267))

### 💅 Refactors

- Fix the code behind inline suppressions and frontend rule-offs ([#264](https://github.com/AntelopeJS/dms-saas/pull/264))
- **test:** Remove the test lint override ([#265](https://github.com/AntelopeJS/dms-saas/pull/265))
- **interface:** ⚠️  Declare CreditNote and Refund in one module ([#266](https://github.com/AntelopeJS/dms-saas/pull/266))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.11.0 ([7fa15f2](https://github.com/AntelopeJS/dms-saas/commit/7fa15f2))
- **release:** @antelopejs/dms-saas v0.11.1 ([5b811ed](https://github.com/AntelopeJS/dms-saas/commit/5b811ed))

### ✅ Tests

- **plans:** Store every locale when inserting per-locale plain data ([#263](https://github.com/AntelopeJS/dms-saas/pull/263))

#### ⚠️ Breaking Changes

- **interface:** ⚠️  Declare CreditNote and Refund in one module ([#266](https://github.com/AntelopeJS/dms-saas/pull/266))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.8.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.7.1...v0.8.0)

### 🔥 Performance

- **plans:** Read the catalogue usage once per plan listing ([#256](https://github.com/AntelopeJS/dms-saas/pull/256))
- **dashboard:** Share one directory read across the cards of a page load ([#257](https://github.com/AntelopeJS/dms-saas/pull/257))
- **segments:** Read every workspace's records once per projection pass ([#258](https://github.com/AntelopeJS/dms-saas/pull/258))

### 🩹 Fixes

- **register:** Rate limit POST /api/saas/register ([#259](https://github.com/AntelopeJS/dms-saas/pull/259))
- **provisioning:** Keep the lifecycle cron off a creation gate its registration holds ([#261](https://github.com/AntelopeJS/dms-saas/pull/261))
- **plans:** ⚠️  Type the all-locales view of plan and feature texts ([#262](https://github.com/AntelopeJS/dms-saas/pull/262))

### 📦 Build

- **deps:** Bump @antelopejs/tooling-configs to 0.5.0 ([#255](https://github.com/AntelopeJS/dms-saas/pull/255))
- **deps:** Bump @antelopejs/tooling-configs to 0.5.1 and fix the read-then-insert races it flags ([#260](https://github.com/AntelopeJS/dms-saas/pull/260))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.10.1 ([baa3244](https://github.com/AntelopeJS/dms-saas/commit/baa3244))

#### ⚠️ Breaking Changes

- **plans:** ⚠️  Type the all-locales view of plan and feature texts ([#262](https://github.com/AntelopeJS/dms-saas/pull/262))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.7.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.7.0...v0.7.1)

### 🚀 Enhancements

- **skills:** Add the verify-dms-saas verification skill ([#217](https://github.com/AntelopeJS/dms-saas/pull/217))

### 🔥 Performance

- **test:** Build the Mongo schemas once per Vitest worker ([#237](https://github.com/AntelopeJS/dms-saas/pull/237))
- **verify:** Build the module incrementally in the verification prepare step ([#240](https://github.com/AntelopeJS/dms-saas/pull/240))

### 🩹 Fixes

- **users:** Count accounts stored without a verification flag as unverified ([#252](https://github.com/AntelopeJS/dms-saas/pull/252))
- **interface:** Check type-named fields when a segment or subscription patch is validated ([#241](https://github.com/AntelopeJS/dms-saas/pull/241))
- **plans:** Store a plan written without a billing mode as a flat rate ([#249](https://github.com/AntelopeJS/dms-saas/pull/249))
- **plan-changes:** Refuse the Free downgrade's Stripe schedule past effectiveAt ([#243](https://github.com/AntelopeJS/dms-saas/pull/243))
- **plan-changes:** Complete only the activation a guarded landing wrote ([#245](https://github.com/AntelopeJS/dms-saas/pull/245))
- **registration:** Show the card step the server applies, not the configured one ([#248](https://github.com/AntelopeJS/dms-saas/pull/248))
- **plan-changes:** Complete only the canceller's own abort in cancelGuardedFreeChange ([#244](https://github.com/AntelopeJS/dms-saas/pull/244))
- **workspaces:** Refuse free access to a cancelled workspace ([#250](https://github.com/AntelopeJS/dms-saas/pull/250))
- **playground:** Typecheck the seed against the current interface-database-decorators ([#242](https://github.com/AntelopeJS/dms-saas/pull/242))

### 📖 Documentation

- Name the released module version ([#230](https://github.com/AntelopeJS/dms-saas/pull/230))
- **verify:** Run every feature when a shared file changes ([#236](https://github.com/AntelopeJS/dms-saas/pull/236))
- **skill:** Drop the DMS_AUTH_ESTABLISH_ENDPOINTS setup step ([#246](https://github.com/AntelopeJS/dms-saas/pull/246))
- **readme:** Open with the AntelopeJS DMS module kit ([#254](https://github.com/AntelopeJS/dms-saas/pull/254))

### 📦 Build

- **deps:** Bump @antelopejs packages to the 2026-11-06 releases ([#235](https://github.com/AntelopeJS/dms-saas/pull/235))
- **deps:** Bump @antelopejs/dms to 0.18.2 and drop verify publish ([#253](https://github.com/AntelopeJS/dms-saas/pull/253))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.10.0 ([37e1d33](https://github.com/AntelopeJS/dms-saas/commit/37e1d33))
- Remove the .amp directory ([#231](https://github.com/AntelopeJS/dms-saas/pull/231))
- **verify:** Remove seeded runs from the verification skill ([#232](https://github.com/AntelopeJS/dms-saas/pull/232))
- **ci:** Remove the weekly mutation caller ([#233](https://github.com/AntelopeJS/dms-saas/pull/233))

### ✅ Tests

- Make two flaky assertions deterministic ([#239](https://github.com/AntelopeJS/dms-saas/pull/239))
- **formal:** Cover the aborting gate exemption and leave out foreign barriers ([#247](https://github.com/AntelopeJS/dms-saas/pull/247))

### 🤖 CI

- Call ci-node.yml@v1 ([#234](https://github.com/AntelopeJS/dms-saas/pull/234))
- Split the unit tests across two runners ([#238](https://github.com/AntelopeJS/dms-saas/pull/238))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.7.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.6.1...v0.7.0)

### 🚀 Enhancements

- **frontend:** Enforce the backend boundary in production builds ([#154](https://github.com/AntelopeJS/dms-saas/pull/154))

### 🩹 Fixes

- **saas:** Report operator membership and journal workspace actions ([#158](https://github.com/AntelopeJS/dms-saas/pull/158))
- **saas:** Leave workspace-scoped pages when switching workspace ([#198](https://github.com/AntelopeJS/dms-saas/pull/198))
- **saas:** Present API failures once with DMS 0.13 ([#200](https://github.com/AntelopeJS/dms-saas/pull/200))
- **billing:** Let a replica lose the insert of a singleton row ([#205](https://github.com/AntelopeJS/dms-saas/pull/205))

### 💅 Refactors

- Move comments into TSDoc or delete them ([#147](https://github.com/AntelopeJS/dms-saas/pull/147))
- Bring the type ceilings down without assertions or relabelled types ([#149](https://github.com/AntelopeJS/dms-saas/pull/149))
- Split the two oversize frontend files ([#153](https://github.com/AntelopeJS/dms-saas/pull/153))
- **amp:** Narrow the forwarded location header with a JSDoc type guard ([#156](https://github.com/AntelopeJS/dms-saas/pull/156))

### 📖 Documentation

- **changelog:** Upgrade notes of dms-saas 0.8.1 and interface-dms-saas 0.6.1 ([#140](https://github.com/AntelopeJS/dms-saas/pull/140))
- **readme:** Link the DMS in the opening line ([#186](https://github.com/AntelopeJS/dms-saas/pull/186))
- **readme:** Use one Discord invite ([#184](https://github.com/AntelopeJS/dms-saas/pull/184))
- Name DMS 0.11 and renderer 0.9, and ignore the playground's frontend build ([#141](https://github.com/AntelopeJS/dms-saas/pull/141))
- **github:** Send questions and ideas to Discord ([#208](https://github.com/AntelopeJS/dms-saas/pull/208))

### 📦 Build

- Adopt the AntelopeJS guardrail pack ([#142](https://github.com/AntelopeJS/dms-saas/pull/142))
- Upgrade the guardrail pack to 0.2.11 ([#145](https://github.com/AntelopeJS/dms-saas/pull/145))
- **deps:** Bump @antelopejs/tooling-configs to 0.2.17 ([#157](https://github.com/AntelopeJS/dms-saas/pull/157))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.8.1 ([2917f5e](https://github.com/AntelopeJS/dms-saas/commit/2917f5e))
- Configure Renovate with the shared preset ([#143](https://github.com/AntelopeJS/dms-saas/pull/143))
- **release:** @antelopejs/dms-saas v0.9.0 ([3223e8a](https://github.com/AntelopeJS/dms-saas/commit/3223e8a))
- **release:** @antelopejs/dms-saas v0.9.1 ([f55e4ca](https://github.com/AntelopeJS/dms-saas/commit/f55e4ca))
- Land the cleanup campaign on main ([#229](https://github.com/AntelopeJS/dms-saas/pull/229))

### ✅ Tests

- **skills:** Add eval cases for the dms-saas skills ([#144](https://github.com/AntelopeJS/dms-saas/pull/144))
- Replace the module mocks with real seams and bring the test-rule ceilings to zero ([#146](https://github.com/AntelopeJS/dms-saas/pull/146))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))
- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.6.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.6.0...interface-v0.6.1)

### Upgrade notes

- Runs on `@antelopejs/interface-dms` 0.9 (`>=0.9.0`) and `@antelopejs/interface-data-api` 0.4 (`>=0.4.0`). The peer floors follow theirs: `@antelopejs/interface-database >=0.1.11` and `@antelopejs/interface-database-decorators >=0.1.10` ([#139](https://github.com/AntelopeJS/dms-saas/pull/139)).
- ⚠️ **Breaking type change:** `TenantBeingProvisionedPayload.userId` is now optional (`userId?: string`). DMS 0.11 also fires `TENANT_BEING_PROVISIONED` for its `default` tenant, created at startup without an account. A listener that read `userId` as a `string` must handle its absence, typically by skipping the `default` tenant ([#137](https://github.com/AntelopeJS/dms-saas/pull/137)).
- Upgrade together with `@antelopejs/dms-saas`, which provisions workspaces through DMS `ProvisionTenant` and needs `@antelopejs/dms` 0.11.

### 🚀 Enhancements

- **platform:** Adopt the DMS page toolbar on the dashboard and plan migration detail ([#112](https://github.com/AntelopeJS/dms-saas/pull/112))
- **platform:** Declare the plan and segment create forms with kind: "create" ([#128](https://github.com/AntelopeJS/dms-saas/pull/128))
- **settings:** Offer the module default on the billing rules ([#136](https://github.com/AntelopeJS/dms-saas/pull/136))
- Provision workspaces through DMS ProvisionTenant ([#137](https://github.com/AntelopeJS/dms-saas/pull/137))

### 🩹 Fixes

- **auth:** Shape a role preview as an ordinary member's permissions ([#113](https://github.com/AntelopeJS/dms-saas/pull/113))
- **workspaces:** Drop the plan quick filter dms#370 refuses ([#127](https://github.com/AntelopeJS/dms-saas/pull/127), [#370](https://github.com/AntelopeJS/dms-saas/issues/370))
- **billing:** Show billing banners on every page, module area included ([#122](https://github.com/AntelopeJS/dms-saas/pull/122))
- **billing:** Churn on first compute, invoice period hydration, lifecycle docs ([#108](https://github.com/AntelopeJS/dms-saas/pull/108))
- **segments:** Normalise workspace MRR like the dashboard ([#114](https://github.com/AntelopeJS/dms-saas/pull/114))
- **saas:** Surface Stripe failures and align plan counters ([#111](https://github.com/AntelopeJS/dms-saas/pull/111))
- **saas:** Plan catalogue counters, Stripe sync warning and translated plan badges ([#123](https://github.com/AntelopeJS/dms-saas/pull/123))
- **saas:** Workspace Billing page layout, DMS address input and hydrating invoice periods ([#124](https://github.com/AntelopeJS/dms-saas/pull/124))
- **saas:** Offer every plan for complimentary access without a customer type ([#115](https://github.com/AntelopeJS/dms-saas/pull/115))

### 💅 Refactors

- Attach the default plan on catalogue changes, not on a backfill ([#138](https://github.com/AntelopeJS/dms-saas/pull/138))

### 📖 Documentation

- **changelog:** Upgrade notes of dms-saas 0.8.0 ([#135](https://github.com/AntelopeJS/dms-saas/pull/135))

### 📦 Build

- Run on dms 0.10, interface-dms 0.8 and interface-data-api 0.3 ([#134](https://github.com/AntelopeJS/dms-saas/pull/134))
- Run on @antelopejs/dms 0.11 and @antelopejs/dms-frontend 0.9 ([#139](https://github.com/AntelopeJS/dms-saas/pull/139))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.8.0 ([179ac40](https://github.com/AntelopeJS/dms-saas/commit/179ac40))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Maxime Westhoven ([@mwesto](http://github.com/mwesto))

## v0.6.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.5.1...v0.6.0)

### 🚀 Enhancements

- **config:** Default allowedRedirectHosts to the dashboard's host ([#129](https://github.com/AntelopeJS/dms-saas/pull/129))
- **invoice-line-items:** ⚠️  Always finalize with the lines available; expose the billing period ([#130](https://github.com/AntelopeJS/dms-saas/pull/130))
- **frontend:** The frontend registration as a pure function of the config, declared as dmsFrontend ([#132](https://github.com/AntelopeJS/dms-saas/pull/132))
- **saas:** ⚠️  Plan names, descriptions and badges as localized fields ([#133](https://github.com/AntelopeJS/dms-saas/pull/133))

### 🩹 Fixes

- **billing:** Show the refused plan change's violations and renew a spent card intent ([#119](https://github.com/AntelopeJS/dms-saas/pull/119))
- **billing:** Word a pending downgrade on the next invoice card and the review ([#120](https://github.com/AntelopeJS/dms-saas/pull/120))
- **frontend:** Run on @antelopejs/dms-frontend 0.7 ([#121](https://github.com/AntelopeJS/dms-saas/pull/121))
- **seats:** Read the member change kinds of MEMBER_BEING_CHANGED ([#131](https://github.com/AntelopeJS/dms-saas/pull/131))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.7.1 ([4f9e425](https://github.com/AntelopeJS/dms-saas/commit/4f9e425))
- **release:** @antelopejs/dms-saas v0.7.2 ([5dab061](https://github.com/AntelopeJS/dms-saas/commit/5dab061))
- **release:** @antelopejs/dms-saas v0.7.3 ([e70b2cc](https://github.com/AntelopeJS/dms-saas/commit/e70b2cc))
- **release:** @antelopejs/dms-saas v0.7.4 ([0341833](https://github.com/AntelopeJS/dms-saas/commit/0341833))

### ✅ Tests

- **invites:** Import ResolveInviteAvailability from its internal module ([#125](https://github.com/AntelopeJS/dms-saas/pull/125))

#### ⚠️ Breaking Changes

- **invoice-line-items:** ⚠️  Always finalize with the lines available; expose the billing period ([#130](https://github.com/AntelopeJS/dms-saas/pull/130))
- **saas:** ⚠️  Plan names, descriptions and badges as localized fields ([#133](https://github.com/AntelopeJS/dms-saas/pull/133))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.5.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.5.0...v0.5.1)

### 🚀 Enhancements

- **billing:** Guarded Free downgrade and durable invoice line recovery ([#116](https://github.com/AntelopeJS/dms-saas/pull/116))

### 🩹 Fixes

- **public:** Send sign-in links to the DMS sign-in page ([#84](https://github.com/AntelopeJS/dms-saas/pull/84))

### 📖 Documentation

- Clarify learning paths and illustrate real outcomes ([#110](https://github.com/AntelopeJS/dms-saas/pull/110))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.7.0 ([d4585ab](https://github.com/AntelopeJS/dms-saas/commit/d4585ab))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.5.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.4.1...v0.5.0)

### 🩹 Fixes

- **release:** Validate the packed workspace interface range ([#107](https://github.com/AntelopeJS/dms-saas/pull/107))

### 💅 Refactors

- **saas:** ⚠️  Rename workspace lifecycle API to tenant ([#109](https://github.com/AntelopeJS/dms-saas/pull/109))

### 📦 Build

- Include shipped frontend in contributor workspace ([#104](https://github.com/AntelopeJS/dms-saas/pull/104))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.6.1 ([ff000bb](https://github.com/AntelopeJS/dms-saas/commit/ff000bb))

#### ⚠️ Breaking Changes

- **saas:** ⚠️  Rename workspace lifecycle API to tenant ([#109](https://github.com/AntelopeJS/dms-saas/pull/109))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.4.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.4.0...v0.4.1)

### 🚀 Enhancements

- **billing:** Turn the free-workspaces-per-card rule off by default ([#87](https://github.com/AntelopeJS/dms-saas/pull/87))
- ⚠️  Migrate to DMS 0.9 and renderer 0.6 ([#97](https://github.com/AntelopeJS/dms-saas/pull/97))
- Let a shared cache keep the public legal pages ([#100](https://github.com/AntelopeJS/dms-saas/pull/100))

### 🩹 Fixes

- **billing:** Stretch overview cards to their row height ([#90](https://github.com/AntelopeJS/dms-saas/pull/90))
- **saas:** Name row fields with {{row.X}} tokens for dms 0.8 ([#89](https://github.com/AntelopeJS/dms-saas/pull/89))
- **general:** Read the page again after a rename, so the glance shows the new name ([#98](https://github.com/AntelopeJS/dms-saas/pull/98))
- **frontend:** Leave the no-workspace page out of the history once its token is spent ([#99](https://github.com/AntelopeJS/dms-saas/pull/99))

### 💅 Refactors

- **plans:** List the table display beside the plan cards ([#85](https://github.com/AntelopeJS/dms-saas/pull/85))

### 📖 Documentation

- Move the README into a user guide, add screenshots and dms-saas skill ([#91](https://github.com/AntelopeJS/dms-saas/pull/91))
- Streamline agent guidance ([#101](https://github.com/AntelopeJS/dms-saas/pull/101))
- Establish the saas consumer reference ([#102](https://github.com/AntelopeJS/dms-saas/pull/102))
- Make dense guide sections easier to scan ([#103](https://github.com/AntelopeJS/dms-saas/pull/103))

### 📦 Build

- **saas:** Require @antelopejs/interface-dms-saas 0.4 ([#82](https://github.com/AntelopeJS/dms-saas/pull/82))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.5.0 ([9535de7](https://github.com/AntelopeJS/dms-saas/commit/9535de7))
- **release:** @antelopejs/dms-saas v0.5.1 ([4d93687](https://github.com/AntelopeJS/dms-saas/commit/4d93687))
- **release:** @antelopejs/dms-saas v0.6.0 ([1ed9de9](https://github.com/AntelopeJS/dms-saas/commit/1ed9de9))

### 🤖 CI

- Speed up pipeline ([#88](https://github.com/AntelopeJS/dms-saas/pull/88))

#### ⚠️ Breaking Changes

- ⚠️  Migrate to DMS 0.9 and renderer 0.6 ([#97](https://github.com/AntelopeJS/dms-saas/pull/97))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.4.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.3.0...v0.4.0)

### 🚀 Enhancements

- **saas:** ⚠️  V2 redesign on @antelopejs/dms 0.6 ([#81](https://github.com/AntelopeJS/dms-saas/pull/81))

### 📦 Build

- **saas:** Require @antelopejs/interface-dms-saas 0.3 ([#80](https://github.com/AntelopeJS/dms-saas/pull/80))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.4.0 ([f53455f](https://github.com/AntelopeJS/dms-saas/commit/f53455f))

#### ⚠️ Breaking Changes

- **saas:** ⚠️  V2 redesign on @antelopejs/dms 0.6 ([#81](https://github.com/AntelopeJS/dms-saas/pull/81))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.2.7...v0.3.0)

### 🚀 Enhancements

- **saas:** ⚠️  Store feature display names and tooltips as localized fields ([#79](https://github.com/AntelopeJS/dms-saas/pull/79))

### 🩹 Fixes

- **workspaces:** Make the card optional for free plans ([#74](https://github.com/AntelopeJS/dms-saas/pull/74))
- **billing:** Hide the upgrade and payment-method prompts on complimentary workspaces ([#75](https://github.com/AntelopeJS/dms-saas/pull/75))
- Translate billing statuses and automation labels, confirm plan downgrades ([#76](https://github.com/AntelopeJS/dms-saas/pull/76))

### 💅 Refactors

- **saas:** Namespace the plan cards display id ([#78](https://github.com/AntelopeJS/dms-saas/pull/78))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.3.12 ([5adb5a9](https://github.com/AntelopeJS/dms-saas/commit/5adb5a9))
- **playground:** Open module source ranges ([#73](https://github.com/AntelopeJS/dms-saas/pull/73))
- **release:** @antelopejs/dms-saas v0.3.13 ([13b6457](https://github.com/AntelopeJS/dms-saas/commit/13b6457))
- **release:** @antelopejs/dms-saas v0.3.14 ([ff98697](https://github.com/AntelopeJS/dms-saas/commit/ff98697))
- **release:** @antelopejs/dms-saas v0.3.15 ([9382d09](https://github.com/AntelopeJS/dms-saas/commit/9382d09))

#### ⚠️ Breaking Changes

- **saas:** ⚠️  Store feature display names and tooltips as localized fields ([#79](https://github.com/AntelopeJS/dms-saas/pull/79))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.7

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.2.6...v0.2.7)

### 🚀 Enhancements

- **frontend-vue:** Declare the @antelopejs/dms-frontend releases the layer supports ([#61](https://github.com/AntelopeJS/dms-saas/pull/61))
- **stripe:** Move to API version 2026-08-26.dahlia with stripe v22 ([#70](https://github.com/AntelopeJS/dms-saas/pull/70))

### 🩹 Fixes

- **frontend:** Send the payer email when confirming the card setup ([#60](https://github.com/AntelopeJS/dms-saas/pull/60))
- **billing:** Let owners resume or cancel an abandoned Stripe Checkout ([#69](https://github.com/AntelopeJS/dms-saas/pull/69))
- Make database-initialized handlers safe to replay ([#71](https://github.com/AntelopeJS/dms-saas/pull/71))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.3.9 ([51aee4f](https://github.com/AntelopeJS/dms-saas/commit/51aee4f))
- **release:** @antelopejs/dms-saas v0.3.10 ([6390f43](https://github.com/AntelopeJS/dms-saas/commit/6390f43))
- **release:** @antelopejs/dms-saas v0.3.11 ([e67529f](https://github.com/AntelopeJS/dms-saas/commit/e67529f))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.2.6

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.2.5...v0.2.6)

### 🚀 Enhancements

- **plans:** Disable the invite action at the seat limit and translate plan and billing texts ([#66](https://github.com/AntelopeJS/dms-saas/pull/66))

### 🩹 Fixes

- **plans:** Reconcile plans with Stripe once the database is initialised ([#67](https://github.com/AntelopeJS/dms-saas/pull/67))
- **billing:** Open Stripe Checkout on API 2025-08-27.basil and never strand a checkout ([#68](https://github.com/AntelopeJS/dms-saas/pull/68))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.3.6 ([47f60b8](https://github.com/AntelopeJS/dms-saas/commit/47f60b8))
- **release:** @antelopejs/dms-saas v0.3.7 ([136918e](https://github.com/AntelopeJS/dms-saas/commit/136918e))
- **release:** @antelopejs/dms-saas v0.3.8 ([34de0b7](https://github.com/AntelopeJS/dms-saas/commit/34de0b7))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.5

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.2.4...v0.2.5)

### 🚀 Enhancements

- **plans:** Keep every Stripe-billed plan synced, whoever writes it ([#65](https://github.com/AntelopeJS/dms-saas/pull/65))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.3.5 ([623dd20](https://github.com/AntelopeJS/dms-saas/commit/623dd20))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.4

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.2.3...v0.2.4)

### 🩹 Fixes

- **deps:** Cap @antelopejs/interface-dms-saas below the next minor and check interface ranges ([#63](https://github.com/AntelopeJS/dms-saas/pull/63))
- **deps:** Move to @antelopejs/dms 0.5.0 and interface-dms 0.3.1 ([#64](https://github.com/AntelopeJS/dms-saas/pull/64))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.3.3 ([f64bc54](https://github.com/AntelopeJS/dms-saas/commit/f64bc54))
- **release:** @antelopejs/dms-saas v0.3.4 ([5e410ec](https://github.com/AntelopeJS/dms-saas/commit/5e410ec))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.3

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.2.2...v0.2.3)

### 🔥 Performance

- **db:** Mark cross-instance indexes and upgrade the database stack ([#59](https://github.com/AntelopeJS/dms-saas/pull/59))

### 🩹 Fixes

- **db:** Key Stripe mirror rows and tenant singletons by stable ids ([#51](https://github.com/AntelopeJS/dms-saas/pull/51))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.3.2 ([6383aad](https://github.com/AntelopeJS/dms-saas/commit/6383aad))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.2

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.2.1...v0.2.2)

### 🩹 Fixes

- **deps:** Sync the lockfile with the interface-dms-saas >=0.2.1 floor ([#57](https://github.com/AntelopeJS/dms-saas/pull/57))

### 💅 Refactors

- **dms-saas:** Remove support ticketing feature ([#49](https://github.com/AntelopeJS/dms-saas/pull/49))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.3.1 ([148fbf0](https://github.com/AntelopeJS/dms-saas/commit/148fbf0))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.2.0...v0.2.1)

### 🩹 Fixes

- **segments:** Rotate the revision when the data API edits a segment ([#55](https://github.com/AntelopeJS/dms-saas/pull/55))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.3.0 ([d6f208d](https://github.com/AntelopeJS/dms-saas/commit/d6f208d))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.1.2...v0.2.0)

### 🩹 Fixes

- **playground:** Start the playground on a fresh clone ([#47](https://github.com/AntelopeJS/dms-saas/pull/47))

### 💅 Refactors

- **billing:** ⚠️  Drop tolerance for legacy subscription, invoice and webhook rows ([#50](https://github.com/AntelopeJS/dms-saas/pull/50))
- **billing:** ⚠️  Always write revision and paid usage periods ([#53](https://github.com/AntelopeJS/dms-saas/pull/53))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.2.1 ([6c0e08a](https://github.com/AntelopeJS/dms-saas/commit/6c0e08a))
- **playground:** Move to @antelopejs/dms-frontend 0.3.2 ([#52](https://github.com/AntelopeJS/dms-saas/pull/52))

#### ⚠️ Breaking Changes

- **billing:** ⚠️  Drop tolerance for legacy subscription, invoice and webhook rows ([#50](https://github.com/AntelopeJS/dms-saas/pull/50))
- **billing:** ⚠️  Always write revision and paid usage periods ([#53](https://github.com/AntelopeJS/dms-saas/pull/53))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.1.2

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.1.1...v0.1.2)

### 🚀 Enhancements

- **backoffice:** Make owner invitations visible and recoverable ([#35](https://github.com/AntelopeJS/dms-saas/pull/35))
- **billing:** Billing page per the product, always-a-plan, global past-due banner ([#36](https://github.com/AntelopeJS/dms-saas/pull/36))
- **invitations:** Name the workspace and inviter in owner invitation emails ([#39](https://github.com/AntelopeJS/dms-saas/pull/39))
- **seats:** Let platform support enter a workspace without taking a seat ([#42](https://github.com/AntelopeJS/dms-saas/pull/42))
- **billing:** Upcoming invoice preview API ([#43](https://github.com/AntelopeJS/dms-saas/pull/43))

### 🩹 Fixes

- **registration:** Short, card-optional registration flow ([#34](https://github.com/AntelopeJS/dms-saas/pull/34))
- **billing:** Readable plan comparison ([#37](https://github.com/AntelopeJS/dms-saas/pull/37))
- **billing:** Translated text values, quiet suspended billing page, consistent back office ([#38](https://github.com/AntelopeJS/dms-saas/pull/38))
- **invitations:** Resending an owner invitation must not hit the seat limit ([#40](https://github.com/AntelopeJS/dms-saas/pull/40))
- **workspaces:** Clearer suspended billing copy and translated back-office tabs ([#41](https://github.com/AntelopeJS/dms-saas/pull/41))
- **seats:** A platform owner who owns the workspace is a real member ([#45](https://github.com/AntelopeJS/dms-saas/pull/45))

### 💅 Refactors

- **billing:** Adopt the DMS layout banner, access redirect and nested donut ([#44](https://github.com/AntelopeJS/dms-saas/pull/44))

### 🏡 Chore

- **release:** @antelopejs/dms-saas v0.2.0 ([544bb48](https://github.com/AntelopeJS/dms-saas/commit/544bb48))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.1.0...v0.1.1)

## v0.1.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.0.2...v0.1.0)

### 🚀 Enhancements

- Declare the workspace finalize endpoint as session-opening ([#11](https://github.com/AntelopeJS/dms-saas/pull/11))
- Extend the DMS members page by its page id ([#12](https://github.com/AntelopeJS/dms-saas/pull/12))

### 🩹 Fixes

- **release:** ⚠️  Publish with pnpm and depend on the interface by range ([#4](https://github.com/AntelopeJS/dms-saas/pull/4))
- **frontend:** Open the workspace session through the Inertia loader ([#6](https://github.com/AntelopeJS/dms-saas/pull/6))
- **frontend:** Point legal links to registered pages ([#17](https://github.com/AntelopeJS/dms-saas/pull/17))
- **dms:** Use unified frontend CLI commands ([#16](https://github.com/AntelopeJS/dms-saas/pull/16))
- **frontend:** Match workspace switcher mockup ([#15](https://github.com/AntelopeJS/dms-saas/pull/15))
- **playground:** Use hoisted dependency layout ([#20](https://github.com/AntelopeJS/dms-saas/pull/20))
- **playground:** Configure DMS JWT secret ([#21](https://github.com/AntelopeJS/dms-saas/pull/21))
- **frontend:** Theme the workspace switcher with app tokens ([#22](https://github.com/AntelopeJS/dms-saas/pull/22))

### 💅 Refactors

- **frontend:** Import the SDK through #dms/frontend-module ([#14](https://github.com/AntelopeJS/dms-saas/pull/14))
- **build:** Merge tsconfig.build.json into tsconfig.json ([#27](https://github.com/AntelopeJS/dms-saas/pull/27))
- **package:** ⚠️  Drop moduleResolution node support and pack-based checks ([#31](https://github.com/AntelopeJS/dms-saas/pull/31))

### 🏡 Chore

- **release:** Build the interface package before releasing the runtime ([#3](https://github.com/AntelopeJS/dms-saas/pull/3))
- **release:** @antelopejs/dms-saas v0.0.2 ([1b6ebab](https://github.com/AntelopeJS/dms-saas/commit/1b6ebab))
- **frontend:** Drop the Nuxt-era server route ([#5](https://github.com/AntelopeJS/dms-saas/pull/5))
- **release:** @antelopejs/dms-saas v0.1.0 ([a4affe0](https://github.com/AntelopeJS/dms-saas/commit/a4affe0))
- **release:** @antelopejs/dms-saas v0.1.1 ([e8d1264](https://github.com/AntelopeJS/dms-saas/commit/e8d1264))
- **release:** @antelopejs/dms-saas v0.1.2 ([03a0893](https://github.com/AntelopeJS/dms-saas/commit/03a0893))
- **release:** @antelopejs/dms-saas v0.1.3 ([83ee168](https://github.com/AntelopeJS/dms-saas/commit/83ee168))
- Require @antelopejs/core 1.7 ([#10](https://github.com/AntelopeJS/dms-saas/pull/10))
- **release:** @antelopejs/dms-saas v0.1.4 ([23290ad](https://github.com/AntelopeJS/dms-saas/commit/23290ad))
- **release:** @antelopejs/dms-saas v0.1.5 ([061a0aa](https://github.com/AntelopeJS/dms-saas/commit/061a0aa))
- Align community files with the organization defaults ([#13](https://github.com/AntelopeJS/dms-saas/pull/13))
- **release:** @antelopejs/dms-saas v0.1.6 ([adfdf6b](https://github.com/AntelopeJS/dms-saas/commit/adfdf6b))
- **release:** @antelopejs/dms-saas v0.1.7 ([2bc2dca](https://github.com/AntelopeJS/dms-saas/commit/2bc2dca))
- Add orb playground setup ([#19](https://github.com/AntelopeJS/dms-saas/pull/19))
- **release:** @antelopejs/dms-saas v0.1.8 ([d5fe3c7](https://github.com/AntelopeJS/dms-saas/commit/d5fe3c7))
- **agents:** Install Node 24 in setup script ([#23](https://github.com/AntelopeJS/dms-saas/pull/23))
- **playground:** Derive the api origin from config variables ([#25](https://github.com/AntelopeJS/dms-saas/pull/25))
- **playground:** Drop the private registry from .npmrc ([#30](https://github.com/AntelopeJS/dms-saas/pull/30))

### ✅ Tests

- **support:** Drop the DMS metadata assertion reaching into node_modules ([#24](https://github.com/AntelopeJS/dms-saas/pull/24))

### 🤖 CI

- **release:** Release next from a dedicated branch and restore requireCommits ([#28](https://github.com/AntelopeJS/dms-saas/pull/28))
- **release:** Reference the shared release workflows through v1 ([#29](https://github.com/AntelopeJS/dms-saas/pull/29))

#### ⚠️ Breaking Changes

- **release:** ⚠️  Publish with pnpm and depend on the interface by range ([#4](https://github.com/AntelopeJS/dms-saas/pull/4))
- **package:** ⚠️  Drop moduleResolution node support and pack-based checks ([#31](https://github.com/AntelopeJS/dms-saas/pull/31))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.0.2

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.0.1...v0.0.2)

### 🏡 Chore

- Regenerate lockfiles against the published DMS packages ([#1](https://github.com/AntelopeJS/dms-saas/pull/1))
- **release:** Skip the npm auth pre-flight for trusted publishing ([#2](https://github.com/AntelopeJS/dms-saas/pull/2))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

