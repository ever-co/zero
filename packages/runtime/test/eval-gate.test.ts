/**
 * T013 — the layered eval gate (L1 typecheck → L2 the runtime's validator → L3 golden).
 * @ever-zero/runtime · packages/runtime/test/eval-gate.test.ts
 *
 * Asserts: the gate runs L1 (always) → L2 (always, via the scripted RuntimeValidator) → L3 golden
 * (only when commit/requireGolden), cheapest-first, and a LATER layer is skipped if an EARLIER one
 * failed. An `EvalPass` does NOT strip the `Untrusted` brand (the policy gate must also pass), and
 * both the deterministic and AI artifacts clear the IDENTICAL gate. Per-layer verdicts are recorded
 * into the provenance the verdict carries.
 *
 * FR-009, FR-010, FR-026; data-model §9; acceptance #6/#7/#15.
 */

import { describe, it, expect } from "vitest";
import { brandUntrusted, unwrap } from "@ever-zero/core";
import type { MaterializedArtifact } from "@ever-zero/core";
import { runEvalGate } from "../src/materialize/eval-gate.js";
import { adaptRuntimeValidator } from "../src/materialize/runtime-validator.js";
import {
  defaultFacts,
  instructionsDescriptor,
  aiToolDescriptor,
  makeFakeRuntimeValidator,
} from "./fixtures/materialize-fakes.js";
import { generateDeterministic, generateAi } from "../src/materialize/index.js";
import { makeFakeAgent } from "./fixtures/materialize-fakes.js";

async function detArtifact(): Promise<MaterializedArtifact> {
  return generateDeterministic(instructionsDescriptor(), defaultFacts(), { target: "runtime:a", seed: 7 });
}

describe("runEvalGate (T013 — layered, ordered, cheapest-first)", () => {
  it("runs L1 typecheck then L2 runtime-validate (always) and PASSES a good artifact", async () => {
    const art = await detArtifact();
    const ran: string[] = [];
    const verdict = await runEvalGate(brandUntrusted([art]), instructionsDescriptor(), {
      target: "runtime:a",
      requireGolden: false,
      maxRetries: 0,
      strictness: "baseline",
      typecheck: async () => { ran.push("typecheck"); return { ok: true, detail: "" }; },
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator({ onValidate: () => ran.push("runtime-validate") })),
    });
    expect(verdict.ok).toBe(true);
    expect(ran).toEqual(["typecheck", "runtime-validate"]);
  });

  it("an EvalPass does NOT strip Untrusted (the artifacts stay branded — only the policy gate clears)", async () => {
    const art = await detArtifact();
    const verdict = await runEvalGate(brandUntrusted([art]), instructionsDescriptor(), {
      target: "runtime:a",
      requireGolden: false,
      maxRetries: 0,
      strictness: "baseline",
      typecheck: async () => ({ ok: true }),
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
    });
    if (!verdict.ok) throw new Error("expected pass");
    // The pass carries the artifacts but they remain Untrusted — the verdict NEVER unwraps.
    expect(verdict.artifacts.length).toBe(1);
    expect(verdict.provenance.status).toBe("Untrusted");
  });

  it("SKIPS L2 when L1 fails (cheapest-first, fail-fast) and rejects at the FIRST failing layer", async () => {
    const art = await detArtifact();
    const ran: string[] = [];
    const verdict = await runEvalGate(brandUntrusted([art]), instructionsDescriptor(), {
      target: "runtime:a",
      requireGolden: false,
      maxRetries: 0,
      strictness: "baseline",
      typecheck: async () => { ran.push("typecheck"); return { ok: false, detail: "TS2304: cannot find name" }; },
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator({ onValidate: () => ran.push("runtime-validate") })),
    });
    expect(verdict.ok).toBe(false);
    if (verdict.ok) throw new Error("expected reject");
    expect(verdict.layer).toBe("typecheck");
    expect(verdict.diagnostics).toContain("TS2304");
    expect(ran).toEqual(["typecheck"]); // L2 never ran
  });

  it("rejects at L2 when the runtime validator fails (and records its verbatim diagnostics)", async () => {
    const art = await detArtifact();
    const verdict = await runEvalGate(brandUntrusted([art]), instructionsDescriptor(), {
      target: "runtime:a",
      requireGolden: false,
      maxRetries: 0,
      strictness: "baseline",
      typecheck: async () => ({ ok: true }),
      runtimeValidator: adaptRuntimeValidator(
        makeFakeRuntimeValidator({ ok: false, diagnostics: "runtime: agent entry missing default export" }),
      ),
    });
    expect(verdict.ok).toBe(false);
    if (verdict.ok) throw new Error("expected reject");
    expect(verdict.layer).toBe("runtime-validate");
    expect(verdict.diagnostics).toContain("default export");
  });

  it("runs L3 golden ONLY when requireGolden is true (commit), and skips it otherwise", async () => {
    const art = await detArtifact();
    const ranWith: string[] = [];
    await runEvalGate(brandUntrusted([art]), instructionsDescriptor(), {
      target: "runtime:a",
      requireGolden: true,
      maxRetries: 0,
      strictness: "raised",
      typecheck: async () => ({ ok: true }),
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
      golden: async () => { ranWith.push("golden"); return { ok: true }; },
    });
    expect(ranWith).toEqual(["golden"]);

    const ranWithout: string[] = [];
    await runEvalGate(brandUntrusted([art]), instructionsDescriptor(), {
      target: "runtime:a",
      requireGolden: false,
      maxRetries: 0,
      strictness: "baseline",
      typecheck: async () => ({ ok: true }),
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
      golden: async () => { ranWithout.push("golden"); return { ok: true }; },
    });
    expect(ranWithout).toEqual([]); // golden never ran off-commit
  });

  it("records the per-layer verdicts into provenance.validators", async () => {
    const art = await detArtifact();
    const verdict = await runEvalGate(brandUntrusted([art]), instructionsDescriptor(), {
      target: "runtime:a",
      requireGolden: false,
      maxRetries: 0,
      strictness: "baseline",
      typecheck: async () => ({ ok: true }),
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
    });
    if (!verdict.ok) throw new Error("expected pass");
    const kinds = verdict.provenance.validators.map((v) => v.kind);
    expect(kinds).toContain("typecheck");
    expect(kinds).toContain("runtime-validate");
  });

  it("clears the IDENTICAL gate for both deterministic and AI artifacts (no per-strategy exemption)", async () => {
    const agent = makeFakeAgent();
    const ai = unwrap(await generateAi(agent, aiToolDescriptor(), defaultFacts(), { target: "runtime:a", seed: 7, dataVersion: "dv0" }));
    const verdict = await runEvalGate(brandUntrusted([ai]), aiToolDescriptor(), {
      target: "runtime:a",
      requireGolden: false,
      maxRetries: 0,
      strictness: "baseline",
      typecheck: async () => ({ ok: true }),
      runtimeValidator: adaptRuntimeValidator(makeFakeRuntimeValidator()),
    });
    expect(verdict.ok).toBe(true);
  });
});
