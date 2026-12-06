import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const distEntry = fileURLToPath(new URL("../dist/index.js", import.meta.url));

/** Makes the optional package unresolvable, as in a project that did not install it. */
const HIDE_AUTOMATION_INTERFACE = `
const Module = require("node:module");
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request.startsWith("@antelopejs/interface-dms-automation")) {
    const error = new Error("Cannot find module '" + request + "'");
    error.code = "MODULE_NOT_FOUND";
    throw error;
  }
  return resolve.call(this, request, ...rest);
};
require(process.argv[1]);
`;

describe("the built module without the optional automation interface package", () => {
  it("loads", () => {
    expect(() =>
      execFileSync(
        process.execPath,
        ["-e", HIDE_AUTOMATION_INTERFACE, distEntry],
        { stdio: "pipe" },
      ),
    ).not.toThrow();
  });
});
