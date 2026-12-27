/**
 * T023 — symlink / out-of-repo layout files do not pull untrusted external content (open [NEEDS CLARIFICATION])
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/symlink-out-of-repo.test.ts
 *
 * A layout file that is a symlink, or points OUTSIDE the repo root, must NOT cause untrusted external
 * content to be read into instruction assembly: the recognizer applies the pinned symlink/out-of-repo
 * policy (NFR-004, spec edge case; Constitution Principle 5). Proposed default (research): a link is
 * read as DATA (the path is recognized) but a link that escapes the root into instruction assembly is
 * NOT followed out of root. The open `[NEEDS CLARIFICATION]` (exact policy) is encoded as a SKIPPED
 * assertion pending Governance.
 *
 * Drives the recognizer through a scripted READ-ONLY `LayoutFsReader`. Offline / deterministic.
 * MUST FAIL until the recognition algorithm lands (the scaffold stub throws — U4).
 */

import { describe, it, expect } from "vitest";
import { createLayoutResolver } from "../../src/onramp/layout/index.js";
import { recordingFsReader } from "./fs-reader-fake.js";

describe("T023 · the recognizer never reads paths outside the repo root", () => {
  it("only ever reads paths under the given root (no '../' escape into the parent tree)", async () => {
    const reader = recordingFsReader({
      "agent.yaml": "name: a",
      "SOUL.md": "# soul",
      "skills/a/SKILL.md": "---\nname: a\n---",
    });
    await createLayoutResolver(reader).detect("/repo");
    // Every path the recognizer touched must stay within the root (no parent-escape segments).
    for (const p of reader.reads) {
      expect(p.includes("../")).toBe(false);
    }
  });
});

describe("T023 · symlink / out-of-repo policy (open [NEEDS CLARIFICATION])", () => {
  // Pinned proposal (research): read a link target as data, but never follow a link that escapes
  // the repo root into instruction assembly. The exact policy (reject vs ignore vs warn) is routed
  // to Governance; skipped until ratified.
  it.skip("TODO(NEEDS CLARIFICATION): out-of-repo symlink policy (reject vs ignore vs warn)", () => {
    expect(true).toBe(true);
  });
});
