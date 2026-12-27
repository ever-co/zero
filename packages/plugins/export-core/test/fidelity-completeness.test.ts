/**
 * @ever-zero/export-core — T042 fidelity-completeness.test.ts (TDD: written to FAIL first).
 *
 * Role: the HONEST-fidelity guard across every shipped adapter (the keystone honesty invariant). For
 * each of the eight `@ever-zero/export-*` adapters it asserts:
 *   - the published map covers ALL ten {@link AGENT_ELEMENTS} (no element left ungraded, no dupes);
 *   - every non-`full` element carries a REQUIRED truthful note (the honesty contract, FR-009);
 *   - the per-run {@link FidelityReport} partition is EXHAUSTIVE — every graded element lands in
 *     exactly one of carried/downgraded/dropped, so an element graded `partial`/`absent` is matched
 *     by a report line on every export that touches it (FR-010);
 *   - NO export reports an element as CARRIED (full) that its map grades `absent` — i.e. the report
 *     never upgrades a dropped element (Principle 5, NFR-002);
 *   - the `toFidelityMap()` projection into the REAL `@ever-zero/core` `FidelityMap` is consistent
 *     (the same element->level for all ten).
 *
 * The adapters are loaded from their BUILT dist via file URL (export-core must NOT depend on the
 * adapter packages — the family is leaf-only; the run command builds the family before this test).
 *
 * FR/CON: FR-009 (every element graded honestly), FR-010 (a dropped element surfaced with a reason),
 *   NFR-002 (honesty — never faked/upgraded), Principle 5. Guardrail (offline, creds-free).
 */

import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_ELEMENTS, buildFidelityReport, type AdapterFidelity, type ExportTargetId } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const pluginsDir = join(here, "..", "..");

/** The eight shipped targets + the fidelity export each adapter publishes. */
const ADAPTERS: ReadonlyArray<{ readonly target: ExportTargetId; readonly fidelityExport: string }> = [
  { target: "claude-code", fidelityExport: "claudeCodeFidelity" },
  { target: "openai", fidelityExport: "openaiFidelity" },
  { target: "gemini", fidelityExport: "geminiFidelity" },
  { target: "crewai", fidelityExport: "crewaiFidelity" },
  { target: "cursor", fidelityExport: "cursorFidelity" },
  { target: "copilot", fidelityExport: "copilotFidelity" },
  { target: "codex", fidelityExport: "codexFidelity" },
  { target: "github", fidelityExport: "githubFidelity" },
];

/** Load one adapter's declared {@link AdapterFidelity} from its BUILT dist (file-URL import). */
async function loadFidelity(target: ExportTargetId, exportName: string): Promise<AdapterFidelity> {
  const dist = join(pluginsDir, `export-${target}`, "dist", "fidelity.js");
  if (!existsSync(dist)) {
    throw new Error(
      `export-${target}: built dist missing at ${dist} — build the family before the guardrail (run command does).`,
    );
  }
  const mod = (await import(pathToFileURL(dist).href)) as Record<string, AdapterFidelity>;
  const fidelity = mod[exportName];
  if (!fidelity) throw new Error(`export-${target}: ${exportName} not exported from dist/fidelity.js`);
  return fidelity;
}

describe("export family — honest fidelity completeness (every adapter, all ten elements)", () => {
  for (const { target, fidelityExport } of ADAPTERS) {
    describe(`export-${target}`, () => {
      it("grades ALL ten agent elements exactly once (no missing, no duplicate)", async () => {
        const fidelity = await loadFidelity(target, fidelityExport);
        const graded = fidelity.elements.map((e) => e.element).sort();
        expect(graded).toEqual([...AGENT_ELEMENTS].sort());
        expect(new Set(graded).size).toBe(AGENT_ELEMENTS.length);
        expect(fidelity.target).toBe(target);
      });

      it("attaches a REQUIRED non-empty note to every non-full element (honesty contract)", async () => {
        const fidelity = await loadFidelity(target, fidelityExport);
        for (const e of fidelity.elements) {
          if (e.level !== "full") {
            expect(typeof e.note === "string" && e.note.trim().length > 0).toBe(true);
          }
        }
      });

      it("partitions the per-run report exhaustively — every element matched by a report line", async () => {
        const fidelity = await loadFidelity(target, fidelityExport);
        const report = buildFidelityReport({ target, label: target, fidelity, artifacts: [] });
        const lined = new Set<string>([
          ...report.carried.map((e) => e.element),
          ...report.downgraded.map((e) => e.element),
          ...report.dropped.map((e) => e.element),
        ]);
        // every graded element appears in exactly one partition (count parity + set parity).
        const total = report.carried.length + report.downgraded.length + report.dropped.length;
        expect(total).toBe(AGENT_ELEMENTS.length);
        expect([...lined].sort()).toEqual([...AGENT_ELEMENTS].sort());
        // a partial/absent element ALWAYS carries a reason on its report line (FR-010).
        for (const e of [...report.downgraded, ...report.dropped]) {
          expect(typeof e.note === "string" && e.note.trim().length > 0).toBe(true);
        }
      });

      it("never reports an absent-graded element as carried (no upgrade, Principle 5)", async () => {
        const fidelity = await loadFidelity(target, fidelityExport);
        const report = buildFidelityReport({ target, label: target, fidelity, artifacts: [] });
        const absentElements = new Set(
          fidelity.elements.filter((e) => e.level === "absent").map((e) => e.element),
        );
        for (const e of report.carried) {
          expect(absentElements.has(e.element)).toBe(false);
          expect(e.level).toBe("full");
        }
      });

      it("projects consistently into the real @ever-zero/core FidelityMap (all ten)", async () => {
        const fidelity = await loadFidelity(target, fidelityExport);
        const map = fidelity.toFidelityMap();
        expect(map.size).toBe(AGENT_ELEMENTS.length);
        for (const e of fidelity.elements) {
          expect(map.get(e.element)).toBe(e.level);
        }
      });
    });
  }
});
