import { antelopeKnipConfig } from "../../knip.config.ts";

/**
 * The suite lives in `test/`, not `src/test`, so the default entries reach
 * none of it, and `knip:all` would report every export the tests import as
 * unused. The Stripe CLI, which drives the webhook script, is not an npm
 * package. The DMS declarations the suite's typecheck reads import
 * `jsonwebtoken`, whose types the DMS does not depend on.
 */
const config = antelopeKnipConfig({
  entry: ["test/**/*.test.ts"],
  project: ["test/**/*.ts"],
  ignoreBinaries: ["stripe"],
  ignoreDependencies: ["@types/jsonwebtoken"],
});

const frontend = config.workspaces?.["frontend-vue"];

/**
 * dms-frontend loads `dms.server.ts` and `dms.email.ts` from the layer by
 * name, as it loads `dms.frontend.ts`, and the preset lists only the latter.
 */
export default {
  ...config,
  workspaces: {
    ...config.workspaces,
    "frontend-vue": {
      ...frontend,
      entry: [
        ...[frontend?.entry ?? []].flat(),
        "dms.server.ts",
        "dms.email.ts",
      ],
    },
  },
};
