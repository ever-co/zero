# Quickstart — Self-healing compile loop for Tier-3 codegen

**Feature**: `029-self-healing-codegen` · **Plan**: ./plan.md

How a developer exercises and verifies the heal loop once the controller is built in
`packages/runtime` (the Tier-3 synthesis path). Everything here maps to an acceptance scenario in
`./spec.md` and a design-doc section (§9.3, §9, §58, §25, §26). The goal is to prove the pipeline
is a **bounded retry loop** that re-prompts with the exact error, escalates, falls back safely on
exhaustion, and heals each artifact at most once — without ever bypassing the policy gate.

---

## 0. Prerequisites

- Node ≥ 24 (Active LTS) — Appendix L.1.
- The workspace built: `pnpm -w build`.
- A Tier-3-capable runtime: the `Transformer` (Oxc default, §9.3), the `PolicyGate` (016/§58),
  the sandbox (016/§9.4), an `AgentProvider` (007/§9), and a per-request budget (003/§25) all
  resolved through the kernel (001). For testing, each seam can be a fake that returns scripted
  outcomes.
- The heal policy from `contracts/escalation-policy.schema.json` (defaults: `maxAttempts: 3`,
  `temperatureStep: 0.1`, `modelBumpEnabled: false`, `fallback.onExhaustion: tier-2-template`).

---

## 1. Wire the controller to its seams (no vendor referenced)

The controller orchestrates the consumed seams; it imports only their interfaces (NFR-007).

> **Import path (AS SHIPPED).** The `@ever-zero/runtime` package exports only its root (`exports: { "." : … }`),
> so import the heal-loop surface from the package root, not a deep subpath:
> `import { createHealController } from '@ever-zero/runtime';` (the runtime root `index.ts` re-exports the
> whole 029 surface — FR-020). Inside the package the modules import from `./tiers/synthesis/index.js`
> / `../src/index.js` (see `test/self-healing-codegen.test.ts`).

```ts
import { createHealController } from '@ever-zero/runtime';

// AS SHIPPED, createHealController accepts an optional second arg `baseModel: ModelRef` (FR-019);
// omit it to escalate from the default pinned base model { id: 'base', version: '1' }.
const controller = createHealController({
  regenerate,   // AgentProvider — generate(intent, params, feedback?)  (007)
  transpile,    // Transformer (Oxc)  — transpile(source)               (§9.3)
  policyGate,   // PolicyGate         — gate(js, profile)               (016/§58)
  sandbox,      // Sandbox            — load(js)                        (016/§9.4)
  cache,        // Cache + promotion  — put(artifact)                   (003/§8)
  fallback,     // Tier-2 / DSL       — select(intent, reason)          (003/§8)
  emit,         // OTel sink          — emit(HealEvent)                 (017/§76.2)
});
```

---

## 2. Heal a transpile failure in one retry (FR-001, FR-002, acceptance #1)

Script the Agent to emit code that fails Oxc transpile on attempt 1 and valid code on attempt 2.
Assert the model was re-prompted with the **exact** transpile error.

```ts
const outcome = await controller.heal(intent, ctx);

expect(regenerate.calls[1].feedback).toMatchObject({
  stage: 'transpile',
  message: expect.stringContaining('Unexpected token'),
  location: expect.objectContaining({ line: expect.any(Number) }),
  span: expect.any(Object),                 // the offending source span (§9.3)
});
expect(outcome.kind).toBe('healed');
expect(outcome.attempts).toBe(2);
```

---

## 3. The same loop catches validate + sandbox-load failures (FR-003, FR-014, acceptance #2, #3)

A validation failure feeds the loop and carries the **failing rule** (FR-014); a sandbox-load
failure feeds it too.

```ts
// validate failure (§58)
expect(regenerate.calls[1].feedback).toMatchObject({
  stage: 'validate',
  ruleId: expect.any(String),               // e.g. 'banned-pattern' rule (016 reject reason)
  rejectReason: 'banned-pattern',
});

// sandbox-load failure (§9.4)
expect(regenerate.calls[1].feedback).toMatchObject({ stage: 'sandbox-load' });
```

All three stages (transpile / validate / sandbox-load) re-enter the **same** generation loop.

---

## 4. Escalate temperature, optionally model (FR-005, acceptance #4, #10)

Each retry raises temperature by `temperatureStep`; the final attempt MAY bump the model (off by
default).

```ts
expect(regenerate.calls[0].params.temperature).toBeCloseTo(0.2);  // base
expect(regenerate.calls[1].params.temperature).toBeCloseTo(0.3);  // +0.1 (LLMloop)
expect(regenerate.calls[2].params.temperature).toBeCloseTo(0.4);  // +0.1

// modelBumpEnabled: false (default) -> same model on every attempt (preserves the §25 model-version key)
expect(new Set(regenerate.calls.map(c => c.params.model.version)).size).toBe(1);
```

> RESOLVED (Governance, Spec Clarification #1/#5): `modelBumpEnabled` is **DEFAULT OFF** — the
> retry stays on the same model so the model-version / golden-snapshot key is preserved (asserted
> above). The stronger-model final attempt is **opt-in**; when enabled and the final attempt uses
> `finalAttemptModel`, the **escalated model-version is recorded in the cache key** of the healed
> artifact (FR-005a/FR-009a), so the snapshot stays pinned (to the escalated model) and a base-model
> request does not falsely hit it — reproducibility is never silently broken.

---

## 5. Stop on the first success — no wasted attempts (FR-006, acceptance #5)

When attempt 1 passes all three stages, the loop is a single pass; `kind` is `first-pass`, not
`healed`, and no retry is issued.

```ts
const outcome = await controller.heal(goodIntent, ctx);
expect(outcome.kind).toBe('first-pass');
expect(outcome.attempts).toBe(1);
expect(regenerate.calls.length).toBe(1);     // no retry on the common Tier-3 success path
```

---

## 6. Fall back safely on exhaustion — never broken code (FR-007, acceptance #6)

Script every attempt to fail. After `maxAttempts`, the loop falls back to the constrained DSL /
Tier-2 template and serves *that* — the last failing artifact is never shipped.

```ts
const outcome = await controller.heal(hardIntent, ctx);
expect(outcome.kind).toBe('fallback');
expect(outcome.fallback.reason).toBe('attempts-exhausted');
expect(outcome.fallback.kind).toBe('tier-2-template');   // valid by construction (§9, §9.3)
// the served render is the template; no broken Tier-3 code reaches the client (NFR-001)
```

**Also shipped — the degenerate-error short-circuit (FR-016).** If a failing attempt's error is
*not repromptable* (a generic/empty message, or a `validate` error with no `ruleId`/`rejectReason`),
the loop short-circuits straight to the fallback rather than blind-resampling — `generate` runs once,
not N times. (A missing `location`/`span` alone does NOT short-circuit; a specific message still
re-prompts.)

```ts
// a generic message ('error') is not repromptable -> fallback after a single generation
const outcome = await controller.heal(intentThatFailsGeneric, ctx);
expect(outcome.kind).toBe('fallback');
expect(regenerate.calls.length).toBe(1);   // no blind resample (FR-016)
```

---

## 7. Stay inside the per-request budget (FR-008, NFR-004, acceptance #7)

If the §25 budget would be exceeded before `maxAttempts`, the loop stops **early** and falls back.
The loop reads the budget *before* each attempt.

```ts
ctx.budget.requestBudget.wouldExceed = () => true;   // budget consumed after attempt 1
const outcome = await controller.heal(intent, ctx);
expect(outcome.kind).toBe('fallback');
expect(outcome.fallback.reason).toBe('budget-exhausted');
expect(regenerate.calls.length).toBeLessThan(ctx.budget.maxAttempts);  // stopped early
```

---

## 8. Healed at most once — second request hits the cache, no loop (FR-009, NFR-002, acceptance #8)

A healed artifact is cached and promoted like a first-pass one. The second identical request is a
cache hit on the cheap path and **never enters the heal loop**.

```ts
const first  = await controller.heal(intent, ctx);   // healed at attempt 2; cache.put called
expect(cache.put).toHaveBeenCalledWith(first.artifact);

// second identical request is served from cache BEFORE Tier-3 is reached (003 cache-first path)
const served = await runtime.handle(sameRequest);    // cache hit
expect(served.fromCache).toBe(true);
expect(regenerate.calls.length).toBe(2);             // unchanged — the loop did NOT run again
```

---

## 9. Constrained decoding + heal loop are complements (FR-010, acceptance #9)

Constrained decoding (§9) makes most output valid by construction — so most generations never
enter the loop. The loop only catches the semantic residue (parses but does not compile).

```ts
// structurally-valid TS that fails to type-check enters the loop and is healed:
expect(parses(initialSource)).toBe(true);            // grammar guaranteed it parses (§9)
expect(outcome.kind).toBe('healed');                 // the heal loop made it compile (§9.3)
// a cheap-tier (template-fill) response never touches the controller (FR-013):
expect(controller.heal).not.toHaveBeenCalled();       // for a Tier-2 path
```

---

## 10. Every attempt passes the SAME gate — no bypass (FR-011, NFR-003, acceptance #12)

A retry changes *which code* is produced, never *what is permitted*. The profile is immutable
across attempts; the gate is called on every attempt.

```ts
expect(policyGate.gate).toHaveBeenCalledTimes(regenerate.calls.length);
const profilesUsed = policyGate.gate.mock.calls.map(c => c[1].name);
expect(new Set(profilesUsed).size).toBe(1);          // same profile every attempt — never loosened
```

---

## 11. Observability — heal-rate and fallback-rate are measurable (FR-012)

Every attempt and fallback emits a `HealEvent`, so the heal-rate and fallback-rate are derivable
(017/§76.2) — retries are never silent.

```ts
const events = emit.mock.calls.map(c => c[0]);
expect(events.filter(e => e.kind === 'attempt').length).toBeGreaterThan(0);
expect(events.some(e => e.kind === 'healed' || e.kind === 'fallback' || e.kind === 'first-pass')).toBe(true);
// healRate = healed / (healed + fallback); fallbackRate = fallback / total — both computable here
```

---

## Done — what you have proven

- The Tier-3 pipeline is a **bounded retry loop**, not a single pass (§2).
- All three failure stages (transpile, validate, sandbox-load) feed the **same** loop with the
  **exact** error — message + location + span + failing rule (§2, §3).
- Retries **escalate** temperature (and optionally model), and the loop **stops on first success**
  (§4, §5).
- On exhaustion the loop **falls back** to the constrained DSL / Tier-2 template — never broken
  code, never unbounded (§6) — and stays **inside the §25 budget** (§7).
- A healed artifact is **healed at most once**: cached, promoted, and hit on the next request
  (§8).
- The loop **complements** constrained decoding and applies only to the Tier-3 escape hatch (§9).
- Every retry passes the **same policy gate**; no retry bypasses it (§10), and every attempt is
  **observable** (§11).

These collectively satisfy the spec's Review & Acceptance Checklist for `029-self-healing-codegen`.
