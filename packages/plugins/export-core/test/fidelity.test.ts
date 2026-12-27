/**
 * @ever-zero/export-core — T007 fidelity.test.ts (TDD: written to FAIL first).
 *
 * Role: the `FidelityMap` covers the TEN agent elements (instructions, tools, skills, subagents,
 * memory, hooks, workflows, channels, sandbox, model) each graded `'full'|'partial'|'absent'` with a
 * REQUIRED note when not `full`; the valid fixture maps pass and malformed/missing-element variants
 * fail; an `absent` element is reported-not-faked; and `AdapterFidelity.toFidelityMap()` projects
 * into the REAL core `FidelityMap`.
 *
 * GRADING VOCAB: the AUTHORITATIVE `'full'|'partial'|'absent'` (the vendored contract + the landed
 * core `FidelityMap`), NOT the spec prose `fully|partial|none` (data-model note).
 *
 * FR/CON: FR-009, NFR-002, acceptance #7.
 */

import { describe, expect, it } from "vitest";
import {
  AGENT_ELEMENTS,
  type AgentElement,
  type ElementFidelity,
} from "../src/contracts.js";
import {
  buildAdapterFidelity,
  gradeElements,
  isValidElementFidelity,
  ELEMENT_LEVELS,
} from "../src/fidelity.js";
import {
  EXPECTED_PROSE_ELEMENTS,
  EXPECTED_SKILLS_ELEMENTS,
} from "./fixtures/targets/expected.js";

describe("fidelity — the ten elements + grades", () => {
  it("AGENT_ELEMENTS is exactly the ten the contract fixes (subagents, one word)", () => {
    expect(AGENT_ELEMENTS).toEqual([
      "instructions",
      "tools",
      "skills",
      "subagents",
      "memory",
      "hooks",
      "workflows",
      "channels",
      "sandbox",
      "model",
    ]);
    expect(AGENT_ELEMENTS).toHaveLength(10);
  });

  it("ELEMENT_LEVELS is the authoritative full|partial|absent vocab", () => {
    expect(ELEMENT_LEVELS).toEqual(["full", "partial", "absent"]);
  });

  it("a complete, valid map (one entry per element) is accepted", () => {
    expect(EXPECTED_SKILLS_ELEMENTS).toHaveLength(10);
    for (const e of EXPECTED_SKILLS_ELEMENTS) {
      expect(isValidElementFidelity(e)).toBe(true);
    }
    // gradeElements validates the full set covers every element.
    expect(() => gradeElements(EXPECTED_SKILLS_ELEMENTS)).not.toThrow();
  });

  it("a non-full element MUST carry a note (honesty contract) — missing note is invalid", () => {
    const bad: ElementFidelity = { element: "hooks", level: "absent" };
    expect(isValidElementFidelity(bad)).toBe(false);
    const good: ElementFidelity = { element: "hooks", level: "absent", note: "no hooks" };
    expect(isValidElementFidelity(good)).toBe(true);
  });

  it("a full element with no note is valid", () => {
    const full: ElementFidelity = { element: "instructions", level: "full" };
    expect(isValidElementFidelity(full)).toBe(true);
  });

  it("a malformed level is rejected", () => {
    const bad = { element: "tools", level: "none" } as unknown as ElementFidelity;
    expect(isValidElementFidelity(bad)).toBe(false);
  });

  it("a missing-element map (only nine) fails the full-set grade", () => {
    const nine = EXPECTED_SKILLS_ELEMENTS.filter((e) => e.element !== "model");
    expect(() => gradeElements(nine)).toThrow(/element/i);
  });

  it("a duplicate-element map fails the full-set grade", () => {
    const dup = [...EXPECTED_SKILLS_ELEMENTS, { element: "model" as AgentElement, level: "full" as const }];
    expect(() => gradeElements(dup)).toThrow();
  });

  it("an absent element is reported-not-faked (present in the map with a reason)", () => {
    const hooks = EXPECTED_PROSE_ELEMENTS.find((e) => e.element === "hooks");
    expect(hooks?.level).toBe("absent");
    expect(hooks?.note).toBeTruthy();
  });
});

describe("fidelity — AdapterFidelity.toFidelityMap projects into the real core FidelityMap", () => {
  it("builds an AdapterFidelity whose toFidelityMap is element->level", () => {
    const af = buildAdapterFidelity("claude-code", EXPECTED_SKILLS_ELEMENTS);
    expect(af.target).toBe("claude-code");
    const map = af.toFidelityMap();
    // ReadonlyMap<string,'full'|'partial'|'absent'>
    expect(map.get("instructions")).toBe("full");
    expect(map.get("subagents")).toBe("partial");
    expect(map.get("hooks")).toBe("absent");
    expect(map.size).toBe(10);
  });

  it("rejects building from an incomplete element set", () => {
    const nine = EXPECTED_SKILLS_ELEMENTS.filter((e) => e.element !== "tools");
    expect(() => buildAdapterFidelity("cursor", nine)).toThrow();
  });
});
