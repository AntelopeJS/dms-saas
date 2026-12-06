import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished } from "vitest";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const interfaceRoot = fileURLToPath(
  new URL("../../interface-dms-saas", import.meta.url),
);

/**
 * Makes the optional package unresolvable, as in a project that did not
 * install it, and reads the saas interface from the compiled copy in argv[2],
 * since the unit job builds no `dist`.
 */
const HIDE_AUTOMATION_INTERFACE = `
const Module = require("node:module");
const fs = require("node:fs");
const path = require("node:path");
const resolve = Module._resolveFilename;
const saasPrefix = "@antelopejs/interface-dms-saas";
Module._resolveFilename = function (request, ...rest) {
  if (request === saasPrefix || request.startsWith(saasPrefix + "/")) {
    const target = path.join(process.argv[2], request.slice(saasPrefix.length));
    const file = [target + ".js", path.join(target, "index.js")].find((candidate) => fs.existsSync(candidate));
    if (file) return file;
  }
  if (request.startsWith("@antelopejs/interface-dms-automation")) {
    const error = new Error("Cannot find module '" + request + "'");
    error.code = "MODULE_NOT_FOUND";
    throw error;
  }
  return resolve.call(this, request, ...rest);
};
require(process.argv[1]);
`;

describe("the compiled module without the optional automation interface package", () => {
  it("loads", () => {
    const outDir = mkdtempSync(join(packageRoot, "node_modules", ".optional-"));
    onTestFinished(() => rmSync(outDir, { recursive: true, force: true }));
    const compile = (project: string, target: string): void => {
      execFileSync(
        process.execPath,
        [
          join(packageRoot, "node_modules/typescript/bin/tsc"),
          "-p",
          project,
          "--noCheck",
          "--incremental",
          "false",
          "--outDir",
          target,
        ],
        { cwd: packageRoot, stdio: "pipe" },
      );
    };
    compile(join(packageRoot, "tsconfig.json"), join(outDir, "module"));
    compile(join(interfaceRoot, "tsconfig.json"), join(outDir, "interface"));

    expect(() =>
      execFileSync(
        process.execPath,
        [
          "-e",
          HIDE_AUTOMATION_INTERFACE,
          join(outDir, "module", "automation", "index.js"),
          join(outDir, "interface"),
        ],
        { cwd: packageRoot, stdio: "pipe" },
      ),
    ).not.toThrow();
  });
});
