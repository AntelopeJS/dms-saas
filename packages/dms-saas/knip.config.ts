import { antelopeKnipConfig } from "../../knip.config.ts";

/**
 * The suite lives in `test/`, not `src/test`, so the default entries reach
 * none of it, and `knip:all` would report every export the tests import as
 * unused. The Stripe CLI, which drives the webhook script, is not an npm
 * package. The DMS declarations the suite's typecheck reads import
 * `jsonwebtoken`, whose types the DMS does not depend on. A controller or
 * page class that no file imports is registered by its decorator when the
 * module loads, and `noUnusedLocals` refuses it unexported, so each one keeps
 * its `export` and is ignored here. `CountOccupiedSeats` is an interface handler
 * the module store resolves by name from the implementation module.
 */
const config = antelopeKnipConfig({
  entry: ["test/**/*.test.ts"],
  project: ["test/**/*.ts"],
  ignoreBinaries: ["stripe"],
  ignoreDependencies: ["@types/jsonwebtoken"],
});

export default {
  ...config,
  ignoreIssues: {
    "src/implementations/dms-saas/plan-changes.ts": ["exports"],
    "src/pages/platform/credit-notes.ts": ["exports"],
    "src/pages/platform/plans/edit.ts": ["exports"],
    "src/pages/platform/plans/migrations.ts": ["exports"],
    "src/pages/public/auth/no-workspace.ts": ["exports"],
    "src/pages/tenant/workspace-suspended.ts": ["exports"],
    "src/routes/platformOwner/billing-stats.ts": ["exports"],
    "src/routes/platformOwner/plan-dialogs.ts": ["exports"],
    "src/routes/platformOwner/platform-notes.ts": ["exports"],
    "src/routes/platformOwner/segments.ts": ["exports"],
    "src/routes/platformOwner/stripe-dashboard.ts": ["exports"],
    "src/routes/platformOwner/users-detail.ts": ["exports"],
    "src/routes/tenant/billing-portal.ts": ["exports"],
    "src/routes/tenant/complimentary-banner.ts": ["exports"],
    "src/routes/tenant/tenant-plan-authentication.ts": ["exports"],
    "src/routes/tenant/tenant-upcoming-invoice.ts": ["exports"],
    "src/routes/tenant/workspace-access.ts": ["exports"],
  },
};
