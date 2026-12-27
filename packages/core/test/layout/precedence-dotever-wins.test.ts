/**
 * T015 — `.ever/` wins over a foreign convention absent an override (tier 2)
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/precedence-dotever-wins.test.ts
 *
 * Against the dual-present `dual-dotever-and-root/` repo with NO `layout:` entry for a concept,
 * `.ever/` WINS and the binding records the dotever-over-other choice (FR-007, acceptance #6).
 *
 * Drives the recognizer through a scripted READ-ONLY `LayoutFsReader`. Offline / deterministic.
 * MUST FAIL until the recognition algorithm lands (the scaffold stub throws — U4).
 */

import { describe, it, expect } from "vitest";
import { createLayoutResolver } from "../../src/onramp/layout/index.js";
import { fixtureRoot, realFsReader } from "./fs-reader-fake.js";

const ROOT = fixtureRoot("dual-dotever-and-root");

describe("T015 · .ever/ wins over a present repo-root convention (no override)", () => {
  it("instructions resolves to .ever/ (source 'dotever') over the repo-root file", async () => {
    const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT);
    const instructions = chosen.resolve("instructions");
    expect(instructions?.source).toBe("dotever");
    expect(instructions?.convention).toBe("ever");
    expect(instructions?.paths).toEqual([".ever/instructions.md"]);
  });

  it("the dotever-over-other decision carries a non-empty reason (backs logging)", async () => {
    const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT);
    expect((chosen.resolve("instructions")?.reason ?? "").length).toBeGreaterThan(0);
  });
});
