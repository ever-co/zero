/**
 * The RuntimeError taxonomy. Every failure the fixed pipeline can raise is a typed,
 * named error so the conductor can decide degrade-vs-fail per stage (plan §Project Structure).
 *
 * Naming maps to the pipeline stages + the constitutional invariants they enforce.
 */

export type RuntimeErrorCode =
  | "ingress-failed" // 1 · could not terminate/parse the request
  | "resolve-failed" // 2 · could not classify/normalize into a RenderRequest
  | "grounding-failed" // 3 · GroundingProvider raised or returned nothing usable
  | "cache-failed" // 4 · CacheProvider raised (probe or write)
  | "generation-failed" // 5 · AgentProvider raised on a miss
  | "validation-failed" // 6 · plan failed schema/faithfulness AND no safe fallback
  | "manifest-miss" // 7 · an emitted link resolved to no manifest route
  | "projection-failed" // 7 · RenderEngine raised lowering the plan
  | "persist-failed" // 8 · cache-write/trace emit failed (non-fatal to the stream)
  | "budget-exceeded" // §76.5 · per-client/route/global cap breached
  | "warm-reached-db" // §8.1 · prebake attempted a production DB (forbidden, NFR-007)
  | "invariant-violation"; // a constitutional invariant was broken (defensive)

/** The set of every error code, for exhaustive iteration/validation (additive, derived once). */
export const RUNTIME_ERROR_CODES: readonly RuntimeErrorCode[] = [
  "ingress-failed",
  "resolve-failed",
  "grounding-failed",
  "cache-failed",
  "generation-failed",
  "validation-failed",
  "manifest-miss",
  "projection-failed",
  "persist-failed",
  "budget-exceeded",
  "warm-reached-db",
  "invariant-violation",
] as const;

/**
 * The scope a denial-of-wallet budget cap applies at (§76.5). Re-used by `BudgetExceededError`
 * and the `Budget` type so the three layers are named in exactly one place (DRY).
 */
export type BudgetScope = "client" | "route" | "global";

/** Options accepted by the {@link RuntimeError} constructor (additive: `details` is new + optional). */
export interface RuntimeErrorOptions {
  /** The pipeline stage that raised — for telemetry attribution. */
  stage?: string;
  /** The underlying thrown value, preserved for diagnosis. */
  cause?: unknown;
  /** Optional structured, log-safe context (NEVER raw model output / PII). */
  details?: Readonly<Record<string, unknown>>;
}

/** The base error for everything the runtime band raises. */
export class RuntimeError extends Error {
  readonly code: RuntimeErrorCode;
  /** The pipeline stage (if any) that raised — for telemetry attribution. */
  readonly stage?: string;
  override readonly cause?: unknown;
  /** Optional structured, log-safe context attached at the raise site (additive). */
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(code: RuntimeErrorCode, message: string, options?: RuntimeErrorOptions) {
    super(message);
    this.name = "RuntimeError";
    this.code = code;
    if (options?.stage !== undefined) this.stage = options.stage;
    if (options?.cause !== undefined) this.cause = options.cause;
    if (options?.details !== undefined) this.details = options.details;
    // Preserve the prototype chain when targeting ES2023 down-levelled output.
    Object.setPrototypeOf(this, new.target.prototype);
    // Keep the constructor frame out of the captured stack where the engine supports it (V8).
    const capture = (Error as unknown as {
      captureStackTrace?: (target: object, ctor: unknown) => void;
    }).captureStackTrace;
    if (typeof capture === "function") capture(this, new.target);
  }
}

/**
 * Raised when a plan fails the Validate gate AND no safe template fallback exists.
 * The conductor MUST NOT serve raw output (FR-009) — this surfaces instead.
 */
export class ValidationFailedError extends RuntimeError {
  readonly strippedClaims: string[];
  constructor(message: string, strippedClaims: string[] = [], cause?: unknown) {
    super("validation-failed", message, { stage: "validate", cause });
    this.name = "ValidationFailedError";
    this.strippedClaims = strippedClaims;
  }
}

/** Raised when an emitted link resolves to no route in the current manifest (§11, FR-019). */
export class ManifestMissError extends RuntimeError {
  readonly toRoute: string;
  constructor(toRoute: string) {
    super("manifest-miss", `Emitted link "${toRoute}" matches no manifest route`, {
      stage: "project",
    });
    this.name = "ManifestMissError";
    this.toRoute = toRoute;
  }
}

/** Raised when a per-client/route/global budget cap is breached (§76.5, NFR-010). */
export class BudgetExceededError extends RuntimeError {
  readonly scope: BudgetScope;
  constructor(scope: BudgetScope, message: string) {
    super("budget-exceeded", message, { stage: "generate", details: { scope } });
    this.name = "BudgetExceededError";
    this.scope = scope;
  }
}

/**
 * Raised if warm/prebake attempts to reach a production database — forbidden: the prebaker
 * MUST read ONLY the committed traffic artifact + committed data (§8.1, FR-016, NFR-007).
 */
export class WarmReachedDbError extends RuntimeError {
  constructor(detail: string) {
    super("warm-reached-db", `Prebake attempted a production DB: ${detail}`, { stage: "warm" });
    this.name = "WarmReachedDbError";
  }
}

/** True iff `value` is a {@link RuntimeError} — a typed guard for catch sites. */
export function isRuntimeError(value: unknown): value is RuntimeError {
  return value instanceof RuntimeError;
}

/**
 * Narrow an unknown thrown value to a {@link RuntimeError}, wrapping anything else.
 *
 * An existing `RuntimeError` is returned unchanged so the FIRST stage that classified the failure
 * keeps its `code`/`stage`/`details` (the conductor must not re-stage an already-typed error). Any
 * other value is wrapped under `code`/`stage`, preserving the original as `cause` for diagnosis.
 *
 * @param err the thrown value (may be any type — `throw` accepts anything in JS)
 * @param code the {@link RuntimeErrorCode} to assign when wrapping a non-RuntimeError
 * @param stage the pipeline stage attributed when wrapping
 * @param details optional structured, log-safe context (NEVER raw model output / PII)
 */
export function asRuntimeError(
  err: unknown,
  code: RuntimeErrorCode,
  stage: string,
  details?: Readonly<Record<string, unknown>>,
): RuntimeError {
  if (err instanceof RuntimeError) return err;
  const message = err instanceof Error ? err.message : String(err);
  const options: RuntimeErrorOptions = { stage, cause: err };
  if (details !== undefined) options.details = details;
  return new RuntimeError(code, message, options);
}
