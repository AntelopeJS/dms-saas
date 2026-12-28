/**
 * Starts one run of the journeys playground and holds it until Ctrl+C, for
 * the journey tests to drive again and again: `node e2e/hold.mjs`. It prints the
 * `DMS_E2E_RUN` the test commands need once the run is ready.
 *
 * @module
 */
import { startRun } from "@antelopejs/dms/e2e/run";

const KEEP_ALIVE_MS = 60_000;

const { run } = await startRun();
console.log(`export DMS_E2E_RUN=${run.dir}`);
setInterval(() => undefined, KEEP_ALIVE_MS);
