/**
 * T032 — the PURE per-concept precedence rule (`applyPrecedence`) for the layout-recognition seam
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/precedence.test.ts
 *
 * Precedence per concept (the LOAD-BEARING invariant, research Decision 5):
 *   (1) an explicit `ever.yml layout:` entry (override -> source 'config') wins unconditionally;
 *   (2) else the `.ever/` location, if present, wins (source 'dotever');
 *   (3) else the single present non-`.ever/` convention wins (source 'detected');
 *   (4) else the `.ever/` default path is the greenfield fallback (source 'default').
 * With >=3 conventions present the "single present" tier is UNREACHABLE — `.ever/` wins absent an
 * override.
 *
 * PURE / offline / deterministic: in-memory `Location[]` fixtures only, no fs (Principle 8).
 * Covers T014 (ever.yml wins) + T015 (.ever/ wins) + T016 (single present / >=3 => .ever/).
 */

import { describe, it, expect } from "vitest";
import { applyPrecedence } from "../../src/onramp/layout/precedence.js";
import type { Location } from "../../src/onramp/layout/index.js";

const ROOT = "/repo";

const overrideLoc: Location = { convention: "repo-root", path: "SOUL.md", source: "override" };
const doteverLoc: Location = { convention: "ever", path: ".ever/instructions.md", source: "detected" };
const rootLoc: Location = { convention: "repo-root", path: "SOUL.md", source: "detected" };
const fsLoc: Location = { convention: "filesystem", path: "agent/instructions.md", source: "detected" };

describe("T014 · an explicit ever.yml layout: entry wins unconditionally (tier 1)", () => {
  it("override beats both .ever/ and a foreign convention", () => {
    const binding = applyPrecedence("instructions", ROOT, [overrideLoc, doteverLoc, rootLoc]);
    expect(binding?.source).toBe("config");
    expect(binding?.convention).toBe("repo-root");
    expect(binding?.paths).toEqual(["SOUL.md"]);
    expect(binding?.reason).toMatch(/override|ever\.yml|config/i);
  });
});

describe("T015 · .ever/ wins over a foreign convention absent an override (tier 2)", () => {
  it("dotever beats a present repo-root convention", () => {
    const binding = applyPrecedence("instructions", ROOT, [doteverLoc, rootLoc]);
    expect(binding?.source).toBe("dotever");
    expect(binding?.convention).toBe("ever");
    expect(binding?.paths).toEqual([".ever/instructions.md"]);
  });
});

describe("T016 · single present convention (tier 3) + the >=3-conventions rule", () => {
  it("the single present non-.ever/ convention is used when no .ever/ + no override", () => {
    const binding = applyPrecedence("instructions", ROOT, [rootLoc]);
    expect(binding?.source).toBe("detected");
    expect(binding?.convention).toBe("repo-root");
    expect(binding?.paths).toEqual(["SOUL.md"]);
  });

  it("with >=3 conventions present and no override, .ever/ wins (single-present unreachable)", () => {
    const binding = applyPrecedence("instructions", ROOT, [doteverLoc, rootLoc, fsLoc]);
    expect(binding?.source).toBe("dotever");
    expect(binding?.convention).toBe("ever");
  });

  it("with >=3 conventions present and NO .ever/ but an override, the override still wins", () => {
    const binding = applyPrecedence("instructions", ROOT, [overrideLoc, rootLoc, fsLoc]);
    expect(binding?.source).toBe("config");
  });
});

describe("T032 · greenfield fallback (tier 4) + invariants", () => {
  it("an empty candidate list falls back to the .ever/ default path (source 'default')", () => {
    const binding = applyPrecedence("memory", ROOT, []);
    expect(binding?.source).toBe("default");
    expect(binding?.convention).toBe("ever");
    expect(binding?.paths).toEqual([".ever/memory/"]);
  });

  it("a concept with no .ever/ default and no candidates yields no binding (undefined)", () => {
    // `channels` has no native `.ever/` default path, so a greenfield repo has nothing to bind.
    const binding = applyPrecedence("channels", ROOT, []);
    expect(binding).toBeUndefined();
  });

  it("the chosen binding always carries root + a non-empty reason", () => {
    const binding = applyPrecedence("instructions", ROOT, [doteverLoc, rootLoc]);
    expect(binding?.root).toBe(ROOT);
    expect((binding?.reason ?? "").length).toBeGreaterThan(0);
  });

  it("is deterministic regardless of candidate input order", () => {
    const a = applyPrecedence("instructions", ROOT, [rootLoc, doteverLoc, overrideLoc]);
    const b = applyPrecedence("instructions", ROOT, [overrideLoc, doteverLoc, rootLoc]);
    expect(a).toEqual(b);
  });
});
