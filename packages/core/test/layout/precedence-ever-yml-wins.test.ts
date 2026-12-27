/**
 * T014 — an explicit `ever.yml` `layout:` entry wins unconditionally (tier 1)
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/precedence-ever-yml-wins.test.ts
 *
 * Against `layout-override/` (both `.ever/` and a repo-root convention present AND an `ever.yml`
 * `layout:` entry), the explicit `layout:` entry WINS for that concept and the binding records the
 * config-over-others choice (FR-007, acceptance #5, NFR-007). The host parses `ever.yml` and hands
 * the override map in via `DetectOptions.layoutOverride` (the kernel never opens `ever.yml`).
 *
 * Drives the recognizer through a scripted READ-ONLY `LayoutFsReader`. Offline / deterministic.
 * MUST FAIL until the recognition algorithm lands (the scaffold stub throws — U4).
 */

import { describe, it, expect } from "vitest";
import { createLayoutResolver } from "../../src/onramp/layout/index.js";
import type { LayoutOverrides } from "../../src/onramp/layout/index.js";
import { fixtureRoot, realFsReader } from "./fs-reader-fake.js";

const ROOT = fixtureRoot("layout-override");
// What the host parses out of layout-override/ever.yml `layout:`.
const OVERRIDE: LayoutOverrides = {
  instructions: "SOUL.md",
  knowledge: [".ever/", "knowledge/"],
};

describe("T014 · the explicit ever.yml layout: entry wins (tier 1)", () => {
  it("instructions override beats the present .ever/instructions.md", async () => {
    const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT, {
      layoutOverride: OVERRIDE,
    });
    const instructions = chosen.resolve("instructions");
    expect(instructions?.source).toBe("config");
    expect(instructions?.paths).toEqual(["SOUL.md"]);
    expect(instructions?.reason).toMatch(/override|ever\.yml|config/i);
  });

  it("a union override list is honored in the author's order (config source)", async () => {
    const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT, {
      layoutOverride: OVERRIDE,
    });
    const knowledge = chosen.resolve("knowledge");
    expect(knowledge?.source).toBe("config");
    expect(knowledge?.paths).toEqual([".ever/", "knowledge/"]);
  });

  it("an unset concept (memory) still falls back to .ever/ precedence (not config)", async () => {
    const { chosen } = await createLayoutResolver(realFsReader(ROOT)).detect(ROOT, {
      layoutOverride: OVERRIDE,
    });
    expect(chosen.resolve("memory")?.source).toBe("dotever");
  });
});
