/**
 * @ever-zero/plugin-opengap — T023/T047 native-phrasing + no-fork CI guard (045, FR-016, FR-018). Reinforced in U7 (Phase E) as the build-failing lint (the package `lint` script
 * runs exactly this suite).
 *
 * Offline-deterministic source-text scan, mirroring `deploy-vercel/src/no-fork.test.ts`. Asserts:
 *   (a) the plugin imports ONLY @ever-zero/* + yaml + node:* — NEVER the OpenGap reference runtime/CLI
 *       (`opengap` / `gitagent` / `@opengap/*`) — so it never vendors/forks/imports GitAgent's code;
 *   (b) the OpenGap standard name appears ONLY inside this package's own surface (it is the named
 *       integration exception); the seams the plugin touches stay generic;
 *   (c) [T047] the cross-package guard: NO native @ever-zero/core / @ever-zero/kernel / @ever-zero/runtime /
 *       apps/cli source — and no OTHER plugin's source — names the OpenGap standard. The ONE
 *       documented exception is the `@ever-zero/catalog` short-name DATA table, which lists EVERY plugin
 *       by its short name (exactly as it lists `vercel → @ever-zero/deploy-vercel`); tests may name the
 *       standard freely. This keeps the native specs (035–042) generic — the standard name lives
 *       ONLY in this integration plugin + docs/specs/045 + the README + the one docs/extending page.
 * The standard NAME is allowed in THIS package; the guard is about referential identity (imports).
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, extname, join } from "node:path";

import { describe, expect, it } from "vitest";

const srcDir = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...sourceFiles(full));
      continue;
    }
    if (extname(full) === ".ts" && !full.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

function importSpecifiers(src: string): string[] {
  const specs: string[] = [];
  const re = /(?:from|import)\s+["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    if (m[1]) specs.push(m[1]);
  }
  return specs;
}

const ALLOWED_PREFIXES = ["@ever-zero/", "node:"];
const ALLOWED_EXACT = new Set(["yaml"]);
const isRelative = (s: string): boolean => s.startsWith("./") || s.startsWith("../");

describe("T023 — native-phrasing / no-fork (FR-016, FR-018)", () => {
  const files = sourceFiles(srcDir);

  it("scans the implemented source files", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it("every import is in-package, @ever-zero/*, node:*, or yaml — never the OpenGap runtime/CLI", () => {
    const offenders: { file: string; spec: string }[] = [];
    for (const file of files) {
      for (const spec of importSpecifiers(readFileSync(file, "utf8"))) {
        if (isRelative(spec) || ALLOWED_EXACT.has(spec)) continue;
        if (ALLOWED_PREFIXES.some((p) => spec.startsWith(p))) continue;
        offenders.push({ file, spec });
      }
    }
    expect(offenders).toEqual([]);
  });

  it("no source imports the OpenGap reference runtime/CLI by name", () => {
    const banned = [/from\s+["']opengap["']/i, /from\s+["']gitagent["']/i, /from\s+["']@opengap\//i];
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      for (const re of banned) expect(src).not.toMatch(re);
    }
  });

  it("imports the REAL @ever-zero/core / @ever-zero/plugin tokens (additive; mints no new token)", () => {
    const all = files.map((f) => readFileSync(f, "utf8")).join("\n");
    // it imports MaterializationProviderRef from @ever-zero/plugin (the real token) and never defineToken.
    expect(all).toMatch(/MaterializationProviderRef/);
    expect(all).not.toMatch(/defineToken\s*\(/);
    expect(all).not.toMatch(/definePoint\s*\(/);
  });
});

// ---------------------------------------------------------------------------------------------------
// T047 — the CROSS-PACKAGE native-phrasing CI guard. The OpenGap standard name must NOT leak into any
// native package source (035–042 stay generic). Build-failing: the package `lint` script is this file.
// ---------------------------------------------------------------------------------------------------

/** Recursively collect `.ts` source files (excluding `*.test.ts`) under `dir`; `[]` when absent. */
function srcTsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...srcTsFiles(full));
      continue;
    }
    if (extname(full) === ".ts" && !full.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

/** The standard's name in any casing the guard must catch in NATIVE source. */
const STANDARD_NAME = /opengap/i;

describe("T047 — cross-package native-phrasing guard (FR-016, FR-018): the standard stays in-plugin", () => {
  // The native packages whose SOURCE must never name the standard (035–042 are generic specs).
  const nativeSrcDirs = [
    join(repoRoot, "packages", "core", "src"),
    join(repoRoot, "packages", "kernel", "src"),
    join(repoRoot, "packages", "runtime", "src"),
    join(repoRoot, "packages", "plugin", "src"),
    join(repoRoot, "apps", "cli", "src"),
  ];

  it("finds the native source trees to scan (the worktree layout is intact)", () => {
    const present = nativeSrcDirs.filter((d) => existsSync(d));
    expect(present.length).toBeGreaterThan(0);
  });

  it("no @ever-zero/core / @ever-zero/kernel / @ever-zero/runtime / @ever-zero/plugin / apps-cli source names the standard", () => {
    const offenders: string[] = [];
    for (const dir of nativeSrcDirs) {
      for (const file of srcTsFiles(dir)) {
        if (STANDARD_NAME.test(readFileSync(file, "utf8"))) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("no OTHER plugin's source names the standard (only THIS plugin + the catalog DATA table may)", () => {
    const pluginsRoot = join(repoRoot, "packages", "plugins");
    const offenders: string[] = [];
    if (existsSync(pluginsRoot)) {
      for (const entry of readdirSync(pluginsRoot)) {
        if (entry === "plugin-opengap") continue; // THIS integration plugin is the named exception.
        const pkgSrc = join(pluginsRoot, entry, "src");
        for (const file of srcTsFiles(pkgSrc)) {
          // The catalog's short-name DATA table lists EVERY plugin (incl. `vercel`/`opengap`) — the
          // documented registry exception (it carries data, not behavior naming the standard).
          if (entry === "catalog") continue;
          if (STANDARD_NAME.test(readFileSync(file, "utf8"))) offenders.push(file);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the catalog exception is DATA-only: it maps the short name to the package, nothing more", () => {
    const resolve = join(repoRoot, "packages", "plugins", "catalog", "src", "resolve.ts");
    if (!existsSync(resolve)) return; // catalog not present in this worktree slice — nothing to assert.
    const src = readFileSync(resolve, "utf8");
    // The only mention is the alias mapping to the package name (a string-keyed data entry).
    expect(src).toMatch(/opengap['"]?\s*:\s*['"]@ever-zero\/plugin-opengap['"]/);
    // It must NOT import the plugin or call any of its behavior — pure data.
    expect(src).not.toMatch(/from\s+["']@ever-zero\/plugin-opengap["']/);
  });
});
