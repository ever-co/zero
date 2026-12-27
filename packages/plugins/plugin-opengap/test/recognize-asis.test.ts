/**
 * @ever-zero/plugin-opengap — T009 recognize as-is, non-destructive (045, FR-002, FR-004; Principle 1).
 *
 * Offline-deterministic. Against `full/`, every OpenGap concept resolves at its OpenGap location and
 * is tagged with the existing consumer concept it feeds. The fixture tree is hashed before AND after
 * recognition and the hashes MUST be identical (no file moved/renamed/deleted/rewritten); recognition
 * performs NO filesystem write — `node:fs`'s mutating APIs are stubbed to throw for the duration of
 * the call, proving recognition is purely read-only (LOAD-BEARING INVARIANT).
 */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { recognize } from "../src/index.js";

// Mock the mutating fs/promises APIs to THROW so any write attempt during recognition fails loudly.
// The read APIs (stat/readdir/readFile) delegate to the real module (recognition is read-only).
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const fail =
    (name: string) =>
    (): never => {
      throw new Error(`recognition must not call fs/promises.${name}`);
    };
  return {
    ...actual,
    writeFile: fail("writeFile"),
    rm: fail("rm"),
    rename: fail("rename"),
    unlink: fail("unlink"),
    mkdir: fail("mkdir"),
    rmdir: fail("rmdir"),
    appendFile: fail("appendFile"),
    copyFile: fail("copyFile"),
  };
});

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fx = (name: string) => join(fixturesDir, name);

/** A deterministic content hash of a whole directory tree (relative path + bytes). */
function hashTree(root: string): string {
  const h = createHash("sha256");
  const walk = (dir: string): void => {
    for (const entry of [...readdirSync(dir)].sort()) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        h.update(`D:${relative(root, full)}\n`);
        walk(full);
      } else {
        h.update(`F:${relative(root, full)}:`);
        h.update(readFileSync(full));
        h.update("\n");
      }
    }
  };
  walk(root);
  return h.digest("hex");
}

describe("T009 — recognition is as-is + non-destructive (FR-002, FR-004; Principle 1)", () => {
  it("resolves every concept at its OpenGap location, tagged with the consumer concept", async () => {
    const report = await recognize(fx("full"));
    expect(report.convention).toBe("opengap");
    const concepts = report.recognized.map((c) => c.concept).sort();
    // instructions/skills/memory/knowledge/tools/agents/hooks/workflows + compliance.
    expect(concepts).toEqual(
      [
        "agents",
        "compliance",
        "hooks",
        "instructions",
        "knowledge",
        "memory",
        "skills",
        "tools",
        "workflows",
      ].sort(),
    );
    // each recognized concept binds >=1 as-is path under the repo root.
    for (const c of report.recognized) {
      expect(c.paths.length).toBeGreaterThan(0);
    }
  });

  it("leaves the fixture tree byte-identical (no file moved/renamed/deleted/rewritten)", async () => {
    const before = hashTree(fx("full"));
    await recognize(fx("full"));
    const after = hashTree(fx("full"));
    expect(after).toBe(before);
  });

  it("performs NO filesystem write during recognition (mutating fs/promises APIs throw)", async () => {
    // The module-level vi.mock above makes every mutating fs/promises API throw; recognition must
    // still resolve, proving it touches only read APIs.
    await expect(recognize(fx("full"))).resolves.toBeDefined();
  });

  it("recognizes nothing for a non-OpenGap root (empty report, undefined manifest)", async () => {
    const report = await recognize(fixturesDir);
    expect(report.manifest).toBeUndefined();
    expect(report.recognized).toEqual([]);
  });
});
