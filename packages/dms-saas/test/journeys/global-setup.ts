import type { TestProject } from "vitest/node";
import { loadRun, startRun } from "./run.ts";

declare module "vitest" {
  export interface ProvidedContext {
    /** The folder of the DMS run the journey tests drive. */
    dmsRun: string;
  }
}

/**
 * Starts one run of the e2e playground for the journey tests: the
 * prepare commands (none with `DMS_E2E_PREBUILT=1`), its own MongoDB, a mail
 * sink, the backend and the built dashboard on free ports. Stops it once
 * every test has run. With `DMS_E2E_RUN` set to the folder of a run
 * `node e2e/hold.mjs` holds, the tests drive that run and it stops nothing.
 */
export default async function setup(
  project: TestProject,
): Promise<(() => Promise<void>) | undefined> {
  const held = process.env["DMS_E2E_RUN"];
  if (held) {
    await fetch(loadRun(held).apiUrl).catch((cause: unknown) => {
      throw new Error(
        `DMS_E2E_RUN names ${held}, which no longer answers: start a run with node e2e/hold.mjs`,
        { cause },
      );
    });
    project.provide("dmsRun", held);
    return undefined;
  }
  const { run, stop } = await startRun();
  project.provide("dmsRun", run.dir);
  return stop;
}
