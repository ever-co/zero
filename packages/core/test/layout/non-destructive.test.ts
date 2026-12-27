/**
 * T011 — recognition is NON-DESTRUCTIVE: it never moves/renames/deletes/rewrites a file
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/non-destructive.test.ts
 *
 * The LOAD-BEARING read-only invariant (FR-002, acceptance #10; Constitution Principle 1): for EVERY
 * fixture, hashing the entire directory tree (relative path + byte content) before and after
 * `detect(...)` MUST yield an IDENTICAL hash, and the reader the recognizer is handed records ZERO
 * write-like accesses. The recognizer is the seam under build (NOT mocked); the read-only
 * `LayoutFsReader` it consumes is the witness.
 *
 * Offline / deterministic. MUST FAIL until the recognition algorithm lands (the stub throws — U4).
 */

import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { createLayoutResolver } from "../../src/onramp/layout/index.js";
import { fixtureRoot, realFsReader, recordingFsReader } from "./fs-reader-fake.js";

const FIXTURES = [
  "greenfield-dotever",
  "agent-layout",
  "root-conventions",
  "dual-dotever-and-root",
  "layout-override",
  "partial-layout",
  "absent-layout-target",
] as const;

/** A stable hash of a directory tree: every file's relative POSIX path + byte content. */
function hashTree(root: string): string {
  const h = createHash("sha256");
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const s = statSync(full);
      if (s.isDirectory()) {
        walk(full);
      } else {
        h.update(relative(root, full).split(sep).join("/"));
        h.update("\0");
        h.update(readFileSync(full));
        h.update("\0");
      }
    }
  };
  walk(root);
  return h.digest("hex");
}

describe("T011 · recognition never mutates the repository (before/after hashes match)", () => {
  for (const name of FIXTURES) {
    it(`leaves ${name}/ byte-identical after detect()`, async () => {
      const root = fixtureRoot(name);
      const before = hashTree(root);
      const resolver = createLayoutResolver(realFsReader(root));
      await resolver.detect(root, { runtimePluginEnabled: true });
      const after = hashTree(root);
      expect(after).toBe(before);
    });
  }
});

describe("T011 · the recognizer issues ZERO write-like fs accesses", () => {
  it("a recording reader sees only reads and never a write (witness stays empty)", async () => {
    const reader = recordingFsReader({
      ".ever/instructions.md": "# hi",
      ".ever/memory/MEMORY.md": "# mem",
      ".ever/skills/a/SKILL.md": "---\nname: a\n---",
    });
    const resolver = createLayoutResolver(reader);
    await resolver.detect("/repo", { runtimePluginEnabled: true });
    expect(reader.writes).toEqual([]);
    expect(reader.reads.length).toBeGreaterThan(0);
  });
});
