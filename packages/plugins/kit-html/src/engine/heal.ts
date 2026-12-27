/**
 * Self-healing compile loop for Tier-3 codegen — the render-side HEAL HOOK.
 *
 * Feature 029-self-healing-codegen. Mirrors docs/specs/029-self-healing-codegen/contracts/heal-loop.ts +
 * compile-error.ts and ./data-model.md. The Tier-3 pipeline (`model emits TS/TSX → Oxc transpile →
 * AST/policy validate → sandbox load → cache`, §9.3) becomes a BOUNDED RETRY LOOP: on any failure of
 * the three checked stages (transpile / validate / sandbox-load) the loop re-prompts the model with
 * the EXACT error (message + location + offending span + failing rule), regenerates, escalates
 * (temperature, then optionally model) on later attempts, and loops until the artifact
 * compiles/validates/loads or a small retry budget (N≈3) — or the per-request §25 budget — is
 * exhausted. On exhaustion it falls back to the constrained DSL / Tier-2 template (the safe,
 * valid-by-construction path — here the kit's ../engine/repair `safeTemplate`), never broken code.
 *
 * The heal loop is the SECOND line of defense, complementary to constrained decoding (§9 keystone):
 * the grammar makes output parse; the heal loop makes it compile. A healed artifact is cached and
 * promoted exactly like a first-pass one — "compiled at most once" extends to "healed at most once":
 * the loop runs ONLY on the cold, novel Tier-3 miss path (FR-013, NFR-002).
 *
 * This module ORCHESTRATES, it does not own (CON-001, NFR-007): the Transformer (Oxc, §9.3 / §30),
 * the PolicyGate (§58 / 016 — the kit's ../policy/gate), the Sandbox (§9.4 / 016), the AgentProvider
 * (§9 / 007), the per-request budget (§25 / 003), and the cache + promotion loop (§8 / 003). It
 * imports only their interface SHAPES — no vendor (Oxc, a model SDK) is referenced here (P8). Every
 * attempt passes the SAME §58 gate; a retry NEVER widens capability or bypasses the gate (FR-011,
 * NFR-003) — healing changes WHICH code is produced, never WHAT is permitted.
 *
 * The kit hosts this hook because the render-side validate stage IS the kit's validate/policy gate
 * (../engine/validate, ../policy/gate) and the safe fallback IS the kit's constrained DSL / Tier-2
 * template (../engine/repair) — the loop reacts to the kit's own reject reasons and degrades to the
 * kit's never-broken render.
 */

import type { SriManifest } from "../policy/types.js";
import type { Catalog } from "../catalog/catalog.js";
import type { UIPlan } from "../ir/ir-types.js";
import { repairOrFallback, safeTemplate } from "./repair.js";
import { renderHtml } from "../renderer/render-html.js";
import type { KitAssets } from "../renderer/kit-assets.js";

// ---------------------------------------------------------------------------
// CompileError — the LOAD-BEARING exact-error feedback (FR-002, FR-014)
// ---------------------------------------------------------------------------

/** Which stage of the Tier-3 pipeline failed (§9.3). All three feed the same loop (FR-003). */
export type FailureStage = "transpile" | "validate" | "sandbox-load";

export interface Position {
  readonly line: number; // 1-based
  readonly column: number; // 1-based
}

/** The offending source span the model is asked to repair (§9.3 "offending span"). */
export interface SourceSpan {
  readonly start: Position;
  readonly end: Position;
}

/** A §58 policy reject reason, mirrored from feature 016's GateReject.reason (FR-014). */
export type PolicyRejectReason =
  | "banned-pattern"
  | "module-not-allowed"
  | "network-not-allowed"
  | "budget-exceeded"
  | "sri-mismatch"
  | "spend-cap-exceeded";

/**
 * The exact failure fed back to the model on a retry (FR-002). A generic "it failed" is insufficient:
 * the specificity here is what makes the loop converge in N≈3 instead of blind resampling. Only
 * `validate` carries a policy rule id (FR-014).
 */
export interface CompileError {
  /** Which stage failed — syntax, a policy violation, or a load fault (FR-014). */
  readonly stage: FailureStage;
  /** The exact diagnostic message from the transpiler / validator / sandbox (FR-002, §9.3). */
  readonly message: string;
  /** The error location, when the diagnostic provides one (§9.3). */
  readonly location?: Position;
  /** The offending source span, when available — the snippet the model should repair (§9.3). */
  readonly span?: SourceSpan;
  /**
   * Only when `stage === "validate"`: the §58 policy rule / reject reason that tripped, so the model
   * repairs the actual constraint (FR-014). MUST NOT be used to weaken the profile (NFR-003).
   */
  readonly ruleId?: string;
  readonly rejectReason?: PolicyRejectReason;
  /**
   * The raw diagnostic source — the COMPLETE structured validation issues / transpiler diagnostic /
   * sandbox fault, for observability / classification (FR-012) AND, since Clarification #3, the source
   * the FULL re-prompt detail is built from. For a `validate` failure this is the whole
   * `ValidationResult` (reason + offending node + the joined prop-schema issue messages), not just the
   * one-line reason — so the model repairs the actual constraint, not a summary.
   */
  readonly raw?: unknown;
  /**
   * The BOUNDED full-structured re-prompt detail the controller attaches before feeding this error
   * back to the model on a retry (resolved, Clarification #3). Populated by
   * {@link buildRepromptFeedback}: it flattens EVERY structured field (stage, message, location, span,
   * ruleId, rejectReason, and a serialization of {@link raw}) into one detail string + a header that
   * names the size cap, capped so a pathological diagnostic can never exceed the §25 token budget.
   * ABSENT on the first attempt (no prior error) and on an error the loop has not yet recycled; the
   * model seam reads {@link RepromptFeedback.detail} when present and falls back to {@link message}.
   */
  readonly reprompt?: RepromptFeedback;
}

// ---------------------------------------------------------------------------
// RepromptFeedback — the BOUNDED, FULL-structured re-prompt detail (FR-002, Clarification #3)
// ---------------------------------------------------------------------------

/**
 * The re-prompt payload (Clarification #3): on a retry the model is fed the
 * COMPLETE structured validation / diagnostic detail — not just the gate's one-line reject reason —
 * so it repairs the ACTUAL failure. Bounded by construction: {@link detail} is capped (see
 * {@link DEFAULT_REPROMPT_DETAIL_CAP}) and {@link truncated} records whether the cap clipped it, so a
 * pathological error can never blow the §25 token budget. The {@link header} states the cap inline.
 */
export interface RepromptFeedback {
  /** A one-line header naming the failed stage + the byte cap applied (e.g. for the prompt preamble). */
  readonly header: string;
  /**
   * The full structured detail, flattened to a single bounded string: every present field of the
   * {@link CompileError} (stage / message / location / span / ruleId / rejectReason) PLUS a
   * serialization of the raw diagnostic ({@link CompileError.raw} — the complete validation issues).
   * Never longer than {@link cap} bytes (UTF-16 code units).
   */
  readonly detail: string;
  /** The byte cap applied to {@link detail} (the value noted in {@link header}). */
  readonly cap: number;
  /** True iff the full detail exceeded {@link cap} and was clipped (with an explicit `…[truncated]`). */
  readonly truncated: boolean;
}

/**
 * The DEFAULT size cap (UTF-16 code units) for the {@link RepromptFeedback.detail} string. A
 * deliberately generous bound — large enough to carry a full multi-issue validation diagnostic and
 * an offending span, small enough that even a pathological/looping error (e.g. a megabyte of nested
 * raw output) is clipped long before it threatens the §25 per-request token budget (FR-008, NFR-004).
 * Callers MAY override per call; the cap is always recorded in {@link RepromptFeedback.header}.
 */
export const DEFAULT_REPROMPT_DETAIL_CAP = 4096;

/**
 * True iff the error carries enough detail to re-prompt usefully (FR-002).
 *
 * the re-prompt is built from the COMPLETE
 * structured validation / diagnostic detail — NOT merely the gate's one-line reject reason + ruleId.
 * The MINIMUM bar to re-prompt is therefore deliberately low (a non-empty, specific `message`): a
 * span-less error still feeds the loop rather than short-circuiting, because the controller attaches
 * the full structured detail ({@link buildRepromptFeedback} → {@link CompileError.reprompt}) before
 * handing the error back to the model. The degenerate case (no location/span, internal crash) is no
 * longer a gap — it re-prompts on whatever structured detail is present, always size-bounded so a
 * pathological diagnostic can never blow the §25 token budget.
 */
export function isRepromptable(error: CompileError): boolean {
  return typeof error.message === "string" && error.message.trim().length > 0;
}

/**
 * Build a CompileError from a kit validate failure (../engine/validate `ValidationResult`). The
 * render-side hook that turns the kit's own reject reason into the model's repair feedback (FR-014).
 *
 * Pass the WHOLE `ValidationResult` (or the equivalent structured diagnostic) as `raw` so the
 * Clarification-#3 re-prompt can surface the COMPLETE detail (all prop-schema issues + the offending
 * node), not just the one-line `message`. The `detail` string stays the human summary; `raw` carries
 * the full structure {@link buildRepromptFeedback} flattens.
 */
export function buildValidateError(detail: {
  readonly message: string;
  readonly ruleId?: string;
  readonly rejectReason?: PolicyRejectReason;
  readonly location?: Position;
  readonly span?: SourceSpan;
  readonly raw?: unknown;
}): CompileError {
  return { stage: "validate", ...detail };
}

/** Stable, log-safe one-line rendering of a {@link Position}. */
function formatPosition(p: Position): string {
  return `${p.line}:${p.column}`;
}

/**
 * Serialize an arbitrary raw diagnostic to a string WITHOUT throwing (a circular structure, a BigInt,
 * a function, or a non-JSON value must never crash the heal loop). JSON first (the common case — a
 * `ValidationResult` / a structured transpiler diagnostic); on any failure, `String(raw)`.
 */
function stringifyRaw(raw: unknown): string {
  if (typeof raw === "string") return raw;
  try {
    const json = JSON.stringify(raw);
    // `JSON.stringify(undefined)` / a lone function yields `undefined` (the literal) — fall through.
    if (typeof json === "string") return json;
  } catch {
    // circular / BigInt / unserializable — fall through to a best-effort String().
  }
  try {
    return String(raw);
  } catch {
    // Defense-in-depth: reaching this catch needs a value for which BOTH JSON.stringify AND String()
    // throw. JS's String() coercion essentially never throws for a value JSON already rejected, so no
    // constructible value reaches here in a real runtime; kept as a last-resort guard so a hostile
    // diagnostic can never crash the heal loop.
    /* v8 ignore next */
    return "[unserializable diagnostic]";
  }
}

/**
 * Clip a string to at most `cap` UTF-16 code units, appending an explicit `…[truncated]` marker when
 * it overflows so the model SEES that detail was cut (never a silent, misleading truncation). The cap
 * is honored INCLUSIVE of the marker — the returned string length never exceeds `cap`.
 */
function clipToCap(text: string, cap: number): { readonly text: string; readonly truncated: boolean } {
  if (text.length <= cap) return { text, truncated: false };
  const marker = "…[truncated]";
  // Reserve room for the marker; if the cap is smaller than the marker, hard-clip the marker itself.
  const keep = Math.max(0, cap - marker.length);
  return { text: text.slice(0, keep) + marker.slice(0, cap - keep), truncated: true };
}

/**
 * Build the BOUNDED, FULL-structured re-prompt detail for a failed compile attempt (resolved, Spec Clarification #3 / FR-002).
 *
 * On a retry, re-prompts the model with the COMPLETE structured validation / diagnostic
 * detail rather than only the gate's one-line reject reason: this function flattens EVERY present
 * field of the {@link CompileError} — `stage`, `message`, `location`, `span`, `ruleId`,
 * `rejectReason`, and a serialization of the raw diagnostic (`raw`, e.g. the whole `ValidationResult`
 * with all prop-schema issues) — into a single {@link RepromptFeedback.detail} string, prefixed by a
 * {@link RepromptFeedback.header} that NAMES the size cap.
 *
 * BOUNDED by construction (FR-008, NFR-004): `detail` is clipped to `cap` UTF-16 code units (default
 * {@link DEFAULT_REPROMPT_DETAIL_CAP}); {@link RepromptFeedback.truncated} records whether it was
 * clipped, and the clip appends an explicit `…[truncated]` marker — so a pathological/looping error
 * can never exceed the §25 per-request token budget. Pure + total: serialization never throws (a
 * circular or non-JSON `raw` degrades to a best-effort string), so the heal loop is never destabilized
 * by a malformed diagnostic.
 *
 * @param error the failed attempt's structured {@link CompileError}.
 * @param cap   optional override of the detail byte cap (default {@link DEFAULT_REPROMPT_DETAIL_CAP});
 *              a non-positive or non-finite value falls back to the default (a cap must bound, not erase).
 */
export function buildRepromptFeedback(
  error: CompileError,
  cap: number = DEFAULT_REPROMPT_DETAIL_CAP,
): RepromptFeedback {
  const effectiveCap =
    Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : DEFAULT_REPROMPT_DETAIL_CAP;

  // Flatten every PRESENT structured field — order is stable for deterministic prompts (P3).
  const lines: string[] = [`stage: ${error.stage}`, `message: ${error.message}`];
  if (error.location) lines.push(`location: ${formatPosition(error.location)}`);
  if (error.span) {
    lines.push(`span: ${formatPosition(error.span.start)}–${formatPosition(error.span.end)}`);
  }
  if (error.ruleId !== undefined) lines.push(`ruleId: ${error.ruleId}`);
  if (error.rejectReason !== undefined) lines.push(`rejectReason: ${error.rejectReason}`);
  if (error.raw !== undefined) lines.push(`diagnostic: ${stringifyRaw(error.raw)}`);

  const { text: detail, truncated } = clipToCap(lines.join("\n"), effectiveCap);
  const header = `Previous attempt failed at the ${error.stage} stage. Repair the EXACT issue below (full diagnostic, capped at ${effectiveCap} chars):`;
  return { header, detail, cap: effectiveCap, truncated };
}

/**
 * Attach the BOUNDED full-structured re-prompt detail to a {@link CompileError} (Clarification #3),
 * returning a new error with its {@link CompileError.reprompt} populated. Additive + idempotent in
 * spirit: every other field is preserved untouched; only `reprompt` is (re)computed. The controller
 * calls this before feeding a prior error back to the model so the retry carries the complete detail.
 */
export function withReprompt(error: CompileError, cap?: number): CompileError {
  return { ...error, reprompt: buildRepromptFeedback(error, cap) };
}

// ---------------------------------------------------------------------------
// Consumed seam edges (owned elsewhere; shown as the interface the loop touches)
// ---------------------------------------------------------------------------

/** A model identity (owned by 002/007). A bump changes model-version (§25). */
export interface ModelRef {
  readonly id: string;
  readonly version: string;
}

/** A reference to the active §58 safety profile (owned by 016 / the kit's ../policy). */
export interface SafetyProfileRef {
  readonly name: "strict" | "balanced" | "trusted";
}

/** The §10 cache key (owned by 003). */
export interface CacheKey {
  readonly intent: string;
  readonly dataVersion: string;
  readonly modelVersion: string;
  readonly seed: string;
  readonly kitVersion: string;
}

/** The Tier-3 intent the Agent generates from (owned by 003/007). */
export interface Tier3Intent {
  readonly id: string;
}

export type TranspileResult =
  | { readonly ok: true; readonly js: string }
  | { readonly ok: false; readonly error: CompileError /* stage: 'transpile' */ };

/** Transformer seam (Oxc default, §9.3 / §30). Owned by the Transformer provider; CONSUMED. */
export interface TranspileSeam {
  transpile(source: string): Promise<TranspileResult>;
}

export type GateOutcome =
  | { readonly ok: true; readonly manifest?: SriManifest }
  | { readonly ok: false; readonly error: CompileError /* stage: 'validate', carries ruleId */ };

/** PolicyGate seam (§58 / 016 — the kit's gate). CONSUMED. The loop reacts to a reject; never disables it. */
export interface PolicyGateSeam {
  gate(js: string, profile: SafetyProfileRef): Promise<GateOutcome>;
}

export type LoadOutcome =
  | { readonly ok: true; readonly artifact: HealedArtifact }
  | { readonly ok: false; readonly error: CompileError /* stage: 'sandbox-load' */ };

/** Sandbox seam (Worker/WASM, §9.4 / 016). CONSUMED. A load failure feeds the loop (FR-003). */
export interface SandboxSeam {
  load(js: string): Promise<LoadOutcome>;
}

/** AgentProvider regenerate surface (§9 / 007). CONSUMED. Regeneration = the Agent re-handling the
 *  request with the exact error appended (P2, NFR-005). */
export interface RegenerateSeam {
  /**
   * Generate (or regenerate) Tier-3 code. On a retry, `feedback` carries the exact prior error so
   * the model repairs the actual failure (FR-002, FR-014). `params` carries the temperature/model.
   *
   * Since Clarification #3 the controller populates `feedback.reprompt` with the BOUNDED, FULL
   * structured diagnostic ({@link RepromptFeedback}) — every field of the error plus the serialized
   * raw validation issues, capped. A provider SHOULD render `feedback.reprompt.detail` (under its
   * `header`) into the re-prompt; `feedback.message` remains the short summary for providers that
   * only want the one-liner. The signature is unchanged (additive), so existing providers keep working.
   */
  generate(
    intent: Tier3Intent,
    params: GenerationParams,
    feedback?: CompileError,
  ): Promise<string>;
}

/** Cache + promotion seam (§8 / §10 / 003). CONSUMED — the loop writes the passing artifact. */
export interface CacheSeam {
  put(artifact: HealedArtifact): Promise<void>;
}

/** Tier-2 fallback selector (§8 distilled templates / constrained DSL). CONSUMED. */
export interface FallbackSeam {
  select(intent: Tier3Intent, reason: ExhaustReason): Promise<SafeFallback>;
}

// ---------------------------------------------------------------------------
// Escalation & budget (OWNED by this feature)
// ---------------------------------------------------------------------------

export interface GenerationParams {
  readonly temperature: number; // +δ per attempt after the first (FR-005)
  readonly model: ModelRef; // base model; MAY be the stronger model on the FINAL attempt (FR-005)
}

/** attempt index → params. Declarative; deterministic in structure (FR-015, P3). */
export interface EscalationPolicy {
  readonly baseTemperature: number;
  readonly temperatureStep: number; // δ (FR-005, LLMloop +0.1/iter)
  readonly finalAttemptModel?: ModelRef; // §9.3 "and/or model on later attempts"
  /**
   * Whether to bump to the stronger model on the final attempt. DEFAULT OFF (RESOLVED — Governance,
   * 029 spec Clarification #1/#5): off ⇒ the retry stays on the same model, escalating temperature
   * only, so the §25 `(intent, data-version, model-version, seed)` reproducibility / golden-snapshot
   * key is preserved by construction. When it IS opted in and the FINAL attempt uses the stronger
   * model, the heal-loop controller records the ESCALATED model-version in the resulting artifact's
   * `cacheKey.modelVersion` (FR-005a / FR-009a) — so the snapshot stays pinned (to the escalated
   * model) and a later base-model request does not falsely hit it; reproducibility is never silently
   * broken. The *keying* clause is decided; only whether to ENABLE the bump by default is an
   * decision (it stays OFF), which is why this is a per-policy opt-in flag.
   */
  readonly modelBumpEnabled: boolean;
}

/** Dual bound: N attempts AND the §25 per-request budget — whichever binds first (FR-004/FR-008). */
export interface RequestBudgetHandle {
  /** True if the next attempt would exceed the remaining latency/cost budget (FR-008). */
  wouldExceed(next: GenerationParams): boolean;
  remainingMs(): number;
  remainingCost(): number;
}

export interface RetryBudget {
  readonly maxAttempts: number; // N ≈ 3 (§9.3 / §65.1)
  readonly requestBudget: RequestBudgetHandle; // §25 (FR-008)
}

export type ExhaustReason = "attempts-exhausted" | "budget-exhausted";

// ---------------------------------------------------------------------------
// The controller (OWNED by this feature)
// ---------------------------------------------------------------------------

export interface HealContext {
  readonly budget: RetryBudget;
  readonly policy: EscalationPolicy;
  /** The §58 profile — IMMUTABLE across attempts (NFR-003, FR-011). A retry never mutates it. */
  readonly profile: SafetyProfileRef;
  readonly seed: string; // reproducibility (§25, P3)
  readonly routeId: string; // for budget caps + observability (§76.5, FR-012)
  readonly baseModel: ModelRef;
}

export interface HealedArtifact {
  readonly compiledJs: string; // post-gate, sandbox-loaded (§9.3)
  readonly healed: boolean; // provenance only — NOT a cache-key field by default
  readonly attempts: number; // observability (FR-012)
  /**
   * The §10 cache key (owned by 003). `healed`/`attempts` are provenance, NOT key fields: a
   * temperature-only heal keys IDENTICALLY to a first-pass artifact at the same
   * `(intent, data-version, model-version, seed, kit-version)` so a subsequent identical request hits
   * it (FR-009a). The ONE exception is the opt-in stronger-model final attempt (FR-005a): when the
   * passing artifact was produced by the ESCALATED model, the controller records the escalated
   * model-version here as `cacheKey.modelVersion`, so the snapshot stays pinned to the escalated
   * model and a base-model request does not falsely hit it (RESOLVED — Governance, Clarification #1/#5).
   */
  readonly cacheKey?: CacheKey; // owned by 003 (§10)
}

export interface SafeFallback {
  readonly kind: "tier-2-template" | "constrained-dsl";
  readonly templateId?: string;
  readonly reason: ExhaustReason;
  /**
   * The RENDERED safe inert HTML the kit's Tier-2 path produced (gap #3). The "falls back to a safe
   * template, never broken code" promise is only kept when the fallback actually RENDERS the kit's
   * own {@link safeTemplate} — a `{kind,reason}` descriptor alone is not a render. The real kit
   * fallback seam ({@link createKitFallbackSeam}) populates this with the inert markup
   * `renderHtml(safeTemplate(catalog))` yields; in-test fakes that only describe the fallback may
   * legitimately omit it. Always inert (no `<script>`, never an `<iframe>`) and escaped — the same
   * never-broken render the Layer-1 repair/fallback path delivers.
   */
  readonly html?: string;
  /**
   * The valid-by-construction safe plan the {@link html} was rendered from (the kit's
   * {@link safeTemplate} for `catalog`, or {@link repairOrFallback} of the failing intent's last
   * known plan). Provenance + lets a caller re-project the safe page to another audience.
   */
  readonly plan?: UIPlan;
  /** Stable ids of any island hook points in the safe render (empty for the inert safe template). */
  readonly hydrate?: readonly string[];
}

export type HealOutcome =
  | { readonly kind: "first-pass"; readonly artifact: HealedArtifact; readonly attempts: 1 }
  | { readonly kind: "healed"; readonly artifact: HealedArtifact; readonly attempts: number }
  | { readonly kind: "fallback"; readonly fallback: SafeFallback; readonly attempts: number };

export interface HealEvent {
  readonly kind: "attempt" | "fallback" | "healed" | "first-pass";
  readonly attemptIndex?: number;
  readonly stage?: FailureStage;
  readonly errorClass?: string;
  readonly escalation?: { readonly temperature: number; readonly modelBumped: boolean };
  readonly outcome?: HealOutcome["kind"];
  readonly routeId: string;
  readonly at: string; // ISO
}

export interface HealController {
  /**
   * Run the bounded heal loop for ONE Tier-3 request. Cold miss path only (FR-013, NFR-002).
   *
   * INVARIANTS:
   *  - Stops on the first attempt that passes transpile + gate + sandbox-load (FR-006).
   *  - Bounded by maxAttempts AND the §25 budget, whichever binds first (FR-004, FR-008).
   *  - On exhaustion, returns a `fallback` (constrained DSL / Tier-2 template) — never broken code,
   *    never an unbounded loop (FR-007). MUST NOT throw on a generation failure: by DEFAULT a hard
   *    throw from any consumed seam is caught and treated as that attempt's failure (heal next attempt
   *    / fall back on exhaustion). A caller may explicitly OPT OUT
   *    ({@link HealControllerDeps.propagateThrows} / `wrapThrownAsFallback:false`) to let throws bubble.
   *  - Every attempt passes the SAME `profile`; a retry never widens capability or bypasses the
   *    gate (FR-011, NFR-003).
   *  - A `healed`/`first-pass` artifact is handed to the cache + promotion loop (FR-009).
   *  - Emits a HealEvent per attempt and per fallback (FR-012).
   */
  heal(intent: Tier3Intent, ctx: HealContext): Promise<HealOutcome>;
}

/** Wire the controller to its consumed seams (DI; no vendor referenced — P8, NFR-007). */
export interface HealControllerDeps {
  readonly regenerate: RegenerateSeam; // 007
  readonly transpile: TranspileSeam; // §9.3 / Transformer provider
  readonly policyGate: PolicyGateSeam; // 016 / §58
  readonly sandbox: SandboxSeam; // 016 / §9.4
  readonly cache: CacheSeam; // 003 / §8
  readonly fallback: FallbackSeam; // 003 / §8 (Tier-2 / DSL)
  readonly emit?: (event: HealEvent) => void; // 017 / §76.2
  /** Clock injection for deterministic events in tests. */
  readonly now?: () => Date;
  /**
   * FR-007 GRACEFUL NEVER-THROW — now the DEFAULT. A HARD THROW from a consumed seam (regenerate /
   * transpile / policy-gate / sandbox) on an attempt is caught and treated as that attempt's failure:
   * the loop re-prompts on the next attempt and, on exhaustion, returns the safe Tier-2 fallback
   * instead of propagating the throw. This is what FR-007 requires ("MUST NOT throw on a generation
   * failure"), so it is on out of the box.
   *
   * This flag is the explicit OVERRIDE knob, retained for back-compat and clarity:
   *   - unset (default) → graceful never-throw (FR-007).
   *   - `true`          → graceful never-throw (explicit; same as default).
   *   - `false`         → OPT OUT: a seam throw propagates unchanged (the legacy behavior, for a
   *                       caller that truly wants throws to bubble — equivalent to `propagateThrows`).
   *
   * Prefer {@link propagateThrows} to express the opt-out intent directly; both are honored and a
   * conflicting pair resolves to "propagate" (the more conservative, surprising-throw-visible choice).
   */
  readonly wrapThrownAsFallback?: boolean;
  /**
   * FR-007 OPT-OUT (default OFF): set `true` to RESTORE the legacy behavior where a hard throw from a
   * seam propagates out of {@link HealController.heal} instead of degrading to the safe Tier-2
   * fallback. Leave unset for the FR-007-compliant graceful default. A `true` here wins over
   * `wrapThrownAsFallback: true` (an explicit opt-out is honored over an explicit opt-in).
   */
  readonly propagateThrows?: boolean;
  /**
   * OPTIONAL override of the re-prompt detail size cap (Clarification #3). The controller attaches the
   * BOUNDED full-structured diagnostic ({@link buildRepromptFeedback}) to each fed-back error; this
   * caps that detail string at `repromptDetailCap` UTF-16 code units. Default
   * {@link DEFAULT_REPROMPT_DETAIL_CAP}; a non-positive / non-finite value falls back to the default.
   * Lower it under a tight §25 token budget; raising it lets a larger diagnostic through (still bounded).
   */
  readonly repromptDetailCap?: number;
}

/**
 * Compute the generation params for a given attempt index (1-based). Deterministic in structure for
 * a fixed budget + policy (FR-015): temperature rises +δ per attempt; the final attempt MAY bump the
 * model only when explicitly enabled (off by default to preserve the §25 reproducibility key).
 */
export function paramsForAttempt(
  attemptIndex: number,
  ctx: HealContext,
): GenerationParams {
  const isFinal = attemptIndex >= ctx.budget.maxAttempts;
  const temperature =
    ctx.policy.baseTemperature + ctx.policy.temperatureStep * Math.max(0, attemptIndex - 1);
  const model =
    isFinal && ctx.policy.modelBumpEnabled && ctx.policy.finalAttemptModel
      ? ctx.policy.finalAttemptModel
      : ctx.baseModel;
  return { temperature, model };
}

/**
 * The canonical `(intent, data-version, model-version, seed)` cache-key STRING for a model identity
 * (FR-009a / §25). A {@link ModelRef} `{ id, version }` renders to `"${id}@${version}"` — the same
 * `id@version` form the runtime cache key uses (e.g. the `"base@1"` golden-snapshot fixture). Keeping
 * this derivation in ONE place means the escalated-model heal keys under exactly the string a
 * subsequent request for that escalated model would re-derive, so the artifact is hit ONLY by a
 * matching request, never falsely by a base-model one.
 */
export function modelVersionString(model: ModelRef): string {
  return `${model.id}@${model.version}`;
}

/**
 * Record the producing model-version in a passing artifact's cache key, per FR-005a / FR-009a.
 *
 * INVARIANT (RESOLVED — Governance, Clarification #1/#5): a temperature-only heal MUST key
 * IDENTICALLY to a first-pass artifact — so when the passing attempt ran on the BASE model (the
 * default, model-bump off, or any non-final attempt), the artifact is returned UNCHANGED (byte-for-
 * byte: no `cacheKey` is fabricated, none is rewritten). The ONLY mutation is the opt-in
 * stronger-model final attempt: when `params.model` differs from `ctx.baseModel` AND the artifact
 * already carries a `cacheKey`, its `modelVersion` is set to the escalated model-version so the
 * snapshot stays pinned to the escalated model and a base-model request does not falsely hit it.
 *
 * Additive + total: an artifact with no `cacheKey` (a fake/early artifact, or one whose key the cache
 * seam assigns later) is returned untouched — keying is the cache owner's concern; this only corrects
 * the model-version WHEN the producing attempt escalated AND a key is present to correct.
 */
function recordProducingModel(
  artifact: HealedArtifact,
  params: GenerationParams,
  ctx: HealContext,
): HealedArtifact {
  // Base model (incl. the temperature-only / model-bump-off default) → byte-identical: never touch
  // the key, so a temperature-only heal stays indistinguishable from a first-pass artifact (FR-009a).
  if (params.model === ctx.baseModel || params.model.id === ctx.baseModel.id) {
    return artifact;
  }
  // Escalated model but no key present → nothing to pin (the cache owner keys it later). Untouched.
  if (!artifact.cacheKey) return artifact;
  // Opt-in stronger-model final attempt produced this artifact → pin the ESCALATED model-version
  // (FR-005a / FR-009a), leaving every other key field (intent/dataVersion/seed/kitVersion) intact.
  return {
    ...artifact,
    cacheKey: { ...artifact.cacheKey, modelVersion: modelVersionString(params.model) },
  };
}

/**
 * Construct the bounded heal-loop controller. Orchestrates the consumed seams; owns the bound,
 * escalation, stop/fallback conditions, and the exact-error feedback. The render-side hook the
 * runtime invokes on a cold Tier-3 miss.
 */
export function createHealController(deps: HealControllerDeps): HealController {
  const now = deps.now ?? (() => new Date());

  // FR-007 default resolution: graceful never-throw is ON unless the caller explicitly opts out.
  //   - `propagateThrows: true`            → opt out (throws propagate).
  //   - `wrapThrownAsFallback: false`      → opt out (explicit; legacy semantics).
  //   - anything else (incl. both unset)   → graceful never-throw (the FR-007 default).
  // An explicit opt-out wins over an explicit opt-in, and over the default.
  const optedOut = deps.propagateThrows === true || deps.wrapThrownAsFallback === false;
  const graceful = !optedOut;

  // Clarification #3: the cap applied to the BOUNDED full-structured re-prompt detail attached to each
  // fed-back error (default DEFAULT_REPROMPT_DETAIL_CAP; a bad value falls back inside withReprompt).
  const repromptDetailCap = deps.repromptDetailCap;

  function event(e: Omit<HealEvent, "routeId" | "at"> & { routeId: string }): void {
    deps.emit?.({ ...e, at: now().toISOString() });
  }

  /** Per-attempt outcome: a loaded artifact, a returned stage failure, or `null` (a wrapped throw). */
  type AttemptResult =
    | { readonly ok: true; readonly artifact: HealedArtifact }
    | { readonly ok: false; readonly error: CompileError };

  return {
    async heal(intent: Tier3Intent, ctx: HealContext): Promise<HealOutcome> {
      let lastError: CompileError | undefined;
      let exhaustReason: ExhaustReason = "attempts-exhausted";

      /**
       * Run ONE attempt's pipeline (regenerate → transpile → gate → sandbox-load). Returns the loaded
       * artifact, a returned stage failure, or `null` when a seam THREW and graceful never-throw is in
       * effect (the throw is converted into `lastError` so the loop re-prompts). When the caller has
       * explicitly OPTED OUT (`propagateThrows`/`wrapThrownAsFallback:false`), a throw propagates
       * unchanged (the legacy behavior).
       */
      const runAttempt = async (
        attempt: number,
        feedback: CompileError | undefined,
      ): Promise<AttemptResult | null> => {
        const params = paramsForAttempt(attempt, ctx);
        const run = async (): Promise<AttemptResult> => {
          // The Agent re-handles the request with the EXACT prior error appended (P2, NFR-005, FR-002).
          const source = await deps.regenerate.generate(intent, params, attempt === 1 ? undefined : feedback);

          // Stage 1 — Oxc transpile (§9.3 / Transformer). A failure feeds the loop (FR-003).
          const transpiled = await deps.transpile.transpile(source);
          if (!transpiled.ok) return { ok: false, error: transpiled.error };

          // Stage 2 — the SAME §58 policy gate as the first attempt (FR-011, NFR-003). A retry never
          // widens capability or bypasses the gate; a reject is a failure stage, not a gate disable.
          const gated = await deps.policyGate.gate(transpiled.js, ctx.profile);
          if (!gated.ok) return { ok: false, error: gated.error };

          // Stage 3 — sandbox load (Worker/WASM, §9.4). A load failure feeds the loop (FR-003).
          const loaded = await deps.sandbox.load(transpiled.js);
          if (!loaded.ok) return { ok: false, error: loaded.error };

          return { ok: true, artifact: loaded.artifact };
        };

        if (!graceful) {
          // Explicit opt-out: throws propagate exactly as the legacy behavior did.
          return run();
        }
        try {
          return await run();
        } catch (err) {
          // FR-007 (default): convert the hard throw into this attempt's failure so the loop
          // heals on a later attempt or degrades to the safe Tier-2 fallback — never propagates.
          // Attach the BOUNDED full-structured re-prompt detail so the retry carries it (Clarif. #3).
          lastError = withReprompt(
            {
              stage: "sandbox-load",
              message: err instanceof Error ? err.message : String(err),
              raw: err,
            },
            repromptDetailCap,
          );
          return null;
        }
      };

      for (let attempt = 1; attempt <= ctx.budget.maxAttempts; attempt++) {
        const params = paramsForAttempt(attempt, ctx);

        // §25 budget bound: if the NEXT attempt would exceed the remaining budget, stop early and
        // fall back — the loop runs INSIDE the budget and never extends it (FR-008, NFR-004).
        if (ctx.budget.requestBudget.wouldExceed(params)) {
          exhaustReason = "budget-exhausted";
          break;
        }

        event({
          kind: "attempt",
          attemptIndex: attempt,
          escalation: { temperature: params.temperature, modelBumped: params.model !== ctx.baseModel },
          routeId: ctx.routeId,
        });

        // By DEFAULT (graceful never-throw, FR-007), a hard throw from any seam is converted to this
        // attempt's failure (re-prompt next time / fall back on exhaustion) — `runAttempt` returns
        // null to signal "throw was handled". Only when the caller explicitly OPTS OUT do throws
        // propagate exactly as the legacy behavior did.
        const result = await runAttempt(attempt, lastError);
        if (result === null) {
          // A seam threw and was wrapped into a synthetic failure (FR-007). `lastError` is set; retry.
          continue;
        }
        if (!result.ok) {
          // Clarification #3: enrich the fed-back error with the BOUNDED full-structured diagnostic so
          // the NEXT attempt re-prompts on the complete validation/diagnostic detail, not just the
          // one-line reason — bounded so a pathological error can never blow the §25 token budget.
          lastError = withReprompt(result.error, repromptDetailCap);
          event({ kind: "attempt", attemptIndex: attempt, stage: result.error.stage, errorClass: classify(result.error), routeId: ctx.routeId });
          continue;
        }

        // PASS — stop immediately (FR-006). Cache + promote (healed at most once, FR-009).
        // Record the PRODUCING model-version in the cache key: a temperature-only / base-model pass
        // keys identically to a first-pass artifact (byte-for-byte, key untouched); the opt-in
        // stronger-model final attempt pins the ESCALATED model-version so the snapshot stays pinned
        // and a base-model request does not falsely hit it (FR-005a / FR-009a, Clarification #1/#5).
        const artifact: HealedArtifact = recordProducingModel(
          { ...result.artifact, healed: attempt > 1, attempts: attempt },
          params,
          ctx,
        );
        await deps.cache.put(artifact);
        if (attempt === 1) {
          event({ kind: "first-pass", attemptIndex: 1, outcome: "first-pass", routeId: ctx.routeId });
          return { kind: "first-pass", artifact, attempts: 1 };
        }
        event({ kind: "healed", attemptIndex: attempt, outcome: "healed", routeId: ctx.routeId });
        return { kind: "healed", artifact, attempts: attempt };
      }

      // Exhausted (attempts or budget) — fall back to the valid-by-construction safe path (FR-007).
      const fallback = await deps.fallback.select(intent, exhaustReason);
      event({ kind: "fallback", stage: lastError?.stage, outcome: "fallback", routeId: ctx.routeId });
      return { kind: "fallback", fallback, attempts: ctx.budget.maxAttempts };
    },
  };
}

/** A coarse error class for observability (FR-012). */
function classify(error: CompileError): string {
  if (error.stage === "validate") return error.rejectReason ?? error.ruleId ?? "validate";
  return error.stage;
}

// ---------------------------------------------------------------------------
// The REAL kit fallback seam — renders the kit's own safe template (gap #3)
// ---------------------------------------------------------------------------

/** Wiring options for {@link createKitFallbackSeam}. */
export interface KitFallbackSeamOptions {
  /**
   * Optional resolver for the failing intent's last-known (possibly invalid) plan. When provided and
   * it yields a plan, the seam renders {@link repairOrFallback} of THAT plan (degrade-don't-blank:
   * known-good subtrees survive, only the unrepairable parts collapse to the safe template). When it
   * yields `undefined` (or is omitted) the seam renders the pure {@link safeTemplate} for the catalog.
   * Pure/synchronous — no I/O, no model, no network (creds-free).
   */
  readonly resolvePlan?: (intent: Tier3Intent) => UIPlan | undefined;
  /** Kit assets (theme/styles/snippets/effects) inlined into the safe render (gap #5). */
  readonly assets?: KitAssets;
  /** The fallback `kind` to report (default `"tier-2-template"`). */
  readonly kind?: SafeFallback["kind"];
}

/**
 * Build the REAL kit {@link FallbackSeam}: on heal exhaustion it RENDERS the kit's own safe template
 * to inert HTML and returns it as `SafeFallback.html` — closing gap #3. Before this, `select`
 * returned only a `{kind,reason}` DESCRIPTOR, so the kit's "falls back to a safe template, never
 * broken code" promise was unkept in-package: nothing rendered {@link safeTemplate}.
 *
 * The render path is the kit's Layer-1 never-broken contract:
 *   - with a resolvable last-known plan → `renderHtml(repairOrFallback(plan, catalog), assets)`
 *     (prune off-catalog subtrees, degrade prop-invalid nodes to partial, fall back to the safe
 *     template only if the root is itself unrepairable);
 *   - otherwise → `renderHtml(safeTemplate(catalog), assets)` (a valid-by-construction safe page).
 *
 * The output is always INERT (no executable `<script>`, never an `<iframe>`) and escaped — the same
 * guarantees the inert renderer enforces — so heal exhaustion yields REAL safe markup, not a stub.
 * Deterministic for a fixed catalog + assets (NFR-001). No model/network/fs: creds-free.
 */
export function createKitFallbackSeam(
  catalog: Catalog,
  options?: KitFallbackSeamOptions,
): FallbackSeam {
  const kind = options?.kind ?? "tier-2-template";
  return {
    async select(intent: Tier3Intent, reason: ExhaustReason): Promise<SafeFallback> {
      const lastKnown = options?.resolvePlan?.(intent);
      // Repair the last-known plan (degrade, don't blank) if we have one; else the pure safe template.
      const safePlan: UIPlan = lastKnown
        ? repairOrFallback(lastKnown, catalog)
        : safeTemplate(catalog);
      const { html, hydrate } = renderHtml(safePlan, options?.assets);
      return {
        kind,
        reason,
        templateId: safePlan.root.component,
        html,
        plan: safePlan,
        hydrate,
      };
    },
  };
}
