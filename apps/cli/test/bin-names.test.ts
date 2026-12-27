/**
 * The package installs ONE program under several names: `0`, `zero` (a bare `0` is a number in PowerShell),
 * `ever-zero` (the binary the Ever router starts for `ever zero` / `ever 0`) and `ever-zero-cli` (the package's
 * own name: `pnpm dlx <package>` refuses a package with several commands when none is named like it).
 */

import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { PKG_NAME } from "../src/update-check.js";

const pkg = createRequire(import.meta.url)("../package.json") as {
  name: string;
  bin: Record<string, string>;
  publishConfig: { bin: Record<string, string> };
};

describe("package.json · the installed command names", () => {
  it("installs 0, zero, ever-zero and the package name, all running the same file", () => {
    expect(Object.keys(pkg.bin).sort()).toEqual(["0", "ever-zero", pkg.name, "zero"]);
    expect(new Set(Object.values(pkg.bin))).toEqual(new Set(["./dist/bin/run.js"]));
  });

  it("publishes the same names (publishConfig.bin replaces bin on publish)", () => {
    expect(pkg.publishConfig.bin).toEqual(pkg.bin);
  });

  it("updates itself from the package it is", () => {
    expect(PKG_NAME).toBe(pkg.name);
  });
});
