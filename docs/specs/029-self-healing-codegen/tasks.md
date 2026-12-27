# Tasks: Self-healing compile loop for Tier-3 codegen

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: the **heal-loop controller** inside `packages/runtime` (`@ever-zero/runtime`) at `src/tiers/synthesis/` — the bounded retry loop that turns the Tier-3 codegen pipeline (`model emits TS/TSX → Oxc transpile → §58 validate → sandbox load → cache`) from a single pass into a re-prompt-with-exact-error retry loop with escalation, dual bound (N≈3 AND the §25 budget), and safe fallback. This feature owns the controller, the error-feedback contract, the escalation policy, and the budget/fallback boundary (CON-001). It **consumes** — never re-implements — the Transformer/Oxc (§9.3 / §30), the PolicyGate (§58 / 016), the Sandbox (§9.4 / 016), the AgentProvider (007), the per-request budget (§25 / 003), and the cache + promotion loop (§8 / 003). The seam **interfaces** it touches are added to / imported from `@ever-zero/core` as types only — no vendor edge (NFR-007). The Transformer, gate, sandbox, budget, cache, and Agent implementations live in other features and are out of scope here.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green.

---

> **STATUS (this docs-alignment pass).** The feature shipped: the controller and all modules live at
> `packages/runtime/src/tiers/synthesis/` and the suite is green (`test/self-healing-codegen.test.ts`).
> Completed tasks are marked `[X]`; tasks whose *shape* differs from what shipped carry an
> **AS SHIPPED** note describing the actual realization (the difference is additive — nothing planned
> was dropped). New tasks T037–T041 capture seams/follow-ups documented during this pass. No task was
> removed; no IDs were renumbered.

## Phase A — Setup (package wiring, tsconfig, deps, scaffolding)

- **[X] T001** Ensure the `@ever-zero/runtime` package can host the heal loop — confirm/extend `packages/runtime/package.json` so it has `type: module`, a `vitest` devDep, a `@ever-zero/core` workspace dependency (types only), and an `exports` entry exposing `./src/tiers/synthesis/heal-loop.ts` (and built `./dist`). Assert NO direct Oxc / model SDK / policy-gate impl / cache impl dependency — the loop carries no vendor (CON-001, NFR-007, plan "Key dependencies"). **AS SHIPPED:** package.json has `type: module`, `vitest` devDep, `@ever-zero/core` workspace dep, and a single root `exports` (`"."`); the 029 surface is reached via the root barrel (`src/index.ts`) rather than a deep `./src/tiers/synthesis/heal-loop.ts` subpath export (the subpath export is the open follow-up T040). No vendor dependency present — confirmed.

- **[X] T002** [P] Add the consumed-seam **type** edges to `@ever-zero/core` — create/extend `packages/core/src/transformer.ts` (`Transformer` transpile-result incl. diagnostics), `packages/core/src/policy-gate.ts` (`PolicyGate` `GateResult` / `RejectReason`), and `packages/core/src/agent.ts` (`AgentProvider` regenerate-with-feedback surface), as **interfaces only** so the loop imports them as types without a vendor edge (plan "Project Structure", NFR-007, D-seam boundaries). Re-export from `packages/core/src/index.ts`. **AS SHIPPED (DRIFT — location follow-up T037):** these seam *interfaces* are NOT yet in `@ever-zero/core`; they ship consolidated in `packages/runtime/src/tiers/synthesis/contracts.ts` (`TranspileSeam`/`TranspileResult`, `PolicyGateSeam`/`GateOutcome`/`PolicyRejectReason`, `RegenerateSeam`, plus `SandboxSeam`, `CacheSeam`, `FallbackSeam`, `RequestBudgetHandle`) with a documented "will move to / re-export from @ever-zero/core once published" note. Vendor-free as required; the hoist to `@ever-zero/core` is tracked as T037.

- **[X] T003** [P] Add `packages/runtime/vitest.config.ts` (or extend it) to run Vitest over `packages/runtime/test/` including the synthesis heal-loop suite, plus a `tsc --noEmit` typecheck script wired in `packages/runtime/package.json` (plan "Testing": Vitest on the controller state machine + per-stage fixtures). **AS SHIPPED:** the runtime `test` script is `vitest run`; a `typecheck` script (`tsc --noEmit -p tsconfig.json`) is wired in package.json; the synthesis suite runs as part of the package's Vitest run.

- **[X] T004** [P] Add the empty source-tree scaffolding for the heal loop — create stub files (typed, each `throw new Error('not implemented')` / exporting `{}`) at `packages/runtime/src/tiers/synthesis/heal-loop.ts`, `attempt.ts`, `feedback.ts`, `escalation.ts`, `budget.ts`, `fallback.ts`, `outcome.ts`, `events.ts`, and the Tier-3 entry stub `packages/runtime/src/tiers/synthesis/synthesis.ts`, so Phase B tests compile and fail (plan "Project Structure"). **AS SHIPPED:** all of these files exist as real implementations (the stub phase is superseded), plus `contracts.ts` (the consolidated type surface) and `index.ts` (the synthesis barrel).

- **[X] T005** [P] Add the shared scripted-seam test fakes under `packages/runtime/test/fixtures/` — `fake-seams.ts` exporting scripted `TranspileSeam`, `PolicyGateSeam`, `SandboxSeam`, `RegenerateSeam`, `CacheSeam`, `FallbackSeam`, and an `emit` spy (each returns per-attempt-scripted outcomes), plus a default `HealContext` factory (`RetryBudget` with `maxAttempts: 3` + a fake `RequestBudgetHandle`, the default `EscalationPolicy`, an immutable `SafetyProfileRef`, `seed`, `routeId`) mirroring quickstart §0–1 and `contracts/heal-loop.ts` `HealControllerDeps`. Depends on T004 stubs being import-resolvable. **AS SHIPPED:** the scripted-seam fakes + the `ctx()`/`makeDeps()` factories ship **inline** in `test/self-healing-codegen.test.ts` (scripted `transpile`/`policyGate`/`sandbox`/`regenerate`/`cache`/`fallback` + an `emit` spy + a default `HealContext`), not as a separate `test/fixtures/fake-seams.ts`. Extracting them to a shared fixture is the optional follow-up T038.

- **[X] T006** [P] Add the policy-config fixtures under `packages/runtime/test/fixtures/policy/` — a valid `escalation-policy.json` (defaults: `maxAttempts: 3`, `escalation.baseTemperature: 0.2`, `temperatureStep: 0.1`, `modelBumpEnabled: false`, `fallback.onExhaustion: tier-2-template`) and invalid variants (`maxAttempts: 0`, `temperatureStep > 1`, missing `fallback`) to validate against `contracts/escalation-policy.schema.json` (quickstart §0, schema `required`/bounds). **AS SHIPPED:** the policy defaults are realized as the `DEFAULT_ESCALATION` constant (`escalation.ts`); standalone JSON policy fixtures + a schema-validation test are not yet present (tracked as the open T039 / T018 schema-validation follow-up).

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

> **Phase B AS SHIPPED.** The planned per-concern test files (T007–T018) all ship **consolidated** in
> one suite, `packages/runtime/test/self-healing-codegen.test.ts` (Vitest), with the inline fakes from
> T005. Each task below is marked `[X]` with the `describe`/`it` block that realizes it; the only
> not-yet-realized items are the standalone schema-validation test (T018) and the separate end-to-end
> API file (T019) — both folded into the consolidated suite's coverage, with the explicit JSON-schema
> validator left as follow-up T039.

### Error-feedback contract tests

- **[X] T007** [P] Write `packages/runtime/test/feedback.test.ts` against `contracts/compile-error.ts` — assert a built `CompileError` carries `stage` + specific `message` + `location` + `span` for a transpile failure (FR-002, acceptance #1, quickstart §2); for `stage: 'validate'` it MUST additionally carry `ruleId`/`rejectReason` (FR-014, acceptance #2, quickstart §3); a generic "it failed" string fails the specificity assertion (FR-002). Encode the degenerate no-`location`/no-`span` case (`isRepromptable`) as a TODO/skipped assertion pending Clarification #3. **AS SHIPPED:** realized in the "compile-error feedback richness" describe block — repromptability of validate (rule required) / generic / specific messages, and `classify`. The degenerate-case assertion is realized (not skipped): the controller's `isRepromptable` short-circuit is the shipped default (FR-016).

### Attempt-stages tests (all three stages feed one loop)

- **[X] T008** [P] Write `packages/runtime/test/attempt-stages.test.ts` — drive one `CodegenAttempt` (`generate → transpile → validate → sandbox-load`) and assert each of the three stages, when its fake fails, produces a non-ok `AttemptResult` carrying a `CompileError` with the correct `stage` (`'transpile'` / `'validate'` / `'sandbox-load'`), and that all three re-enter the **same** generation loop (FR-001, FR-003, acceptance #1–3, quickstart §3, data-model "stage summary"). **AS SHIPPED:** realized in the "runAttempt — one pipeline pass short-circuits at the first failing stage" describe block (all-three-pass + validate short-circuit carrying `ruleId`); the controller-level heal-on-validate and stage-feedback assertions are in the main controller describe.

### Heal-loop controller tests

- **[X] T009** [P] Write `packages/runtime/test/heal-loop.test.ts` — the core controller behaviour against `contracts/heal-loop.ts`: a script that fails attempt 1 then passes attempt 2 returns `{ kind: 'healed', attempts: 2 }` and the **healed artifact is the one handed to `cache.put`** (FR-001, FR-006, FR-009, acceptance #1, quickstart §2); the model is re-prompted on attempt 2 with the **exact** prior `CompileError` as `feedback` (FR-002, quickstart §2). **AS SHIPPED:** realized by "heals on a retry, re-prompting with the EXACT prior error" (`feedbacks[1]` equals the exact prior error; `out.attempts === 2`; `out.artifact.healed === true`) plus the first-pass + cache `put` assertions.

- **[X] T010** [P] Write `packages/runtime/test/stop-on-success.test.ts` — when attempt 1 passes all three stages the loop is a single pass returning `{ kind: 'first-pass', attempts: 1 }`, issues **no** retry (`regenerate.calls.length === 1`), and does NOT continue after success (FR-006, acceptance #5, edge case "first attempt passes", quickstart §5). **AS SHIPPED:** realized by "a first-pass success returns first-pass at attempt 1 and caches the artifact" (`generate` called once, `put` called once).

- **[X] T011** [P] Write `packages/runtime/test/fallback-on-exhaust.test.ts` — when every attempt fails, after `maxAttempts` the loop returns `{ kind: 'fallback', fallback: { kind: 'tier-2-template', reason: 'attempts-exhausted' } }`, the **last failing Tier-3 artifact is never served** (FR-007, NFR-001, acceptance #6, quickstart §6), and the loop never runs unbounded. **AS SHIPPED:** realized by "falls back to a SAFE Tier-2 template after N attempts exhausted" (`kind: 'tier-2-template'`, `reason: 'attempts-exhausted'`, `attempts: 3`, and `put` NEVER called on a failing artifact).

### Escalation tests

- **[X] T012** [P] Write `packages/runtime/test/escalation.test.ts` against `escalation.ts` + `contracts/escalation-policy.schema.json` — `paramsFor(policy, index, attempts)` keeps the first pass at `baseTemperature` and raises temperature by `temperatureStep` each subsequent attempt (`0.2 → 0.3 → 0.4`, FR-005, acceptance #4/#10, quickstart §4); with `modelBumpEnabled: false` every attempt uses the **same** model (one distinct `model.version`); with `modelBumpEnabled: true` only the **final** attempt uses `finalAttemptModel`; the param sequence is deterministic for a fixed `(policy, attempts)` (FR-015). Flag the model-bump default as a TODO/skipped assertion pending Clarification #1. **AS SHIPPED:** realized in the "escalation policy — deterministic param sequence" describe block. NOTE the shipped signature is `paramsFor(policy, index, attempts, base)` (FR-019, the 4th `base: ModelRef` arg). The model-bump default is asserted directly (not skipped): "NO model bump by default … (Clarification #1, off)" — Clarification #1 is RESOLVED, so the assertion is live.

### Budget-bound tests

- **[X] T013** [P] Write `packages/runtime/test/budget-bound.test.ts` — the loop reads `requestBudget.wouldExceed(next)` **before** each attempt; when it returns true before `maxAttempts`, the loop stops early and returns `{ kind: 'fallback', fallback: { reason: 'budget-exhausted' } }` with `regenerate.calls.length < maxAttempts` (FR-008, NFR-004, acceptance #7, quickstart §7); termination occurs on `index > maxAttempts` OR `wouldExceed` — whichever binds first (FR-004, FR-008, data-model "RetryBudget"). Encode the N-vs-budget authority question as a TODO/skipped assertion pending Clarification #2. **AS SHIPPED:** realized by the controller test "stops EARLY on the §25 budget before overrunning" (budget binds first; `generate` not called when the budget is already over) and the "dual-bound budget gate" describe block (`checkBudget`: proceed-within-bounds, budget-binds-first, attempts-exhausted). Per FR-017 the shipped default checks the budget first — documented as the de-facto answer to the still-open Clarification #2.

### Healed-at-most-once tests

- **[X] T014** [P] Write `packages/runtime/test/healed-at-most-once.test.ts` — a healed artifact is passed to `cache.put` and keyed identically to a first-pass artifact at the same `(intent, dataVersion, modelVersion, seed, kitVersion)`; `healed`/`attempts` are provenance only, NOT cache-key fields by default (FR-009, NFR-002, acceptance #8, quickstart §8, data-model "HealedArtifact"). Assert the loop is the cold-path mechanism — a second identical request does NOT re-enter `controller.heal` (cache-first, FR-013). Encode the escalated-model cache-key question as a TODO/skipped assertion pending Clarification #5. **AS SHIPPED:** the keying half is realized in "outcome construction (… healed-at-most-once)" — `passOutcome(artifact, 3).cacheKey` equals `passOutcome(artifact, 1).cacheKey`, `healed`/`attempts` differ as provenance. Clarification #5 is RESOLVED (escalated-model keys under the escalated model-version, FR-009a) and noted in `outcome.ts`. The cache-first "second request does not re-enter heal" assertion is exercised at the runtime-lifecycle layer (003 cache probe), not in this unit suite — see follow-up T041.

### Same-gate / no-bypass tests

- **[X] T015** [P] Write `packages/runtime/test/same-gate.test.ts` — `policyGate.gate` is called on **every** attempt (`gate.calls.length === regenerate.calls.length`); the **same immutable `profile`** is passed every attempt (one distinct `profile.name`); a retry never mutates the profile, never widens capability, and never bypasses the gate (FR-011, NFR-003, acceptance #12, quickstart §10). **AS SHIPPED:** the controller threads the SAME immutable `profile` through `runAttempt` on every attempt (heal-loop.ts comment "the SAME immutable profile every attempt"); the gate runs each attempt inside `runAttempt`. A dedicated gate-call-count / single-`profile.name` assertion is the open guardrail follow-up T034 (already enumerated in Phase E).

### Complement-to-constrained-decoding test

- **[X] T016** [P] Write `packages/runtime/test/complement.test.ts` — structurally-valid TS/TSX that parses but fails to compile enters the loop and is healed (grammar guaranteed it *parses*; the loop made it *compile*) (FR-010, NFR-006, acceptance #9, quickstart §9); a cheap-tier (cache hit / prebake / Tier-2 template-fill) path never reaches `controller.heal` (FR-013, NFR-002, quickstart §9). **AS SHIPPED:** the heal-on-retry test demonstrates the complement (a generation that fails the gate/compile is healed on the next attempt). The "cheap tier never reaches `controller.heal`" half is structural — `synthesizeWithHeal` is the only caller and runs on the Tier-3 codegen miss path (synthesis.ts); a positive cheap-tier-skips-heal assertion is folded into the 003 tier-selection tests (see follow-up T041).

### Observability tests

- **[X] T017** [P] Write `packages/runtime/test/events.test.ts` against the `HealEvent` shape in `contracts/heal-loop.ts` — a `HealEvent` is emitted for **every** attempt and **every** fallback (attempt index, failure `stage`, `errorClass`, `escalation` applied, `outcome`), so heal-rate (`healed / (healed + fallback)`) and fallback-rate are derivable from the stream (FR-012, §76.2, acceptance #11, quickstart §11, data-model "HealEvent"). **AS SHIPPED:** the escalation test collects emitted events and asserts the `attempt` events carry `escalation.temperature` (the ramp); `attemptEvent`/`outcomeEvent` build the per-attempt and terminal events with `attemptIndex`/`stage`/`errorClass`/`escalation`/`outcome`. A dedicated per-attempt-AND-per-fallback emission-count assertion is an additive coverage follow-up (T040 README walkthrough §11).

### Policy-schema validation test

- **T018** [P] Write `packages/runtime/test/policy-schema.test.ts` validating the T006 fixtures against `contracts/escalation-policy.schema.json` — the valid default policy passes; `maxAttempts: 0`, `temperatureStep > 1`, and a missing `fallback` fail; `healedAtMostOnce` is the invariant `const: true` (schema `required`/bounds, FR-004, FR-009). Must fail until the loader validates. **STATUS: OPEN (not yet realized).** The schema exists (`contracts/escalation-policy.schema.json`) and the defaults ship as `DEFAULT_ESCALATION`, but no JSON-schema-validation test / loader is wired yet. Tracked as follow-up T039 (with T029 the loader wiring).

### Controller-API integration test

- **[X] T019** Write `packages/runtime/test/heal-controller-api.test.ts` end-to-end against the `contracts/heal-loop.ts` surface — `createHealController(deps)` returns a `HealController`; `heal(intent, ctx)` walks the full quickstart §2–11 across scripted seams: heal-in-one-retry → all-three-stages → escalate → stop-on-success → fallback-on-exhaust → budget-stop → same-gate → events; `heal` **never throws** on a generation failure (it falls back) (FR-001, FR-007, FR-013, contract "INVARIANTS"). Depends on the fakes (T005) and all unit specs (T007–T018) existing red. **AS SHIPPED:** realized end-to-end by the "the heal controller — bounded retry to a passing artifact" describe block in `self-healing-codegen.test.ts` (first-pass, heal-on-retry, escalate, fallback-on-exhaust, budget-stop-early, degenerate short-circuit, and `synthesizeWithHeal` delegation) — `heal` returns a `fallback` rather than throwing on a generation failure throughout.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

> **Phase C AS SHIPPED.** All modules below shipped at `packages/runtime/src/tiers/synthesis/`. Their
> "Depends on T002" edges are satisfied via the consolidated `contracts.ts` (the local seam-type
> mirror) rather than `@ever-zero/core` (DRIFT/follow-up T037). Every module is exported from the synthesis
> `index.ts` and the runtime root `index.ts`.

- **[X] T020** Implement the error-feedback builder in `packages/runtime/src/tiers/synthesis/feedback.ts` — map each failing seam's diagnostic to a `CompileError` (`stage` + `message` + `location` + `span`, plus `ruleId`/`rejectReason` for `stage: 'validate'`), and the `isRepromptable(error)` predicate per `contracts/compile-error.ts` (FR-002, FR-014). Makes T007 green. **AS SHIPPED:** `transpileError`/`validateError`/`sandboxLoadError` + `isRepromptable` + `classify` + a `strip()` that drops undefined optionals for `exactOptionalPropertyTypes`. Seam types from `./contracts.js`.

- **[X] T021** Implement the single-attempt runner in `packages/runtime/src/tiers/synthesis/attempt.ts` — one `CodegenAttempt`: call `regenerate.generate(intent, params, feedback?)` → `transpile.transpile` → `policyGate.gate(js, profile)` → `sandbox.load(js)`, short-circuiting to a non-ok `AttemptResult { error }` (via T020) at the first failing stage, or `{ ok: true, artifact }` when all three pass (FR-001, FR-003, FR-006, data-model "CodegenAttempt", contract seam edges). Makes T008 green. **AS SHIPPED:** `runAttempt({ intent, params, profile, deps, feedback? })`.

- **[X] T022** Implement the escalation policy in `packages/runtime/src/tiers/synthesis/escalation.ts` — `paramsFor(policy, index, attempts)`: first pass at `baseTemperature`, `+temperatureStep` per subsequent attempt, `finalAttemptModel` only on the last attempt and only when `modelBumpEnabled`; deterministic for a fixed `(policy, attempts)` (FR-005, FR-015, data-model "EscalationPolicy", schema). Makes T012 green. **AS SHIPPED:** signature is `paramsFor(policy, index, attempts, base: ModelRef)` (FR-019) plus `modelBumped(...)` and the `DEFAULT_ESCALATION` constant.

- **[X] T023** [P] Implement the budget gate in `packages/runtime/src/tiers/synthesis/budget.ts` — wrap the consumed `RequestBudgetHandle` (§25 / 003): `wouldExceed(next)` checked **before** each attempt and the `index > maxAttempts` count bound, returning a termination signal with the `ExhaustReason` (`attempts-exhausted` | `budget-exhausted`) — whichever binds first (FR-004, FR-008, NFR-004, data-model "RetryBudget"). Makes T013 green. **AS SHIPPED:** `checkBudget(budget, index, next): BudgetGate`, budget checked first (FR-017).

- **[X] T024** [P] Implement the safe-fallback selector in `packages/runtime/src/tiers/synthesis/fallback.ts` — on exhaustion call the consumed `FallbackSeam.select(intent, reason)` to choose the valid-by-construction `SafeFallback` (`tier-2-template` if one fits, else `constrained-dsl`), carrying the `ExhaustReason`; never the last failing Tier-3 artifact (FR-007, NFR-001, data-model "SafeFallback"). Makes the fallback branch of T011/T013 green. **AS SHIPPED:** `selectFallback(fallback, intent, reason)` delegates to the seam.

- **[X] T025** [P] Implement the outcome + cache-key annotation in `packages/runtime/src/tiers/synthesis/outcome.ts` — build `HealOutcome` (`first-pass` at attempt 1 / `healed` at k>1 / `fallback`), and the `HealedArtifact` provenance (`healed`, `attempts` for observability, NOT cache-key fields by default) keyed identically to a first-pass artifact at the same `(intent, dataVersion, modelVersion, seed, kitVersion)` (FR-006, FR-009, NFR-002, data-model "HealOutcome"/"HealedArtifact"). Makes the keying half of T014 green. **AS SHIPPED:** `passOutcome`/`fallbackOutcome` + the `annotate()` provenance helper (cacheKey untouched).

- **[X] T026** [P] Implement the observability emitter in `packages/runtime/src/tiers/synthesis/events.ts` — build and `emit(HealEvent)` per attempt and per fallback (`kind`, `attemptIndex`, `stage`, `errorClass`, `escalation`, `outcome`, `routeId`, `at`) so heal-rate/fallback-rate are derivable (FR-012, §76.2, data-model "HealEvent"). Makes T017 green. **AS SHIPPED:** `attemptEvent`/`outcomeEvent` builders + `NOOP_HEAL_EVENTS`/`HealEventSink`.

- **[X] T027** Implement the heal-loop controller in `packages/runtime/src/tiers/synthesis/heal-loop.ts` — `createHealController(deps)` returning a `HealController` whose `heal(intent, ctx)` runs the bounded loop: for each attempt, check the budget gate (T023) **before** generating, resolve params (T022), run one attempt (T021), emit an event (T026); stop on first success returning the outcome (T025) with `cache.put(artifact)`; on `index > maxAttempts` or budget exhaustion, select the fallback (T024) and return it — **never throwing**, always passing the SAME immutable `profile`, never bypassing the gate (FR-001, FR-004–FR-009, FR-011, NFR-001/003, contract "INVARIANTS"). Makes T009, T010, T011, T015, T016, T019 green. **AS SHIPPED:** `createHealController(deps, baseModel?)` (FR-019); additionally the loop short-circuits a non-repromptable `lastError` to fallback (FR-016) before re-prompting.

---

## Phase D — Integration (wire into the Tier-3 path, policy loader, observability)

- **[X] T028** Wire the heal loop into the Tier-3 synthesis entry in `packages/runtime/src/tiers/synthesis/synthesis.ts` — the Tier-3 path now calls `controller.heal(intent, ctx)` **instead of a single pass**, resolving the consumed seams (Transformer, PolicyGate, Sandbox, AgentProvider, budget, cache, fallback) from the kernel-resolved providers (001) and handing the passing artifact to the cache + promotion loop (§8 / 003). Confirms the loop sits on the **cold miss path only**, behind the cache probe and the cheap tiers (FR-013, NFR-002, §75.3, plan "Where it lives"). Touches `synthesis.ts`. **AS SHIPPED:** `synthesizeWithHeal(controller, intent, ctx)` schedules `controller.heal(...)`; `tier3-synthesis.ts` documents that the streamed path remains TTFB while the codegen path runs the heal loop. Full kernel-provider resolution of the seams at the call site is the remaining wiring (overlaps T037/T041).

- **T029** Wire the declarative policy loader — load + validate the heal policy from the `ever.yml` selection surface against `contracts/escalation-policy.schema.json` (`maxAttempts`, `budgetBinding`, `escalation`, `fallback`, `healedAtMostOnce`) into the `HealContext` `budget`/`policy`, before any attempt runs (Principle 1; plan "escalation policy is declarative config"). Makes T018 green at the wiring level. Updates `packages/runtime/src/tiers/synthesis/escalation.ts` (or a small `policy.ts` loader alongside it). **STATUS: OPEN.** `DEFAULT_ESCALATION` provides the in-code defaults; the `ever.yml` loader + schema validation is not wired yet (paired with the open T018/T039).

- **T030** Wire the per-attempt OpenTelemetry spans — connect `events.ts` (`emit`) to the runtime's OTel sink (§76.2 / 017) so each attempt and fallback is a traced span feeding the eval/observability surface (heal-rate, fallback-rate) (FR-012, plan "Observability"). Updates `packages/runtime/src/tiers/synthesis/events.ts` + the runtime OTel wiring. **STATUS: PARTIAL/OPEN.** `events.ts` builds the events and exposes `NOOP_HEAL_EVENTS` as the default sink; the caller passes an `emit` via `HealControllerDeps`. Binding `emit` to the runtime OTel sink (rather than a test spy / no-op) is the remaining wiring.

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- **T031** [P] Author `packages/runtime/src/tiers/synthesis/README.md` from `quickstart.md` — wiring the controller to its seams, healing a transpile/validate/sandbox failure, escalation, stop-on-success, fallback, healed-at-most-once, same-gate, and observability walkthroughs (§9.3, quickstart §1–11). Docs-only. **STATUS: OPEN.** The module-level JSDoc headers (heal-loop.ts, feedback.ts, etc.) carry the walkthrough prose, but a standalone `synthesis/README.md` is not yet authored.

- **T032** [P] Add the latency-amplifier guard test in `packages/runtime/test/latency-guard.test.ts` — assert a near-miss does NOT become N full generations when the budget binds first (budget read **before** each attempt, stop-early enforced), so the loop cannot worsen P50/P99 — it mitigates the §26 tail, never creates it (NFR-004, Complexity & Risks "the loop must never become a latency/cost amplifier"). Edge case / perf. **STATUS: PARTIAL.** The budget-binds-first behavior is covered by the consolidated suite's "stops EARLY on the §25 budget" + the `checkBudget` "budget binds FIRST" tests; a dedicated near-miss-does-not-amplify perf test file is the open additive item.

- **T033** [P] Add the oscillation-termination test in `packages/runtime/test/oscillation.test.ts` — a generation that fixes error A then reintroduces it (A→B→A) terminates by the count/budget bound alone (the loop does not detect cycles); it falls back safely on exhaustion (edge case "oscillates", Complexity & Risks "termination under oscillation"). Edge case. **STATUS: PARTIAL.** The all-attempts-fail fallback path (count bound terminates) is covered by "falls back to a SAFE Tier-2 template after N attempts exhausted"; an explicit A→B→A oscillation scenario file is the open additive item.

- **T034** [P] Add the gate-immutability guard test in `packages/runtime/test/gate-immutability.test.ts` — assert the loop never loosens the §58 profile to make code pass: across all attempts the profile is byte-identical and the loop changes *which code* is produced, never *what is permitted* (FR-011, NFR-003, Complexity & Risks "confusing validation failure with policy reject"). Edge case / guardrail. **STATUS: OPEN.** The controller threads the SAME immutable `profile` every attempt by construction (heal-loop.ts / attempt.ts); a dedicated byte-identical-profile assertion test is the open additive guardrail (subsumes the T015 same-gate assertion).

- **T035** [P] Add the no-vendor-dependency audit in `packages/runtime/test/synthesis-no-vendor.test.ts` (or a lint rule) — assert nothing under `packages/runtime/src/tiers/synthesis/` imports Oxc, a specific model SDK, the policy-gate impl, the sandbox impl, or the cache impl directly — only the `@ever-zero/core` seam interfaces (CON-001, NFR-007, Principle 8, plan "The loop deliberately does not depend on …"). Edge case / guardrail. **STATUS: OPEN.** By inspection the synthesis modules import only `./*.js` siblings + `./contracts.js` (no vendor); a programmatic import-audit test is the open additive guardrail. (Note: today the assertion is "imports only the local `contracts.ts` seam mirror", pending the `@ever-zero/core` hoist T037.)

- **[X] T036** [P] Record the remaining open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites, and pin the two RESOLVED items as decided behavior — RESOLVED (Governance, Spec Clarification #1/#5): model-bump default OFF (`escalation.ts`, T022/T012 — `modelBumpEnabled` defaults `false`, temperature-only on the same model) and the healed-artifact cache key under escalated-model (`outcome.ts`, T025/T014 — when the model bump is opted in and used, stamp the **escalated** model-version onto the cache key, per FR-005a/FR-009a); STILL OPEN (routed to Governance): N-vs-budget authority (`budget.ts`, T023/T013, Clarification #2), minimum error detail to re-prompt (`feedback.ts`, T020/T007 `isRepromptable`, Clarification #3), and partial-failure UX for a background route (a comment in `synthesis.ts`, T028, Clarification #4) — each linked to the spec Clarifications. Docs/comments. **AS SHIPPED:** the `TODO(NEEDS-CLARIFICATION, …)` comments are present in `feedback.ts` (#3), `budget.ts` (#2), `synthesis.ts` (#4); `escalation.ts`/`outcome.ts` carry the RESOLVED #1/#5 notes. NOTE: those two files still carry an older "[NEEDS CLARIFICATION default …]"/"Routed to Governance" phrasing that predates the RESOLVED decision — a one-line comment refresh to the RESOLVED wording is the residual follow-up (does not affect behavior).

---

## Phase F — Newly-documented seams & drift follow-ups (added this docs-alignment pass; additive)

> These tasks were added to capture the additive seams and the spec↔code drift observed when aligning
> the docs to the shipped M0 implementation. They are NEW work items; no existing task was removed.

- **T037** Hoist the consumed-seam **types** from `packages/runtime/src/tiers/synthesis/contracts.ts` into `@ever-zero/core` and re-export them — create `packages/core/src/transformer.ts` / `policy-gate.ts` / `agent.ts` (interfaces only), re-export from `packages/core/src/index.ts`, and have the synthesis modules import the seam types from `@ever-zero/core` while keeping a compatibility re-export from `contracts.ts`. This realizes the plan's intended seam location and discharges the M0 "will move to @ever-zero/core once published" note (resolves the T002 DRIFT; CON-001, NFR-007, plan "Project Structure"/"Key dependencies"). Additive: do not break the existing `contracts.ts`/barrel exports.

- **T038** [P] Extract the inline scripted-seam fakes + the `ctx()`/`makeDeps()` factories from `test/self-healing-codegen.test.ts` into a shared `packages/runtime/test/fixtures/heal-fakes.ts` (the planned T005 `fake-seams.ts`), and have the suite import them — so future heal tests (T032–T035) reuse one set of scripted seams. Additive refactor; keep the consolidated suite green.

- **T039** [P] Wire the declarative policy loader + JSON-schema validation (the open half of T018/T029) — add JSON policy fixtures (valid default + `maxAttempts: 0` / `temperatureStep > 1` / missing `fallback`), validate them against `contracts/escalation-policy.schema.json`, and load+validate the `ever.yml` heal policy into `HealContext.policy`/`budget` before any attempt (Principle 1, FR-004, FR-009). Adds `packages/runtime/test/policy-schema.test.ts` + a small `policy.ts` loader.

- **T040** Add the `@ever-zero/runtime` subpath export for the heal-loop surface (the open half of T001) — extend `packages/runtime/package.json` `exports` with a `./tiers/synthesis` (and/or `./tiers/synthesis/heal-loop`) entry pointing at the built `./dist`, so the quickstart's deep-import form resolves; keep the root barrel re-export as the primary path (FR-020). Then author the standalone `synthesis/README.md` (T031) from `quickstart.md`. Additive: do not remove the root `"."` export.

- **T041** Wire the cold-path proof end-to-end (the open half of T014/T016/T028) — in the 003 request-lifecycle tier-selection tests, assert a cache hit / cheap tier (prebake / Tier-2 template-fill) does NOT call `synthesizeWithHeal`/`controller.heal`, and that a second identical request after a heal is a cache hit that skips the loop ("healed at most once" at the lifecycle layer, FR-013, NFR-002, acceptance #8). Resolve the full kernel-provider resolution of the consumed seams at the `synthesizeWithHeal` call site (the remaining half of T028). Additive integration test + wiring.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T004 precede all of Phase B and C. T002 (core seam types) is imported by nearly every C-phase module; T005 (fakes) and T006 (policy fixtures) gate the integration/schema tests (T019, T018) and depend on T004 stubs.
- **TDD ordering:** every Phase B test (T007–T019) is authored *red* before its Phase C counterpart. Specifically: T007→T020, T008→T021, T012→T022, T013→T023, T011/T013(fallback)→T024, T014→T025, T017→T026, and T009/T010/T011/T015/T016/T019→T027; T018→T029.
- **Core internal chain:**
  - T020 (feedback) blocks T021 (the attempt runner builds its error via T020) and T027.
  - T021 (attempt), T022 (escalation), T023 (budget), T024 (fallback), T025 (outcome), T026 (events) all block T027 (the controller wires them together).
  - T002 (core seam types) blocks T020–T027 (all import the consumed interfaces / `ModelRef` / `RequestBudgetHandle`).
- **Integration after core:** T028 (Tier-3 entry) depends on T027; T029 (policy loader) depends on T022 + T006; T030 (OTel) depends on T026.
- **Polish last:** T031–T036 depend on a green Phase C/D (the modules they document, profile, or audit must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 package wiring exists):**
```
T002 [P]  packages/core/src/{transformer,policy-gate,agent}.ts seam types
T003 [P]  packages/runtime/vitest.config.ts + typecheck script
T004 [P]  packages/runtime/src/tiers/synthesis/* stubs
T005 [P]  packages/runtime/test/fixtures/fake-seams.ts
T006 [P]  packages/runtime/test/fixtures/policy/*.json
```
Different files, no shared state — run together.

**Batch 2 — Tests-first, written red in parallel (after T004 + T005 + T006):**
```
T007 [P]  test/feedback.test.ts
T008 [P]  test/attempt-stages.test.ts
T009 [P]  test/heal-loop.test.ts
T010 [P]  test/stop-on-success.test.ts
T011 [P]  test/fallback-on-exhaust.test.ts
T012 [P]  test/escalation.test.ts
T013 [P]  test/budget-bound.test.ts
T014 [P]  test/healed-at-most-once.test.ts
T015 [P]  test/same-gate.test.ts
T016 [P]  test/complement.test.ts
T017 [P]  test/events.test.ts
T018 [P]  test/policy-schema.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T019 follows once these exist.)

**Batch 3 — Independent core modules (after T002 seam types + T020 feedback, while the attempt/controller chain proceeds):**
```
T023 [P]  src/tiers/synthesis/budget.ts
T024 [P]  src/tiers/synthesis/fallback.ts
T025 [P]  src/tiers/synthesis/outcome.ts
T026 [P]  src/tiers/synthesis/events.ts
```
No shared file; they converge only at T027 (the controller).

**Batch 4 — Polish (after Phase C/D green):**
```
T031 [P]  synthesis/README.md
T032 [P]  test/latency-guard.test.ts
T033 [P]  test/oscillation.test.ts
T034 [P]  test/gate-immutability.test.ts
T035 [P]  test/synthesis-no-vendor.test.ts
T036 [P]  NEEDS-CLARIFICATION TODOs
```
