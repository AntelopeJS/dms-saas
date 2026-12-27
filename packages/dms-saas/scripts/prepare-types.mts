/**
 * Writes the types the Vue layer's tsconfig.json extends to `.dms-types`, with
 * `ajs dms prepare-types`. A run with the inputs of the last successful one
 * exits at once: the command installs a workspace of its own and runs vue-tsc
 * on it, whatever changed. Remove `.dms-types` to force a run.
 *
 * @module
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DMS_LAYER = "node_modules/@antelopejs/dms/frontend-vue";
const MODULE_LAYER = "frontend-vue";
const OUT = ".dms-types";
const STAMP = path.join(OUT, "inputs.sha256");

process.chdir(fileURLToPath(new URL("..", import.meta.url)));

function filesOf(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.name === "node_modules") return [];
    return entry.isDirectory() ? filesOf(file) : [file];
  });
}

/** The two layers, the command that reads them, and the lockfile, whose overrides it applies. */
function hashInputs(): string {
  const files = [
    ...filesOf(DMS_LAYER),
    ...filesOf(MODULE_LAYER),
    "node_modules/@antelopejs/dms-frontend/package.json",
    "../../pnpm-lock.yaml",
    fileURLToPath(import.meta.url),
  ];
  const hash = createHash("sha256");
  for (const file of files.toSorted()) {
    const content = readFileSync(file);
    hash.update(`${path.relative(".", file)}\0${content.length}\0`);
    hash.update(content);
  }
  return hash.digest("hex");
}

const inputs = hashInputs();
if (!existsSync(STAMP) || readFileSync(STAMP, "utf8") !== inputs) {
  const { status, error } = spawnSync(
    "ajs",
    [
      "dms",
      "prepare-types",
      "-q",
      "--layer",
      DMS_LAYER,
      "--module",
      MODULE_LAYER,
      "--out",
      OUT,
    ],
    { stdio: "inherit", shell: process.platform === "win32" },
  );
  if (error) throw error;
  if (status === 0) writeFileSync(STAMP, inputs);
  process.exitCode = status ?? 1;
}
