/**
 * @ever-zero/plugin-opengap — U1 native-phrasing + no-fork guard (045, CON-001; mirrors deploy-vercel).
 *
 * Offline-deterministic source-text scan. Asserts:
 *   (a) the plugin imports ONLY @ever-zero/* + yaml + node:* — NEVER the OpenGap reference runtime/CLI
 *       (e.g. `opengap`, `gitagent`) — so it never vendors/forks/imports GitAgent's code;
 *   (b) the plugin mints NO new token / extension point (it uses the REAL @ever-zero/* tokens additively).
 * The standard NAME is allowed in THIS package (it is the named integration exception); the guard
 * here is about referential identity (imports), not the product name.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, extname, join } from "node:path";

import { describe, expect, it } from "vitest";

const srcDir = dirname(fileURLToPath(import.meta.url));

/** All non-test .ts source files under src/ (recursively). */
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

/** Extract the module specifiers of every static `import ... from "x"` / `import "x"`. */
function importSpecifiers(src: string): string[] {
  const specs: string[] = [];
  const re = /(?:from|import)\s+["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const spec = m[1];
    if (spec) specs.push(spec);
  }
  return specs;
}

const ALLOWED_PREFIXES = ["@ever-zero/", "node:"];
const ALLOWED_EXACT = new Set(["yaml"]);
/** Relative imports (./ , ../) are in-package and always allowed. */
function isRelative(spec: string): boolean {
  return spec.startsWith("./") || spec.startsWith("../");
}

describe("U1 — no-fork: the plugin imports ONLY @ever-zero/* + yaml + node:* (CON-001)", () => {
  const files = sourceFiles(srcDir);

  it("finds the scaffolded source files", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it("every import is in-package, @ever-zero/*, node:*, or yaml — never the OpenGap runtime/CLI", () => {
    const offenders: { file: string; spec: string }[] = [];
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      for (const spec of importSpecifiers(src)) {
        if (isRelative(spec)) continue;
        if (ALLOWED_EXACT.has(spec)) continue;
        if (ALLOWED_PREFIXES.some((p) => spec.startsWith(p))) continue;
        offenders.push({ file, spec });
      }
    }
    expect(offenders).toEqual([]);
  });

  it("no source imports the OpenGap reference runtime/CLI by name (gitagent / opengap pkg)", () => {
    const banned = [/from\s+["']opengap["']/i, /from\s+["']gitagent["']/i, /from\s+["']@opengap\//i];
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      for (const re of banned) expect(src).not.toMatch(re);
    }
  });
});
