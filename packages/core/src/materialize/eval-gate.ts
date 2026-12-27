/**
 * 037 materialization seam — the eval-gate verdict shapes (layered; clears NOTHING by itself).
 * @ever-zero/core · packages/core/src/materialize/eval-gate.ts
 *
 * Role: the vendor-free SHAPES of the layered eval gate — `EvalLayer`, `EvalPass`/`EvalReject`/
 * `EvalVerdict`, `EvalOpts`, and the `EvalGate` seam. The gate runs L1 typecheck (always) → L2 the
 * runtime's OWN validator (always) → L3 golden (before commit), cheapest-first, fails fast. An
 * `EvalPass` does NOT strip the `Untrusted` brand — the POLICY GATE (core/src/policy/gate.ts) is
 * the only thing that clears it; run/cache/commit needs the CONJUNCTION (eval pass AND policy
 * pass). Vendored from `docs/specs/037-generation-layer/contracts/generation-layer.ts`
 * (data-model §9).
 *
 * FR/CON: FR-009 (the layered gate, ordered, fail-fast), FR-010 (an EvalPass does NOT clear the
 *   brand), FR-026 (both det + AI paths clear the IDENTICAL two gates). The override surface can
 *   only RAISE the floor; it can NEVER disable L1/L2 (data-model §9). Interface-only — no vendor.
 */

import type { Untrusted } from "../untrusted.js";
import type { MaterializedArtifact, TargetRef } from "./artifact.js";
import type { EvalLayer, Provenance } from "./provenance.js";

export type { EvalLayer } from "./provenance.js";

/**
 * The gate cleared every layer it ran. The `artifacts` are STILL `Untrusted` — only the policy gate
 * clears the brand (FR-010). `ran` records which layers actually ran (golden may skip off-commit).
 */
export interface EvalPass {
  readonly ok: true;
  readonly artifacts: readonly MaterializedArtifact[]; // STILL Untrusted until the policy gate
  readonly ran: readonly EvalLayer[];
  readonly provenance: Provenance;
}

/** The gate rejected at the FIRST failing layer. Eval failures ALWAYS block (data-model §9). */
export interface EvalReject {
  readonly ok: false;
  readonly layer: EvalLayer; // the FIRST layer that failed
  readonly diagnostics: string; // verbatim output — the retry grounding
  readonly blocking: true; // eval failures always block
  readonly provenance: Provenance;
}

export type EvalVerdict = EvalPass | EvalReject;

/** The strictness knobs a tier/commit may RAISE — never lower L1/L2 (data-model §9). */
export interface EvalOpts {
  readonly requireGolden: boolean; // raised by commit / risk tier
  readonly maxRetries: number; // bounded AI retry budget
  readonly strictness: "baseline" | "raised"; // tiers may raise; NEVER lower L1/L2
}

/** The eval-gate seam: run L1 (typecheck) → L2 (the runtime's validator) → L3 (golden) in order. */
export interface EvalGate {
  evaluate(
    cand: Untrusted<readonly MaterializedArtifact[]>,
    target: TargetRef,
    opts: EvalOpts,
  ): Promise<EvalVerdict>;
}

/** Narrow an {@link EvalVerdict} to the cleared {@link EvalPass} (artifacts STILL Untrusted). */
export function isEvalPass(verdict: EvalVerdict): verdict is EvalPass {
  return verdict.ok === true;
}

/**
 * Narrow an {@link EvalVerdict} to an {@link EvalReject} — the exact complement of {@link isEvalPass},
 * so a call site can read `.layer`/`.diagnostics` (the retry grounding) without a manual negation.
 * A reject ALWAYS blocks (no downstream stage may be constructed over it).
 */
export function isEvalReject(verdict: EvalVerdict): verdict is EvalReject {
  return verdict.ok === false;
}
