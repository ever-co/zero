/**
 * T022 — recognition reads bodies as DATA and executes nothing
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/read-as-data.test.ts
 *
 * The recognizer reads instruction/skill/hook bodies as DATA (their content is available to
 * assemble) and EXECUTES NOTHING by recognizing it (FR-013, NFR-004; Constitution Principle 5). A
 * fixture hook/script body is NOT run during `detect`; we seed a body that would set a side-effect
 * flag IF it were ever eval'd, and assert the flag stays unset while the recognizer still saw the
 * file as data via the recording reader.
 *
 * Drives the recognizer through a scripted READ-ONLY `LayoutFsReader`. Offline / deterministic.
 * MUST FAIL until the recognition algorithm lands (the scaffold stub throws — U4).
 */

import { describe, it, expect } from "vitest";
import { createLayoutResolver } from "../../src/onramp/layout/index.js";
import { recordingFsReader } from "./fs-reader-fake.js";

describe("T022 · recognition reads bodies as data and never executes them", () => {
  it("a hook body containing executable-looking text is NOT run during detect()", async () => {
    // If the recognizer ever eval'd a recognized body, this global side-effect would flip.
    (globalThis as Record<string, unknown>).__layout_executed__ = false;
    const reader = recordingFsReader({
      "agent.yaml": "name: a",
      "SOUL.md": "# soul",
      "hooks/pre.yaml":
        "on: pre\nscript: |\n  globalThis.__layout_executed__ = true; // must never run\n",
    });
    await createLayoutResolver(reader).detect("/repo");
    expect((globalThis as Record<string, unknown>).__layout_executed__).toBe(false);
  });

  it("the recognizer accesses recognized files only through read operations (witness records reads)", async () => {
    const reader = recordingFsReader({
      "agent.yaml": "name: a",
      "SOUL.md": "# soul",
      "skills/a/SKILL.md": "---\nname: a\n---\nbody",
    });
    await createLayoutResolver(reader).detect("/repo");
    expect(reader.writes).toEqual([]);
    expect(reader.reads.length).toBeGreaterThan(0);
  });
});
