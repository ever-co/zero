/**
 * @ever-zero/export-core — T008 fidelity-report.test.ts (TDD: written to FAIL first).
 *
 * Role: a per-run `FidelityReport` is built from a map + the produced-artifact set, names what was
 * carried/downgraded/dropped and why, renders in BOTH a human and a machine-readable form, and an
 * unexpressible element appears as a DROP with a reason — never silently omitted.
 *
 * FR/CON: FR-009, FR-010, NFR-002, NFR-008, acceptance #7/#7b/#13.
 */

import { describe, expect, it } from "vitest";
import { buildAdapterFidelity } from "../src/fidelity.js";
import {
  buildFidelityReport,
  renderFidelityReportHuman,
  renderFidelityReportMachine,
} from "../src/fidelity-report.js";
import {
  EXPECTED_PROSE_ELEMENTS,
  EXPECTED_SKILLS_ELEMENTS,
} from "./fixtures/targets/expected.js";

describe("fidelity-report — build", () => {
  it("partitions elements into carried / downgraded / dropped", () => {
    const af = buildAdapterFidelity("cursor", EXPECTED_PROSE_ELEMENTS);
    const report = buildFidelityReport({
      target: "cursor",
      label: "Cursor",
      fidelity: af,
      artifacts: ["cursor/AGENTS.md"],
    });
    expect(report.target).toBe("cursor");
    expect(report.carried.map((e) => e.element)).toContain("instructions");
    expect(report.downgraded.map((e) => e.element)).toContain("tools"); // partial
    expect(report.dropped.map((e) => e.element)).toContain("hooks"); // absent
    expect(report.dropped.map((e) => e.element)).toContain("subagents");
    expect(report.artifacts).toEqual(["cursor/AGENTS.md"]);
  });

  it("every dropped element carries a reason (never silently omitted)", () => {
    const af = buildAdapterFidelity("cursor", EXPECTED_PROSE_ELEMENTS);
    const report = buildFidelityReport({
      target: "cursor",
      label: "Cursor",
      fidelity: af,
      artifacts: [],
    });
    expect(report.dropped.length).toBeGreaterThan(0);
    for (const d of report.dropped) {
      expect(d.note).toBeTruthy();
    }
  });

  it("a fully-expressible target has no drops", () => {
    const full = EXPECTED_SKILLS_ELEMENTS.map((e) => ({ element: e.element, level: "full" as const }));
    const af = buildAdapterFidelity("claude-code", full);
    const report = buildFidelityReport({
      target: "claude-code",
      label: "Claude Code",
      fidelity: af,
      artifacts: ["claude-code/CLAUDE.md"],
    });
    expect(report.dropped).toHaveLength(0);
    expect(report.downgraded).toHaveLength(0);
    expect(report.carried).toHaveLength(10);
  });
});

describe("fidelity-report — render", () => {
  it("renders a human-readable form naming the dropped element + reason", () => {
    const af = buildAdapterFidelity("cursor", EXPECTED_PROSE_ELEMENTS);
    const report = buildFidelityReport({ target: "cursor", label: "Cursor", fidelity: af, artifacts: [] });
    const human = renderFidelityReportHuman(report);
    expect(human).toMatch(/Cursor/);
    expect(human).toMatch(/hooks/);
    expect(human).toMatch(/no lifecycle hooks/);
  });

  it("renders a machine-readable form (stable JSON) with the same drops", () => {
    const af = buildAdapterFidelity("cursor", EXPECTED_PROSE_ELEMENTS);
    const report = buildFidelityReport({ target: "cursor", label: "Cursor", fidelity: af, artifacts: [] });
    const machine = renderFidelityReportMachine(report);
    const parsed = JSON.parse(machine) as { target: string; dropped: Array<{ element: string }> };
    expect(parsed.target).toBe("cursor");
    expect(parsed.dropped.map((d) => d.element)).toContain("hooks");
  });
});
