/**
 * @ever-zero/export-crewai — scaffold structural tests (046-export-adapters, U2 / T003).
 *
 * Role: assert the SCAFFOLD compiles and is structurally honest before Phase B fills in behaviour:
 * the adapter is a 037 MaterializationTarget with the named id, the static info spec sheet is present,
 * and the published AdapterFidelity scores exactly the ten AGENT_ELEMENTS (each lossy element carrying
 * a note) and projects into the REAL core FidelityMap. The adapter owns NO engine member — delegation
 * is 037s (NFR-004).
 *
 * FR/CON: FR-001, FR-002, FR-009, NFR-004.
 */

import { describe, expect, it } from "vitest";
import { AGENT_ELEMENTS } from "@ever-zero/export-core";
import { crewaiAdapter, crewaiFidelity } from "../src/index.js";

describe("export-crewai scaffold", () => {
  it("is a MaterializationTarget with the named id and a manifest declarer", () => {
    expect(crewaiAdapter.id).toBe("crewai");
    expect(typeof crewaiAdapter.declareManifest).toBe("function");
    expect(typeof crewaiAdapter.fidelityFor).toBe("function");
  });

  it("publishes a static info spec sheet (label + shape + emits + deterministicOffline)", () => {
    expect(crewaiAdapter.info.target).toBe("crewai");
    expect(crewaiAdapter.info.label).toBe("CrewAI");
    expect(crewaiAdapter.info.shape).toBe("code");
    expect(crewaiAdapter.info.emits.length).toBeGreaterThan(0);
    expect(typeof crewaiAdapter.info.deterministicOffline).toBe("boolean");
  });

  it("scores exactly the ten agent elements with notes on lossy ones", () => {
    const scored = crewaiFidelity.elements.map((e) => e.element).sort();
    expect(scored).toEqual([...AGENT_ELEMENTS].sort());
    for (const e of crewaiFidelity.elements) {
      if (e.level !== "full") {
        expect(e.note && e.note.trim().length > 0).toBe(true);
      }
    }
  });

  it("projects into the real core FidelityMap (element -> level)", () => {
    const map = crewaiFidelity.toFidelityMap();
    expect(map.size).toBe(AGENT_ELEMENTS.length);
    expect(map.get("instructions")).toBe("full");
  });

  it("owns NO engine member (delegation is 037s, NFR-004)", () => {
    expect("materialize" in crewaiAdapter).toBe(false);
    expect("cacheKey" in crewaiAdapter).toBe(false);
    expect("commit" in crewaiAdapter).toBe(false);
  });
});
