# Changelog

## v0.23.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.22.0...v0.23.0)

### 🚀 Enhancements

- Move to dms 0.34, with the corrections of the review ([#498](https://github.com/AntelopeJS/dms-saas/pull/498))

### 🔥 Performance

- **tooling:** Keep .dms-types while its inputs are unchanged ([#463](https://github.com/AntelopeJS/dms-saas/pull/463))
- **dms-saas:** Search invoices without joining every one to its workspace ([#474](https://github.com/AntelopeJS/dms-saas/pull/474))
- **dms-saas:** Read a plan migration's workspaces in bulk ([#477](https://github.com/AntelopeJS/dms-saas/pull/477))
- **segments:** Read only the user fields a segment tests ([#480](https://github.com/AntelopeJS/dms-saas/pull/480))
- **dms-saas:** Read a user's invoices through the workspaces they own ([#472](https://github.com/AntelopeJS/dms-saas/pull/472))
- **dms-saas:** Recompute every workspace's billing state in bulk ([#473](https://github.com/AntelopeJS/dms-saas/pull/473))
- **dms-saas:** List a user's workspaces in a fixed number of queries ([#475](https://github.com/AntelopeJS/dms-saas/pull/475))
- **dms-saas:** Read the dashboard's activity through the payment date ([#476](https://github.com/AntelopeJS/dms-saas/pull/476))
- **interface-dms-saas:** Keep a segment's members when they did not change ([#481](https://github.com/AntelopeJS/dms-saas/pull/481))
- **back-office:** Read the credit notes of an invoice page in one query ([#483](https://github.com/AntelopeJS/dms-saas/pull/483))
- **workspaces:** Skip covered workspaces when the default plan changes ([#485](https://github.com/AntelopeJS/dms-saas/pull/485))
- **billing:** Price a plan change once when the upgrade modal opens ([#486](https://github.com/AntelopeJS/dms-saas/pull/486))
- **billing:** Stop reading the next invoice twice on a page refresh ([#487](https://github.com/AntelopeJS/dms-saas/pull/487))
- **crons:** Stop loading subscriptions that lack the field a job looks for ([#482](https://github.com/AntelopeJS/dms-saas/pull/482))
- **back-office:** Read the invoices of a credit note page in one query ([#484](https://github.com/AntelopeJS/dms-saas/pull/484))

### 🩹 Fixes

- Correct the defects found in the code review ([#462](https://github.com/AntelopeJS/dms-saas/pull/462))
- Correct the billing, sign-up and permission defects of the code review ([#468](https://github.com/AntelopeJS/dms-saas/pull/468))
- **billing:** Take Stripe events again after our own change, and refuse unpaid plan retirements ([#469](https://github.com/AntelopeJS/dms-saas/pull/469))
- **screens:** Keep typed values, count permissions right, show whole letters and local dates ([#494](https://github.com/AntelopeJS/dms-saas/pull/494))
- **texts:** Correct six sentences and two links, publish the interface's TSDoc ([#495](https://github.com/AntelopeJS/dms-saas/pull/495))
- **plan-changes:** Stop a failed upgrade from locking the workspace ([#489](https://github.com/AntelopeJS/dms-saas/pull/489))
- **money:** Count amounts in the minor units Stripe charges ([#491](https://github.com/AntelopeJS/dms-saas/pull/491))
- **back-office:** Read old rows, fill the exports, report a failed evaluation ([#493](https://github.com/AntelopeJS/dms-saas/pull/493))
- **back-office:** Correct the credit, upgrade, retire and revenue figures ([#496](https://github.com/AntelopeJS/dms-saas/pull/496))
- **checkout:** Keep the saved billing identity and the trial of a first checkout ([#490](https://github.com/AntelopeJS/dms-saas/pull/490))
- **billing:** Refund the unused time of every invoice at cancellation ([#492](https://github.com/AntelopeJS/dms-saas/pull/492))

### 🏡 Chore

- Remove the playground lockfiles committed by mistake ([#467](https://github.com/AntelopeJS/dms-saas/pull/467))
- **deps:** Update non-major dependencies ([#470](https://github.com/AntelopeJS/dms-saas/pull/470))
- **deps:** Update pnpm to v10.34.10 ([#471](https://github.com/AntelopeJS/dms-saas/pull/471))

### ✅ Tests

- **journeys:** Let journey tests drive a run that is held between commands ([#478](https://github.com/AntelopeJS/dms-saas/pull/478))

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

## v0.22.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.21.0...v0.22.0)

### 🚀 Enhancements

- **workspaces:** Record who suspended a workspace, and align plan and registration rules ([#457](https://github.com/AntelopeJS/dms-saas/pull/457))
- Run on dms 0.33.0 and interface-dms 0.23.0 ([#458](https://github.com/AntelopeJS/dms-saas/pull/458))

### 🩹 Fixes

- Say that a free trial asks for a card, restore the Stripe outage message ([#452](https://github.com/AntelopeJS/dms-saas/pull/452))
- **frontend:** Ask for the credit note preview once ([#454](https://github.com/AntelopeJS/dms-saas/pull/454))
- **docs:** Pass the Helio demo onboarding in the capture script ([#455](https://github.com/AntelopeJS/dms-saas/pull/455))
- **workspaces:** Follow the DMS 0.33 invitation rules ([#459](https://github.com/AntelopeJS/dms-saas/pull/459))
- **plan-changes:** Let a plan change go through after a server was killed ([#446](https://github.com/AntelopeJS/dms-saas/pull/446))
- **interface-dms-saas:** Keep the hidden filter working when DataType.filter takes one object ([#447](https://github.com/AntelopeJS/dms-saas/pull/447))

### 💅 Refactors

- Import each name from where it is declared ([#450](https://github.com/AntelopeJS/dms-saas/pull/450))

### 📖 Documentation

- **saas:** Go from 20 pages to 12 ([#448](https://github.com/AntelopeJS/dms-saas/pull/448))

### 🏡 Chore

- **playground:** Send mail with nodemailer 0.1.0 ([#444](https://github.com/AntelopeJS/dms-saas/pull/444))
- **deps:** Update antelopejs packages ([#456](https://github.com/AntelopeJS/dms-saas/pull/456))
- **interface:** Check exports with antelopejs-check-exports ([#451](https://github.com/AntelopeJS/dms-saas/pull/451))

### ✅ Tests

- **plans:** Wait for the migration before deleting the retired plan ([#453](https://github.com/AntelopeJS/dms-saas/pull/453))

### 🤖 CI

- Run the unit suite through pnpm test ([#445](https://github.com/AntelopeJS/dms-saas/pull/445))

#### ⚠️ Breaking Changes

- Run on dms 0.33.0 and interface-dms 0.23.0 ([#458](https://github.com/AntelopeJS/dms-saas/pull/458))
- **workspaces:** Follow the DMS 0.33 invitation rules ([#459](https://github.com/AntelopeJS/dms-saas/pull/459))

### ❤️ Contributors

- Antony Rizzitelli

## v0.21.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.20.2...v0.21.0)

### 🚀 Enhancements

- **workspaces:** Require the legal acceptance to create a workspace and record it ([#435](https://github.com/AntelopeJS/dms-saas/pull/435))
- **plans:** Follow a retired plan from its link and defaultPlanSlug ([#441](https://github.com/AntelopeJS/dms-saas/pull/441))
- Run on dms 0.32.0 and interface-dms 0.22.0 ([#443](https://github.com/AntelopeJS/dms-saas/pull/443))

### 🔥 Performance

- **workspaces:** Stop joining every tenant, and make listings, jobs and the segment editor faster ([#437](https://github.com/AntelopeJS/dms-saas/pull/437))

### 🩹 Fixes

- **plans:** Export plan price and MRR in the currency's main unit ([#438](https://github.com/AntelopeJS/dms-saas/pull/438))
- **plans:** Name the order of the reads that pick a plan ([#439](https://github.com/AntelopeJS/dms-saas/pull/439))
- **plans:** Open the sign-up of the plan picked on Pricing ([#440](https://github.com/AntelopeJS/dms-saas/pull/440))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#428](https://github.com/AntelopeJS/dms-saas/pull/428))
- **deps:** Update antelopejs packages ([#442](https://github.com/AntelopeJS/dms-saas/pull/442))

### ✅ Tests

- **users:** Store the contract subject's display name ([#434](https://github.com/AntelopeJS/dms-saas/pull/434))
- **journeys:** Run on the shared 30 second timeout ([#436](https://github.com/AntelopeJS/dms-saas/pull/436))

#### ⚠️ Breaking Changes

- **workspaces:** Require the legal acceptance to create a workspace and record it ([#435](https://github.com/AntelopeJS/dms-saas/pull/435))
- Run on dms 0.32.0 and interface-dms 0.22.0 ([#443](https://github.com/AntelopeJS/dms-saas/pull/443))

### ❤️ Contributors

- Antony Rizzitelli

## v0.20.2

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.20.1...v0.20.2)

### 🩹 Fixes

- Design systems that restyle shape, type, shell and charts, with… ([#424](https://github.com/AntelopeJS/dms-saas/pull/424))
- **segments:** Load the workspace records on every database ([#431](https://github.com/AntelopeJS/dms-saas/pull/431))
- **platform:** Load the owner's dashboard and workspace page on every database ([#433](https://github.com/AntelopeJS/dms-saas/pull/433))

### 📦 Build

- Build and typecheck with TypeScript 7 through antelopejs-tsc ([#429](https://github.com/AntelopeJS/dms-saas/pull/429))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/dms to v0.31.5 ([#417](https://github.com/AntelopeJS/dms-saas/pull/417))
- **deps:** Update antelopejs packages ([#419](https://github.com/AntelopeJS/dms-saas/pull/419))
- Design systems that restyle shape, type, shell and charts, with… ([#421](https://github.com/AntelopeJS/dms-saas/pull/421))
- **deps:** Update antelopejs packages ([#423](https://github.com/AntelopeJS/dms-saas/pull/423))
- **deps:** Update antelopejs packages ([#425](https://github.com/AntelopeJS/dms-saas/pull/425))
- **deps:** Update node.js types ([#426](https://github.com/AntelopeJS/dms-saas/pull/426))
- **deps:** Update non-major dependencies ([#427](https://github.com/AntelopeJS/dms-saas/pull/427))

### ❤️ Contributors

- Antony Rizzitelli

## v0.20.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.20.0...v0.20.1)

### 💅 Refactors

- Chain the workspace filter with interface-dms chainFilter, on dms 0.31.2 ([#404](https://github.com/AntelopeJS/dms-saas/pull/404))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#416](https://github.com/AntelopeJS/dms-saas/pull/416))

### ❤️ Contributors

- Antony Rizzitelli

## v0.20.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.19.0...v0.20.0)

### 🩹 Fixes

- **deps:** Accept interface-dms 0.21.0 and dms 0.31.0 ([#415](https://github.com/AntelopeJS/dms-saas/pull/415))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/tooling-configs to v0.11.9 ([#413](https://github.com/AntelopeJS/dms-saas/pull/413))
- **deps:** Update antelopejs packages ([#412](https://github.com/AntelopeJS/dms-saas/pull/412))

### ❤️ Contributors

- Antony Rizzitelli

## v0.19.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.18.1...v0.19.0)

### 🏡 Chore

- **deps:** Dms, dms-frontend and api ready to release together on… ([#411](https://github.com/AntelopeJS/dms-saas/pull/411))

### ❤️ Contributors

- Antony Rizzitelli

## v0.18.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.18.0...v0.18.1)

### 🩹 Fixes

- **users:** Erase a deleted user's rows on USER_DELETED ([#407](https://github.com/AntelopeJS/dms-saas/pull/407))
- **users:** Erase the issuer from Stripe credit note metadata on USER_DELETED ([#408](https://github.com/AntelopeJS/dms-saas/pull/408))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/tooling-configs to v0.11.7 ([#402](https://github.com/AntelopeJS/dms-saas/pull/402))
- **deps:** Update dependency @antelopejs/tooling-configs to v0.11.8 ([#409](https://github.com/AntelopeJS/dms-saas/pull/409))

### ❤️ Contributors

- Antony Rizzitelli

## v0.18.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.17.1...v0.18.0)

### 🩹 Fixes

- **deps:** Update antelopejs packages ([#401](https://github.com/AntelopeJS/dms-saas/pull/401))
- **deps:** Move interface-dms to ~0.19.0 and dms to ~0.28.0 ([#405](https://github.com/AntelopeJS/dms-saas/pull/405))

### ❤️ Contributors

- Antony Rizzitelli

## v0.17.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.17.0...v0.17.1)

### 🩹 Fixes

- Pin stable releases in place of -next previews ([#393](https://github.com/AntelopeJS/dms-saas/pull/393))

### 💅 Refactors

- **frontend:** Check frontend-vue with Knip and remove its dead code ([#397](https://github.com/AntelopeJS/dms-saas/pull/397))
- Run Knip in full and remove the dead code it reports ([#400](https://github.com/AntelopeJS/dms-saas/pull/400))

### 📖 Documentation

- Drop AGENTS.md lines that restate a check or script ([#398](https://github.com/AntelopeJS/dms-saas/pull/398))

### 📦 Build

- **deps:** Depend on the stable tooling-configs 0.11.1 ([#399](https://github.com/AntelopeJS/dms-saas/pull/399))

### 🏡 Chore

- **playground:** Move auth-jwt to ~1.2.0 and mongodb to ~1.9.0 ([#394](https://github.com/AntelopeJS/dms-saas/pull/394))
- **deps:** Update dependency @antelopejs/core to v1.25.4 ([#395](https://github.com/AntelopeJS/dms-saas/pull/395))
- **deps:** Update dependency @antelopejs/tooling-configs to v0.10.23 ([#396](https://github.com/AntelopeJS/dms-saas/pull/396))

### ❤️ Contributors

- Antony Rizzitelli

## v0.17.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.16.2...v0.17.0)

### 🚀 Enhancements

- Require interface-database 0.4.5, move tooling-configs to 0.10.20 and sync ([#373](https://github.com/AntelopeJS/dms-saas/pull/373))
- **deps:** State the raised dms-frontend engines floor ([#375](https://github.com/AntelopeJS/dms-saas/pull/375))
- **automation:** Saas billing triggers, workspace reads and lifecycle fixes ([#329](https://github.com/AntelopeJS/dms-saas/pull/329))

### 🩹 Fixes

- **billing:** Answer the pending-downgrade refusal with a translation key ([#370](https://github.com/AntelopeJS/dms-saas/pull/370))
- **deps:** Restore the interface floors the sync raised and move tooling-configs to 0.10.22 ([#378](https://github.com/AntelopeJS/dms-saas/pull/378))
- **workspaces:** Run the provisioning listeners for operator-created workspaces and publish migrated workspaces right away ([#383](https://github.com/AntelopeJS/dms-saas/pull/383))
- Promote work/2026-12-06-fix-the-bugs-and-gaps-found-in-the-2026-93556d1c to main ([#390](https://github.com/AntelopeJS/dms-saas/pull/390))
- **workspaces:** Keep the workspace table's grant checks next to its reporting currency totals ([#391](https://github.com/AntelopeJS/dms-saas/pull/391))
- **deps:** Depend on the stable @antelopejs/interface-dms-automation, @antelopejs/dms, @antelopejs/dms-frontend and @antelopejs/mongodb

### 📦 Build

- **deps:** Move to @antelopejs/core 1.25 and dms-frontend 0.11.18 ([#371](https://github.com/AntelopeJS/dms-saas/pull/371))
- **deps:** Move tooling-configs to 0.10.21 and sync ([#376](https://github.com/AntelopeJS/dms-saas/pull/376))

### 🏡 Chore

- **deps:** Update antelopejs tooling configs ([#379](https://github.com/AntelopeJS/dms-saas/pull/379))
- **deps:** Update antelopejs packages ([#361](https://github.com/AntelopeJS/dms-saas/pull/361))
- **deps:** Update non-major dependencies ([#389](https://github.com/AntelopeJS/dms-saas/pull/389))
- Promote work/2026-12-04-design-system-rollout-land-alessaloisio-63196624 to main ([#380](https://github.com/AntelopeJS/dms-saas/pull/380))

#### ⚠️ Breaking Changes

- **deps:** State the raised dms-frontend engines floor ([#375](https://github.com/AntelopeJS/dms-saas/pull/375))
- **automation:** Saas billing triggers, workspace reads and lifecycle fixes ([#329](https://github.com/AntelopeJS/dms-saas/pull/329))
- **workspaces:** Run the provisioning listeners for operator-created workspaces and publish migrated workspaces right away ([#383](https://github.com/AntelopeJS/dms-saas/pull/383))

### ❤️ Contributors

- Antony Rizzitelli
- Thomas

## v0.16.2

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.16.1...v0.16.2)

### 🩹 Fixes

- **lint:** Satisfy antelopejs(no-inherited-key-lookup) ([#365](https://github.com/AntelopeJS/dms-saas/pull/365))
- Promote work/2026-11-29-mockups-register-modules-catalog-custom-3449c325 to main ([#364](https://github.com/AntelopeJS/dms-saas/pull/364))

### 🏡 Chore

- **deps:** Update node.js types ([#359](https://github.com/AntelopeJS/dms-saas/pull/359))
- **deps:** Update @antelopejs/tooling-configs to 0.10.18 and satisfy its new lint rules ([#360](https://github.com/AntelopeJS/dms-saas/pull/360))

### ❤️ Contributors

- Antony Rizzitelli

## v0.16.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.16.0...v0.16.1)

### 🚀 Enhancements

- **plan-changes:** Show a policy's notices and refusals in the reader's language ([#355](https://github.com/AntelopeJS/dms-saas/pull/355))
- **notifications:** E-mail the billing notifications once per event, with host enrichers ([#357](https://github.com/AntelopeJS/dms-saas/pull/357))

### 📦 Build

- **deps:** Move to tooling-configs 0.10.15 and its visibility-based CI runner ([#356](https://github.com/AntelopeJS/dms-saas/pull/356))

### 🏡 Chore

- **deps:** Update antelopejs tooling configs ([#343](https://github.com/AntelopeJS/dms-saas/pull/343))

### ❤️ Contributors

- Antony Rizzitelli
- dada-sudo

## v0.16.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.15.1...v0.16.0)

### 🩹 Fixes

- Pass a compare argument to toSorted and move to dms 0.24.3 with dms-frontend 0.11.12 ([#340](https://github.com/AntelopeJS/dms-saas/pull/340))
- **segments:** Refuse a condition without a value, and keep unreadable rules out of the editor ([#341](https://github.com/AntelopeJS/dms-saas/pull/341))
- **segments:** Offer to clear rules the editor cannot read and start over ([#349](https://github.com/AntelopeJS/dms-saas/pull/349))
- **segments:** Refuse a workspaceNames that is not a list of strings ([#350](https://github.com/AntelopeJS/dms-saas/pull/350))

### 📦 Build

- **deps:** Require @antelopejs/dms-frontend 0.11.11 ([#354](https://github.com/AntelopeJS/dms-saas/pull/354))

### 🏡 Chore

- **deps:** Move to tooling-configs 0.10.7 with a 24-hour release age ([#335](https://github.com/AntelopeJS/dms-saas/pull/335))
- **deps:** Update non-major dependencies ([#344](https://github.com/AntelopeJS/dms-saas/pull/344))
- **deps:** Move to tooling-configs 0.10.14 and its shared test timeout ([#342](https://github.com/AntelopeJS/dms-saas/pull/342))
- **deps:** Move to @antelopejs/dms 0.25.2 and interface-dms 0.17.3 ([#352](https://github.com/AntelopeJS/dms-saas/pull/352))

### ✅ Tests

- Give the Mongo-backed unit tests 20 s each ([#338](https://github.com/AntelopeJS/dms-saas/pull/338))

#### ⚠️ Breaking Changes

- **deps:** Require @antelopejs/dms-frontend 0.11.11 ([#354](https://github.com/AntelopeJS/dms-saas/pull/354))

### ❤️ Contributors

- Antony Rizzitelli
- dada-sudo

## v0.15.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.15.0...v0.15.1)

### 🏡 Chore

- **deps:** Move to @antelopejs/interface-dms 0.17 and @antelopejs/dms 0.24 ([#333](https://github.com/AntelopeJS/dms-saas/pull/333))

### ❤️ Contributors

- Antony Rizzitelli

## v0.15.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.14.0...v0.15.0)

### 🩹 Fixes

- **billing:** Let a concurrent first subscription insert lose to the existing row ([#330](https://github.com/AntelopeJS/dms-saas/pull/330))

### 💅 Refactors

- **frontend:** Lint the whole module under the tooling-configs 0.10 comment rule ([#328](https://github.com/AntelopeJS/dms-saas/pull/328))

#### ⚠️ Breaking Changes

- **frontend:** Lint the whole module under the tooling-configs 0.10 comment rule ([#328](https://github.com/AntelopeJS/dms-saas/pull/328))

### ❤️ Contributors

- Antony Rizzitelli

## v0.14.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.13.0...v0.14.0)

### 📦 Build

- **deps:** Stable dms cleanups after the 0.22 release ([#324](https://github.com/AntelopeJS/dms-saas/pull/324))
- **deps:** Move to interface-dms 0.16, dms 0.23 and zod 4 ([#327](https://github.com/AntelopeJS/dms-saas/pull/327))

#### ⚠️ Breaking Changes

- **deps:** Move to interface-dms 0.16, dms 0.23 and zod 4 ([#327](https://github.com/AntelopeJS/dms-saas/pull/327))

### ❤️ Contributors

- Antony Rizzitelli

## v0.13.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.12.4...v0.13.0)

### 🩹 Fixes

- **frontend:** Fall back to the initial when the workspace trigger logo fails ([#316](https://github.com/AntelopeJS/dms-saas/pull/316))
- **export:** Include the workspace logo row and file in the tenant data export ([#317](https://github.com/AntelopeJS/dms-saas/pull/317))
- **frontend:** Load the workspace switcher again after an account change ([#318](https://github.com/AntelopeJS/dms-saas/pull/318))
- **webhooks:** Answer 404 on the Stripe webhook while Stripe is not configured ([#319](https://github.com/AntelopeJS/dms-saas/pull/319))
- **deps:** Pin the 0.15 line's interface-dms preview ([#322](https://github.com/AntelopeJS/dms-saas/pull/322))
- **deps:** Depend on the stable @antelopejs/interface-dms, @antelopejs/dms and @antelopejs/dms-frontend

### 💅 Refactors

- **interface:** Retire the whole-table invoice helper getAllInvoices ([#320](https://github.com/AntelopeJS/dms-saas/pull/320))

### 📦 Build

- Use pnpm 10.34.9 so minimumReleaseAge applies ([#313](https://github.com/AntelopeJS/dms-saas/pull/313))

### 🏡 Chore

- Delete the verify skill and the names it left in the e2e playground ([#312](https://github.com/AntelopeJS/dms-saas/pull/312))

### ✅ Tests

- **e2e:** Cover the main user flows in the browser and run every journey in the merge queue ([#309](https://github.com/AntelopeJS/dms-saas/pull/309))
- **journeys:** Run the HTTP journeys as Vitest integration tests on the dms e2e kit ([#310](https://github.com/AntelopeJS/dms-saas/pull/310))
- **e2e:** Run the suites and the feature map check without the verify skill or dms-control ([#311](https://github.com/AntelopeJS/dms-saas/pull/311))
- Read tenant members through a projected query instead of listAll ([#321](https://github.com/AntelopeJS/dms-saas/pull/321))

#### ⚠️ Breaking Changes

- **interface:** Retire the whole-table invoice helper getAllInvoices ([#320](https://github.com/AntelopeJS/dms-saas/pull/320))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.4

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.12.3...v0.12.4)

### 🚀 Enhancements

- **workspaces:** Upload a workspace logo and show it in the switcher ([#307](https://github.com/AntelopeJS/dms-saas/pull/307))

### 🩹 Fixes

- **deps:** Drop the interface-dms and interface-dms-builder overrides ([#306](https://github.com/AntelopeJS/dms-saas/pull/306))

### 🏡 Chore

- **deps:** Move to @antelopejs/dms 0.21 and @antelopejs/mongodb 1.8.10 ([#304](https://github.com/AntelopeJS/dms-saas/pull/304))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.3

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.12.2...v0.12.3)

### 🚀 Enhancements

- **plan-changes:** Let a plan-change policy return a non-blocking notice ([#288](https://github.com/AntelopeJS/dms-saas/pull/288))

### 🔥 Performance

- **dms-saas:** Count, sum and cut the platform reads in the query ([#302](https://github.com/AntelopeJS/dms-saas/pull/302))

### 🩹 Fixes

- **stripe:** Cancel only the workspace still billed on the deleted subscription ([#287](https://github.com/AntelopeJS/dms-saas/pull/287))
- **deps:** Depend on the stable @antelopejs/mongodb

### 📖 Documentation

- Drop the reverted pairs from the v0.12.2 changelog ([#299](https://github.com/AntelopeJS/dms-saas/pull/299))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.2

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.12.1...v0.12.2)

### 🔥 Performance

- **dms-saas:** Count members, invites and invoices in the database query ([#293](https://github.com/AntelopeJS/dms-saas/pull/293))

### 🩹 Fixes

- **dms-saas:** Let a host load the module without its scheduled jobs ([#286](https://github.com/AntelopeJS/dms-saas/pull/286))
- **dms-saas:** Schedule the jobs once the DMS has bound its schemas ([#290](https://github.com/AntelopeJS/dms-saas/pull/290))

### 💅 Refactors

- **checks:** Adopt assertDmsComponents from @antelopejs/dms ([#280](https://github.com/AntelopeJS/dms-saas/pull/280))

### 📦 Build

- **dms-saas:** Publish stable releases through the shared workflow's publish hook ([#284](https://github.com/AntelopeJS/dms-saas/pull/284))

### 🏡 Chore

- **deps:** Move to the batch-answering mongodb driver and the 15 November releases ([#281](https://github.com/AntelopeJS/dms-saas/pull/281))

### ✅ Tests

- Open a session before minting the suite's access tokens ([#279](https://github.com/AntelopeJS/dms-saas/pull/279))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.12.0...v0.12.1)

### 🩹 Fixes

- **deps:** Admit interface-dms-automation 0.7, which dms-automation 0.11 provides ([#277](https://github.com/AntelopeJS/dms-saas/pull/277))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.12.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.11.1...v0.12.0)

### 🩹 Fixes

- **legal:** Render legal documents through an allowlist instead of v-html ([#267](https://github.com/AntelopeJS/dms-saas/pull/267))
- **playground:** Run the seed's existence reads, which interface-database 0.4.0 no longer runs ([#269](https://github.com/AntelopeJS/dms-saas/pull/269))
- **test:** Wait for the schema build before a suite's first test ([#272](https://github.com/AntelopeJS/dms-saas/pull/272))
- **test:** Run the four self-hosted Mongo suites on useMongoDatabase ([#274](https://github.com/AntelopeJS/dms-saas/pull/274))
- **frontend:** Name the DMS 0.20 components the screens draw ([#276](https://github.com/AntelopeJS/dms-saas/pull/276))

### 💅 Refactors

- Fix the code behind inline suppressions and frontend rule-offs ([#264](https://github.com/AntelopeJS/dms-saas/pull/264))
- **test:** Remove the test lint override ([#265](https://github.com/AntelopeJS/dms-saas/pull/265))
- **interface:** ⚠️  Declare CreditNote and Refund in one module ([#266](https://github.com/AntelopeJS/dms-saas/pull/266))

### 📦 Build

- **deps:** Move to tooling-configs 0.7 and cap @antelopejs ranges at the installed minor ([#275](https://github.com/AntelopeJS/dms-saas/pull/275))
- **deps:** ⚠️  Move every @antelopejs range to the newest released minor ([#268](https://github.com/AntelopeJS/dms-saas/pull/268))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-saas v0.9.0 ([8d26f89](https://github.com/AntelopeJS/dms-saas/commit/8d26f89))
- **release:** @antelopejs/interface-dms-saas v0.10.0 ([0a7cb86](https://github.com/AntelopeJS/dms-saas/commit/0a7cb86))

### 🤖 CI

- **test:** Typecheck the dms-saas test files ([#273](https://github.com/AntelopeJS/dms-saas/pull/273))
- Run the CI on Windows in parallel with Linux ([#270](https://github.com/AntelopeJS/dms-saas/pull/270))

#### ⚠️ Breaking Changes

- **interface:** ⚠️  Declare CreditNote and Refund in one module ([#266](https://github.com/AntelopeJS/dms-saas/pull/266))
- **deps:** ⚠️  Move every @antelopejs range to the newest released minor ([#268](https://github.com/AntelopeJS/dms-saas/pull/268))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))
- Dada-sudo <damir@altab.be>

## v0.11.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.11.0...v0.11.1)

### ✅ Tests

- **plans:** Store every locale when inserting per-locale plain data ([#263](https://github.com/AntelopeJS/dms-saas/pull/263))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.11.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.10.1...v0.11.0)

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

- **release:** @antelopejs/interface-dms-saas v0.8.0 ([d4b3f9c](https://github.com/AntelopeJS/dms-saas/commit/d4b3f9c))

#### ⚠️ Breaking Changes

- **plans:** ⚠️  Type the all-locales view of plan and feature texts ([#262](https://github.com/AntelopeJS/dms-saas/pull/262))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.10.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.10.0...v0.10.1)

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

- Remove the .amp directory ([#231](https://github.com/AntelopeJS/dms-saas/pull/231))
- **verify:** Remove seeded runs from the verification skill ([#232](https://github.com/AntelopeJS/dms-saas/pull/232))
- **ci:** Remove the weekly mutation caller ([#233](https://github.com/AntelopeJS/dms-saas/pull/233))
- **release:** @antelopejs/interface-dms-saas v0.7.1 ([54fdfca](https://github.com/AntelopeJS/dms-saas/commit/54fdfca))

### ✅ Tests

- Make two flaky assertions deterministic ([#239](https://github.com/AntelopeJS/dms-saas/pull/239))
- **formal:** Cover the aborting gate exemption and leave out foreign barriers ([#247](https://github.com/AntelopeJS/dms-saas/pull/247))

### 🤖 CI

- Call ci-node.yml@v1 ([#234](https://github.com/AntelopeJS/dms-saas/pull/234))
- Split the unit tests across two runners ([#238](https://github.com/AntelopeJS/dms-saas/pull/238))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.10.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.9.1...v0.10.0)

### 🏡 Chore

- Land the cleanup campaign on main ([#229](https://github.com/AntelopeJS/dms-saas/pull/229))
- **release:** @antelopejs/interface-dms-saas v0.7.0 ([33e591d](https://github.com/AntelopeJS/dms-saas/commit/33e591d))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.9.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.9.0...v0.9.1)

### 🩹 Fixes

- **billing:** Let a replica lose the insert of a singleton row ([#205](https://github.com/AntelopeJS/dms-saas/pull/205))

### 📖 Documentation

- **github:** Send questions and ideas to Discord ([#208](https://github.com/AntelopeJS/dms-saas/pull/208))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.9.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.8.1...v0.9.0)

### 🚀 Enhancements

- **frontend:** Enforce the backend boundary in production builds ([#154](https://github.com/AntelopeJS/dms-saas/pull/154))

### 🩹 Fixes

- **saas:** Report operator membership and journal workspace actions ([#158](https://github.com/AntelopeJS/dms-saas/pull/158))
- **saas:** Leave workspace-scoped pages when switching workspace ([#198](https://github.com/AntelopeJS/dms-saas/pull/198))
- **saas:** Present API failures once with DMS 0.13 ([#200](https://github.com/AntelopeJS/dms-saas/pull/200))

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

### 📦 Build

- Adopt the AntelopeJS guardrail pack ([#142](https://github.com/AntelopeJS/dms-saas/pull/142))
- Upgrade the guardrail pack to 0.2.11 ([#145](https://github.com/AntelopeJS/dms-saas/pull/145))
- **deps:** Bump @antelopejs/tooling-configs to 0.2.17 ([#157](https://github.com/AntelopeJS/dms-saas/pull/157))

### 🏡 Chore

- Configure Renovate with the shared preset ([#143](https://github.com/AntelopeJS/dms-saas/pull/143))

### ✅ Tests

- **skills:** Add eval cases for the dms-saas skills ([#144](https://github.com/AntelopeJS/dms-saas/pull/144))
- Replace the module mocks with real seams and bring the test-rule ceilings to zero ([#146](https://github.com/AntelopeJS/dms-saas/pull/146))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))
- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.8.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.8.0...v0.8.1)

### Upgrade notes

- **Minimum versions:** requires `@antelopejs/dms` 0.11 (`>=0.11.0`), `@antelopejs/interface-dms` 0.9 (`>=0.9.0`), `@antelopejs/interface-data-api` 0.4 (`>=0.4.0`) and the renderer `@antelopejs/dms-frontend` 0.9 (`>=0.9.0 <0.10.0`, declared in the frontend layer's `engines`). Upgrade the backend, interfaces and renderer together; on DMS 0.10 or earlier, stay on dms-saas 0.8.0 ([#139](https://github.com/AntelopeJS/dms-saas/pull/139)).
- Implements `@antelopejs/interface-dms-saas` 0.6.1, whose peer floors are `@antelopejs/interface-database >=0.1.11` and `@antelopejs/interface-database-decorators >=0.1.10`.
- ⚠️ **Breaking:** workspaces are provisioned through DMS `ProvisionTenant`, which registers the workspace's tenant-schema instance before the `TENANT_BEING_PROVISIONED` listeners run. DMS 0.11 also fires that hook for its `default` tenant, without an account, so `TenantBeingProvisionedPayload.userId` is now optional: a listener that read it as a `string` must handle its absence, typically by skipping the `default` tenant ([#137](https://github.com/AntelopeJS/dms-saas/pull/137)).
- ⚠️ **Behaviour change:** the default plan is no longer back-filled at startup or by the 15-minute cron. It is attached once to every workspace without a subscription when a platform-owner catalogue write (`POST`, `PUT`, `DELETE /plans`) changes the default plan, and to the `default` tenant when it is provisioned. Changing `defaultPlanSlug` and restarting no longer re-attaches anything; workspaces without a subscription are still covered when their billing page is first read. A catalogue written straight to the database (seed, import) does not go through the event ([#138](https://github.com/AntelopeJS/dms-saas/pull/138)).

### 🚀 Enhancements

- **settings:** Offer the module default on the billing rules ([#136](https://github.com/AntelopeJS/dms-saas/pull/136))
- Provision workspaces through DMS ProvisionTenant ([#137](https://github.com/AntelopeJS/dms-saas/pull/137))

### 💅 Refactors

- Attach the default plan on catalogue changes, not on a backfill ([#138](https://github.com/AntelopeJS/dms-saas/pull/138))

### 📖 Documentation

- **changelog:** Upgrade notes of dms-saas 0.8.0 ([#135](https://github.com/AntelopeJS/dms-saas/pull/135))

### 📦 Build

- Run on @antelopejs/dms 0.11 and @antelopejs/dms-frontend 0.9 ([#139](https://github.com/AntelopeJS/dms-saas/pull/139))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-saas v0.6.1 ([1e5c8b7](https://github.com/AntelopeJS/dms-saas/commit/1e5c8b7))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.8.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.7.4...v0.8.0)

### Upgrade notes

- Runs on `@antelopejs/dms` 0.10 (`@antelopejs/interface-dms >=0.8.0`, `@antelopejs/interface-data-api >=0.3.0`) and implements `@antelopejs/interface-dms-saas` 0.6, whose plan texts are localized fields.
- Block and permission ids: the platform dashboard's period selector moved into the page toolbar, from `<dashboard>.period` to `<dashboard>.toolbar.period`; the migration detail gains `<detail>.toolbar` and `<detail>.toolbar.live`. A custom operator role that granted `period` must be granted `toolbar` and `toolbar.period` again ([#112](https://github.com/AntelopeJS/dms-saas/pull/112)).
- i18n keys removed: `saas.tenant_billing.billing_info.address_line1`, `postal_code`, `city`, `country` and `country_placeholder` (the billing address uses the DMS address input, [#124](https://github.com/AntelopeJS/dms-saas/pull/124)). A project that overrides them can drop its overrides.

### 🚀 Enhancements

- **config:** Default allowedRedirectHosts to the dashboard's host ([#129](https://github.com/AntelopeJS/dms-saas/pull/129))
- **invoice-line-items:** ⚠️  Always finalize with the lines available; expose the billing period ([#130](https://github.com/AntelopeJS/dms-saas/pull/130))
- **frontend:** The frontend registration as a pure function of the config, declared as dmsFrontend ([#132](https://github.com/AntelopeJS/dms-saas/pull/132))
- **saas:** ⚠️  Plan names, descriptions and badges as localized fields ([#133](https://github.com/AntelopeJS/dms-saas/pull/133))
- **platform:** Adopt the DMS page toolbar on the dashboard and plan migration detail ([#112](https://github.com/AntelopeJS/dms-saas/pull/112))
- **platform:** Declare the plan and segment create forms with kind: "create" ([#128](https://github.com/AntelopeJS/dms-saas/pull/128))

### 🩹 Fixes

- **seats:** Read the member change kinds of MEMBER_BEING_CHANGED ([#131](https://github.com/AntelopeJS/dms-saas/pull/131))
- **auth:** Shape a role preview as an ordinary member's permissions ([#113](https://github.com/AntelopeJS/dms-saas/pull/113))
- **workspaces:** Drop the plan quick filter dms#370 refuses ([#127](https://github.com/AntelopeJS/dms-saas/pull/127), [#370](https://github.com/AntelopeJS/dms-saas/issues/370))
- **billing:** Show billing banners on every page, module area included ([#122](https://github.com/AntelopeJS/dms-saas/pull/122))
- **billing:** Churn on first compute, invoice period hydration, lifecycle docs ([#108](https://github.com/AntelopeJS/dms-saas/pull/108))
- **segments:** Normalise workspace MRR like the dashboard ([#114](https://github.com/AntelopeJS/dms-saas/pull/114))
- **saas:** Surface Stripe failures and align plan counters ([#111](https://github.com/AntelopeJS/dms-saas/pull/111))
- **saas:** Plan catalogue counters, Stripe sync warning and translated plan badges ([#123](https://github.com/AntelopeJS/dms-saas/pull/123))
- **saas:** Workspace Billing page layout, DMS address input and hydrating invoice periods ([#124](https://github.com/AntelopeJS/dms-saas/pull/124))
- **saas:** Offer every plan for complimentary access without a customer type ([#115](https://github.com/AntelopeJS/dms-saas/pull/115))

### 📦 Build

- Run on dms 0.10, interface-dms 0.8 and interface-data-api 0.3 ([#134](https://github.com/AntelopeJS/dms-saas/pull/134))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-saas v0.6.0 ([aecf70a](https://github.com/AntelopeJS/dms-saas/commit/aecf70a))

### ✅ Tests

- **invites:** Import ResolveInviteAvailability from its internal module ([#125](https://github.com/AntelopeJS/dms-saas/pull/125))

#### ⚠️ Breaking Changes

- **invoice-line-items:** ⚠️  Always finalize with the lines available; expose the billing period ([#130](https://github.com/AntelopeJS/dms-saas/pull/130))
- **saas:** ⚠️  Plan names, descriptions and badges as localized fields ([#133](https://github.com/AntelopeJS/dms-saas/pull/133))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Maxime Westhoven <maxime@altab.be>

## v0.7.4

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.7.3...v0.7.4)

### 🩹 Fixes

- **frontend:** Run on @antelopejs/dms-frontend 0.7 ([#121](https://github.com/AntelopeJS/dms-saas/pull/121))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.7.3

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.7.2...v0.7.3)

### 🩹 Fixes

- **billing:** Word a pending downgrade on the next invoice card and the review ([#120](https://github.com/AntelopeJS/dms-saas/pull/120))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.7.2

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.7.1...v0.7.2)

### 🩹 Fixes

- **billing:** Show the refused plan change's violations and renew a spent card intent ([#119](https://github.com/AntelopeJS/dms-saas/pull/119))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.7.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.7.0...v0.7.1)

### 🚀 Enhancements

- **billing:** Guarded Free downgrade and durable invoice line recovery ([#116](https://github.com/AntelopeJS/dms-saas/pull/116))

### 🩹 Fixes

- **public:** Send sign-in links to the DMS sign-in page ([#84](https://github.com/AntelopeJS/dms-saas/pull/84))

### 📖 Documentation

- Clarify learning paths and illustrate real outcomes ([#110](https://github.com/AntelopeJS/dms-saas/pull/110))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-saas v0.5.1 ([758ddb1](https://github.com/AntelopeJS/dms-saas/commit/758ddb1))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.7.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.6.1...v0.7.0)

### 💅 Refactors

- **saas:** ⚠️  Rename workspace lifecycle API to tenant ([#109](https://github.com/AntelopeJS/dms-saas/pull/109))

### 📦 Build

- Include shipped frontend in contributor workspace ([#104](https://github.com/AntelopeJS/dms-saas/pull/104))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-saas v0.5.0 ([4df8e2d](https://github.com/AntelopeJS/dms-saas/commit/4df8e2d))

#### ⚠️ Breaking Changes

- **saas:** ⚠️  Rename workspace lifecycle API to tenant ([#109](https://github.com/AntelopeJS/dms-saas/pull/109))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.6.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.6.0...v0.6.1)

### 🚀 Enhancements

- Let a shared cache keep the public legal pages ([#100](https://github.com/AntelopeJS/dms-saas/pull/100))

### 🩹 Fixes

- **general:** Read the page again after a rename, so the glance shows the new name ([#98](https://github.com/AntelopeJS/dms-saas/pull/98))
- **frontend:** Leave the no-workspace page out of the history once its token is spent ([#99](https://github.com/AntelopeJS/dms-saas/pull/99))
- **release:** Validate the packed workspace interface range ([#107](https://github.com/AntelopeJS/dms-saas/pull/107))

### 📖 Documentation

- Move the README into a user guide, add screenshots and dms-saas skill ([#91](https://github.com/AntelopeJS/dms-saas/pull/91))
- Streamline agent guidance ([#101](https://github.com/AntelopeJS/dms-saas/pull/101))
- Establish the saas consumer reference ([#102](https://github.com/AntelopeJS/dms-saas/pull/102))
- Make dense guide sections easier to scan ([#103](https://github.com/AntelopeJS/dms-saas/pull/103))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-saas v0.4.1 ([bb67aa2](https://github.com/AntelopeJS/dms-saas/commit/bb67aa2))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.6.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.5.1...v0.6.0)

### 🚀 Enhancements

- ⚠️  Migrate to DMS 0.9 and renderer 0.6 ([#97](https://github.com/AntelopeJS/dms-saas/pull/97))

#### ⚠️ Breaking Changes

- ⚠️  Migrate to DMS 0.9 and renderer 0.6 ([#97](https://github.com/AntelopeJS/dms-saas/pull/97))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.5.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.5.0...v0.5.1)

### 🚀 Enhancements

- **billing:** Turn the free-workspaces-per-card rule off by default ([#87](https://github.com/AntelopeJS/dms-saas/pull/87))

### 🩹 Fixes

- **billing:** Stretch overview cards to their row height ([#90](https://github.com/AntelopeJS/dms-saas/pull/90))
- **saas:** Name row fields with {{row.X}} tokens for dms 0.8 ([#89](https://github.com/AntelopeJS/dms-saas/pull/89))

### 💅 Refactors

- **plans:** List the table display beside the plan cards ([#85](https://github.com/AntelopeJS/dms-saas/pull/85))

### 🤖 CI

- Speed up pipeline ([#88](https://github.com/AntelopeJS/dms-saas/pull/88))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.5.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.4.0...v0.5.0)

### 🚀 Enhancements

- **saas:** ⚠️  V2 redesign on @antelopejs/dms 0.6 ([#81](https://github.com/AntelopeJS/dms-saas/pull/81))

### 📦 Build

- **saas:** Require @antelopejs/interface-dms-saas 0.4 ([#82](https://github.com/AntelopeJS/dms-saas/pull/82))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-saas v0.4.0 ([ec90112](https://github.com/AntelopeJS/dms-saas/commit/ec90112))

#### ⚠️ Breaking Changes

- **saas:** ⚠️  V2 redesign on @antelopejs/dms 0.6 ([#81](https://github.com/AntelopeJS/dms-saas/pull/81))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.4.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.15...v0.4.0)

### 🚀 Enhancements

- **saas:** ⚠️  Store feature display names and tooltips as localized fields ([#79](https://github.com/AntelopeJS/dms-saas/pull/79))

### 💅 Refactors

- **saas:** Namespace the plan cards display id ([#78](https://github.com/AntelopeJS/dms-saas/pull/78))

### 📦 Build

- **saas:** Require @antelopejs/interface-dms-saas 0.3 ([#80](https://github.com/AntelopeJS/dms-saas/pull/80))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-saas v0.3.0 ([04aa817](https://github.com/AntelopeJS/dms-saas/commit/04aa817))

#### ⚠️ Breaking Changes

- **saas:** ⚠️  Store feature display names and tooltips as localized fields ([#79](https://github.com/AntelopeJS/dms-saas/pull/79))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.15

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.14...v0.3.15)

### 🩹 Fixes

- Translate billing statuses and automation labels, confirm plan downgrades ([#76](https://github.com/AntelopeJS/dms-saas/pull/76))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.14

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.13...v0.3.14)

### 🩹 Fixes

- **billing:** Hide the upgrade and payment-method prompts on complimentary workspaces ([#75](https://github.com/AntelopeJS/dms-saas/pull/75))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.13

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.12...v0.3.13)

### 🩹 Fixes

- **workspaces:** Make the card optional for free plans ([#74](https://github.com/AntelopeJS/dms-saas/pull/74))

### 🏡 Chore

- **playground:** Open module source ranges ([#73](https://github.com/AntelopeJS/dms-saas/pull/73))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.12

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.11...v0.3.12)

### 🩹 Fixes

- Make database-initialized handlers safe to replay ([#71](https://github.com/AntelopeJS/dms-saas/pull/71))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-saas v0.2.7 ([91b70f5](https://github.com/AntelopeJS/dms-saas/commit/91b70f5))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.11

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.10...v0.3.11)

### 🚀 Enhancements

- **stripe:** Move to API version 2026-08-26.dahlia with stripe v22 ([#70](https://github.com/AntelopeJS/dms-saas/pull/70))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.10

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.9...v0.3.10)

### 🚀 Enhancements

- **frontend-vue:** Declare the @antelopejs/dms-frontend releases the layer supports ([#61](https://github.com/AntelopeJS/dms-saas/pull/61))

### 🩹 Fixes

- **frontend:** Send the payer email when confirming the card setup ([#60](https://github.com/AntelopeJS/dms-saas/pull/60))
- **billing:** Let owners resume or cancel an abandoned Stripe Checkout ([#69](https://github.com/AntelopeJS/dms-saas/pull/69))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.3.9

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.8...v0.3.9)

### 🩹 Fixes

- **billing:** Open Stripe Checkout on API 2025-08-27.basil and never strand a checkout ([#68](https://github.com/AntelopeJS/dms-saas/pull/68))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-saas v0.2.6 ([3a5a9d3](https://github.com/AntelopeJS/dms-saas/commit/3a5a9d3))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.8

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.7...v0.3.8)

### 🩹 Fixes

- **plans:** Reconcile plans with Stripe once the database is initialised ([#67](https://github.com/AntelopeJS/dms-saas/pull/67))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.7

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.6...v0.3.7)

### 🚀 Enhancements

- **plans:** Disable the invite action at the seat limit and translate plan and billing texts ([#66](https://github.com/AntelopeJS/dms-saas/pull/66))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.6

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.5...v0.3.6)

### 🚀 Enhancements

- **plans:** Keep every Stripe-billed plan synced, whoever writes it ([#65](https://github.com/AntelopeJS/dms-saas/pull/65))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-saas v0.2.5 ([9496157](https://github.com/AntelopeJS/dms-saas/commit/9496157))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.5

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.4...v0.3.5)

### 🩹 Fixes

- **deps:** Move to @antelopejs/dms 0.5.0 and interface-dms 0.3.1 ([#64](https://github.com/AntelopeJS/dms-saas/pull/64))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-saas v0.2.4 ([58ae025](https://github.com/AntelopeJS/dms-saas/commit/58ae025))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.4

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.3...v0.3.4)

### 🩹 Fixes

- **deps:** Cap @antelopejs/interface-dms-saas below the next minor and check interface ranges ([#63](https://github.com/AntelopeJS/dms-saas/pull/63))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.3

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.2...v0.3.3)

### 🔥 Performance

- **db:** Mark cross-instance indexes and upgrade the database stack ([#59](https://github.com/AntelopeJS/dms-saas/pull/59))

### 🩹 Fixes

- **db:** Key Stripe mirror rows and tenant singletons by stable ids ([#51](https://github.com/AntelopeJS/dms-saas/pull/51))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-saas v0.2.3 ([0e05ed0](https://github.com/AntelopeJS/dms-saas/commit/0e05ed0))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.2

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.1...v0.3.2)

### 💅 Refactors

- **dms-saas:** Remove support ticketing feature ([#49](https://github.com/AntelopeJS/dms-saas/pull/49))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-saas v0.2.2 ([78a1585](https://github.com/AntelopeJS/dms-saas/commit/78a1585))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.3.0...v0.3.1)

### 🩹 Fixes

- **segments:** Rotate the revision when the data API edits a segment ([#55](https://github.com/AntelopeJS/dms-saas/pull/55))
- **deps:** Sync the lockfile with the interface-dms-saas >=0.2.1 floor ([#57](https://github.com/AntelopeJS/dms-saas/pull/57))

### 🏡 Chore

- **release:** @antelopejs/interface-dms-saas v0.2.1 ([d47b84a](https://github.com/AntelopeJS/dms-saas/commit/d47b84a))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.2.1...v0.3.0)

### 🩹 Fixes

- **playground:** Start the playground on a fresh clone ([#47](https://github.com/AntelopeJS/dms-saas/pull/47))

### 💅 Refactors

- **billing:** ⚠️  Drop tolerance for legacy subscription, invoice and webhook rows ([#50](https://github.com/AntelopeJS/dms-saas/pull/50))
- **billing:** ⚠️  Always write revision and paid usage periods ([#53](https://github.com/AntelopeJS/dms-saas/pull/53))

### 🏡 Chore

- **playground:** Move to @antelopejs/dms-frontend 0.3.2 ([#52](https://github.com/AntelopeJS/dms-saas/pull/52))
- **release:** @antelopejs/interface-dms-saas v0.2.0 ([b022294](https://github.com/AntelopeJS/dms-saas/commit/b022294))

#### ⚠️ Breaking Changes

- **billing:** ⚠️  Drop tolerance for legacy subscription, invoice and webhook rows ([#50](https://github.com/AntelopeJS/dms-saas/pull/50))
- **billing:** ⚠️  Always write revision and paid usage periods ([#53](https://github.com/AntelopeJS/dms-saas/pull/53))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.2.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.2.0...v0.2.1)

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

- **release:** @antelopejs/interface-dms-saas v0.1.2 ([e7cbcf1](https://github.com/AntelopeJS/dms-saas/commit/e7cbcf1))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.1.8...v0.2.0)

### 💅 Refactors

- **build:** Merge tsconfig.build.json into tsconfig.json ([#27](https://github.com/AntelopeJS/dms-saas/pull/27))
- **package:** ⚠️  Drop moduleResolution node support and pack-based checks ([#31](https://github.com/AntelopeJS/dms-saas/pull/31))

### 🏡 Chore

- **agents:** Install Node 24 in setup script ([#23](https://github.com/AntelopeJS/dms-saas/pull/23))
- **playground:** Derive the api origin from config variables ([#25](https://github.com/AntelopeJS/dms-saas/pull/25))
- **playground:** Drop the private registry from .npmrc ([#30](https://github.com/AntelopeJS/dms-saas/pull/30))
- **release:** @antelopejs/interface-dms-saas v0.1.0 ([6c4d4ae](https://github.com/AntelopeJS/dms-saas/commit/6c4d4ae))
- **release:** @antelopejs/interface-dms-saas v0.1.1 ([2c70b49](https://github.com/AntelopeJS/dms-saas/commit/2c70b49))

### ✅ Tests

- **support:** Drop the DMS metadata assertion reaching into node_modules ([#24](https://github.com/AntelopeJS/dms-saas/pull/24))

### 🤖 CI

- **release:** Release next from a dedicated branch and restore requireCommits ([#28](https://github.com/AntelopeJS/dms-saas/pull/28))
- **release:** Reference the shared release workflows through v1 ([#29](https://github.com/AntelopeJS/dms-saas/pull/29))

#### ⚠️ Breaking Changes

- **package:** ⚠️  Drop moduleResolution node support and pack-based checks ([#31](https://github.com/AntelopeJS/dms-saas/pull/31))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.8

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.1.7...v0.1.8)

### 🩹 Fixes

- **playground:** Use hoisted dependency layout ([#20](https://github.com/AntelopeJS/dms-saas/pull/20))
- **playground:** Configure DMS JWT secret ([#21](https://github.com/AntelopeJS/dms-saas/pull/21))
- **frontend:** Theme the workspace switcher with app tokens ([#22](https://github.com/AntelopeJS/dms-saas/pull/22))

### 🏡 Chore

- Add orb playground setup ([#19](https://github.com/AntelopeJS/dms-saas/pull/19))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.7

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.1.6...v0.1.7)

### 🩹 Fixes

- **frontend:** Point legal links to registered pages ([#17](https://github.com/AntelopeJS/dms-saas/pull/17))
- **dms:** Use unified frontend CLI commands ([#16](https://github.com/AntelopeJS/dms-saas/pull/16))
- **frontend:** Match workspace switcher mockup ([#15](https://github.com/AntelopeJS/dms-saas/pull/15))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.6

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.1.5...v0.1.6)

### 💅 Refactors

- **frontend:** Import the SDK through #dms/frontend-module ([#14](https://github.com/AntelopeJS/dms-saas/pull/14))

### 🏡 Chore

- Align community files with the organization defaults ([#13](https://github.com/AntelopeJS/dms-saas/pull/13))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.5

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.1.4...v0.1.5)

### 🚀 Enhancements

- Extend the DMS members page by its page id ([#12](https://github.com/AntelopeJS/dms-saas/pull/12))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.4

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.1.3...v0.1.4)

### 🚀 Enhancements

- Declare the workspace finalize endpoint as session-opening ([#11](https://github.com/AntelopeJS/dms-saas/pull/11))

### 🏡 Chore

- Require @antelopejs/core 1.7 ([#10](https://github.com/AntelopeJS/dms-saas/pull/10))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.3

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.1.2...v0.1.3)

## v0.1.2

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.1.1...v0.1.2)

## v0.1.1

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.1.0...v0.1.1)

### 🩹 Fixes

- **frontend:** Open the workspace session through the Inertia loader ([#6](https://github.com/AntelopeJS/dms-saas/pull/6))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.0

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/v0.0.2...v0.1.0)

### 🩹 Fixes

- **release:** ⚠️  Publish with pnpm and depend on the interface by range ([#4](https://github.com/AntelopeJS/dms-saas/pull/4))

### 🏡 Chore

- **frontend:** Drop the Nuxt-era server route ([#5](https://github.com/AntelopeJS/dms-saas/pull/5))

#### ⚠️ Breaking Changes

- **release:** ⚠️  Publish with pnpm and depend on the interface by range ([#4](https://github.com/AntelopeJS/dms-saas/pull/4))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.0.2

[compare changes](https://github.com/AntelopeJS/dms-saas/compare/interface-v0.0.2...v0.0.2)

### 🏡 Chore

- **release:** Build the interface package before releasing the runtime ([#3](https://github.com/AntelopeJS/dms-saas/pull/3))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

