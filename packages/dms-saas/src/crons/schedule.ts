import { Logging } from "@antelopejs/interface-core/logging";
import cron, { type ScheduledTask } from "node-cron";

/** Schedules a recurring job and logs any unhandled rejection under its cron name. */
export function scheduleCron(
  name: string,
  expression: string,
  run: () => Promise<void>,
): ScheduledTask {
  return cron.schedule(expression, () => {
    void run().catch((error: unknown) => {
      Logging.Error(`[dms-saas:cron:${name}] failed`, error);
    });
  });
}
