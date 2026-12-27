# Implementation Plan: Self-healing compile loop for Tier-3 codegen

**Spec**: ./spec.md · **Repo**: ever

> Scope: the **heal-loop controller** that turns the Tier-3 codegen pipeline
> (`model emits TS/TSX → Oxc transpile → AST/policy validate → sandbox load → cache`, §9.3)
> from a single pass into a bounded retry loop. On any failure it re-prompts the Agent with the
> exact error, regenerates, escalates (temperature, then optionally model), loops until success
> or the retry budget (N≈3) / per-request budget (§25) is exhausted, then falls back to the
> constrained DSL / Tier-2 template. The healed artifact is cached and promoted — healed at most
> once. The controller **orchestrates** the Transformer (§9.3), policy gate (§58 / 016), sandbox
> (§9.4 / 016), Agent (007), budget (§25 / 003), and cache/promotion (§8 / 003) seams; it does
> not re-implement any of them. Everything traces to §9.3, §9, §58, §25, §26, §65.1 and
> Constitution Principles 2/3/4/6; nothing is invented.

## Technical Context

| Concern | Choice | WHY (design doc / Appendix L) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L.1 Table 34: one ecosystem for Agent + web + CLI. Constitution Principle 12: the MVP ships a single complete TypeScript runtime; the heal loop is part of it. |
| Where it lives | **`packages/runtime` (the Tier-3 render path)** — the controller sits inside the request pipeline's synthesis tier, behind the cache and cheap tiers | §9.3 makes the loop part of the Tier-3 escape hatch; §75.3 / §8 put Tier-3 on the miss path inside the request lifecycle (`packages/runtime`, the same package as 003). The loop is a *miss-path* mechanism (NFR-002), so it belongs with the runtime, not the kernel. |
| Transpile seam | **Transformer provider (Oxc default), consumed — not owned** | §9.3: Oxc sits behind a `Transformer` provider (parse/transform/codegen), swappable for SWC/esbuild (§30). The loop consumes a transpile *result* (ok / diagnostics with location+span); it never imports Oxc directly (NFR-007). |
| Validate seam | **PolicyGate (§58 / 016), consumed** | §58 / 016 own banned-pattern analysis, allowlists, budgets, SRI, profiles. The loop reacts to a `GateReject` (`reason` + `ruleId`) as a failure stage (FR-003, FR-014); it never disables or re-implements the gate (NFR-003). |
| Sandbox seam | **Worker/WASM/SES sandbox (§9.4 / 016), consumed** | §9.4 / 016 own the no-iframe execution boundary. A sandbox **load** failure is the third failure stage feeding the loop (FR-003). The loop reacts to a load error; it does not own the sandbox. |
| Regenerate seam | **AgentProvider (007 / §9), called with error context** | Principle 2 / NFR-005: regeneration is the Agent re-handling the request with the exact error appended to context. The loop calls "generate again with this feedback + these params (temperature/model)"; constrained decoding stays the Agent's first line of defense (FR-010, NFR-006). |
| Budget seam | **Per-request latency/cost budget (§25 / §76.5 / 003), read** | §9.3 "runs inside the per-request budget (§25)". The loop reads remaining budget before each attempt and stops early if the next attempt would exceed it (FR-008, NFR-004). The caps themselves are owned by 003 / §25. |
| Cache & promotion | **Two-layer cache + promotion loop (§8 / §10 / 003), written to** | §9.3 "cached and promoted — healed at most once". The loop hands the passing artifact to the cache keyed by (intent, data-version, model-version, seed, kitVersion); keying and promotion (3→1→2→0) are owned by 003 (FR-009). |
| Retry budget N | **Small fixed bound, N≈3, *and* the §25 budget — whichever binds first** | §9.3 / §65.1: "bounded retry, N≈3". §25: per-request budget cap. Dual bound (FR-004 + FR-008). [NEEDS CLARIFICATION: which is authoritative on disagreement — hard N vs hard budget. Spec Clarification #2.] |
| Escalation policy | **Temperature +δ per attempt on the SAME model (LLMloop +0.1/iter); stronger-model final attempt is opt-in, DEFAULT OFF** | §9.3 "escalating temperature and/or model on later attempts"; the design (LLMloop +0.1/iter to escape repeated-identical errors). **RESOLVED (Governance, Spec Clarification #1/#5):** model bump DEFAULT OFF so temperature-only escalation preserves the `(intent, data-version, model-version, seed)` key; opt-in model escalation records the escalated model-version in the cache key (spec FR-005, FR-005a, FR-009a). |
| Error feedback | **Exact diagnostic: stage + message + location + offending span (+ failing rule id for validation)** | §9.3 "the exact compiler/validator error (message, location, offending span)"; the design: feeding location+type back is the highest-yield, most sample-efficient repair signal (Self-Debug; LLMloop). Generic "it failed" is insufficient (FR-002, FR-014). |
| Fallback | **Constrained DSL / Tier-2 template — valid by construction** | §9.3 / §9 "Validate, then repair, then fall back"; §26 risk row "template fallback on exhaustion". Reuses the existing Tier-2 distilled-template path (003 / §8); the loop selects it, it does not build it (FR-007). |
| Testing | **Vitest** (unit on the controller state machine + fixtures for each failure stage; golden fixtures for the attempt sequence) + the render-faithfulness eval harness (017) for heal-rate/fallback-rate | Vite-native runner, consistent with the Vite 8 substrate (Appendix L.1). The heal-rate/fallback-rate are measured by 017's observability (FR-012). [NEEDS CLARIFICATION: the doc names no specific unit-test runner; Vitest is chosen for substrate consistency.] |
| Observability | **OpenTelemetry spans per attempt + per fallback (§76.2 / 017)** | §76.2 "tracing a non-deterministic web". Each attempt and fallback is a traced event (FR-012) so the loop is replayable and the heal/fallback rates are first-class metrics — not silent retries. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace, types only) — the *planned* home of the `Transformer`, `PolicyGate`, `AgentProvider`, and budget/cache seam **interfaces** the loop orchestrates, imported as types so the loop carries no vendor (NFR-007, §43 "the core carries no vendor dependency"). **AS SHIPPED (M0):** these seam shapes are mirrored locally in `packages/runtime/src/tiers/synthesis/contracts.ts` (with a documented intent to move/re-export from `@ever-zero/core` once published); the runtime package still declares `@ever-zero/core` as a workspace dependency, but the heal-loop modules import the seam *types* from `./contracts.js`, not from `@ever-zero/core`, today. The vendor-free property is unchanged.
- `packages/runtime` Tier-3 path (003) — the loop is wired into the synthesis tier of the request lifecycle; it depends on 003's tier-selection, budget read, and cache-write surfaces. The synthesis barrel and the runtime root `index.ts` both re-export the 029 surface (FR-020); `tier3-synthesis.ts` documents that the codegen path runs through `createHealController`/`synthesizeWithHeal`.
- `016-policy-gate` `GateResult` / `RejectReason` — consumed as the validation failure signal (FR-003, FR-014); mirrored as the local `PolicyGateSeam`/`GateOutcome` + `PolicyRejectReason` in `contracts.ts`.
- `007-provider-ai-sdk` AgentProvider regenerate surface — the call the loop makes to re-prompt with error context (NFR-005); mirrored as the local `RegenerateSeam` in `contracts.ts`.

The loop deliberately does **not** depend on: Oxc directly, a specific model SDK, the policy-gate implementation, the sandbox implementation, or the budget/cache implementation. It depends only on their seam interfaces (today via the local `contracts.ts` mirror, pending the `@ever-zero/core` move).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **NA** | The healed artifact is technology (built + cached **outside** the repo), never committed — exactly like any Tier-3 output (§9.3, Principle 1). The loop writes to the out-of-repo code cache, never the data repo. |
| 2 | Agent is the request handler | **PASS** | NFR-005: regeneration is the **Agent** re-handling the request with the exact error appended — runtime discipline around generation-at-request-time, not a build-time codegen step. |
| 3 | Probabilistic planning, deterministic output | **PASS** | NFR-001: probabilistic *re-planning* (regenerating) is fine; the artifact the loop caches/serves has **always** passed transpile + the §58 gate + sandbox load — deterministic output is preserved. The loop never relaxes the determinism recipe; on exhaustion it serves a valid-by-construction template, never broken code (FR-007). |
| 4 | Cache-first | **PASS** | NFR-002 / FR-013: the loop is a **miss-path** mechanism only, sitting behind the cache probe and the cheap tiers. A cache hit or a cheap tier never enters the loop. The healed artifact is written to cache so the next request is a hit — "healed at most once" (FR-009). |
| 5 | No hallucinated facts — grounded | **NA** (boundary) | Grounding is the Agent's/runtime's job upstream. The loop changes *which code* is produced to satisfy the compiler/gate; it does not introduce ungrounded content. The regenerate call carries the same grounding context as the original. |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | NFR-003 / FR-011: every attempt's output clears the §58 policy gate before compile/execution; a retry MUST NOT open a path around the gate. A sandbox-load failure is a *failure stage* the loop reacts to — the loop never weakens the sandbox (§9.4). No iframe is introduced. |
| 7 | One source, every audience | **NA** | A projection concern; the heal loop operates on a single Tier-3 artifact before projection. |
| 8 | Everything swappable except the fixed substrate | **PASS** | NFR-007: the loop lives behind the Transformer/PolicyGate/Agent/cache seams and depends only on their interfaces; swapping Oxc→SWC, or the model, or the gate impl, MUST NOT touch the loop. No vendor is baked in. |
| 9 | Plugins install at runtime, never build-wired | **NA** | The loop is core runtime logic in `packages/runtime`, not a plugin; the seams it calls are the runtime-resolved providers (resolved once at boot by the kernel, 001). |
| 10 | Self-improvement = reviewable, reversible commits | **PARTIAL/NA** | The loop itself lands no commits. But a healed artifact's promotion (3→1→2→0, §8) and any distilled template it yields ride the existing self-improvement/promotion machinery (013/003); the loop emits the observability events (FR-012) that loop consumes. The heal loop MUST NOT touch the safety/determinism layer (Principle 10) — it doesn't. |
| 11 | Stable, crawlable URLs | **NA** | A routing concern; the healed artifact is served behind the same stable URL as any Tier-3 render. |
| 12 | TypeScript first; one spec across languages | **PASS** | NFR-007: the controller is part of the single TypeScript runtime; the contract (`HealController`, `HealOutcome`, `CompileError`) is authoritative and MUST NOT be forked by later Python/Rust runtimes. |

**Violations / gates:** none. No principle is violated. The genuine open items are clarifications (model-bump-vs-reproducibility; N-vs-budget authority; minimum error detail; partial-failure UX; healed-artifact cache key) — not constitutional conflicts. See Complexity & Risks.

## Project Structure

Real paths this feature creates/touches in the `ever` monorepo (per §43/§65.3). The heal-loop controller is a module inside `packages/runtime` (the Tier-3 synthesis path), behind the existing seams.

**Planned layout** (the design intent) and **AS SHIPPED** (what the code actually contains today) — the two differ only in *where the seam TYPES live*; the controller, every module, the Tier-3 entry, and the declarative policy all shipped as planned.

```
packages/
  runtime/                          # @ever-zero/runtime — the request lifecycle, tiers, cache (003)
    src/
      tiers/
        synthesis/                  # the Tier-3 path (§9.3) — THIS FEATURE adds the heal loop here
          contracts.ts              # AS SHIPPED: the consolidated heal-loop type surface (FailureStage,
                                    #   CompileError, all seam interfaces, GenerationParams, EscalationPolicy,
                                    #   RetryBudget, HealContext, HealOutcome, HealController, HealControllerDeps,
                                    #   HealedArtifact, SafeFallback, HealEvent, CodegenAttempt, AttemptResult).
                                    #   Mirrors docs/specs/.../contracts/{heal-loop,compile-error}.ts; carries an M0
                                    #   note that these shapes "will move to / re-export from @ever-zero/core once
                                    #   published" (so the controller compiles standalone today — see drift note).
          heal-loop.ts              # the bounded retry controller (`createHealController`, the core of this feature)
          attempt.ts                # one codegen attempt: generate -> transpile -> validate -> sandbox-load (`runAttempt`)
          feedback.ts               # build the exact error feedback + repromptability guard
                                    #   (transpileError/validateError/sandboxLoadError, isRepromptable, classify)
          escalation.ts             # attempt index -> { temperature, model? } (`paramsFor`, `modelBumped`,
                                    #   `DEFAULT_ESCALATION`); LLMloop +δ/iter; optional model bump
          budget.ts                 # dual-bound pre-attempt gate (`checkBudget`, `BudgetGate`) (§25; delegates to 003)
          fallback.ts               # select the constrained DSL / Tier-2 template on exhaustion (`selectFallback`; delegates to §8)
          outcome.ts                # HealOutcome (first-pass | healed | fallback) + cache-key annotation (`passOutcome`, `fallbackOutcome`)
          events.ts                 # per-attempt / per-fallback events (`attemptEvent`, `outcomeEvent`,
                                    #   `NOOP_HEAL_EVENTS`, `HealEventSink`) (§76.2, 017)
          index.ts                  # AS SHIPPED: synthesis barrel re-exporting the whole heal-loop surface
          synthesis.ts              # Tier-3 entry — `synthesizeWithHeal(...)` calls heal-loop instead of a single pass
    src/index.ts                    # AS SHIPPED: runtime root barrel re-exports the 029 surface
                                    #   ("Self-healing Tier-3 codegen (029)" section)
    src/tiers/tier3-synthesis.ts    # the streamed TTFB synthesis path; documents that the CODEGEN path uses the heal loop
    test/
      self-healing-codegen.test.ts  # AS SHIPPED: the consolidated suite covering first-pass, heal-on-retry with
                                    #   exact error, three stages, escalation ramp, fallback-on-exhaust,
                                    #   budget stop-early, repromptability short-circuit, runAttempt stages,
                                    #   deterministic param sequence, dual-bound gate, feedback richness,
                                    #   classify, and healed-at-most-once keying — with inline scripted seam fakes.
                                    #   (The per-concern split below was the planned shape; all of it ships in this file.)
      # planned per-concern split (all realized inside self-healing-codegen.test.ts):
      #   heal-loop.test.ts · attempt-stages.test.ts · feedback.test.ts · escalation.test.ts
      #   budget-bound.test.ts · healed-at-most-once.test.ts

  core/                             # @ever-zero/core — seam interfaces (002); types only, no vendor
    src/
      # PLANNED future home of the seam TYPES (NOT YET PRESENT — see drift note):
      #   transformer.ts            # Transformer seam (transpile result incl. diagnostics) — CONSUMED
      #   policy-gate.ts            # PolicyGate seam (GateResult / RejectReason)         — CONSUMED (016)
      #   agent.ts                  # AgentProvider regenerate-with-feedback surface       — CONSUMED (007)
      # AS SHIPPED these seam shapes live in packages/runtime/src/tiers/synthesis/contracts.ts (M0);
      # @ever-zero/core today carries agent/, policy/, decode/, grounding/, schema/ but not the heal-loop seam files.

docs/specs/029-self-healing-codegen/
  spec.md  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    heal-loop.ts                    # HealController + HealOutcome + the orchestration surface (TS)
    compile-error.ts                # the exact error-feedback contract (stage/message/location/span/ruleId)
    escalation-policy.schema.json    # the escalation policy as declarative config (N, temp δ, model bump)
```

**Drift note (corrected to match the shipped code, additive):**
- **Seam types live in `packages/runtime/src/tiers/synthesis/contracts.ts` today, not in `@ever-zero/core`.** The plan's design intent is to host the `Transformer`/`PolicyGate`/`AgentProvider` seam *interfaces* in `@ever-zero/core` (`transformer.ts`/`policy-gate.ts`/`agent.ts`); those files do **not** exist yet. The M0 implementation mirrors all seam shapes into one local `contracts.ts` (with an explicit "will move to / re-export from @ever-zero/core once published" note) so the controller compiles standalone without a publish step. This is a *location* difference only — the shapes are vendor-free interfaces exactly as planned (NFR-007 holds). Moving/​re-exporting them from `@ever-zero/core` remains a tracked follow-up (research.md "Known gaps"; tasks T002).
- **The contracts are consolidated into one `contracts.ts`,** not split into a separate `compile-error.ts` module in code; the spec `contracts/heal-loop.ts` + `contracts/compile-error.ts` remain the authoritative split shapes and are mirrored faithfully.
- **The test suite shipped as one consolidated file** (`self-healing-codegen.test.ts`) rather than the planned per-concern split; every planned assertion is present in it.

Notes:
- The controller is **inside** `packages/runtime` (the miss path), not the kernel and not a plugin — it is core request-lifecycle logic (NFR-002, §75.3).
- Every seam it touches (`Transformer`, `PolicyGate`, `AgentProvider`, budget, cache) is owned elsewhere (002/016/007/003) and imported as an **interface** (today via the local `contracts.ts` mirror); the loop adds no vendor edge (NFR-007).
- The escalation policy is expressed as **declarative config** (a small block of `ever.yml` selection surface) — N, the temperature increment, and the model-bump toggle are knobs, not code (Principle 1; consistent with §25 budget tooling).

## Phase 0 — Research → `research.md`

Decisions to lock before design (all grounded in §9.3, §9, §58, §25, §26, §65.1):

1. **The loop shape** — single pass → bounded retry; which three stages feed it (transpile, validate, sandbox-load); stop-on-first-success. (Decision: all three feed one loop; §9.3.)
2. **Error feedback content** — the exact diagnostic (stage + message + location + offending span + failing rule id) vs a generic failure signal; why specificity is the high-yield, sample-efficient signal. (Self-Debug / LLMloop)
3. **Escalation policy** — temperature +δ per attempt (LLMloop +0.1/iter) and the optional stronger-model bump on the final attempt; the reproducibility tension of the model bump. (§9.3; §25)
4. **The dual bound** — N≈3 *and* the per-request §25 budget; which binds first; what "stop early" means. (§9.3 / §65.1 / §25.)
5. **Fallback path** — degrade to the constrained DSL / Tier-2 template (valid by construction), reusing the existing template-fallback mitigation. (§9.3 / §9 / §26 / §8.)
6. **Healed at most once** — cache + promote the healed artifact exactly as a first-pass one; the loop runs only on the cold path; cache-key implications of escalation. (§9.3 / §8 / §10.)
7. **Complement, not substitute** — the loop is the second line of defense behind constrained decoding; positioning and the boundary between "valid by construction" and "semantic residue." (§9 keystone / §9.3)
8. **Seam boundaries** — what the loop owns (controller, feedback, escalation, budget/fallback boundary) vs consumes (Transformer, PolicyGate, sandbox, Agent, budget, cache); keep the loop vendor-free. (CON-001; §30; NFR-007.)

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section.

## Phase 1 — Design

- **`data-model.md`** — the entities of §9.3 as TS-ish interfaces: `HealLoopConfig` (N, escalation, budget binding), `CodegenAttempt`, `CompileError` (the feedback), `EscalationPolicy`, `RetryBudget` (dual bound), `HealOutcome`, `SafeFallback`, `HealedArtifact`, plus validation rules (stop-on-success, dual-bound termination, same-gate-every-attempt, healed-at-most-once cache keying).
- **`contracts/`**:
  - `heal-loop.ts` — the `HealController` TS surface (`heal(intent, ctx) → HealOutcome`), the three-stage `attempt`, and the orchestration of Transformer/PolicyGate/sandbox/Agent/budget/cache seams (consumed, typed).
  - `compile-error.ts` — the exact error-feedback contract (stage discriminator + message + location + offending span + failing policy-rule id), the load-bearing input.
  - `escalation-policy.schema.json` — the escalation/retry policy as declarative config (N, temperature increment, optional model-bump toggle), Agent-editable per Principle 1.
- **`quickstart.md`** — how a developer exercises the feature once built: force a transpile error and watch one repair; force a validation/sandbox error; exhaust N and watch the template fallback; assert stop-on-success; assert healed-at-most-once (second request hits cache, no loop); assert no retry bypasses the policy gate.

## Complexity & Risks

- **The loop must never become a latency/cost amplifier.** §26 names the loop as a *mitigation* for the Tier-3 latency tail, not a cause. The dual bound (N + §25 budget, FR-004/FR-008) is the load-bearing guard; a weak budget read or a missing stop-early check turns a near-miss into N full generations and blows P99. Mitigation: budget read *before* each attempt; stop-early on the §25 cap; the loop runs only on the rare Tier-3 miss, streamed, with template fallback (NFR-004). Contract test: budget exhausted mid-loop → immediate fallback.

- **Model bump vs. the reproducibility key — RESOLVED (Governance, spec Clarification #1/#5).** §9.3 permits a stronger-model bump on the final attempt, but §25 names model-version as the determinism / cache key, so a silent bump would fork the key. **Decision: DEFAULT OFF** — the retry stays on the same model (temperature-only), preserving the `(intent, data-version, model-version, seed)` key by construction; the stronger-model final attempt is **opt-in**, and when used the escalated model-version is **recorded in the cache key** (both mitigation options (a) and (b) adopted together). The controller therefore treats the model-bump as a config-gated, off-by-default knob and stamps the actual model-version of the producing attempt onto the cache key (spec FR-005, FR-005a, FR-009a). No longer an open tension.

- **Confusing "validation failure" with "policy reject."** AST/policy validation (§58) failures and Oxc transpile failures both feed the loop, but a policy *reject* is a safety decision, not a syntax bug. The loop MUST re-prompt with the failing rule so the model targets the constraint (FR-014), and MUST NOT loosen the profile to make the code pass (NFR-003). Risk: a naive loop that "tries to satisfy the gate" could drift toward weakening it. The plan keeps the gate immutable across attempts — the loop changes the code, never the profile.

- **Termination under oscillation.** A generation can fix error A and introduce error B and back again. The loop does not detect cycles; the count N is the only termination guarantee (edge case). Mitigation: N is small and the budget binds independently; oscillation simply exhausts the budget and falls back — safe, if not optimal.

- **Open clarifications (genuine doc gaps):** ~~model-bump default (Clarification #1)~~ **RESOLVED**, N-vs-budget authority (#2), minimum error detail to re-prompt (#3), partial-failure UX for background routes (#4), ~~healed-artifact cache key (#5)~~ **RESOLVED**. Clarifications #1 and #5 are settled (model bump DEFAULT OFF; escalated model-version recorded in the cache key — spec FR-005a / FR-009a) and realized in code. #2, #3, #4 each now have a **shipped default** documented at its decision site and as a spec FR — #2: budget-first "whichever binds first" (`checkBudget`, FR-017); #3: re-prompt while the message is specific, short-circuit a generic/ruleless error (`isRepromptable`, FR-016); #4: `synthesizeWithHeal` returns the `fallback` unchanged for a non-blocking `{ state: 'fell-back' }` background projection. All three remain routed to Governance for ratification; none blocks the controller's core shape (it already ships).

## Progress

```
- [x] Spec read; all FR/NFR/CON traced to §9.3 / §9 / §58 / §25 / §26 / §65.1 or a constitution principle
- [x] Phase 0 research complete (`research.md`) — 8 decisions recorded with rationale + alternatives
- [x] Constitution Check passed (Principles 2, 3, 4, 6 explicitly honored; no unjustified violation)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] Three failure stages (transpile / validate / sandbox-load) proven to feed one loop — shipped in `attempt.ts`; tested by the runAttempt stage tests
- [x] Exact-error feedback (message + location + span + ruleId) contracted — shipped `CompileError` + `feedback.ts` builders; tested
- [x] Dual bound (N≈3 AND §25 budget) proven; stop-early-on-budget verified — shipped `checkBudget` (budget-first), pre-attempt-1 gate; tested
- [x] Escalation (temperature ramp on same model; opt-in stronger-model final attempt DEFAULT OFF) contracted; reproducibility tension RESOLVED (same-model default preserves the key; opt-in model escalation records the escalated model-version in the cache key — spec FR-005/FR-005a/FR-009a, Clarification #1/#5) — shipped `DEFAULT_ESCALATION`/`paramsFor`/`modelBumped`; tested
- [x] Fallback to constrained DSL / Tier-2 template on exhaustion proven (no broken code shipped) — shipped `fallback.ts`/`outcome.ts`; `put` never called on a failing artifact; tested
- [x] "Healed at most once": healed artifact cached/promoted like first-pass; loop skipped on hit — shipped `outcome.ts` keying (provenance-only `healed`/`attempts`); tested
- [x] Same policy gate / sandbox on every attempt proven (no retry bypass) — the immutable `profile` is threaded through `runAttempt` every attempt
- [x] No vendor dependency (no direct Oxc / model SDK / gate impl / cache impl) in the controller — all seams imported as local `contracts.ts` interfaces (DRIFT: types not yet in `@ever-zero/core` — see drift note + research "Known gaps")
- [~] Clarifications #1 (model-bump default) and #5 (healed-artifact cache key) RESOLVED by Governance (model bump DEFAULT OFF; escalated model-version recorded in the cache key) and realized in code (`escalation.ts` `modelBumpEnabled: false` default; `outcome.ts` keying); remaining three (#2 N-vs-budget authority, #3 minimum error detail, #4 partial-failure UX) have **shipped defaults** (FR-017 budget-first; FR-016 `isRepromptable`; `synthesizeWithHeal` → `{ state: 'fell-back' }`) documented at their decision sites, still routed to Governance for ratification
```
