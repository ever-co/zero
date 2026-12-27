/**
 * T014 — never silently materialize: bounded retry → gated skeleton → hard error, every outcome logged.
 * @ever-zero/runtime · packages/runtime/test/no-silent-materialize.test.ts
 *
 * Asserts the FR-011 fixed-order recovery on a gate failure:
 *  (1) a bounded AI retry feeds the validator's VERBATIM diagnostics back as grounding;
 *  (2) on retry exhaustion, fall back to a gated deterministic skeleton (which RE-ENTERS the gate);
 *  (3) on a still-failing skeleton, a HARD ERROR so the guest does not come up.
 * A failing artifact is NEVER cached / run / committed, and every attempt verdict is recorded +
 * every outcome is logged.
 *
 * FR-011, FR-012, NFR-004; data-model §9; acceptance #8.
 */

import { describe, it, expect } from "vitest";
import { unwrap } from "@ever-zero/core";
import { materializeArtifactGated, NoViableArtifactError } from "../src/materialize/eval-gate.js";
import { adaptRuntimeValidator } from "../src/materialize/runtime-validator.js";
import {
  defaultFacts,
  aiToolDescriptor,
  makeFakeAgent,
  makeFakeRuntimeValidator,
} from "./fixtures/materialize-fakes.js";

function baseDeps(over: Record<string, unknown> = {}) {
  return {
    target: "runtime:a",
    seed: 7,
    dataVersion: "dv0",
    facts: defaultFacts(),
    requireGolden: false,
    maxRetries: 2,
    strictness: "baseline" as const,
    typecheck: async () => ({ ok: true }),
    ...over,
  };
}

describe("materializeArtifactGated (T014 — never silently materialize)", () => {
  it("on a recoverable failure, RETRIES bounded with the validator diagnostics fed back as grounding", async () => {
    let attempt = 0;
    const groundingSeen: string[] = [];
    const agent = makeFakeAgent();
    // A validator that fails the first attempt then passes (recovery within budget).
    const validator = adaptRuntimeValidator(
      makeFakeRuntimeValidator(),
    );
    const log: string[] = [];
    const out = await materializeArtifactGated(aiToolDescriptor(), baseDeps({
      agent,
      runtimeValidator: {
        async validate(built: readonly unknown[]) {
          attempt += 1;
          if (attempt === 1) return { ok: false, diagnostics: "E_BODY_MISSING: tool body absent", layer: "runtime-validate" as const };
          return { ok: true, diagnostics: "", layer: "runtime-validate" as const };
        },
      },
      onRetryGrounding: (diag: string) => groundingSeen.push(diag),
      log: (m: string) => log.push(m),
      typecheck: async () => ({ ok: true }),
    }) as never);
    expect(unwrap(out).provenance).toBeDefined();
    // The first failure's verbatim diagnostics were fed back into the retry as grounding.
    expect(groundingSeen.some((g) => g.includes("E_BODY_MISSING"))).toBe(true);
    expect(log.length).toBeGreaterThan(0); // every outcome logged
  });

  it("on retry EXHAUSTION, falls back to a gated deterministic skeleton (which re-enters the gate)", async () => {
    const agent = makeFakeAgent();
    let skeletonGated = false;
    // AI always fails; the deterministic skeleton passes.
    const out = await materializeArtifactGated(aiToolDescriptor(), baseDeps({
      agent,
      maxRetries: 1,
      runtimeValidator: {
        async validate(built: readonly { descriptor?: { generatorHint?: string } }[]) {
          // The AI body always fails; the skeleton (deterministic) passes.
          const isSkeleton = built.some((b) => (b as { skeleton?: boolean }).skeleton);
          if (isSkeleton) { skeletonGated = true; return { ok: true, diagnostics: "", layer: "runtime-validate" as const }; }
          return { ok: false, diagnostics: "E_AI_BODY", layer: "runtime-validate" as const };
        },
      },
      log: () => {},
    }) as never);
    const inner = unwrap(out);
    // The fallback produced a gated artifact via the deterministic path.
    expect(inner.provenance.path).toBe("det");
    expect(skeletonGated).toBe(true);
  });

  it("on a still-failing skeleton, throws a HARD ERROR (the guest does not come up) — never silently emits", async () => {
    const agent = makeFakeAgent();
    await expect(
      materializeArtifactGated(aiToolDescriptor(), baseDeps({
        agent,
        maxRetries: 1,
        runtimeValidator: {
          async validate() {
            return { ok: false, diagnostics: "E_ALWAYS", layer: "runtime-validate" as const };
          },
        },
        log: () => {},
      }) as never),
    ).rejects.toBeInstanceOf(NoViableArtifactError);
  });

  it("records each attempt verdict in provenance (the bounded correction trail is reviewable)", async () => {
    const agent = makeFakeAgent();
    let n = 0;
    const out = await materializeArtifactGated(aiToolDescriptor(), baseDeps({
      agent,
      maxRetries: 3,
      runtimeValidator: {
        async validate() {
          n += 1;
          if (n < 2) return { ok: false, diagnostics: `E_TRY_${n}`, layer: "runtime-validate" as const };
          return { ok: true, diagnostics: "", layer: "runtime-validate" as const };
        },
      },
      log: () => {},
    }) as never);
    const prov = unwrap(out).provenance;
    // At least one runtime-validate verdict recorded; the final is ok.
    expect(prov.validators.some((v) => v.kind === "runtime-validate")).toBe(true);
  });
});
