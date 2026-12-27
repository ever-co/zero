/**
 * T031 — the PURE dual/multi merge (`mergeUnion`) for the layout-recognition seam
 * (036-agent-layout-recognition; native, generic phrasing — no product names).
 * @ever-zero/core · packages/core/test/layout/merge.test.ts
 *
 * The merge combines a UNION-capable concept's candidate `Location`s into ONE dual/multi
 * `LayoutBinding` (`.ever/`-first, `paths.length > 1` = dual recognition). EXCLUSIVE concepts
 * (everything but skills/knowledge) are NOT merged here — they take the single precedence winner.
 *
 * PURE / offline / deterministic: in-memory `Location[]` fixtures only, no fs (Principle 8).
 *
 * Covers: T012 (dual-memory ordering precedent), the union merge `.ever/`-first contract, and
 * T013 (same-name collision) shipped as a skipped TODO pending the open [NEEDS CLARIFICATION].
 */

import { describe, it, expect } from "vitest";
import { mergeUnion } from "../../src/onramp/layout/merge.js";
import type { Location } from "../../src/onramp/layout/index.js";

const ROOT = "/repo";

const doteverSkills: Location = { convention: "ever", path: ".ever/skills/", source: "detected" };
const rootSkills: Location = { convention: "repo-root", path: "skills/", source: "detected" };
const doteverKnowledge: Location = { convention: "ever", path: ".ever/knowledge/", source: "detected" };
const rootKnowledge: Location = { convention: "repo-root", path: "knowledge/", source: "detected" };

describe("T031 · mergeUnion combines candidates into one dual/multi LayoutBinding", () => {
  it("union skills: reads BOTH .ever/skills/ and skills/, .ever/-first (paths.length === 2)", () => {
    const binding = mergeUnion("skills", ROOT, [rootSkills, doteverSkills]);
    expect(binding.concept).toBe("skills");
    expect(binding.root).toBe(ROOT);
    expect(binding.paths).toEqual([".ever/skills/", "skills/"]);
    expect(binding.paths.length).toBe(2);
  });

  it("the winning convention of a merged binding is the .ever/ (highest-precedence) convention", () => {
    const binding = mergeUnion("knowledge", ROOT, [rootKnowledge, doteverKnowledge]);
    expect(binding.convention).toBe("ever");
    expect(binding.paths[0]).toBe(".ever/knowledge/");
  });

  it("ordering is deterministic + stable regardless of candidate input order", () => {
    const a = mergeUnion("skills", ROOT, [doteverSkills, rootSkills]);
    const b = mergeUnion("skills", ROOT, [rootSkills, doteverSkills]);
    expect(a.paths).toEqual(b.paths);
    expect(a.paths).toEqual([".ever/skills/", "skills/"]);
  });

  it("a single candidate yields a single-path binding (not yet dual)", () => {
    const binding = mergeUnion("skills", ROOT, [rootSkills]);
    expect(binding.paths).toEqual(["skills/"]);
    expect(binding.paths.length).toBe(1);
    expect(binding.convention).toBe("repo-root");
  });

  it("duplicate same-path candidates dedupe (one folder listed once)", () => {
    const binding = mergeUnion("skills", ROOT, [rootSkills, rootSkills]);
    expect(binding.paths).toEqual(["skills/"]);
  });

  it("an override-sourced union list preserves the author's explicit order", () => {
    const overrideA: Location = { convention: "ever", path: ".ever/", source: "override" };
    const overrideB: Location = { convention: "repo-root", path: "knowledge/", source: "override" };
    const binding = mergeUnion("knowledge", ROOT, [overrideA, overrideB]);
    // override is authoritative: explicit list order is honored (.ever/ first because author wrote it first)
    expect(binding.paths).toEqual([".ever/", "knowledge/"]);
    expect(binding.source).toBe("config");
  });

  it("the merged binding records a human-readable reason (backs `0 why layout`)", () => {
    const binding = mergeUnion("skills", ROOT, [doteverSkills, rootSkills]);
    expect(typeof binding.reason).toBe("string");
    expect(binding.reason.length).toBeGreaterThan(0);
  });

  it("an empty candidate list throws (a union must have at least one location)", () => {
    expect(() => mergeUnion("skills", ROOT, [])).toThrow();
  });
});

describe("T013 · same-name collision across merged roots (open [NEEDS CLARIFICATION])", () => {
  // Proposed default (research Decision 6, pending Governance ratification): a same-named
  // SKILL.md under a higher-precedence root SHADOWS the same name from a lower root; distinct
  // names union. The collision-record surface (chosen/shadowed per id) is not yet specified, so
  // this assertion is intentionally skipped until the clarification lands.
  it.skip("TODO(NEEDS CLARIFICATION): same-name SKILL.md shadows; distinct names union", () => {
    // When the merge gains per-id collision records, assert here that the higher-precedence
    // root's same-named entry wins (recorded as chosen) and the shadowed one is recorded.
    expect(true).toBe(true);
  });
});
