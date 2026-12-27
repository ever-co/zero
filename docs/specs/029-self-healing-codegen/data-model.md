# Data Model — Self-healing compile loop for Tier-3 codegen

**Feature**: `029-self-healing-codegen` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are the heal-loop domain objects from §9.3 (the pipeline + "Self-healing on
compile failure"), §9 ("Validate, then repair, then fall back"), §58 (the policy
gate), and §25 (the per-request budget). Types are illustrative TypeScript — the
authoritative contracts live in `./contracts/`. Every field traces to a design-doc section or a
spec requirement; nothing is invented. Seam types the loop *consumes* (`Transformer`,
`PolicyGate`, `AgentProvider`, budget, cache) are owned elsewhere (002/016/007/003) and shown
here only as the interface edge the loop touches.

---

## Entity overview & relationships

```
HealController.heal(intent, ctx)
   │
   ▼  loop, bounded by RetryBudget (N≈3 AND §25 budget)            ── FR-001/FR-004/FR-008
   ├─► CodegenAttempt(k)                                            ── one pass
   │      generate(params)  ─►  Transformer.transpile  ─► PolicyGate.gate ─► Sandbox.load
   │              ▲   (Agent, 007)      (Oxc, §9.3)        (§58, 016)        (§9.4, 016)
   │              │                 │  fail            │  reject          │  load-fail
   │              │                 └────────┬─────────┴────────┬─────────┘
   │              │                          ▼                  ▼
   │       EscalationPolicy(k)  ◄──── CompileError (stage + msg + location + span + ruleId)  ── FR-002/FR-014
   │       (temp +δ; model? )                                                    feeds re-prompt
   │
   ├─ pass at attempt k  ─► HealOutcome { kind: 'healed' | 'first-pass', artifact }  ── FR-006/FR-009
   └─ exhausted          ─► SafeFallback (constrained DSL / Tier-2 template)         ── FR-007
                              │
                              ▼
                       HealOutcome { kind: 'fallback', templateId }

HealedArtifact ── cached + promoted (§8) exactly like a first-pass artifact ── "healed at most once"  ── FR-009
HealEvent      ── emitted per attempt + per fallback (OTel, §76.2 / 017)                                ── FR-012
```

Stage / outcome summary:

| Failure stage | Source seam | Feeds the loop? | Feedback carries |
|---|---|---|---|
| **transpile** | Transformer / Oxc (§9.3) | yes (FR-003) | message + location + span |
| **validate** | PolicyGate / §58 (016) | yes (FR-003) | message + location + span + **failing rule id** (FR-014) |
| **sandbox-load** | Sandbox / §9.4 (016) | yes (FR-003) | message + (location/span if available) |

---

## HealController

The bounded retry controller that drives the Tier-3 pipeline (§9.3). It owns the loop, the
budget binding, the escalation policy, and the stop/fallback conditions; it orchestrates the
consumed seams (Transformer, PolicyGate, Sandbox, Agent, budget, cache) without owning them
(CON-001).

```ts
interface HealController {
  /**
   * Run the bounded heal loop for one Tier-3 request. Runs ONLY on the cold miss path
   * (FR-013, NFR-002): a cache hit or a cheap tier never reaches here.
   * Returns a HealOutcome; never throws on a generation failure — it falls back (FR-007).
   */
  heal(intent: Tier3Intent, ctx: HealContext): Promise<HealOutcome>;
}

interface HealContext {
  budget: RetryBudget;        // dual bound: N AND the §25 per-request budget (FR-004, FR-008)
  policy: EscalationPolicy;   // temperature ramp + optional model bump (FR-005)
  profile: SafetyProfileRef;  // the §58 profile, IMMUTABLE across attempts (NFR-003, FR-011)
  seed: string;               // reproducibility seed (§25, Principle 3)
}
```

**Validation.**
- The loop MUST stop on the first attempt that passes all three stages (FR-006).
- The loop MUST stop when the budget is exhausted and MUST fall back (FR-007, FR-008).
- The same `profile` MUST be used on every attempt; a retry MUST NOT mutate it (FR-011,
  NFR-003).

---

## CodegenAttempt

One pass through `generate → transpile → validate → sandbox-load` (§9.3). Carries its index, the
generation parameters used, and its outcome.

```ts
interface CodegenAttempt {
  index: number;                 // 1-based; 1 = first pass
  params: GenerationParams;      // the temperature / model this attempt used (from EscalationPolicy)
  result: AttemptResult;
}

interface GenerationParams {
  temperature: number;           // raised +δ per attempt after the first (FR-005, LLMloop +0.1/iter)
  model: ModelRef;               // base model; MAY be the stronger model on the final attempt (FR-005)
}

type AttemptResult =
  | { ok: true;  artifact: HealedArtifact }                 // passed all three stages (FR-006)
  | { ok: false; error: CompileError };                     // failed a stage; feeds the re-prompt (FR-002)
```

**Validation.**
- `index === 1` is the first pass; if `result.ok` it is a `first-pass` outcome, not `healed`
  (FR-009, acceptance edge case).
- A non-ok result MUST carry a `CompileError` rich enough to re-prompt (FR-002, FR-014).

---

## CompileError (the feedback) — load-bearing

The exact failure fed back to the model on each retry: the failing **stage**, the diagnostic
**message**, the **location**, the **offending source span**, and (for a validation failure) the
**failing policy-rule id**. This specificity is what makes the loop sample-efficient (§9.3).

```ts
type FailureStage = 'transpile' | 'validate' | 'sandbox-load';

interface SourceSpan {
  start: { line: number; column: number };
  end:   { line: number; column: number };
}

interface CompileError {
  stage: FailureStage;           // which stage failed (FR-014)
  message: string;               // the exact diagnostic (FR-002, §9.3)
  location?: { line: number; column: number };  // the error location (§9.3)
  span?: SourceSpan;             // the offending source span (§9.3)
  /** Only for stage === 'validate': the §58 policy rule / reject reason that tripped (FR-014, 016). */
  ruleId?: string;
  rejectReason?: PolicyRejectReason; // mirrors 016 GateReject.reason
}
```

**Validation.**
- For `stage === 'validate'`, `ruleId` / `rejectReason` MUST be present so the model targets the
  actual constraint, not a guess (FR-014).
- The feedback MUST be specific (message + location + span), not a generic "it failed" (FR-002).
- [NEEDS CLARIFICATION: minimum required detail — does a `CompileError` with no `location`/`span`
  (an internal crash) still re-prompt, or short-circuit to fallback? §9.3 assumes a usable
  diagnostic. Spec Clarification #3.] **Shipped default (FR-016):** the predicate
  `isRepromptable(error)` (`feedback.ts`) re-prompts whenever `message` is **specific** (non-empty
  and not `"error"`/`"failed"`/`"it failed"`/`"unknown error"`) and, for `stage: 'validate'`, a
  `ruleId`/`rejectReason` is present; a missing `location`/`span` does NOT block the re-prompt. The
  controller short-circuits a non-repromptable error to fallback rather than blind-resampling. The
  marker stays open pending Governance ratification.

---

## EscalationPolicy

Maps attempt index → generation parameters: the temperature increment per attempt and the
optional stronger-model bump on the final attempt (§9.3, FR-005). Expressed as declarative config
(Principle 1).

```ts
interface EscalationPolicy {
  baseTemperature: number;       // the first attempt's temperature
  temperatureStep: number;       // +δ added each subsequent attempt (LLMloop +0.1/iter, FR-005)
  /** Escalate to a stronger model on the FINAL attempt only (§9.3 "and/or model on later attempts"). */
  finalAttemptModel?: ModelRef;
  /** Whether the model bump is enabled. DEFAULT OFF (Governance, Clarification #1/#5): the retry
   *  stays on the same model so the (intent, data-version, model-version, seed) key is preserved;
   *  when opted in, the escalated model-version is recorded in the cache key (FR-005a/FR-009a). */
  modelBumpEnabled: boolean;
}

/** Resolve the params for attempt `index` (1-based) out of `attempts` total.
 *  AS SHIPPED (FR-019): the function takes the route's pinned base model as its final argument so
 *  escalation escalates FROM that model, returning it on every attempt unless the final-attempt
 *  model bump applies — `paramsFor(policy, index, attempts, base: ModelRef): GenerationParams`.
 *  A companion `modelBumped(policy, index, attempts): boolean` reports whether a given attempt
 *  applied the bump (for `HealEvent.escalation.modelBumped`). The defaults live in
 *  `DEFAULT_ESCALATION = { baseTemperature: 0.2, temperatureStep: 0.1, modelBumpEnabled: false }`. */
declare function paramsFor(policy: EscalationPolicy, index: number, attempts: number, base: ModelRef): GenerationParams;
declare function modelBumped(policy: EscalationPolicy, index: number, attempts: number): boolean;
```

**Validation.**
- `temperatureStep` MUST be applied only after the first attempt (the first pass is at
  `baseTemperature`).
- `finalAttemptModel` MUST apply only to the last attempt and only when `modelBumpEnabled`
  (FR-005, FR-005a). `modelBumpEnabled` is **DEFAULT OFF** (Governance, Clarification #1/#5):
  the default path is temperature-only on the same model, preserving the model-version key (§25).
  When opted in, the model bump changes model-version, and the **escalated model-version MUST be
  recorded in the cache key** of the resulting artifact (FR-009a) — so the snapshot stays pinned
  and reproducibility is never silently broken.
- The policy MUST be deterministic in structure: same `(policy, attempts)` → same param sequence
  (FR-015, Principle 3).

---

## RetryBudget (the dual bound)

The two bounds that terminate the loop: the attempt-count cap **N (≈3)** and the **per-request
latency + cost budget** (§25). Either exhausting ends the loop (FR-004, FR-008, §9.3/§25/§65.1).

```ts
interface RetryBudget {
  maxAttempts: number;           // N ≈ 3 (§9.3 "bounded retry, N≈3"; §65.1)
  /** A live read of the §25 per-request budget; owned by 003, consumed here (FR-008). */
  requestBudget: RequestBudgetHandle;
}

interface RequestBudgetHandle {
  /** True if the next attempt's estimated latency/cost would exceed the remaining budget (§25). */
  wouldExceed(next: GenerationParams): boolean;
  remainingMs(): number;
  remainingCost(): number;
}
```

**Validation.**
- Termination MUST occur when `index > maxAttempts` OR `requestBudget.wouldExceed(next)` —
  whichever binds first (FR-004, FR-008, NFR-004).
- The loop MUST read the budget **before** each attempt and stop early rather than overrun
  (FR-008, acceptance #7).
- [NEEDS CLARIFICATION: when `maxAttempts` and `requestBudget` disagree, which is authoritative?
  Spec Clarification #2. Default: whichever binds first.] **Shipped default (FR-017):** the gate is
  evaluated **before every attempt (including attempt 1)** with the **budget checked first** —
  `checkBudget(budget, index, next)` (`budget.ts`) returns `budget-exhausted` if
  `requestBudget.wouldExceed(next)` even within the attempt count, else `attempts-exhausted` when
  `index > maxAttempts`, else `{ proceed: true }`. So a request arriving with no budget falls back
  immediately without calling `generate`. The declarative `budgetBinding` knob defaults to
  `whichever-binds-first`. The marker stays open pending ratification.

```ts
/** The decision the dual-bound gate returns before each attempt (AS SHIPPED, FR-017). */
type BudgetGate =
  | { proceed: true }
  | { proceed: false; reason: ExhaustReason };

declare function checkBudget(budget: RetryBudget, index: number, next: GenerationParams): BudgetGate;
```

---

## HealOutcome

The loop's terminal result: a passing artifact (first-pass or healed) or a safe fallback. Recorded
on the cache key and emitted as an observability event (FR-009, FR-012).

```ts
type HealOutcome =
  | { kind: 'first-pass'; artifact: HealedArtifact; attempts: 1 }            // attempt 1 passed
  | { kind: 'healed';     artifact: HealedArtifact; attempts: number }       // passed at k>1 (FR-006)
  | { kind: 'fallback';   fallback: SafeFallback;   attempts: number };      // exhausted (FR-007)
```

**Validation.**
- `healed` requires `attempts > 1` and a passing artifact (FR-006, FR-009).
- `fallback` requires the budget or N to have been exhausted with no passing artifact (FR-007).
- A `fallback` MUST still produce a valid, served render (the constrained DSL / Tier-2 template) —
  never broken code (FR-007, NFR-001, §9 "the user never sees a broken render").

---

## SafeFallback

The constrained DSL / Tier-2 template the loop degrades to on exhaustion: valid by construction,
served instead of broken code (§9.3, §9, §26). Selected by the loop; built by Tier-2 (§8, 003).

```ts
interface SafeFallback {
  kind: 'tier-2-template' | 'constrained-dsl';
  templateId?: string;           // set when kind === 'tier-2-template' (the distilled template, §8)
  reason: 'attempts-exhausted' | 'budget-exhausted';  // why the loop fell back (FR-004 vs FR-008)
}
```

**Validation.**
- A fallback MUST be valid by construction (constrained decoding, §9, Principle 3); it MUST NOT be
  the last failing Tier-3 artifact (FR-007, NFR-001).
- If no Tier-2 template fits, the fallback is the constrained DSL itself — still bounded and
  on-brand (spec edge case; §9 "Validate, then repair, then fall back").

---

## HealedArtifact

The compiled, validated, sandbox-loaded output the loop caches and promotes — keyed so it is
healed at most once and hit on the next identical request (§9.3, §8, §10).

```ts
interface HealedArtifact {
  compiledJs: string;            // Oxc output (cross-browser JS), post-gate, sandbox-loaded (§9.3)
  cacheKey: CacheKey;            // owned by 003 (§10); shown for the heal annotation
  healed: boolean;              // true if produced at attempt k>1 — provenance only, NOT a key field
  attempts: number;             // for observability (FR-012); NOT part of the cache key by default
}

/** Owned by 003 (§10). Shown for the keying note only. */
interface CacheKey {
  intent: string;
  dataVersion: string;
  modelVersion: string;          // escalated-model heal => the ESCALATED model-version (Clarification #5, FR-009a)
  seed: string;
  kitVersion: string;
}
```

**Validation.**
- A healed artifact MUST be cached and promoted exactly as a first-pass artifact (§8 loop:
  3→1→2→0) — "compiled at most once" extends to "healed at most once" (FR-009, acceptance #8).
- The loop runs only on the cold path; a subsequent identical request MUST hit the cached artifact
  with no heal loop (FR-009, NFR-002).
- **RESOLVED (Governance, Clarification #5):** `attempts` and a temperature-only heal do NOT
  participate in `cacheKey` — a temperature-only healed artifact keys **identically** to what a
  first-pass artifact at the same (intent, data-version, model-version, seed, kitVersion) would
  (FR-009a). The only key-affecting escalation is the opt-in stronger-model final attempt: when it
  produced the artifact, `modelVersion` is the **escalated** model-version, not the base one.

---

## HealEvent (observability)

A traced event per attempt and per fallback so heal-rate and fallback-rate are measurable
(FR-012, §76.2 / 017) — not silent retries.

```ts
interface HealEvent {
  kind: 'attempt' | 'fallback' | 'healed' | 'first-pass';
  attemptIndex?: number;
  stage?: FailureStage;          // for a failed attempt: which stage failed
  errorClass?: string;           // a coarse classification of the CompileError
  escalation?: { temperature: number; modelBumped: boolean };  // what escalation was applied (FR-005)
  outcome?: HealOutcome['kind'];
  routeId: string;
  at: string;                    // ISO
}
```

**Validation.**
- An event MUST be emitted for every attempt and every fallback (FR-012); the heal-rate
  (`healed / (healed + fallback)`) and fallback-rate MUST be derivable from the stream.
- Events feed the eval/observability surface (017) and the promotion/self-improvement signal
  (013), but the loop itself lands no commits (Principle 10, plan Constitution Check #10).

---

## Shipped helper surface (additive — as built in `packages/runtime/src/tiers/synthesis/`)

These are the concrete helpers the implementation exposes around the entities above. They are
additive conveniences over the contracts; nothing here widens what the loop is permitted to do.
**Location note:** all of the entity *types* above live in one consolidated
`packages/runtime/src/tiers/synthesis/contracts.ts` (mirroring `contracts/heal-loop.ts` +
`contracts/compile-error.ts`), re-exported from the synthesis `index.ts` and the runtime root
`index.ts` (FR-020). The planned `@ever-zero/core` home for the seam types is a tracked follow-up
(research "Known gaps").

```ts
// feedback.ts — per-stage CompileError builders + the repromptability guard + the classifier (FR-018)
declare function transpileError(message: string, location?: Position, span?: SourceSpan, raw?: unknown): CompileError;
declare function validateError(args: { message: string; ruleId?: string; rejectReason?: PolicyRejectReason; location?: Position; span?: SourceSpan; raw?: unknown }): CompileError;
declare function sandboxLoadError(message: string, location?: Position, span?: SourceSpan, raw?: unknown): CompileError;
declare function isRepromptable(error: CompileError): boolean; // FR-016
declare function classify(error: CompileError): string;        // -> HealEvent.errorClass (FR-012)

// attempt.ts — one pipeline pass (generate -> transpile -> validate -> sandbox-load), short-circuit at first fail
declare function runAttempt(args: {
  intent: Tier3Intent;
  params: GenerationParams;
  profile: SafetyProfileRef;            // the SAME immutable profile every attempt (FR-011, NFR-003)
  deps: Pick<HealControllerDeps, 'regenerate' | 'transpile' | 'policyGate' | 'sandbox'>;
  feedback?: CompileError;
}): Promise<AttemptResult>;

// outcome.ts — terminal outcome builders (provenance-only healed/attempts; cacheKey unchanged, FR-009)
declare function passOutcome(artifact: HealedArtifact, attempts: number): HealOutcome;
declare function fallbackOutcome(fallback: SafeFallback, attempts: number): HealOutcome;

// fallback.ts — select the safe valid-by-construction fallback on exhaustion (delegates to the seam)
declare function selectFallback(fallback: FallbackSeam, intent: Tier3Intent, reason: ExhaustReason): Promise<SafeFallback>;

// events.ts — attempt/terminal event builders + the default no-op sink
declare function attemptEvent(args: { routeId: string; index: number; temperature: number; policy: EscalationPolicy; attempts: number; stage?: FailureStage; errorClass?: string; at?: string }): HealEvent;
declare function outcomeEvent(args: { routeId: string; outcome: HealOutcome; at?: string }): HealEvent;
type HealEventSink = (event: HealEvent) => void;
declare const NOOP_HEAL_EVENTS: HealEventSink;

// heal-loop.ts — the controller factory. AS SHIPPED it takes an optional baseModel (FR-019).
declare function createHealController(deps: HealControllerDeps, baseModel?: ModelRef): HealController;

// synthesis.ts — the Tier-3 codegen entry that schedules the loop (FR-013, NFR-002)
declare function synthesizeWithHeal(controller: HealController, intent: Tier3Intent, ctx: HealContext): Promise<HealOutcome>;
```

**Validation.**
- These helpers MUST NOT bypass the gate, mutate the profile, or widen capability — they only
  build/normalize data and orchestrate the consumed seams (FR-011, NFR-003, NFR-007).
- `createHealController`'s `baseModel` defaults to a stable pinned `{ id: 'base', version: '1' }`
  when omitted (FR-019).
