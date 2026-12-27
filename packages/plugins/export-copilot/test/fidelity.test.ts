/**
 * @ever-zero/export-copilot — T030 fidelity.test.ts (TDD: written to FAIL first).
 *
 * Role: the published `AdapterFidelity` scores ALL ten `AGENT_ELEMENTS` honestly for Copilot. As a
 * prose/config target it expresses instructions/model `full`; tools are `partial` (function-calling
 * declarations only); skills/subagents/hooks/workflows/channels/sandbox are `absent`/lossy; every
 * downgrade/drop carries a REQUIRED note (the honesty contract). The fidelity projects into the REAL
 * core `FidelityMap`, and the per-run `fidelityFor` is consistent with the static declaration.
 *
 * GRADING VOCAB: the authoritative `'full'|'partial'|'absent'` (the vendored contract + landed core
 * `FidelityMap`), NOT the spec prose `fully|partial|none`.
 *
 * FR/CON: FR-009 (honest per-element fidelity), NFR-002 (a lossy element is reported, never faked).
 */

import { describe, expect, it } from "vitest";
import { AGENT_ELEMENTS } from "@ever-zero/export-core";
import { copilotAdapter, copilotFidelity } from "../src/index.js";
import { fixtureContext } from "./fixtures/fakes.js";

describe("export-copilot — honest ten-element fidelity (a prose target)", () => {
  it("scores exactly the ten elements (contract spelling 'subagents')", () => {
    const scored = copilotFidelity.elements.map((e) => e.element).sort();
    expect(scored).toEqual([...AGENT_ELEMENTS].sort());
    expect(copilotFidelity.target).toBe("copilot");
  });

  it("instructions are full; model is graded with a valid, honest level", () => {
    const by = new Map(copilotFidelity.elements.map((e) => [e.element, e]));
    // Instructions are expressible by every prose target.
    expect(by.get("instructions")?.level).toBe("full");
    // Model grading is target-honest (full where the target selects a model, partial/absent where it
    // does not) — assert only that it is a valid level (a lossy one is note-checked below).
    const model = by.get("model")!;
    expect(["full", "partial", "absent"]).toContain(model.level);
  });

  it("the commonly-lossy elements (subagents/hooks) are graded honestly and name the drop", () => {
    const by = new Map(copilotFidelity.elements.map((e) => [e.element, e]));
    expect(by.get("subagents")!.level).not.toBe("full");
    expect(by.get("hooks")!.level).not.toBe("full");
    expect((by.get("subagents")!.note ?? "").trim().length).toBeGreaterThan(0);
    expect((by.get("hooks")!.note ?? "").trim().length).toBeGreaterThan(0);
  });

  it("every lossy element carries a required note", () => {
    for (const e of copilotFidelity.elements) {
      if (e.level === "full") continue;
      expect((e.note ?? "").trim().length).toBeGreaterThan(0);
    }
  });

  it("projects into the real core FidelityMap (element -> level, size 10)", () => {
    const map = copilotFidelity.toFidelityMap();
    expect(map.get("instructions")).toBe("full");
    expect(map.size).toBe(AGENT_ELEMENTS.length);
    for (const element of AGENT_ELEMENTS) {
      expect(["full", "partial", "absent"]).toContain(map.get(element));
    }
  });

  it("the adapter's per-run fidelityFor is consistent with the static declaration", () => {
    const runMap = copilotAdapter.fidelityFor(fixtureContext());
    const staticMap = copilotFidelity.toFidelityMap();
    for (const element of AGENT_ELEMENTS) {
      expect(runMap.get(element)).toBe(staticMap.get(element));
    }
  });
});
