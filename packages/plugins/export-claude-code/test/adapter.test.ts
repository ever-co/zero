/**
 * @ever-zero/export-claude-code — scaffold structural tests (046-export-adapters, U2 / T003).
 *
 * Role: assert the SCAFFOLD compiles and is structurally honest before Phase B fills in behaviour:
 * the adapter is a 037 `MaterializationTarget` with the named id, the static `info` spec sheet is
 * present, and the published `AdapterFidelity` scores exactly the ten `AGENT_ELEMENTS` (each lossy
 * element carrying a note) and projects into the REAL core `FidelityMap`. The adapter owns NO engine
 * member (no `materialize`/`cacheKey`/`commit`) — delegation is 037's (NFR-004).
 *
 * FR/CON: FR-001 (named scope), FR-002 (declares its manifest), FR-009 (honest ten-element fidelity),
 *   NFR-004 (owns no engine).
 */

import { describe, expect, it } from "vitest";
import { AGENT_ELEMENTS } from "@ever-zero/export-core";
import { claudeCodeAdapter, claudeCodeFidelity } from "../src/index.js";

describe("export-claude-code scaffold", () => {
  it("is a MaterializationTarget with the named id and a manifest declarer", () => {
    expect(claudeCodeAdapter.id).toBe("claude-code");
    expect(typeof claudeCodeAdapter.declareManifest).toBe("function");
    expect(typeof claudeCodeAdapter.fidelityFor).toBe("function");
  });

  it("publishes a static info spec sheet (label + shape + emits + deterministicOffline)", () => {
    expect(claudeCodeAdapter.info.target).toBe("claude-code");
    expect(claudeCodeAdapter.info.label).toBe("Claude Code");
    expect(claudeCodeAdapter.info.shape).toBe("skills");
    expect(claudeCodeAdapter.info.emits.length).toBeGreaterThan(0);
    expect(typeof claudeCodeAdapter.info.deterministicOffline).toBe("boolean");
  });

  it("scores exactly the ten agent elements with notes on lossy ones", () => {
    const scored = claudeCodeFidelity.elements.map((e) => e.element).sort();
    expect(scored).toEqual([...AGENT_ELEMENTS].sort());
    for (const e of claudeCodeFidelity.elements) {
      if (e.level !== "full") {
        expect(e.note && e.note.trim().length > 0).toBe(true);
      }
    }
  });

  it("projects into the real core FidelityMap (element -> level)", () => {
    const map = claudeCodeFidelity.toFidelityMap();
    expect(map.get("skills")).toBe("full");
    expect(map.size).toBe(AGENT_ELEMENTS.length);
  });

  it("owns NO engine member (delegation is 037's, NFR-004)", () => {
    expect("materialize" in claudeCodeAdapter).toBe(false);
    expect("cacheKey" in claudeCodeAdapter).toBe(false);
    expect("commit" in claudeCodeAdapter).toBe(false);
  });
});
