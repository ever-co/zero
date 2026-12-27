/**
 * The render-time bounded tool loop — the AI SDK 6 `ToolLoopAgent` shape.
 * @ever-zero/core · packages/core/src/agentic/loop.ts
 *
 * Feature 027-agentic-primitives (§16b.3, §17, §9.1). `call → execute-tools → feed-results →
 * repeat`, terminated by a {@link StopCondition} (default `stepCountIs(20)`). `prepareStep` does
 * per-step context engineering BEFORE each step — under the §58 gate. The loop ALWAYS ends in a
 * structured {@link Output} (constrained decoding preserved, FR-015).
 *
 * Interface-only. The loop that RUNS lives in the runner adapter (007-provider-ai-sdk
 * `tool-loop.ts`); core declares the shape it satisfies, with NO AI SDK runtime edge (CON-001).
 *
 * The budget is the SAME trajectory budget (tool-call count / turns / errors) that bounds the `0`
 * console agent (§9.1), surfaced as `stopWhen: stepCountIs(N)` so the render loop can never thrash
 * unbounded (FR-010, FR-013, NFR-005).
 *
 * GOVERNANCE DEFAULTS (re-audit #9, locked — documented + configurable, additive):
 *
 *  (a) CACHE-KEYING of a tool-using (non-pure) render — LOCKED to `tool-io-digest`: the render
 *      cacheKey folds in an ORDERED digest of the resolved tool-call I/O (each `{ name, input,
 *      output }` in call order). Two renders with byte-identical tool I/O reuse the same cache
 *      entry; any divergence in what a tool was asked or what it returned mints a fresh key. This
 *      is the {@link defaultRenderCacheKeyMode} and is computed by {@link toolIoDigest} /
 *      {@link renderCacheKey}. Configurable via {@link RenderCacheKeyMode} (`'uncacheable'` opts a
 *      route out of reuse; `'data-version-only'` keeps the legacy pre-tool behavior).
 *
 *  (b) BUDGET-EXHAUSTION render behavior — LOCKED to `degrade-to-affordable`: when the trajectory
 *      budget is exhausted BEFORE a complete {@link Output}, the loop DEGRADES to the highest tier
 *      it can still afford rather than hard-failing mid-render (§16b.3 guarantees boundedness; this
 *      pins the fallback). {@link resolveExhaustionBehavior} returns the default; the tier ladder is
 *      {@link AFFORDABLE_TIER_LADDER} and the chooser is {@link highestAffordableTier}. Configurable
 *      via {@link BudgetExhaustionBehavior} for a route that would rather hard-fail or freeze the
 *      last partial-but-valid plan.
 */

import type { Output } from "../agent/output.js";
import type { Prompt } from "../agent/agent-provider.js";
import type { ModelRef } from "../agent/model-field.js";
import type { SkillRef } from "./skills.js";
import type { MemoryStore } from "./memory.js";
import type { ToolSet } from "./tools.js";

/**
 * Loop terminator (§16b.3). The render layer MUST set one so the loop can never thrash unbounded
 * (FR-013, §9.1). The default is `stepCountIs(20)` ({@link defaultStopCondition}).
 *   - `stepCount`     — `stepCountIs(N)`: the trajectory budget (tool-call count / turns / errors);
 *   - `hasToolCall`   — `hasToolCall(name)`: stop when a named tool is called;
 *   - `isLoopFinished`— `isLoopFinished()`: stop when the model signals completion.
 */
export type StopCondition =
  | { readonly kind: "stepCount"; readonly n: number }
  | { readonly kind: "hasToolCall"; readonly name: string }
  | { readonly kind: "isLoopFinished" };

/**
 * Is `n` a usable step-count budget — a positive, finite integer (§9.1)? A budget that is zero,
 * negative, fractional, or non-finite cannot bound a loop meaningfully. {@link stepCountIs} stays
 * permissive (it does not throw, preserving its existing behavior); a caller that wants to reject a
 * bad budget up front uses this guard.
 */
export function isValidStepCount(n: number): boolean {
  return Number.isInteger(n) && n > 0;
}

/** `stepCountIs(N)` — cap the trajectory budget at N steps (§9.1, FR-013). */
export function stepCountIs(n: number): StopCondition {
  return { kind: "stepCount", n };
}

/** `hasToolCall(name)` — stop the loop when the named tool is called (§16b.3). */
export function hasToolCall(name: string): StopCondition {
  return { kind: "hasToolCall", name };
}

/** `isLoopFinished()` — stop when the model signals completion (§16b.3). */
export function isLoopFinished(): StopCondition {
  return { kind: "isLoopFinished" };
}

/** The default loop budget — `stepCountIs(20)` (§16b.3). */
export const DEFAULT_STEP_COUNT = 20;

/** The default {@link StopCondition} — `stepCountIs(20)` (§16b.3). */
export const defaultStopCondition: StopCondition = stepCountIs(DEFAULT_STEP_COUNT);

/**
 * Structural guard that a value is a well-formed {@link StopCondition} — one of the three
 * discriminated terminators with the right payload. Lets a runner validate a `stopWhen` arriving
 * from untyped config before driving the loop with it.
 */
export function isStopCondition(value: unknown): value is StopCondition {
  if (typeof value !== "object" || value === null) return false;
  const c = value as { kind?: unknown; n?: unknown; name?: unknown };
  switch (c.kind) {
    case "stepCount":
      return typeof c.n === "number";
    case "hasToolCall":
      return typeof c.name === "string";
    case "isLoopFinished":
      return true;
    default:
      return false;
  }
}

/**
 * Resolve an OPTIONAL `stopWhen` to a concrete {@link StopCondition}, falling back to the default
 * `stepCountIs(20)` ({@link defaultStopCondition}) when none was supplied. Encapsulates the
 * "default budget" rule so a runner does not re-derive `opts.stopWhen ?? defaultStopCondition`.
 */
export function resolveStopCondition(
  stopWhen?: StopCondition,
): StopCondition {
  return stopWhen ?? defaultStopCondition;
}

// ---- (a) cache-keying of a tool-using render (LOCKED default) ---------------

/**
 * One resolved tool-call I/O record — what a tool was asked (`input`) and what it returned
 * (`output`), in the order the loop invoked it. The render cacheKey is keyed on an ORDERED digest of
 * these so two renders that drove the SAME tools with the SAME inputs and got the SAME outputs reuse
 * the same cache entry, while any divergence mints a fresh key.
 */
export interface ResolvedToolCall {
  /** The tool name (the {@link ToolSet} key). */
  readonly name: string;
  /** The validated input the tool was called with. */
  readonly input: unknown;
  /** The DATA the tool returned (never re-interpreted as a prompt — FR-014, Principle 5). */
  readonly output: unknown;
}

/**
 * How a render's cacheKey treats tool-using (non-pure) renders (re-audit #9 governance decision):
 *   - `'tool-io-digest'`     — DEFAULT. Fold an ordered digest of the resolved tool-call I/O into the
 *                              cacheKey; identical tool I/O reuses, any divergence re-keys.
 *   - `'data-version-only'`  — the legacy pre-tool behavior: key on `dataVersion` alone, ignoring
 *                              tool I/O (only safe for a render whose tools are pure of `dataVersion`).
 *   - `'uncacheable'`        — opt a route out of reuse entirely (every render mints a unique key).
 */
export type RenderCacheKeyMode = "tool-io-digest" | "data-version-only" | "uncacheable";

/**
 * The LOCKED default {@link RenderCacheKeyMode}: `'tool-io-digest'`. Rationale: a tool-using render
 * is only safely reusable when the tool I/O that shaped it is identical, so the resolved tool I/O
 * MUST participate in the key (003/012 owned the open question; re-audit #9 pins this answer). Stays
 * configurable per route via {@link renderCacheKey}'s `mode` argument.
 */
export const defaultRenderCacheKeyMode: RenderCacheKeyMode = "tool-io-digest";

/**
 * A small, dependency-free FNV-1a-style 32-bit string hash rendered as 8 lowercase hex chars. Used
 * to fold the (already-deterministic) ordered tool-I/O serialization into a fixed-width digest
 * without importing `node:crypto` (so this contract module stays runtime-neutral). Deterministic:
 * same string → same digest (Principle 3).
 */
function hash32(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    // 32-bit FNV prime multiply via shifts to stay within safe-integer range.
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * Stable JSON for a value: object keys are emitted in sorted order so `{a,b}` and `{b,a}` serialize
 * identically (two renders whose tool returned the same data in a different key order must share a
 * key). Recurses through arrays + plain objects; everything else falls back to `JSON.stringify`.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

/**
 * Compute the ORDERED digest of a render's resolved tool-call I/O — the load-bearing input to the
 * `'tool-io-digest'` {@link RenderCacheKeyMode}. The digest is order-SENSITIVE (call order changes
 * the digest) and value-canonical (object-key order does NOT), so identical tool I/O yields an
 * identical digest and any divergence in name/input/output yields a different one. Deterministic and
 * I/O-free.
 */
export function toolIoDigest(calls: readonly ResolvedToolCall[]): string {
  const serialized = calls
    .map((c) => `${c.name} ${stableStringify(c.input)} ${stableStringify(c.output)}`)
    .join("");
  return hash32(serialized);
}

/**
 * Build the render cacheKey under the LOCKED governance rule. By default (`'tool-io-digest'`) the key
 * is `<dataVersion>#tio:<digest>` so identical `dataVersion` + identical tool I/O reuses, while any
 * tool-I/O divergence re-keys. `'data-version-only'` returns `dataVersion` unchanged (legacy); an
 * `'uncacheable'` route gets a `#uncacheable:<digest>` suffix that always differs from a cacheable
 * key. Additive: a caller that never had tool calls passes `[]` and gets the plain `dataVersion`.
 */
export function renderCacheKey(
  dataVersion: string,
  calls: readonly ResolvedToolCall[] = [],
  mode: RenderCacheKeyMode = defaultRenderCacheKeyMode,
): string {
  switch (mode) {
    case "data-version-only":
      return dataVersion;
    case "uncacheable":
      // Suffix with the digest so even an uncacheable route's key is stable per-identical-I/O for
      // debugging, while the `#uncacheable:` marker keeps it disjoint from a cacheable key.
      return `${dataVersion}#uncacheable:${toolIoDigest(calls)}`;
    case "tool-io-digest":
    default:
      return calls.length === 0
        ? dataVersion
        : `${dataVersion}#tio:${toolIoDigest(calls)}`;
  }
}

// ---- (b) budget-exhaustion render behavior (LOCKED default) -----------------

/**
 * What the loop does when the trajectory budget is exhausted BEFORE a complete {@link Output}
 * (re-audit #9 governance decision):
 *   - `'degrade-to-affordable'` — DEFAULT. Fall back to the highest render tier still affordable
 *                                 under the remaining budget; never hard-fail mid-render.
 *   - `'freeze-last-valid'`     — emit the last partial-but-valid plan the loop produced.
 *   - `'hard-fail'`             — surface a typed error (only for a route that prefers failing loud).
 */
export type BudgetExhaustionBehavior = "degrade-to-affordable" | "freeze-last-valid" | "hard-fail";

/**
 * The LOCKED default {@link BudgetExhaustionBehavior}: `'degrade-to-affordable'`. Rationale: §16b.3
 * guarantees the loop is BOUNDED but did not pin the fallback; re-audit #9 pins DEGRADE because a
 * bounded render must still return a structured {@link Output} (FR-015) — hard-failing mid-render
 * would break that guarantee. Configurable via {@link resolveExhaustionBehavior}.
 */
export const defaultBudgetExhaustionBehavior: BudgetExhaustionBehavior = "degrade-to-affordable";

/**
 * Resolve an OPTIONAL exhaustion behavior to the concrete one, defaulting to
 * {@link defaultBudgetExhaustionBehavior}. Encapsulates the default so a runner does not re-derive
 * `behavior ?? defaultBudgetExhaustionBehavior`.
 */
export function resolveExhaustionBehavior(
  behavior?: BudgetExhaustionBehavior,
): BudgetExhaustionBehavior {
  return behavior ?? defaultBudgetExhaustionBehavior;
}

/**
 * The render tiers, ordered RICHEST-first (the §9 tier ladder, mirrored here for the degrade
 * decision): Tier-3 model synthesis ⊋ Tier-2 template-fill ⊋ Tier-1 deterministic projection. When
 * the budget cannot afford a tier, the loop steps DOWN this ladder to the highest one it can still
 * afford (never below `tier-1`, which is always affordable — it does no model work).
 */
export const AFFORDABLE_TIER_LADDER = ["tier-3", "tier-2", "tier-1"] as const;

/** One render tier on the {@link AFFORDABLE_TIER_LADDER}. */
export type RenderTier = (typeof AFFORDABLE_TIER_LADDER)[number];

/**
 * Choose the highest render tier affordable under `remainingBudget` (the steps left when the budget
 * was hit), given each tier's minimum step cost. Implements the `'degrade-to-affordable'` rule: walk
 * the ladder richest-first and return the first tier whose cost fits; `tier-1` is the floor (cost 0)
 * so a degrade ALWAYS resolves to a runnable tier — it never returns `undefined`, never hard-fails.
 *
 * @param remainingBudget steps still affordable (>= 0). `Infinity` affords every tier; a negative or
 *   `NaN` budget floors to the cost-0 tier (`tier-1`).
 * @param tierCosts minimum step cost per tier; an absent entry defaults to 0 (always affordable)
 */
export function highestAffordableTier(
  remainingBudget: number,
  tierCosts: Partial<Record<RenderTier, number>> = { "tier-3": 8, "tier-2": 2, "tier-1": 0 },
): RenderTier {
  // A positive Infinity affords everything (the richest tier); NaN and any negative budget floor to
  // 0 (only the cost-0 tier remains affordable). Finite budgets pass through clamped at 0.
  const budget =
    remainingBudget === Infinity
      ? Infinity
      : Number.isFinite(remainingBudget)
        ? Math.max(0, remainingBudget)
        : 0;
  for (const tier of AFFORDABLE_TIER_LADDER) {
    if ((tierCosts[tier] ?? 0) <= budget) return tier;
  }
  // tier-1 has cost 0 by default, so the loop always returns it; this explicit floor is unreachable
  // defense-in-depth kept for clarity.
  /* v8 ignore next */
  return "tier-1";
}

/** Context handed to `prepareStep` BEFORE each step (§16b.3). */
export interface StepContext {
  /** Zero-based step index. */
  readonly step: number;
  /** The previous step's output, if any (for per-step context engineering). */
  readonly lastOutput?: unknown;
}

/**
 * Per-step context engineering directive — what {@link PrepareStep} returns. Applied BEFORE the
 * step, all under the §58 gate (FR-011, §16b.3): may swap the model, restrict the active tool set
 * / tool choice, and select which skills / memory enter that step.
 */
export interface StepDirective {
  /** Swap the model for this step. */
  readonly model?: ModelRef;
  /** Restrict the active tool set to these names. */
  readonly activeTools?: readonly string[];
  /** Restrict tool choice for this step. */
  readonly toolChoice?: "auto" | "none" | { readonly tool: string };
  /** Which skills enter this step (disclosure activation per step). */
  readonly skills?: readonly SkillRef[];
  /** Whether/which memory this step may touch. */
  readonly memory?: MemoryStore;
}

/** Runs BEFORE each step, under the §58 gate (§16b.3, FR-011). */
export type PrepareStep = (ctx: StepContext) => StepDirective;

/** Options for one bounded loop run (§16b.3). */
export interface LoopOpts {
  /** The assembled tools available to the loop. */
  readonly tools: ToolSet;
  /**
   * REQUIRED at the render layer so the loop can never thrash unbounded (§9.1, FR-013). Default
   * `stepCountIs(20)` ({@link defaultStopCondition}) when the caller has no stricter budget.
   */
  readonly stopWhen: StopCondition;
  /** Optional per-step context engineering (§16b.3, FR-011). */
  readonly prepareStep?: PrepareStep;
  /**
   * How this render's cacheKey treats its tool I/O (re-audit #9). Defaults to
   * {@link defaultRenderCacheKeyMode} (`'tool-io-digest'`) when omitted — a route opts down to
   * `'data-version-only'` or out to `'uncacheable'` only deliberately. Additive: a pure render that
   * sets no tools is unaffected (its `renderCacheKey([])` is just `dataVersion`).
   */
  readonly cacheKeyMode?: RenderCacheKeyMode;
  /**
   * What to do when the {@link stopWhen} budget is exhausted before a complete {@link Output}
   * (re-audit #9). Defaults to {@link defaultBudgetExhaustionBehavior} (`'degrade-to-affordable'`)
   * when omitted — a route picks `'freeze-last-valid'` or `'hard-fail'` only deliberately.
   */
  readonly onBudgetExhausted?: BudgetExhaustionBehavior;
}

/**
 * The AI SDK 6 `ToolLoopAgent` shape: `call → execute-tools → feed-results → repeat` (§16b.3).
 * The contract is DECLARED here and EXECUTED in 007-provider-ai-sdk (its `ToolLoopAgent` / the
 * `tool-loop.ts` / `memory-tool.ts` / `skills-loader.ts` modules satisfy it) with no vendor edge
 * in core (CON-001). Each step's tool calls, skill activations, and memory accesses route through
 * the §58 gate (`PolicyGateHook.check`) BEFORE execution (FR-014).
 */
export interface ToolLoop {
  /**
   * Run the bounded loop. ALWAYS ends in a structured {@link Output} (constrained decoding
   * preserved, FR-015) — never free-form markup.
   */
  run(prompt: Prompt, opts: LoopOpts): Promise<Output>;
}
