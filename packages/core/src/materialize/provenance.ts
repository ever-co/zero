/**
 * 037 materialization seam — the `Provenance` audit record (what `0 why` reads).
 * @ever-zero/core · packages/core/src/materialize/provenance.ts
 *
 * Role: the vendor-free audit shape every materialized artifact carries — target, strategy,
 * source facts, seed, dataVersion, model? (AI path), the per-layer gate verdict, and the
 * `Untrusted`/`Trusted` status. Recorded to the cache sidecar + `.ever/state.json` + the committed
 * header; surfaced by `0 why <artifact>`. Vendored from
 * `docs/specs/037-generation-layer/contracts/generation-layer.ts` (data-model §10).
 *
 * FR/CON: FR-022 (every artifact carries provenance; `0 why` renders it), Constitution Principle 10
 *   (committed artifacts reviewable & reversible). Interface-only — no vendor, no runtime import.
 */

/** The per-layer validator outcome recorded into provenance. */
export type EvalLayer = "typecheck" | "runtime-validate" | "golden";

/** One eval-gate layer's result — the layer, the tool that ran, ok, and a truncated first failure. */
export interface ValidatorResult {
  readonly kind: EvalLayer;
  readonly tool: string; // 'tsc' | the runtime's validator id | golden suite id
  readonly ok: boolean;
  readonly detail?: string; // first failure, truncated; full log in the cache entry
}

/** Export-adapter targets only: honest per-element lossiness (data-model §10). */
export type FidelityMap = ReadonlyMap<string, "full" | "partial" | "absent">;

/** The audit record every artifact carries — the input `0 why <artifact>` renders (data-model §10). */
export interface Provenance {
  readonly target: string;
  readonly artifact: string;
  readonly dataVersion: string;
  readonly seed: number;
  readonly path: "det" | "ai"; // deterministic vs AI — the trust split
  readonly generator: string; // template id (det) OR model ref (ai)
  readonly sourceFacts: readonly string[];
  readonly validators: readonly ValidatorResult[];
  readonly learnedInChat?: string; // `0`-chat session id, if learned there
  readonly fidelity?: FidelityMap; // export adapters only
  readonly status: "Untrusted" | "Trusted"; // the gate verdict
  readonly timestamp: string; // ISO-8601
}

/**
 * Structural guard that a value is a plausible {@link Provenance} record (carries the load-bearing
 * `target`/`artifact`/`dataVersion`/`seed`/`path`/`status` audit fields). Lets `0 why` and the
 * conformance suite assert "this is an audit record" without importing any vendor.
 */
export function isProvenance(value: unknown): value is Provenance {
  if (typeof value !== "object" || value === null) return false;
  const p = value as Partial<Provenance>;
  return (
    typeof p.target === "string" &&
    typeof p.artifact === "string" &&
    typeof p.dataVersion === "string" &&
    typeof p.seed === "number" &&
    (p.path === "det" || p.path === "ai") &&
    (p.status === "Untrusted" || p.status === "Trusted") &&
    Array.isArray(p.validators)
  );
}
