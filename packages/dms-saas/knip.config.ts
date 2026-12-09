import { antelopeKnipConfig } from "../../knip.config.ts";

/**
 * The suite lives in `test/`, not `src/test`, so the default entries reach
 * none of it, and `knip:all` would report every export the tests import as
 * unused. The Stripe CLI, which drives the webhook script, is not an npm
 * package. The DMS declarations the suite's typecheck reads import
 * `jsonwebtoken`, whose types the DMS does not depend on.
 */
export default antelopeKnipConfig({
  entry: ["test/**/*.test.ts"],
  project: ["test/**/*.ts"],
  ignoreBinaries: ["stripe"],
  ignoreDependencies: ["@types/jsonwebtoken"],
});
