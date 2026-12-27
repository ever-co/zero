# Phase 0 Research — Self-healing compile loop for Tier-3 codegen

**Feature**: `029-self-healing-codegen` · **Plan**: ./plan.md · **Spec**: ./spec.md

All decisions are grounded in the design doc: §9.3 (the
`model emits TS/JSX → Oxc transpile → validate → sandbox → cache` pipeline, and its
"Self-healing on compile failure" sub-paragraph), §9 keystone ("Constrained decoding is
the keystone", and "Validate, then repair, then fall back"), §58 (the policy gate
before compile), §25 (the latency & cost budget), §26 (risk register row),
§65.1 (In scope — MVP). And the design
section (b) "Self-healing LLM codegen loops" (LLMloop arxiv 2603.23613; Self-Debug, Chen et al.
2023, arxiv 2304.05128). Nothing here is invented; genuine gaps are marked
`[NEEDS CLARIFICATION]`.

---

## D1 — The loop shape: single pass → bounded retry, three stages feeding one loop

**Decision.** The Tier-3 pipeline becomes a bounded retry loop. One **attempt** is
`generate → Oxc transpile → AST/policy validate (§58) → sandbox load`. A failure at **any** of
the three checked stages (transpile, validate, sandbox-load) re-enters generation with the error
fed back. The loop stops the instant an attempt passes all three, and stops at the latest after
N attempts (D4). It is a single loop, not three separate ones.

**Rationale.** §9.3 makes the pipeline diagram a loop with a single back-edge: "on failure:
re-prompt with the exact error (bounded retry, N≈3)", and the sub-paragraph states "If Oxc
transpile, AST/policy validation (§58), or sandbox load fails, Ever Zero re-prompts … and
regenerates — looping until it compiles or a retry budget is exhausted." All three failure
sources share one re-prompt-and-regenerate path. LLMloop's loop 1 "attempts
compilation and [error] details (location and type) are fed back … This loop continues until the
code compiles successfully or a set limit is reached" — the compilation loop alone lifted pass@1
71.65→76.40% and pass@10 76.22→90.24%, the single largest contributor. Satisfies FR-001, FR-003,
FR-006, and acceptance #1, #2, #3, #5.

**Alternatives considered.** Three independent loops (one per stage) — rejected: §9.3 draws one
back-edge; a transpile fix may introduce a validation error, so the stages must share state and a
single budget. A single retry with no stage distinction — rejected: FR-014 needs the feedback to
name *which* stage failed so the model targets the real constraint.

---

## D2 — Error feedback: the exact diagnostic (stage + message + location + offending span + rule)

**Decision.** On each failure the loop re-prompts with the **exact** error: the failing **stage**
(transpile / validate / sandbox-load), the diagnostic **message**, the **location**, the
**offending source span**, and — for a validation failure — the **failing policy-rule id**
(§58 reject reason). Not a generic "it failed."

**Rationale.** §9.3: "re-prompts the model with the **exact** compiler/validator error (message,
location, offending span)." The design: "Teaching Large Language Models to Self-Debug" (Chen et
al., 2023; ICLR 2024) shows error-message + execution feedback improves accuracy up to +12% and
"can match or outperform baselines that generate more than 10× candidate programs" — the
feedback's *specificity* is what makes the loop sample-efficient and beats brute-force
resampling on cost. LLMloop feeds back "location and type." This specificity is the load-bearing
input of the whole feature. Satisfies FR-002, FR-014, and acceptance #1, #2.

**Alternatives considered.** A boolean pass/fail re-prompt — rejected: discards the highest-yield
signal; degrades to blind resampling (the 10× brute-force the cited work beats on cost).
Whole-file diff feedback — rejected: §9.3 specifies message+location+span, the minimal targeted
context; a full diff is unnecessary and dilutes the prompt.

**Open.** [NEEDS CLARIFICATION: if the transpiler/validator emits a failure with **no usable
location/span** (an internal crash, not a diagnostic), does the loop still re-prompt with the
partial error or short-circuit to fallback? §9.3 assumes a usable diagnostic. Spec
Clarification #3.] **Shipped default (FR-016, pending ratification):** `isRepromptable(error)`
(`feedback.ts`) re-prompts whenever the **message is specific** — a missing `location`/`span` does
NOT block the re-prompt; only an empty/generic message (`""`/`"error"`/`"failed"`/`"it failed"`/
`"unknown error"`) short-circuits to fallback, and a `validate` error additionally requires a
`ruleId`/`rejectReason`. The controller's short-circuit lives in `heal-loop.ts`.

---

## D3 — Escalation policy: temperature +δ per attempt; optional stronger-model bump on the final attempt

**Decision.** Each retry escalates generation parameters: **temperature** is raised slightly on
each subsequent attempt; the **final** attempt MAY escalate to a **stronger model**. The escalation
is a small declarative policy (N, temperature increment δ, model-bump toggle), not hard-coded
logic.

**Rationale.** §9.3: "escalating temperature and/or model on later attempts." The design:
LLMloop "bumps temperature +0.1 per failed retry" specifically "to escape repeated identical
errors" — i.e. the temperature ramp is the mechanism that breaks the rut where the model returns
the same broken output each time (acceptance #10). A stronger model on the last attempt is the
final lever before fallback. Satisfies FR-005 and acceptance #4, #10.

**Alternatives considered.** Fixed parameters across attempts — rejected: a deterministic regen
at the same temperature tends to reproduce the same error (LLMloop's stated motivation). Escalate
the model on *every* attempt — rejected: cost; §9.3 says "on later attempts," and the model is the
expensive lever reserved for the last resort.

**Resolved (Governance, Spec Clarification #1/#5).** Model bump is **DEFAULT OFF**: the retry stays
on the same model (temperature-only), so the `(intent, data-version, model-version, seed)`
determinism / golden-snapshot key is preserved by construction. The stronger-model final attempt
that §9.3 permits ("and/or model") is **opt-in**; when used, the **escalated model-version is
recorded in the cache key** of the resulting healed artifact, so the snapshot stays pinned (to the
escalated model) and a base-model request does not falsely hit it. The design's question ("does the
final attempt escalate to a stronger model, or stay on the same route to preserve
determinism/eval reproducibility?") is answered: stay on the same route by default; escalation is an
explicit, separately-keyed opt-in — reproducibility is never silently broken.

---

## D4 — The dual bound: N≈3 attempts AND the per-request §25 budget, whichever binds first

**Decision.** The loop is bounded **twice**: by a small attempt-count cap **N (≈3)** and by the
**per-request latency + cost budget** (§25). Before each attempt the loop reads the remaining
budget; if the next attempt would exceed it, the loop stops early. Whichever bound is reached
first ends the loop.

**Rationale.** §9.3: "looping until it compiles or a **retry budget** is exhausted" and "The loop
runs **inside** the per-request budget (§25)." §65.1: "bounded retries (N≈3)." §26 risk row:
"self-healing compile loop bounded by the per-request budget (§9.3)." The attempt count keeps the
loop finite even on cheap/local models; the §25 budget keeps it from blowing latency/cost on the
tail. Satisfies FR-004, FR-008, NFR-004, and acceptance #6, #7.

**Alternatives considered.** Count-only bound — rejected: N cheap attempts could still exceed the
latency/cost cap on a slow path (§25). Budget-only bound — rejected: §9.3/§65.1 explicitly name
N≈3; a pure-budget loop could spin many tiny attempts. The dual bound honors both.

**Open.** [NEEDS CLARIFICATION: when N and the budget **disagree** (budget allows more than N, or N
allows more than the budget), which is authoritative? The design: "fixed N=3 … vs budget-driven?"
Spec Clarification #2. The conservative reading — whichever binds first — is the default here.]
**Shipped default (FR-017, pending ratification):** `checkBudget(...)` (`budget.ts`) evaluates the
gate **before each attempt** with the **§25 budget checked first** (`budget-exhausted` if
`requestBudget.wouldExceed(next)`, even within the attempt count), then `attempts-exhausted` when
`index > maxAttempts`. The pre-attempt placement means the gate also runs on attempt 1, so a request
that arrives with no budget falls back immediately and never calls `generate`. The declarative
`budgetBinding` knob defaults to `whichever-binds-first`.

---

## D5 — Fallback on exhaustion: the constrained DSL / Tier-2 template, valid by construction

**Decision.** On exhaustion (N reached or budget consumed without a passing artifact) the loop
falls back to the **constrained DSL / Tier-2 template** — the safe path that is valid by
construction — and serves that. Never broken code; never an unbounded loop. This reuses the
existing template-fallback path (Tier-2, §8), which the loop **selects**; it does not build the
template.

**Rationale.** §9.3: "on exhaustion it falls back to the constrained DSL / Tier-2 template rather
than shipping broken code." §9 "Validate, then repair, then fall back": "persistent failure falls
back to a safe hand-written template. The user never sees a broken render." §26 risk row:
"template fallback on exhaustion." The DSL/Tier-2 path is valid by construction (constrained
decoding, §9, Principle 3), so the fallback always yields a bounded, on-brand render. Satisfies
FR-007, NFR-001, and acceptance #6, #7.

**Alternatives considered.** Ship the last (failing) artifact — rejected: violates Principle 3
(probabilistic output reaching the client) and §9.3 ("rather than shipping broken code").
Block/error the request — rejected: §9 "the user never sees a broken render"; the fallback is
graceful degradation, not failure.

---

## D6 — Healed at most once: cache + promote the healed artifact exactly as a first-pass one

**Decision.** A **healed** artifact (a passing attempt at k>1) is cached and promoted (§8:
Tier-3 → 1 → 2 → 0) **identically** to a first-pass artifact. The loop runs only on the cold,
novel path; a subsequent identical request hits the cached artifact with no heal loop. The "compiled
at most once" promise extends to "**healed at most once**."

**Rationale.** §9.3: "The healed artifact is cached and promoted — healed at most once" and the
pipeline caption "compiled at most once (and **healed at most once** — the retry loop runs only on
the cold, novel path)." §8/§10 own caching + promotion; the loop hands them the passing artifact
keyed by (intent, data-version, model-version, seed, kitVersion). Satisfies FR-009, NFR-002, and
acceptance #5, #8.

**Alternatives considered.** Re-heal on every miss — rejected: defeats the whole cache-first
economics (Principle 4, §25); §9.3 is explicit it runs "only on the cold, novel path." A separate
"healed" cache namespace — rejected: a healed artifact is just a Tier-3 artifact; it keys into the
same cache so a later request hits it normally.

**Resolved (Governance, Spec Clarification #5; tied to D3).** The number of attempts and a
temperature-only heal do NOT participate in the cache key — a temperature-only healed artifact keys
**identically** to a first-pass artifact at the same (intent, data-version, model-version, seed,
kitVersion). The only key-affecting escalation is the opt-in stronger-model final attempt: when it
produced the artifact, the **escalated model-version** is the model-version in the key (not the base
one). This is by design — a base-model request should NOT hit an escalated-model artifact; the
snapshot stays pinned to whichever model produced it, so reproducibility is preserved rather than
silently broken (FR-009a).

---

## D7 — Complement, not substitute: the loop is the second line of defense behind constrained decoding

**Decision.** The heal loop is the **second** line of defense. Constrained decoding (§9) stays the
first line and the keystone: it makes most output structurally valid by construction, so most
generations never enter the loop. The loop catches only the **semantic residue** that surfaces at
compile/validate time (TS/TSX that parses but does not type-check / pass the gate / load).

**Rationale.** §9 keystone: "Constrained decoding guarantees the output **parses**; it cannot
guarantee generated TS/TSX **compiles**. The self-healing compile loop (§9.3) closes that gap —
together they make code-gen stable enough to cache, test, and trust." §9.3: "It **complements**
constrained decoding (§9): the grammar makes output structurally valid; the heal loop fixes the
semantic residue that only surfaces at compile time." The design: "Constrained decoding and the
repair loop are **complements, not substitutes** … constrained-decode to make most output valid by
construction, then **repair-on-failure** for the Tier-3 code-gen escape hatch." Satisfies FR-010,
NFR-006, and acceptance #9.

**Alternatives considered.** Replace constrained decoding with the heal loop — rejected: §9 names
constrained decoding the keystone and Principle 3 makes it mandatory; the loop is bounded
repair, not the primary guarantee. Apply the loop to all tiers — rejected: cheap tiers are valid
by construction and never enter the loop (FR-013).

---

## D8 — Seam boundaries: the loop orchestrates, it does not re-implement

**Decision.** This feature owns the **heal-loop controller**, the **error-feedback contract**, the
**escalation policy**, and the **budget/fallback boundary**. It **consumes** (never re-implements):
the **Transformer** (Oxc transpile result, §9.3 / §30), the **PolicyGate** (`GateReject` reason +
ruleId, §58 / 016), the **sandbox** (load result, §9.4 / 016), the **AgentProvider** (regenerate
with feedback, §9 / 007), the **budget** subsystem (§25 / §76.5 / 003), and the **cache +
promotion** loop (§8 / §10 / 003). The loop imports only their **interfaces** (from `@ever-zero/core`),
so it carries no vendor.

**Rationale.** §30: Oxc sits behind a swappable `Transformer` provider; §58/016 own the gate;
§9.4/016 own the sandbox; §25/003 own the budget; §8/003 own cache + promotion; §9/007 own the
Agent + constrained decoding. CON-001 / NFR-007 require the loop to orchestrate these seams and
stay vendor-free (§43: "the core carries no vendor dependency"). Satisfies CON-001, NFR-007,
Principle 8.

**Alternatives considered.** Fold transpile/gate/sandbox into the loop — rejected: duplicates
swappable seams and bakes vendors (Oxc, a gate impl) into the controller, violating Principle 8.
Make the loop a plugin — rejected: it is core miss-path request-lifecycle logic (`packages/runtime`,
§75.3), not a swappable capability; the seams it calls are the plugins.

---

## Open items routed to Governance (genuine doc gaps)

- **[RESOLVED — Governance] Model-bump default & reproducibility key.** §9.3 permits a stronger-model
  bump on the final attempt; §25 names model-version a determinism/cache key. **Decision: DEFAULT
  OFF** — the retry stays on the same model (temperature-only), preserving the key by construction;
  the stronger-model final attempt is opt-in and, when used, the **escalated model-version is
  recorded in the cache key** (so the heal is re-hit only under the same escalation, never falsely by
  the base model). Reproducibility is never silently broken. Spec Clarification #1, #5; FR-005a,
  FR-009a. (D3, D6.)
- **[NEEDS CLARIFICATION — shipped default in place] N vs budget authority.** N≈3 (§9.3/§65.1) and
  the §25 budget can disagree; which is authoritative? Default: whichever binds first. Spec
  Clarification #2. (D4.) **Shipped:** `checkBudget` checks the budget first, then the attempt count
  (FR-017); awaiting Governance ratification.
- **[NEEDS CLARIFICATION — shipped default in place] Minimum error detail to re-prompt.** A span-less
  failure (internal crash, not a diagnostic): re-prompt with the partial error, or short-circuit to
  fallback? Spec Clarification #3. (D2.) **Shipped:** `isRepromptable` re-prompts on any *specific*
  message (span optional), short-circuits a generic/ruleless one (FR-016); awaiting ratification.
- **[NEEDS CLARIFICATION — shipped default in place] Partial-failure UX for background routes.** A
  background-tail route (instant-home flow) exhausting its heal budget → silent fallback vs flagged
  "needs review" vs a journal entry (013)? The design. Spec Clarification #4. **Shipped:**
  `synthesizeWithHeal` returns the `fallback` outcome unchanged for a non-blocking
  `{ state: 'fell-back' }` (030) projection; the "needs review"/journal surfacing is still deferred.
- **[RESOLVED] Unit-test runner.** The design doc names no specific unit-test runner; Vitest is
  chosen for consistency with the Vite 8 substrate (Appendix L.1), not from the doc. **Shipped:** the
  suite runs on Vitest 2.x (`packages/runtime` devDep) as one consolidated file
  `test/self-healing-codegen.test.ts`.

---

## Known gaps / follow-ups (spec↔code drift observed during this docs-alignment pass)

These are **documentation-only** observations recorded per the docs-only pass discipline; no code was
changed. Each is a tracked follow-up, not a defect that breaks the shipped behavior.

1. **Seam types not yet hoisted to `@ever-zero/core`.** Plan "Project Structure" / "Key dependencies" and
   tasks T002 place the `Transformer` / `PolicyGate` / `AgentProvider` seam *interfaces* in
   `packages/core/src/{transformer,policy-gate,agent}.ts`. Those files do **not** exist today; the M0
   implementation mirrors all seam shapes into `packages/runtime/src/tiers/synthesis/contracts.ts`
   (with an explicit "will move to / re-export from @ever-zero/core once published" note). The shapes are
   vendor-free interfaces exactly as planned, so NFR-007 holds — this is a *location* follow-up
   (publish-time move + re-export), not a behavioral gap. Plan, tasks (T002, T036) and data-model now
   document the shipped location; the move is the open follow-up.

2. **Contracts consolidated, tests consolidated.** In code, `contracts/compile-error.ts` and
   `contracts/heal-loop.ts` are mirrored into one `contracts.ts`, and the planned per-concern test
   split (`heal-loop.test.ts`, `feedback.test.ts`, …) ships as one `self-healing-codegen.test.ts`.
   Faithful coverage of every planned assertion is present; the split is the (optional) follow-up.

3. **Clarifications #2/#3/#4 ship with defaults ahead of Governance ratification.** `checkBudget`
   (budget-first), `isRepromptable` (specific-message gate), and `synthesizeWithHeal` (pass-through
   fallback) encode working defaults (now spec FR-016/FR-017 + edge-case notes). Governance should
   ratify or override; until then the code is the de-facto decision and the markers remain open.

4. **Escalated-model cache-key comment lags the RESOLVED decision (latent, model bump DEFAULT OFF).**
   The spec (data-model "HealedArtifact", FR-009a, Clarification #5 RESOLVED) requires that when an
   opted-in stronger-model final attempt produced the artifact, `cacheKey.modelVersion` is the
   **escalated** model-version. The shipped `packages/runtime/src/tiers/synthesis/outcome.ts`
   `annotate()` (a) does not touch `cacheKey` at all and (b) carries a stale
   `TODO(NEEDS-CLARIFICATION … Clarification #5)` comment that says the artifact keys under the
   **BASE** model-version and routes it to Governance — which contradicts the now-RESOLVED FR-009a.
   Because `modelBumpEnabled` is DEFAULT OFF, the escalated path is not exercised, so this is a
   **latent code-comment + missing-stamp gap**, not a live behavioral defect. **Code follow-up (do
   NOT do in this docs pass):** when the model bump is opted in and used, stamp the escalated
   model-version onto `cacheKey.modelVersion` and refresh the comment to the RESOLVED FR-009a wording.
   Same stale-comment note applies to `escalation.ts` (`modelBumpEnabled` is RESOLVED OFF, not
   `[NEEDS CLARIFICATION default]`). Recorded per the docs-only discipline; no code changed.
