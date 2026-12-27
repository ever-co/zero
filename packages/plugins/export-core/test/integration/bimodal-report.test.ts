/**
 * @ever-zero/export-core — T038 bimodal-report.test.ts (TDD: written to FAIL first).
 *
 * Role: the bi-modal export OUTPUT contract end-to-end — the produced-artifact list (path + strategy),
 * the gate verdicts, and the fidelity report are available in BOTH a human-readable and a
 * machine-readable projection of the SAME outcome (no export-only second representation, NFR-008).
 * One outcome, two projections — the machine JSON and the human text carry the SAME artifacts, the
 * SAME per-element drops, and the SAME gate verdict (042 FR-015, acceptance #13).
 *
 * FR/CON: FR-010, NFR-008, 042 FR-015, acceptance #13.
 */

import { describe, expect, it } from "vitest";
import {
  buildAdapterFidelity,
  buildExportOutcome,
  renderExportOutcomeHuman,
  renderExportOutcomeMachine,
  type ExportOutcome,
} from "../../src/index.js";
import { EXPECTED_PROSE_ELEMENTS } from "../fixtures/targets/expected.js";

function sampleOutcome(): ExportOutcome {
  const fidelity = buildAdapterFidelity("cursor", EXPECTED_PROSE_ELEMENTS);
  return buildExportOutcome({
    target: "cursor",
    label: "Cursor",
    outDir: ".ever-build/export/cursor",
    fidelity,
    artifacts: [
      { path: "cursor/AGENTS.md", strategy: "deterministic" },
      { path: "cursor/.cursorrules", strategy: "copy" },
    ],
    gated: true,
    committed: false,
  });
}

describe("bimodal-report — single outcome, two projections", () => {
  it("builds an outcome carrying artifacts (path+strategy), gate verdict, and the fidelity report", () => {
    const outcome = sampleOutcome();
    expect(outcome.target).toBe("cursor");
    expect(outcome.gated).toBe(true);
    expect(outcome.committed).toBe(false);
    expect(outcome.artifacts.map((a) => a.path)).toEqual(["cursor/AGENTS.md", "cursor/.cursorrules"]);
    expect(outcome.artifacts.map((a) => a.strategy)).toEqual(["deterministic", "copy"]);
    // The same fidelity report is embedded — drops are surfaced (cursor cannot express hooks).
    expect(outcome.report.dropped.map((e) => e.element)).toContain("hooks");
  });

  it("the human projection names artifacts, their strategy, the gate verdict, and the drops", () => {
    const human = renderExportOutcomeHuman(sampleOutcome());
    expect(human).toMatch(/Cursor/);
    expect(human).toMatch(/cursor\/AGENTS\.md/);
    expect(human).toMatch(/deterministic/);
    expect(human).toMatch(/cursor\/\.cursorrules/);
    expect(human).toMatch(/copy/);
    expect(human).toMatch(/gated/i);
    expect(human).toMatch(/hooks/);
  });

  it("an UNGATED outcome renders the 'NOT gated' verdict (the gated ternary false arm)", () => {
    const fidelity = buildAdapterFidelity("cursor", EXPECTED_PROSE_ELEMENTS);
    const ungated = buildExportOutcome({
      target: "cursor",
      label: "Cursor",
      outDir: ".ever-build/export/cursor",
      fidelity,
      artifacts: [{ path: "cursor/AGENTS.md", strategy: "deterministic" }],
      gated: false,
      committed: false,
    });
    const human = renderExportOutcomeHuman(ungated);
    expect(human).toMatch(/NOT gated/);
  });

  it("the machine projection (stable JSON) carries the SAME artifacts, gate verdict, and drops", () => {
    const machine = renderExportOutcomeMachine(sampleOutcome());
    const parsed = JSON.parse(machine) as {
      target: string;
      gated: boolean;
      committed: boolean;
      artifacts: Array<{ path: string; strategy: string }>;
      fidelity: { dropped: Array<{ element: string }> };
    };
    expect(parsed.target).toBe("cursor");
    expect(parsed.gated).toBe(true);
    expect(parsed.committed).toBe(false);
    expect(parsed.artifacts.map((a) => a.path)).toEqual(["cursor/AGENTS.md", "cursor/.cursorrules"]);
    expect(parsed.artifacts.map((a) => a.strategy)).toEqual(["deterministic", "copy"]);
    expect(parsed.fidelity.dropped.map((d) => d.element)).toContain("hooks");
  });

  it("the two projections are the SAME outcome (artifacts + drops identical across modes)", () => {
    const outcome = sampleOutcome();
    const human = renderExportOutcomeHuman(outcome);
    const parsed = JSON.parse(renderExportOutcomeMachine(outcome)) as {
      artifacts: Array<{ path: string }>;
      fidelity: { dropped: Array<{ element: string }> };
    };
    // Every artifact path in the machine projection also appears in the human projection.
    for (const a of parsed.artifacts) expect(human).toContain(a.path);
    // Every drop in the machine projection also appears in the human projection.
    for (const d of parsed.fidelity.dropped) expect(human).toContain(d.element);
  });

  it("the same outcome data also projects through toReport() into the 042-shaped ExportReport", () => {
    const outcome = sampleOutcome();
    const report = outcome.toReport();
    expect(report.target).toBe("cursor");
    expect(report.outDir).toBe(".ever-build/export/cursor");
    expect(report.artifacts).toEqual(["cursor/AGENTS.md", "cursor/.cursorrules"]);
    expect(report.gated).toBe(true);
    expect(report.committed).toBe(false);
    // fidelity is the real core FidelityMap projection.
    expect(report.fidelity.get("hooks")).toBe("absent");
  });
});
