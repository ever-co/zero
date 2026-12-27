/**
 * 037 materialize engine — the L2 runtime-validator ADAPTER (T031 — the eval gate's middle layer).
 * @ever-zero/runtime · packages/runtime/src/materialize/runtime-validator.ts
 *
 * Role: the thin, behind-an-interface adapter the eval gate's L2 layer invokes — the selected
 * runtime's OWN validator, reached through its PUBLIC surface (`MaterializationTarget.validate` / a
 * `ValidationReport`), NEVER by reimplementing or importing a runtime validity rule (invariant I8 /
 * Principle 8). The gate depends on this {@link MaterializeRuntimeValidator} interface, not on any
 * concrete target — so the L2 layer stays a stable seam while each guest plugin supplies its own
 * `validate()` from its own package (out of scope here; the fixtures provide a scripted one).
 *
 * Depends ONLY on the `@ever-zero/core` seam shapes (`BuiltArtifact`/`ValidationReport`) — NO model SDK,
 * NO guest-runtime import, NO reimplemented rule (CON-001, NFR-007, invariant I8). Part of T031.
 */

import type { BuiltArtifact, ValidationReport } from "@ever-zero/core";

/** One L2 validation outcome — the runtime's own verdict + its verbatim diagnostics (retry grounding). */
export interface RuntimeValidateResult {
  readonly ok: boolean;
  /** Verbatim validator output — fed back as grounding on a bounded AI retry (FR-011). */
  readonly diagnostics: string;
  /** Always the L2 layer for this adapter. */
  readonly layer: "runtime-validate";
}

/**
 * The L2 validator seam the eval gate consumes. A guest/export plugin supplies one that calls its
 * runtime's PUBLIC validator (a CLI / a public API) — the engine never reaches into runtime internals.
 * A target with no validator is modelled as an always-ok adapter (a target may have nothing to check).
 */
export interface MaterializeRuntimeValidator {
  validate(built: readonly BuiltArtifact[]): Promise<RuntimeValidateResult>;
}

/** The minimal public-surface shape a {@link MaterializeRuntimeValidator} adapter wraps (the target's own validator). */
export interface RuntimeValidatorSurface {
  validate(built: readonly BuiltArtifact[]): Promise<ValidationReport>;
}

/**
 * Adapt a runtime's public validator surface (anything exposing `validate(built) -> ValidationReport`)
 * into the L2 {@link MaterializeRuntimeValidator} the eval gate consumes. The adapter ONLY forwards
 * the call and normalizes the report into a layer-tagged result — it implements no validity rule of
 * its own (invariant I8). `undefined` (a target with no validator) becomes an always-ok adapter.
 */
export function adaptRuntimeValidator(
  surface: RuntimeValidatorSurface | undefined,
): MaterializeRuntimeValidator {
  if (surface === undefined) {
    // `undefined` here means a target that DECLARES no validator (it has nothing of its own to check)
    // → an always-ok adapter is correct.
    //
    // TODO(NEEDS-CLARIFICATION, spec.md Clarifications "Missing L2 validator toolchain"): a DISTINCT
    //   case is a target that DOES declare a validator whose command/toolchain is NOT INSTALLED on the
    //   host. That is NOT this branch (a missing toolchain is a target whose `validate()` would THROW,
    //   not an absent surface). The open decision: should L2 FAIL CLOSED (treat an unrunnable validator
    //   as a gate failure that blocks materialization) or DEGRADE to L1-typecheck-only with a reported
    //   "pending" status? The honest-seam rule argues fail-closed-and-report; the exact degradation
    //   contract (and where the "validator unavailable" signal is distinguished from "no validator") is
    //   deferred to the per-runtime plugin features. Until pinned, an unavailable validator surfaces as
    //   whatever its `validate()` throws/returns — neither silently-ok nor a defined pending status.
    return {
      async validate(): Promise<RuntimeValidateResult> {
        return { ok: true, diagnostics: "", layer: "runtime-validate" };
      },
    };
  }
  return {
    async validate(built: readonly BuiltArtifact[]): Promise<RuntimeValidateResult> {
      const report = await surface.validate(built);
      return { ok: report.ok, diagnostics: report.diagnostics ?? "", layer: "runtime-validate" };
    },
  };
}
