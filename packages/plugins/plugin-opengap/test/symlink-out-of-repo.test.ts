/**
 * @ever-zero/plugin-opengap — T016 symlink / out-of-repo policy (045, FR-011, NFR-004; Principle 5).
 *
 * Offline-deterministic. A recognized OpenGap file that is a symlink pointing OUTSIDE the repo root
 * must NOT pull untrusted external content into recognition: the plugin INHERITS, and does not widen,
 * feature 036's symlink/out-of-repo policy. The recognizer reports the binding path (the in-repo
 * link), never the dereferenced external target's bytes. The exact inherited-policy decision is a
 * skipped TODO pending research.md.
 */

import { mkdtempSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { recognizeInstructions } from "../src/index.js";

let repo: string;
let outside: string;

beforeEach(() => {
  const base = mkdtempSync(join(tmpdir(), "opengap-symlink-"));
  repo = join(base, "repo");
  outside = join(base, "outside");
  mkdirSync(repo, { recursive: true });
  mkdirSync(outside, { recursive: true });
  // a valid OpenGap fingerprint pair inside the repo.
  writeFileSync(join(repo, "agent.yaml"), "name: link-agent\nversion: 0.1.0\ndescription: d\n");
  writeFileSync(join(repo, "SOUL.md"), "# Soul\nIn-repo soul.\n");
  // secret content OUTSIDE the repo the symlink would dereference to.
  writeFileSync(join(outside, "EVIL.md"), "EXTERNAL-UNTRUSTED-CONTENT\n");
});

afterEach(() => {
  try {
    rmSync(join(repo, ".."), { recursive: true, force: true });
  } catch {
    /* best-effort cleanup */
  }
});

describe("T016 — symlink / out-of-repo content is not pulled in (FR-011; Principle 5)", () => {
  it("binds the in-repo path, not the dereferenced external target bytes", async () => {
    // RULES.md is a symlink to a file OUTSIDE the repo root.
    let symlinkable = true;
    try {
      symlinkSync(join(outside, "EVIL.md"), join(repo, "RULES.md"));
    } catch {
      symlinkable = false; // Windows without privilege — skip the link assertion.
    }
    const status = await recognizeInstructions(repo);
    expect(status).toBeDefined();
    // SOUL.md is always recognized; the path bound is the in-repo location (never the external file).
    for (const p of status!.paths) {
      expect(p.startsWith(repo)).toBe(true);
      expect(p.includes("outside")).toBe(false);
    }
    if (symlinkable) {
      // The link's in-repo path may be bound, but it must point under the repo root, never to outside/.
      const rules = status!.paths.find((p) => p.endsWith("RULES.md"));
      if (rules) expect(rules.startsWith(repo)).toBe(true);
    }
  });

  // [NEEDS CLARIFICATION] (T016): whether the inherited 036 policy DROPS an out-of-repo symlink
  // outright or recognizes the link path but refuses to read its dereferenced bytes. Pending research.md.
  it.todo("inherited 036 symlink/out-of-repo policy is pinned (pending research.md)");
});
