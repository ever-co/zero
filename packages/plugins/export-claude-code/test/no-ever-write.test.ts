/**
 * @ever-zero/export-claude-code — T018 no-ever-write.test.ts (TDD: written to FAIL first).
 *
 * Role: a materialized export is a BUILD artifact, never a fact (Principle 1). NO produced path lands
 * under `.ever/`: every descriptor in the declared manifest, the skill-copy descriptors, AND the
 * least-privilege filesystem `needs` write OUTSIDE the data repo. The export-core `declareManifest`
 * purity assertion already throws on a `.ever/` path; this guard pins the adapter's own paths.
 *
 * FR/CON: Principle 1 (output outside `.ever/`), FR-002, NFR-005.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { declareClaudeCodeManifest, skillCopyDescriptors } from "../src/index.js";
import { fixtureContext } from "./fixtures/fakes.js";

const here = dirname(fileURLToPath(import.meta.url));

function underEver(path: string): boolean {
  const norm = path.replace(/\\/g, "/");
  return norm.startsWith(".ever/") || norm.includes("/.ever/") || norm === ".ever";
}

describe("export-claude-code — no produced path is under .ever/ (export is a build artifact)", () => {
  it("no manifest descriptor path is under .ever/", () => {
    const manifest = declareClaudeCodeManifest(fixtureContext());
    for (const d of manifest.artifacts) {
      expect(underEver(d.path)).toBe(false);
    }
  });

  it("no skill-copy descriptor path is under .ever/ and no source fact points under .ever/", () => {
    for (const d of skillCopyDescriptors(fixtureContext())) {
      expect(underEver(d.path)).toBe(false);
      for (const ref of d.sourceFacts) {
        expect(ref.key.replace(/\\/g, "/").includes(".ever/")).toBe(false);
      }
    }
  });

  it("the least-privilege filesystem needs write OUTSIDE .ever/", () => {
    const pkg = JSON.parse(
      readFileSync(join(here, "..", "package.json"), "utf8"),
    ) as { ever?: { needs?: { filesystem?: string[] } } };
    const fs = pkg.ever?.needs?.filesystem ?? [];
    expect(fs.length).toBeGreaterThan(0);
    for (const path of fs) {
      expect(underEver(path)).toBe(false);
    }
  });
});
