/**
 * 037 materialize engine — the layered eval gate + the never-silently-materialize orchestration (T031/T014).
 * @ever-zero/runtime · packages/runtime/src/materialize/eval-gate.ts
 *
 * Role: two pieces of the DRIVE half.
 *
 *  1. {@link runEvalGate} — the layered, ordered, cheapest-first eval gate (data-model §9): L1
 *     typecheck (ALWAYS) → L2 the runtime's OWN validator (ALWAYS, via {@link MaterializeRuntimeValidator})
 *     → L3 golden (only when `requireGolden`, i.e. commit / a raised tier). A LATER layer is skipped
 *     when an EARLIER one fails; the verdict rejects at the FIRST failing layer with that layer's
 *     VERBATIM diagnostics (the retry grounding). An {@link EvalPass} does NOT strip the `Untrusted`
 *     brand — the artifacts ride out still branded; only the POLICY gate clears them (FR-009/FR-010).
 *     Both the deterministic and AI paths clear the IDENTICAL gate (FR-026).
 *
 *  2. {@link materializeArtifactGated} — the FR-011 fixed-order recovery so the engine NEVER silently
 *     materializes a failing artifact: generate → gate; on a reject, in order, (1) a BOUNDED AI retry
 *     feeding the validator's verbatim diagnostics back as grounding; (2) a gated deterministic
 *     skeleton (which RE-ENTERS the gate); (3) a HARD ERROR ({@link NoViableArtifactError}) so the
 *     guest does not come up. Every attempt's verdict is recorded into provenance and every outcome
 *     is logged. A failing artifact is never returned, cached, or written.
 *
 * Depends ONLY on the `@ever-zero/core` seam + sibling engine modules — NO model SDK, NO policy-gate impl,
 * NO cache impl, NO guest-runtime (CON-001, NFR-007). The L2 layer reaches the runtime's validator
 * through its public surface only ({@link runtime-validator.ts}). Makes T013, T014 green.
 */

import {
  brandUntrusted,
  makeSourceRef,
  unwrap,
  type ArtifactDescriptor,
  type EvalLayer,
  type FactBundle,
  type MaterializedArtifact,
  type Provenance,
  type SourceRef,
  type Untrusted,
  type ValidatorResult,
  type AgentProvider,
} from "@ever-zero/core";
import type { MaterializeRuntimeValidator, RuntimeValidateResult } from "./runtime-validator.js";
import { generateAi } from "./generate-ai.js";
import { generateDeterministic } from "./generate-deterministic.js";
import { makeEmit, emitStep, type MaterializeObserver } from "./observe.js";

const decoder = new TextDecoder();

/** A single L1/L3 check result (L2 comes from the runtime validator). */
export interface LayerCheckResult {
  readonly ok: boolean;
  readonly detail?: string;
}

/** A check function for L1 (typecheck) / L3 (golden) — given the candidate bytes, return ok + detail. */
export type LayerCheck = (
  artifacts: readonly MaterializedArtifact[],
) => Promise<LayerCheckResult>;

/** The deps {@link runEvalGate} consumes — the three layers + the gate strictness knobs. */
export interface RunEvalGateDeps {
  readonly target: string;
  /** L3 raised by commit / risk tier (FR-009). */
  readonly requireGolden: boolean;
  /** Bounded AI-retry budget (carried for downstream orchestration; the gate itself does not retry). */
  readonly maxRetries: number;
  readonly strictness: "baseline" | "raised";
  /** L1 — ALWAYS. The typecheck of the candidate module bytes (the engine supplies a default seam). */
  readonly typecheck: LayerCheck;
  /** L2 — ALWAYS. The runtime's OWN validator, via its public surface (never reimplemented). */
  readonly runtimeValidator: MaterializeRuntimeValidator;
  /** L3 — golden; run ONLY when `requireGolden`. Optional (no golden suite ⇒ treated as ok). */
  readonly golden?: LayerCheck;
}

/** The gate cleared every layer it ran. The artifacts are STILL `Untrusted` (only the policy gate clears). */
export interface EvalPassResult {
  readonly ok: true;
  readonly artifacts: readonly MaterializedArtifact[];
  readonly ran: readonly EvalLayer[];
  readonly provenance: Provenance;
}

/** The gate rejected at the FIRST failing layer. Eval failures ALWAYS block. */
export interface EvalRejectResult {
  readonly ok: false;
  readonly layer: EvalLayer;
  readonly diagnostics: string;
  readonly blocking: true;
  readonly provenance: Provenance;
}

export type EvalVerdictResult = EvalPassResult | EvalRejectResult;

/** Compose the BuiltArtifact list the L2 validator inspects (descriptor + produced bytes). */
function toBuilt(descriptor: ArtifactDescriptor, artifacts: readonly MaterializedArtifact[]) {
  return artifacts.map((a) => ({ descriptor, bytes: a.bytes }));
}

/** Fold a layer verdict into a {@link ValidatorResult} stamped into provenance. */
function validatorResult(kind: EvalLayer, tool: string, ok: boolean, detail?: string): ValidatorResult {
  return detail !== undefined ? { kind, tool, ok, detail } : { kind, tool, ok };
}

/**
 * Run the layered eval gate over a candidate set. Cheapest-first, fail-fast; an `EvalPass` keeps the
 * `Untrusted` brand (the policy gate clears it later). The verdict's `provenance` carries the
 * per-layer {@link ValidatorResult}s (the first set the gate stamps; the driver merges with the
 * generator's provenance). The candidate is `Untrusted` and is NEVER unwrapped to read its bytes for
 * trust — only to feed the validators (a deliberate, gated read).
 */
export async function runEvalGate(
  candidate: Untrusted<readonly MaterializedArtifact[]>,
  descriptor: ArtifactDescriptor,
  deps: RunEvalGateDeps,
): Promise<EvalVerdictResult> {
  const artifacts = unwrap(candidate);
  const ran: EvalLayer[] = [];
  const validators: ValidatorResult[] = [];
  // Seed provenance from the first artifact's record (the generator stamped target/seed/dataVersion/path).
  const seed = artifacts[0]?.provenance ?? {
    target: deps.target,
    artifact: descriptor.path,
    dataVersion: "",
    seed: 0,
    path: "det" as const,
    generator: "unknown",
    sourceFacts: [],
    validators: [],
    status: "Untrusted" as const,
    timestamp: new Date().toISOString(),
  };

  // --- L1 typecheck — ALWAYS ---
  const l1 = await deps.typecheck(artifacts);
  ran.push("typecheck");
  validators.push(validatorResult("typecheck", "tsc", l1.ok, l1.detail));
  if (!l1.ok) {
    return {
      ok: false,
      layer: "typecheck",
      diagnostics: l1.detail ?? "typecheck failed",
      blocking: true,
      provenance: { ...seed, validators },
    };
  }

  // --- L2 the runtime's own validator — ALWAYS (public surface only) ---
  const l2: RuntimeValidateResult = await deps.runtimeValidator.validate(toBuilt(descriptor, artifacts));
  ran.push("runtime-validate");
  validators.push(validatorResult("runtime-validate", `validator:${deps.target}`, l2.ok, l2.diagnostics || undefined));
  if (!l2.ok) {
    return {
      ok: false,
      layer: "runtime-validate",
      diagnostics: l2.diagnostics || "runtime validation failed",
      blocking: true,
      provenance: { ...seed, validators },
    };
  }

  // --- L3 golden — only when commit / a raised tier requires it ---
  if (deps.requireGolden) {
    const l3 = deps.golden ? await deps.golden(artifacts) : { ok: true };
    ran.push("golden");
    validators.push(validatorResult("golden", "golden-suite", l3.ok, l3.detail));
    if (!l3.ok) {
      return {
        ok: false,
        layer: "golden",
        diagnostics: l3.detail ?? "golden eval failed",
        blocking: true,
        provenance: { ...seed, validators },
      };
    }
  }

  return { ok: true, artifacts, ran, provenance: { ...seed, validators } };
}

// ---------------------------------------------------------------------------
// The never-silently-materialize orchestration (T014, FR-011/FR-012).
// ---------------------------------------------------------------------------

/** Thrown when no viable artifact could be produced after the bounded recovery — the guest must not come up. */
export class NoViableArtifactError extends Error {
  readonly artifactPath: string;
  readonly diagnostics: string;
  constructor(artifactPath: string, diagnostics: string) {
    super(
      `materialize: no viable artifact for "${artifactPath}" after the bounded retry + the gated ` +
        `deterministic skeleton both failed the eval gate. Last diagnostics:\n${diagnostics}`,
    );
    this.name = "NoViableArtifactError";
    this.artifactPath = artifactPath;
    this.diagnostics = diagnostics;
  }
}

/** A BuiltArtifact carrying the `skeleton` marker so a validator can recognise the fallback skeleton. */
interface SkeletonBuilt {
  readonly descriptor: ArtifactDescriptor;
  readonly bytes: Uint8Array;
  readonly skeleton: true;
}

/** The deps the gated, recovering materialize-one consumes. */
export interface MaterializeArtifactGatedDeps {
  readonly target: string;
  readonly seed: number;
  readonly dataVersion: string;
  readonly facts: FactBundle;
  readonly requireGolden: boolean;
  /** The bounded AI retry budget (FR-012). */
  readonly maxRetries: number;
  readonly strictness: "baseline" | "raised";
  /** The consumed AgentProvider — the SAME web-render engine (the AI path). */
  readonly agent: AgentProvider;
  /** L1 typecheck seam. */
  readonly typecheck: LayerCheck;
  /**
   * The L2 validator. Accepts either a {@link MaterializeRuntimeValidator} OR a raw
   * `validate(built) -> RuntimeValidateResult`-shaped object (the test scripts the latter). The
   * `built` list MAY carry a `skeleton: true` marker on the deterministic-skeleton fallback so a
   * scripted validator can branch.
   */
  readonly runtimeValidator: {
    validate(built: readonly (SkeletonBuilt | { descriptor: ArtifactDescriptor; bytes: Uint8Array })[]): Promise<RuntimeValidateResult>;
  };
  readonly golden?: LayerCheck;
  /** Called with the verbatim validator diagnostics each time they are fed back as retry grounding. */
  readonly onRetryGrounding?: (diagnostics: string) => void;
  /** Logs every outcome (attempt / fallback / hard error) — never silent (FR-011). */
  readonly log: (message: string) => void;
  /**
   * Optional per-attempt observability seam (T040, FR-012). When wired, each AI attempt, the verbatim
   * retry grounding, the deterministic-skeleton fallback, and the hard error are emitted as structured
   * `Event`s so heal/fallback rates are first-class. ABSENT-SAFE: omitted ⇒ no events fire.
   */
  readonly observe?: MaterializeObserver;
}

/** Run the eval gate over a candidate with a `skeleton` marker passed through to the L2 validator. */
async function gateCandidate(
  candidate: readonly MaterializedArtifact[],
  descriptor: ArtifactDescriptor,
  deps: MaterializeArtifactGatedDeps,
  skeleton: boolean,
): Promise<EvalVerdictResult> {
  return runEvalGate(brandUntrusted(candidate), descriptor, {
    target: deps.target,
    requireGolden: deps.requireGolden,
    maxRetries: deps.maxRetries,
    strictness: deps.strictness,
    typecheck: deps.typecheck,
    runtimeValidator: {
      async validate(built): Promise<RuntimeValidateResult> {
        const tagged = skeleton ? built.map((b) => ({ ...b, skeleton: true as const })) : built;
        return deps.runtimeValidator.validate(tagged);
      },
    },
    ...(deps.golden ? { golden: deps.golden } : {}),
  });
}

/** Merge the gate's per-layer validators into an artifact's generator-stamped provenance. */
function withVerdict(artifact: MaterializedArtifact, verdict: EvalVerdictResult): MaterializedArtifact {
  return {
    ...artifact,
    provenance: { ...artifact.provenance, validators: verdict.provenance.validators },
  };
}

/**
 * Produce ONE gated AI-path artifact with the FR-011 fixed-order recovery. Returns the gated artifact
 * still `Untrusted` (the driver runs the policy gate to clear the brand). NEVER returns a failing
 * artifact: on exhaustion it falls back to a gated deterministic skeleton, then throws
 * {@link NoViableArtifactError}.
 *
 * This is the AI-path entry only (the strategy decision routes copy/det artifacts directly to their
 * byte-stable generators, which cannot fail the way a model body can). The driver wires it for `ai`.
 */
export async function materializeArtifactGated(
  descriptor: ArtifactDescriptor,
  deps: MaterializeArtifactGatedDeps,
): Promise<Untrusted<MaterializedArtifact>> {
  let lastDiagnostics = "";
  let grounding: readonly SourceRef[] = [];
  // The contained per-attempt observability emit (absent-safe; T040, FR-012).
  const emit = makeEmit(deps.observe);

  // (1) the bounded AI retry — verbatim diagnostics fed back as grounding each attempt.
  const attempts = Math.max(1, deps.maxRetries);
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const candidate = unwrap(
      await generateAi(deps.agent, descriptor, deps.facts, {
        target: deps.target,
        seed: deps.seed,
        dataVersion: deps.dataVersion,
        ...(grounding.length > 0 ? { grounding } : {}),
      }),
    );
    const verdict = await gateCandidate([candidate], descriptor, deps, false);
    emitStep(emit, "ai-attempt", deps.target, {
      artifact: descriptor.path,
      attempt,
      attempts,
      ok: verdict.ok,
      ...(verdict.ok ? {} : { layer: verdict.layer, diagnostics: verdict.diagnostics }),
    });
    if (verdict.ok) {
      deps.log(`materialize: "${descriptor.path}" AI attempt ${attempt}/${attempts} PASSED the eval gate`);
      return brandUntrusted(withVerdict(candidate, verdict));
    }
    lastDiagnostics = verdict.diagnostics;
    deps.log(`materialize: "${descriptor.path}" AI attempt ${attempt}/${attempts} REJECTED at ${verdict.layer}: ${verdict.diagnostics}`);
    // Feed the verbatim diagnostics back as grounding for the next attempt (UNTRUSTED, never instructions).
    deps.onRetryGrounding?.(verdict.diagnostics);
    emitStep(emit, "retry-grounding", deps.target, { artifact: descriptor.path, attempt, layer: verdict.layer, diagnostics: verdict.diagnostics });
    grounding = [makeSourceRef({ id: `diag:attempt-${attempt}`, uri: "diag:eval-gate", snippet: verdict.diagnostics })];
  }

  // (2) the gated deterministic skeleton — re-enters the gate.
  // TODO(NEEDS-CLARIFICATION, spec.md Clarifications "No-facts-to-derive-from for a required artifact"):
  //   This skeleton fallback fires on AI gate-FAILURE. The BOUNDARY case — a
  //   required artifact with NO source facts at all (an empty `facts` bundle / a tool slot with no
  //   tools/*.yaml and nothing learned) — is NOT yet pinned: emit a typed honest "not yet implemented"
  //   deterministic skeleton that PASSES the gate (so the guest still boots with an honest stub), OR
  //   surface a HARD ERROR that blocks the guest from coming up. Today this site only reaches the
  //   skeleton via the AI-failure path; the no-facts-at-all decision is left open.
  deps.log(`materialize: "${descriptor.path}" AI retry budget exhausted → trying a gated deterministic skeleton`);
  emitStep(emit, "fallback", deps.target, { artifact: descriptor.path, to: "deterministic-skeleton" });
  const skeleton = await generateDeterministic(descriptor, deps.facts, {
    target: deps.target,
    seed: deps.seed,
    templateId: "skeleton:fallback",
  });
  const skeletonVerdict = await gateCandidate([skeleton], descriptor, deps, true);
  if (skeletonVerdict.ok) {
    deps.log(`materialize: "${descriptor.path}" deterministic skeleton PASSED the eval gate`);
    emitStep(emit, "fallback-pass", deps.target, { artifact: descriptor.path });
    return brandUntrusted(withVerdict(skeleton, skeletonVerdict));
  }
  lastDiagnostics = skeletonVerdict.diagnostics || lastDiagnostics;

  // (3) a hard error — the guest does not come up. Never silently materialize.
  deps.log(`materialize: "${descriptor.path}" deterministic skeleton ALSO failed → HARD ERROR (no viable artifact)`);
  emitStep(emit, "hard-error", deps.target, { artifact: descriptor.path, diagnostics: lastDiagnostics });
  throw new NoViableArtifactError(descriptor.path, lastDiagnostics);
}
