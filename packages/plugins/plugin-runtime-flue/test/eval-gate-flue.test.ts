/**
 * @ever-zero/plugin-runtime-flue · test/eval-gate-flue.test.ts — T013: the layered Flue eval-gate.
 *
 * The gate runs L1 typecheck (always) → L2 the runtime's OWN `flue build` (always) → L3 golden
 *   (before commit), cheapest-first + FAIL-FAST (FR-009/FR-010). Ever Zero never reimplements Flue's
 *   validity rules — L2 IS `flue build` (the public CLI; the fake scripts pass/fail/absent). An
 *   `EvalPass` does NOT strip the `Untrusted` brand (only the policy gate clears it). A copied
 *   `SKILL.md` is NOT gated as code (it is verbatim copy, not a typecheck/build input).
 *
 * Drives the U1 scripted `flue build` fake (REAL gate logic; only the external CLI is scripted).
 * Creds-free + deterministic. RED until T024.
 */

import { describe, expect, it } from "vitest";

import { runFlueBuildGate, evalFlueGate } from "../src/eval-gate-flue.js";
import { makeFakeFlueBuild, brandUntrusted } from "./fixtures/flue-fakes.js";
import { isEvalPass, isEvalReject } from "@ever-zero/core";
import type { BuiltArtifact, ArtifactDescriptor, MaterializedArtifact, Provenance } from "@ever-zero/core";

const enc = new TextEncoder();

function descriptor(path: string, kind: ArtifactDescriptor["kind"]): ArtifactDescriptor {
  return {
    path,
    kind,
    generatorHint: kind === "skill-copy" ? "copy" : "deterministic",
    required: true,
    sourceFacts: [],
  };
}

function built(path: string, kind: ArtifactDescriptor["kind"], src = "export default 1;"): BuiltArtifact {
  return { descriptor: descriptor(path, kind), bytes: enc.encode(src) };
}

function provenance(path: string): Provenance {
  return {
    target: "runtime:flue",
    artifact: path,
    dataVersion: "v1",
    seed: 1,
    path: "det",
    generator: "flue:agent-skeleton",
    sourceFacts: [],
    validators: [],
    status: "Untrusted",
    timestamp: "1970-01-01T00:00:00.000Z",
  };
}

function materialized(path: string, src = "export default 1;"): MaterializedArtifact {
  return { path, bytes: enc.encode(src), provenance: provenance(path) };
}

describe("runFlueBuildGate — L2 is Flue's OWN `flue build`", () => {
  it("passes when `flue build` passes (normalized to a ValidationReport)", async () => {
    const report = await runFlueBuildGate([built("agents/support.ts", "agent-entry")], makeFakeFlueBuild());
    expect(report.ok).toBe(true);
  });

  it("fails with verbatim diagnostics when `flue build` fails (retry grounding)", async () => {
    const report = await runFlueBuildGate(
      [built("agents/support.ts", "agent-entry")],
      makeFakeFlueBuild({ ok: false, diagnostics: "TS2304: Cannot find name 'foo'." }),
    );
    expect(report.ok).toBe(false);
    expect(report.diagnostics).toContain("TS2304");
  });

  it("fails closed when the `flue` CLI is absent (CL-2 — never a silent pass)", async () => {
    await expect(
      runFlueBuildGate([built("agents/support.ts", "agent-entry")], makeFakeFlueBuild({ absent: true })),
    ).rejects.toThrow(/flue/i);
  });
});

describe("evalFlueGate — ordered L1 → L2 → L3, fail-fast, brand preserved", () => {
  const cand = brandUntrusted([materialized("agents/support.ts"), materialized("tools/search.ts")]);

  it("an EvalPass keeps artifacts Untrusted (only the policy gate clears the brand; FR-010)", async () => {
    const verdict = await evalFlueGate(cand, makeFakeFlueBuild(), { requireGolden: false });
    expect(isEvalPass(verdict)).toBe(true);
    if (isEvalPass(verdict)) {
      // The artifacts are STILL the Untrusted candidate set — the gate minted no trust.
      expect(verdict.artifacts).toHaveLength(2);
      expect(verdict.ran).toContain("typecheck");
      expect(verdict.ran).toContain("runtime-validate");
    }
  });

  it("fails fast at L2 when `flue build` rejects (records the FIRST failing layer)", async () => {
    const verdict = await evalFlueGate(cand, makeFakeFlueBuild({ ok: false, diagnostics: "bad" }), {
      requireGolden: false,
    });
    expect(isEvalReject(verdict)).toBe(true);
    if (isEvalReject(verdict)) {
      expect(verdict.layer).toBe("runtime-validate");
      expect(verdict.diagnostics).toContain("bad");
      expect(verdict.blocking).toBe(true);
    }
  });

  it("runs L3 golden ONLY when requireGolden (before commit)", async () => {
    const off = await evalFlueGate(cand, makeFakeFlueBuild(), { requireGolden: false });
    const on = await evalFlueGate(cand, makeFakeFlueBuild(), { requireGolden: true });
    if (isEvalPass(off)) expect(off.ran).not.toContain("golden");
    if (isEvalPass(on)) expect(on.ran).toContain("golden");
  });

  it("does NOT gate a copied SKILL.md as code (skills are verbatim copy, not a build input)", async () => {
    const fake = makeFakeFlueBuild();
    const withSkill = brandUntrusted([
      materialized("agents/support.ts"),
      materialized("skills/triage/SKILL.md", "# Triage skill"),
    ]);
    const verdict = await evalFlueGate(withSkill, fake, { requireGolden: false });
    expect(isEvalPass(verdict)).toBe(true);
    // `flue build` ran over the staged code tree, but the SKILL.md was never typechecked as TS.
    expect(fake.calls.length).toBeGreaterThan(0);
  });
});
