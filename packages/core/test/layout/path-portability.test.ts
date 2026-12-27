/**
 * T025 — path logic is portable (no hardcoded separator; case policy pinned) (open [NEEDS CLARIFICATION])
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/path-portability.test.ts
 *
 * Path logic uses no hardcoded `/` and does not depend on case-folding differences for the canonical
 * recognized filenames (NFR-006): the recognizer is run over fixtures supplied through a reader that
 * normalizes mixed separators, and the recognized fact-paths come back as canonical repo-root-
 * relative POSIX strings regardless of how the reader was queried. The open `[NEEDS CLARIFICATION]`
 * (canonical filename list + case-sensitivity policy) is encoded as a SKIPPED assertion pending
 * Governance.
 *
 * Drives the recognizer through a scripted READ-ONLY `LayoutFsReader`. Offline / deterministic.
 * MUST FAIL until the recognition algorithm lands (the scaffold stub throws — U4).
 */

import { describe, it, expect } from "vitest";
import { createLayoutResolver } from "../../src/onramp/layout/index.js";
import { recordingFsReader } from "./fs-reader-fake.js";

describe("T025 · recognized fact-paths are canonical POSIX, separator-independent", () => {
  it("emits forward-slash repo-root-relative paths even when seeded data uses nested dirs", async () => {
    const reader = recordingFsReader({
      ".ever/instructions.md": "# ever",
      ".ever/memory/MEMORY.md": "# mem",
      ".ever/skills/a/SKILL.md": "---\nname: a\n---",
    });
    const { chosen } = await createLayoutResolver(reader).detect("/repo");
    const memory = chosen.resolve("memory");
    // Canonical POSIX separators, never backslashes.
    expect(memory?.paths.every((p) => !p.includes("\\"))).toBe(true);
    expect(memory?.paths).toEqual([".ever/memory/"]);
  });

  it("recognizes the canonical .ever/ paths regardless of reader traversal order", async () => {
    const reader = recordingFsReader({
      ".ever/skills/a/SKILL.md": "x",
      ".ever/instructions.md": "y",
    });
    const { chosen } = await createLayoutResolver(reader).detect("/repo");
    expect(chosen.resolve("instructions")?.paths).toEqual([".ever/instructions.md"]);
  });

  // Open [NEEDS CLARIFICATION] (research, pending Governance): the canonical recognized-filename
  // list + the case-sensitivity policy (case-insensitive match of SOUL.md vs soul.md?) are not yet
  // ratified. Skipped until the clarification lands.
  it.skip("TODO(NEEDS CLARIFICATION): canonical filename list + case-folding policy", () => {
    expect(true).toBe(true);
  });
});
