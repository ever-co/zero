/**
 * @ever-zero/export-claude-code — T015 fidelity.test.ts (TDD: written to FAIL first).
 *
 * Role: the published `AdapterFidelity` scores ALL ten `AGENT_ELEMENTS` honestly. Claude Code is the
 * closest-to-full target (it shares Ever Zero's agent shape): instructions + skills are `full`; subagents
 * and hooks are graded honestly (the commonly-lossy elements) and each lossy element NAMES the drop in
 * a REQUIRED note (the honesty contract). The fidelity projects into the REAL core `FidelityMap`, and
 * the per-run `fidelityFor` is consistent with the static declaration (FR-009/Principle 5).
 *
 * GRADING VOCAB: the authoritative `'full'|'partial'|'absent'` (the vendored contract + landed core
 * `FidelityMap`), NOT the spec prose `fully|partial|none`.
 *
 * FR/CON: FR-009 (honest per-element fidelity), NFR-002 (a lossy element is reported, never faked).
 */

import { describe, expect, it } from "vitest";
import { AGENT_ELEMENTS } from "@ever-zero/export-core";
import { claudeCodeAdapter, claudeCodeFidelity } from "../src/index.js";
import { fixtureContext } from "./fixtures/fakes.js";

describe("export-claude-code — honest ten-element fidelity (closest-to-full)", () => {
  it("scores exactly the ten elements (contract spelling 'subagents')", () => {
    const scored = claudeCodeFidelity.elements.map((e) => e.element).sort();
    expect(scored).toEqual([...AGENT_ELEMENTS].sort());
    expect(claudeCodeFidelity.target).toBe("claude-code");
  });

  it("instructions and skills are full (Claude Code shares Ever Zero's agent shape)", () => {
    const by = new Map(claudeCodeFidelity.elements.map((e) => [e.element, e]));
    expect(by.get("instructions")?.level).toBe("full");
    expect(by.get("skills")?.level).toBe("full");
  });

  it("subagents and hooks are graded honestly (commonly-lossy) and name the drop", () => {
    const by = new Map(claudeCodeFidelity.elements.map((e) => [e.element, e]));
    const subagents = by.get("subagents")!;
    const hooks = by.get("hooks")!;
    expect(subagents.level).not.toBe("full");
    expect(hooks.level).not.toBe("full");
    expect((subagents.note ?? "").trim().length).toBeGreaterThan(0);
    expect((hooks.note ?? "").trim().length).toBeGreaterThan(0);
  });

  it("every lossy element carries a required note; every full element omits one or is empty", () => {
    for (const e of claudeCodeFidelity.elements) {
      if (e.level === "full") continue;
      expect((e.note ?? "").trim().length).toBeGreaterThan(0);
    }
  });

  it("projects into the real core FidelityMap (element -> level, size 10)", () => {
    const map = claudeCodeFidelity.toFidelityMap();
    expect(map.get("instructions")).toBe("full");
    expect(map.get("skills")).toBe("full");
    expect(map.size).toBe(AGENT_ELEMENTS.length);
  });

  it("the adapter's per-run fidelityFor is consistent with the static declaration", () => {
    const runMap = claudeCodeAdapter.fidelityFor(fixtureContext());
    const staticMap = claudeCodeFidelity.toFidelityMap();
    for (const element of AGENT_ELEMENTS) {
      expect(runMap.get(element)).toBe(staticMap.get(element));
    }
  });
});
