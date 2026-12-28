import { createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test as base, expect, inject } from "vitest";
import {
  apiRequest,
  capturedMail,
  freshDatabase,
  loadRun,
  onboard,
  restartBackend,
  type RunState,
  saveRun,
} from "./run.ts";

/** A backend answer: its status (null when the call failed), its JSON body and the failure. */
export type Answer = Omit<Awaited<ReturnType<typeof apiRequest>>, "folder">;

/** A message the run's mail sink captured. */
export type CapturedMail = ReturnType<typeof capturedMail>[number];

/** A JSON value a test sends. */
export type Json = string | number | boolean | null | Json[] | JsonObject;

/** A JSON object a test sends; an undefined field is left out. */
export interface JsonObject {
  [key: string]: Json | undefined;
}

/** A call to the backend, as `as`: an account of the run, `anon` for nobody, `admin` by default. */
export interface ApiCall {
  method: string;
  path: string;
  body?: Json;
  as?: string;
}

const MAIL_TIMEOUT_MS = 15_000;
const MAIL_POLL_MS = 250;
const UNIQUE_BYTES = 4;
const PASSWORD_BYTES = 9;
const OPTIONS_KEY_LENGTH = 8;

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

/**
 * One test's hold on the run: a fresh database with an onboarded
 * administrator, the accounts the test adds, the mail sink, and restarts of
 * the backend under other module options.
 */
export class Journey {
  readonly #startedAt = new Date().toISOString();
  /** The variables the test's backend started under, before any `configure`. */
  readonly moduleOptions: Readonly<Record<string, string>>;
  #steps = 0;

  constructor(
    readonly state: RunState,
    readonly name: string,
  ) {
    this.moduleOptions = state.extraEnv;
  }

  /** Calls the backend; `label` names the call in the run's evidence folder. */
  async api(label: string, call: ApiCall): Promise<Answer> {
    const { status, body, error } = await apiRequest(this.state, {
      ...call,
      as: call.as ?? "admin",
      label,
      folder: () => this.#evidence(label),
    });
    return { status, body, error };
  }

  /** A new numbered folder for one step's evidence, under `<run>/evidence/journeys/<test>/`. */
  #evidence(label: string): string {
    this.#steps += 1;
    const folder = join(
      this.state.evidence,
      "journeys",
      slug(this.name),
      `${String(this.#steps).padStart(3, "0")}-${slug(label)}`,
    );
    mkdirSync(folder, { recursive: true });
    return folder;
  }

  /** Keeps the credentials of an account the test created, so calls can act as it. */
  addAccount(name: string, credentials: { email: string; password: string }) {
    this.state.accounts = { ...this.state.accounts, [name]: credentials };
    saveRun(this.state);
  }

  /** An address unique to this run and test, which the mail sink receives. */
  email(name: string): string {
    return `${name}+${this.state.id}-${slug(this.name)}@verify.local`.toLowerCase();
  }

  /** A string unique to this test, for names it creates. */
  unique(prefix: string): string {
    return `${prefix} ${randomBytes(UNIQUE_BYTES).toString("hex")}`;
  }

  /** A password the DMS policy accepts. */
  password(): string {
    return `Vr1!${randomBytes(PASSWORD_BYTES).toString("base64url").replace(/[-_]/g, "x")}`;
  }

  /** Restarts the backend on the same database, under `state.extraEnv`. */
  async restartBackend(): Promise<void> {
    try {
      await restartBackend(this.state);
    } finally {
      saveRun(this.state);
    }
  }

  /**
   * The mail captured since the test started, waiting until `accept` matches
   * one or the timeout passes; `match` is the latest match.
   */
  async mail(
    accept: (message: CapturedMail) => boolean,
  ): Promise<{ messages: CapturedMail[]; match: CapturedMail | undefined }> {
    const deadline = Date.now() + MAIL_TIMEOUT_MS;
    const read = () =>
      capturedMail(this.state.mail).filter(
        (message) => message.receivedAt >= this.#startedAt,
      );
    let messages = read();
    while (!messages.some(accept) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, MAIL_POLL_MS));
      messages = read();
    }
    return { messages, match: messages.findLast(accept) };
  }
}

/**
 * The suffix of the `index`th test's database. It names the module options,
 * because the kit gives a test the backend it started ahead on the next
 * suffix: one started under other options is on another database, so it is
 * not taken.
 */
function databaseSuffix(options: Record<string, string>, index: number) {
  const key = createHash("sha256")
    .update(JSON.stringify(options))
    .digest("hex")
    .slice(0, OPTIONS_KEY_LENGTH);
  return `${key}j${String(index).padStart(3, "0")}`;
}

/**
 * Vitest's `test` with a `journey`: before the test, the run moves onto an
 * empty database served by a backend of its own, and its administrator is
 * onboarded and signed in. That backend runs under `moduleOptions`, the
 * `E2E_SAAS_*` variables a file sets with `test.extend`. The tests of the
 * project share one run, so they run one at a time.
 */
export const test = base.extend<{
  moduleOptions: Record<string, string>;
  journey: Journey;
}>({
  moduleOptions: {},
  journey: async ({ task, moduleOptions }, use) => {
    const state = loadRun(inject("dmsRun"));
    const runOptions = state.extraEnv;
    state.extraEnv = { ...runOptions, ...moduleOptions };
    const index = (state.journeyCount ?? 0) + 1;
    state.journeyCount = index;
    try {
      await freshDatabase(state, databaseSuffix(state.extraEnv, index));
      const { register, login } = await onboard(state, {});
      expect(register.status, "the administrator registers").toBe(200);
      expect(login?.status, "the administrator signs in").toBe(200);
      saveRun(state);
      await use(new Journey(state, task.name));
    } finally {
      state.extraEnv = runOptions;
      saveRun(state);
    }
  },
});

export { expect };
