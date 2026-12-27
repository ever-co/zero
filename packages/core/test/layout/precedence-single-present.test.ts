/**
 * T016 — the single present convention (tier 3) + the >=3-conventions rule
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/precedence-single-present.test.ts
 *
 * Against `root-conventions/` (exactly ONE non-`.ever/` convention, no `layout:` map), the single
 * present convention is used for all concepts (source 'detected'). Also asserts that with >=3
 * conventions present the "single present" tier is UNREACHABLE — `.ever/` wins absent an override
 * (FR-008, acceptance #7).
 *
 * Drives the recognizer through a scripted READ-ONLY `LayoutFsReader`. Offline / deterministic.
 * MUST FAIL until the recognition algorithm lands (the scaffold stub throws — U4).
 */

import { describe, it, expect } from "vitest";
import { createLayoutResolver } from "../../src/onramp/layout/index.js";
import { fixtureRoot, realFsReader, recordingFsReader } from "./fs-reader-fake.js";

const ROOT = fixtureRoot("root-conventions");

describe("T016 · single present non-.ever/ convention is used (tier 3)", () => {
  it("instructions resolves to the repo-root convention with source 'detected'", async () => {
    const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT);
    const instructions = chosen.resolve("instructions");
    expect(instructions?.source).toBe("detected");
    expect(instructions?.convention).toBe("repo-root");
  });
});

describe("T016 · with >=3 conventions present, .ever/ wins (single-present unreachable)", () => {
  it("a repo with .ever/ + repo-root + filesystem all present resolves to .ever/", async () => {
    // Seed all three conventions for `instructions` (filesystem gated on via the runtime plugin).
    const reader = recordingFsReader({
      ".ever/instructions.md": "# ever",
      "agent.yaml": "name: a",
      "SOUL.md": "# soul",
      "agent/instructions.md": "# agent",
    });
    const { chosen, detected } = await createLayoutResolver(reader).detect("/repo", {
      runtimePluginEnabled: true,
    });
    expect(detected.length).toBeGreaterThanOrEqual(3);
    expect(chosen.resolve("instructions")?.source).toBe("dotever");
    expect(chosen.resolve("instructions")?.convention).toBe("ever");
  });
});
