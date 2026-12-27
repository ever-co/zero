/**
 * @ever-zero/export-openai — T022 fidelity.test.ts (TDD: written to FAIL first).
 *
 * Role: the published `AdapterFidelity` scores ALL ten `AGENT_ELEMENTS` honestly for the OpenAI Agents
 * SDK. As a `code` target it expresses instructions/model `full`; tools are `partial` (typed bodies via
 * the AI path); skills/hooks/channels/sandbox are `absent` (no portable equivalent); the per-run report
 * NAMES every downgrade/drop in a REQUIRED note (the honesty contract). The fidelity projects into the
 * REAL core `FidelityMap`, and the per-run `fidelityFor` is consistent with the static declaration.
 *
 * GRADING VOCAB: the authoritative `'full'|'partial'|'absent'` (the vendored contract + landed core
 * `FidelityMap`), NOT the spec prose `fully|partial|none`.
 *
 * FR/CON: FR-009 (honest per-element fidelity), NFR-002 (a lossy element is reported, never faked).
 */

import { describe, expect, it } from "vitest";
import { AGENT_ELEMENTS } from "@ever-zero/export-core";
import { openaiAdapter, openaiFidelity } from "../src/index.js";
import { fixtureContext } from "./fixtures/fakes.js";

describe("export-openai — honest ten-element fidelity (a code target)", () => {
  it("scores exactly the ten elements (contract spelling 'subagents')", () => {
    const scored = openaiFidelity.elements.map((e) => e.element).sort();
    expect(scored).toEqual([...AGENT_ELEMENTS].sort());
    expect(openaiFidelity.target).toBe("openai");
  });

  it("instructions and model are full (the agent scaffold expresses them 1:1)", () => {
    const by = new Map(openaiFidelity.elements.map((e) => [e.element, e]));
    expect(by.get("instructions")?.level).toBe("full");
    expect(by.get("model")?.level).toBe("full");
  });

  it("tools are partial (typed bodies are generated via the AI path) and named honestly", () => {
    const by = new Map(openaiFidelity.elements.map((e) => [e.element, e]));
    const tools = by.get("tools")!;
    expect(tools.level).toBe("partial");
    expect((tools.note ?? "").trim().length).toBeGreaterThan(0);
  });

  it("the commonly-lossy elements (subagents/hooks) are graded honestly and name the drop", () => {
    const by = new Map(openaiFidelity.elements.map((e) => [e.element, e]));
    const subagents = by.get("subagents")!;
    const hooks = by.get("hooks")!;
    expect(subagents.level).not.toBe("full");
    expect(hooks.level).not.toBe("full");
    expect((subagents.note ?? "").trim().length).toBeGreaterThan(0);
    expect((hooks.note ?? "").trim().length).toBeGreaterThan(0);
  });

  it("every lossy element carries a required note", () => {
    for (const e of openaiFidelity.elements) {
      if (e.level === "full") continue;
      expect((e.note ?? "").trim().length).toBeGreaterThan(0);
    }
  });

  it("projects into the real core FidelityMap (element -> level, size 10)", () => {
    const map = openaiFidelity.toFidelityMap();
    expect(map.get("instructions")).toBe("full");
    expect(map.get("model")).toBe("full");
    expect(map.size).toBe(AGENT_ELEMENTS.length);
  });

  it("the adapter's per-run fidelityFor is consistent with the static declaration", () => {
    const runMap = openaiAdapter.fidelityFor(fixtureContext());
    const staticMap = openaiFidelity.toFidelityMap();
    for (const element of AGENT_ELEMENTS) {
      expect(runMap.get(element)).toBe(staticMap.get(element));
    }
  });
});
