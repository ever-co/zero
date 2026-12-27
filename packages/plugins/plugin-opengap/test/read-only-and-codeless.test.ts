/**
 * @ever-zero/plugin-opengap — T048 read-only / code-never-required audit (045, FR-002, FR-009, FR-011,
 * FR-014; Principle 1).
 *
 * Three load-bearing invariants, asserted offline-deterministically:
 *   (a) READ-ONLY: no plugin source file references a filesystem WRITE/move/rename/delete API. The
 *       only fs surface is the read-only probe helper (`src/fs.ts` — stat/readFile/readdir). A
 *       source-text scan fails the build if any mutating `node:fs`/`fs/promises` API name appears.
 *   (b) The before/after directory-HASH invariant (T009, recognize-asis.test.ts) is present in the
 *       suite — recognition leaves a recognized repo byte-identical (this guard asserts the guard
 *       exists so it can never be silently dropped).
 *   (c) CODE NEVER REQUIRED: on the NATIVE path (no code-shaped guest selected) the deterministic
 *       materialization target is NEVER entered and produces ZERO artifacts; the 037 engine is only
 *       reached for an opted-in guest. The target with an EMPTY fact bundle yields an empty,
 *       still-Untrusted artifact list (no codegen happened).
 *
 * Creds-free / offline: a source-text scan + a pure call to the deterministic target with an empty
 * FactBundle (no model, no network, no fs write).
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, extname, join } from "node:path";

import { isUntrusted, unwrap } from "@ever-zero/core";
import type { FactBundle, TargetRef } from "@ever-zero/core";
import { describe, expect, it } from "vitest";

import { deterministicTarget } from "../src/index.js";

const testDir = dirname(fileURLToPath(import.meta.url));
const srcDir = join(testDir, "..", "src");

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

// Mutating filesystem APIs that recognition must NEVER call. Matched as `.<api>(` so a comment that
// merely *names* the rule ("never writes/renames") does not trip the guard.
const MUTATING_FS_APIS = [
  "writeFile",
  "writeFileSync",
  "appendFile",
  "appendFileSync",
  "rename",
  "renameSync",
  "rm",
  "rmSync",
  "rmdir",
  "rmdirSync",
  "unlink",
  "unlinkSync",
  "mkdir",
  "mkdirSync",
  "copyFile",
  "copyFileSync",
  "truncate",
  "truncateSync",
  "createWriteStream",
];

describe("T048(a) — recognition uses NO filesystem write/move/rename/delete API (Principle 1)", () => {
  const files = sourceFiles(srcDir);

  it("scans the implemented plugin source", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it("no plugin source calls a mutating fs API", () => {
    const offenders: { file: string; api: string }[] = [];
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      for (const api of MUTATING_FS_APIS) {
        // `.writeFile(` — an actual call, not a comment mention.
        if (new RegExp(`\\.${api}\\s*\\(`).test(src)) offenders.push({ file, api });
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the only fs import is the read-only helper or node:fs read APIs (no fs/promises write surface)", () => {
    // The plugin's fs surface lives in src/fs.ts; it imports ONLY read APIs from node:fs/promises.
    const fsHelper = readFileSync(join(srcDir, "fs.ts"), "utf8");
    expect(fsHelper).toMatch(/from "node:fs\/promises"/);
    // The import line names only read APIs.
    const importMatch = fsHelper.match(/import\s+\{([^}]*)\}\s+from "node:fs\/promises"/);
    expect(importMatch).not.toBeNull();
    const imported = (importMatch?.[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    for (const api of imported) {
      expect(MUTATING_FS_APIS).not.toContain(api);
    }
    expect(imported.sort()).toEqual(["readFile", "readdir", "stat"]);
  });
});

describe("T048(b) — the before/after directory-hash invariant (T009) is in the suite", () => {
  it("recognize-asis.test.ts asserts byte-identical recognition (the dir-hash guard exists)", () => {
    const asis = readFileSync(join(testDir, "recognize-asis.test.ts"), "utf8");
    expect(asis).toMatch(/hashTree/);
    expect(asis).toMatch(/byte-identical/i);
    // The hash is compared before vs after a recognize() call.
    expect(asis).toMatch(/expect\(after\)\.toBe\(before\)/);
  });
});

describe("T048(c) — NATIVE path generates ZERO artifacts; engine only for an opted-in guest (FR-014)", () => {
  it("the deterministic target with no facts produces an empty, still-Untrusted artifact list", async () => {
    const target = deterministicTarget();
    const emptyFacts: FactBundle = { entries: new Map() };
    const out = await target.materialize(emptyFacts, "native" as TargetRef);
    // Born Untrusted regardless — but with no facts there is NOTHING to generate.
    expect(isUntrusted(out)).toBe(true);
    const artifacts = unwrap(out);
    expect(Array.isArray(artifacts)).toBe(true);
    expect(artifacts).toHaveLength(0);
  });

  it("requiredArtifacts never emits an `ai` generator hint (deterministic-only; no model call)", () => {
    const target = deterministicTarget();
    const manifest = target.requiredArtifacts("native" as TargetRef, {} as never);
    for (const descriptor of manifest.artifacts) {
      expect(descriptor.generatorHint).not.toBe("ai");
    }
  });
});
