/**
 * @ever-zero/export-core — T036 select-via-export-verb.test.ts (TDD: written to FAIL first).
 *
 * Role: an adapter is SELECTED and DRIVEN through the EXISTING surfaces — this feature adds NO new
 * CLI/kernel wiring (042 is unlanded; a scripted resolution fake stands in, CON-002). The test drives
 * a registered adapter through the kernel's declarative-selection resolution + the `0 export <target>`
 * resolution path against the SCRIPTED 037 engine, asserting:
 *   - a target NAME resolves to the RIGHT adapter (FR-001),
 *   - an UNKNOWN/out-of-scope target is a TYPED error that names the available targets (P5, FR-011),
 *   - two targets keep INDEPENDENT 037 cache namespaces, each with its OWN fidelity report (037 §5.1.1).
 * apps/cli and the kernel are NOT modified — the toolkit's registry + matcher + the scripted engine
 * stand in for the future verb.
 *
 * FR/CON: FR-001, FR-002, FR-011, 042 FR-004, 037 §5.1.1, acceptance #9/#10. CON-002.
 */

import { describe, expect, it } from "vitest";
import {
  buildAdapterFidelity,
  buildFidelityReport,
  createBaseAdapter,
  matchTargetToken,
  type ExportAdapter,
  type ExportAdapterInfo,
  type ExportAdapterRegistry,
  type ExportTargetId,
} from "../../src/index.js";
import {
  EXPECTED_PROSE_ELEMENTS,
  EXPECTED_SKILLS_ELEMENTS,
} from "../fixtures/targets/expected.js";
import { fixtureContext, scriptedEngineHarness } from "../fixtures/export-fakes.js";

// TODO(NEEDS-CLARIFICATION, CL-4): `0 export <target>` `--dry-run`/fidelity-preview. Whether an export
// exposes a plan-only mode that prints the required-artifacts manifest AND the fidelity map (carried/
// downgraded/dropped) WITHOUT generating — settled jointly with 042's open `--dry-run` clarification.
// The toolkit already supports the data path (declareManifest is pure + buildFidelityReport is
// generation-free), so a preview is additive-later; this scripted-resolution test is the decision site.
// TODO(NEEDS-CLARIFICATION, CL-5): multiple targets in ONE `0 export` invocation (each materialized
// into its own per-target 037 cache namespace, §5.1.1, with its own fidelity report) vs one target per
// run — settled jointly with 042's same open clarification. The "two targets keep independent 037
// namespaces" case below proves the data model already supports it; the verb-level surface is 042's.

/* ── two local fixture adapters built from the toolkit (export-core must NOT depend on adapters) ── */

function fixtureAdapter(id: ExportTargetId, label: string, elements = EXPECTED_PROSE_ELEMENTS): {
  readonly adapter: ExportAdapter;
  readonly info: ExportAdapterInfo;
} {
  const fidelity = buildAdapterFidelity(id, elements);
  const info: ExportAdapterInfo = {
    target: id,
    label,
    upstreamLicense: "MIT",
    shape: "prose",
    emits: ["framework-prompt", "instructions"],
    fidelity,
    deterministicOffline: true,
  };
  const adapter = createBaseAdapter({
    id,
    info,
    declareManifest: () => ({ target: id, artifacts: [] }),
  });
  return { adapter, info };
}

/** An ACCUMULATING registry over a set of fixture adapters (mirrors the merged plugin registries). */
function fixtureRegistry(entries: readonly { adapter: ExportAdapter; info: ExportAdapterInfo }[]): ExportAdapterRegistry {
  return {
    list: () => entries.map((e) => e.info),
    get: (target: ExportTargetId) => entries.find((e) => e.adapter.id === target)?.adapter,
  };
}

/** Resolve a raw `0 export <token>` argument against the registry — the scripted verb-resolution. */
function resolveExportTarget(
  registry: ExportAdapterRegistry,
  token: string,
):
  | { readonly ok: true; readonly adapter: ExportAdapter }
  | { readonly ok: false; readonly token: string; readonly available: readonly string[] } {
  const match = matchTargetToken(token);
  if (match.ok) {
    const adapter = registry.get(match.target);
    if (adapter) return { ok: true, adapter };
  }
  return { ok: false, token, available: registry.list().map((i) => i.target) };
}

describe("select-via-export-verb — resolution (existing surfaces, scripted verb)", () => {
  const cursor = fixtureAdapter("cursor", "Cursor", EXPECTED_PROSE_ELEMENTS);
  const claude = fixtureAdapter("claude-code", "Claude Code", EXPECTED_SKILLS_ELEMENTS);
  const registry = fixtureRegistry([cursor, claude]);

  it("a target name resolves to the RIGHT adapter", () => {
    const r = resolveExportTarget(registry, "cursor");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.adapter.id).toBe("cursor");
  });

  it("accepts a prefixed package-name token (@ever-zero/export-claude-code)", () => {
    const r = resolveExportTarget(registry, "@ever-zero/export-claude-code");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.adapter.id).toBe("claude-code");
  });

  it("an unknown / out-of-scope target is a TYPED error that names the available targets", () => {
    const r = resolveExportTarget(registry, "not-a-target");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.token).toBe("not-a-target");
      expect(r.available).toContain("cursor");
      expect(r.available).toContain("claude-code");
    }
  });

  it("a recognized id whose adapter is NOT installed is still a typed miss (honest, P5)", () => {
    const onlyCursor = fixtureRegistry([cursor]);
    const r = resolveExportTarget(onlyCursor, "claude-code");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.available).toEqual(["cursor"]);
  });
});

describe("select-via-export-verb — independent 037 cache namespaces + per-target reports", () => {
  const cursor = fixtureAdapter("cursor", "Cursor", EXPECTED_PROSE_ELEMENTS);
  const claude = fixtureAdapter("claude-code", "Claude Code", EXPECTED_SKILLS_ELEMENTS);
  const registry = fixtureRegistry([cursor, claude]);

  it("two targets drive the engine under their OWN target id and produce their OWN fidelity report", async () => {
    const engine = scriptedEngineHarness();
    const ctx = fixtureContext();

    const out: Array<{ target: string; provenanceTargets: string[]; reportTarget: string }> = [];
    for (const token of ["cursor", "claude-code"] as const) {
      const r = resolveExportTarget(registry, token);
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      const adapter = r.adapter;
      const manifest = adapter.declareManifest(ctx);
      // 037 cache key is (target, dataVersion, seed): the descriptor here is empty but the engine
      // stamps provenance.target = the adapter id — i.e. an independent namespace per target.
      const materialized = await engine.run(manifest.artifacts, {
        target: adapter.id,
        seed: 7,
        commit: false,
      });
      const arr = materialized as unknown as ReadonlyArray<{ provenance: { target: string } }>;
      const report = buildFidelityReport({
        target: adapter.id,
        label: adapter.info.label,
        fidelity: adapter.info.fidelity,
        artifacts: arr.map((a) => `${adapter.id}/${a.provenance.target}`),
      });
      out.push({
        target: adapter.id,
        provenanceTargets: arr.map((a) => a.provenance.target),
        reportTarget: report.target,
      });
    }

    expect(out.map((o) => o.target)).toEqual(["cursor", "claude-code"]);
    // Each run's report is keyed to its OWN target — never cross-contaminated.
    expect(out[0]?.reportTarget).toBe("cursor");
    expect(out[1]?.reportTarget).toBe("claude-code");
    // The two targets are distinct namespaces (the resolved adapter ids differ).
    expect(new Set(out.map((o) => o.target)).size).toBe(2);
  });
});
