---
title: Self-Healing Codegen
sidebar_position: 6
---

# Self-Healing Codegen

When a [Tier-3 synthesis](./render-tiers.md) has to emit real component **code** (not just a declarative plan), that code must actually compile, clear the [§58 policy gate](./policy-gate-and-sandbox.md), and load in a sandbox before it can ever reach a browser. A model does not always get that right on the first try. So the Tier-3 codegen path is not a single pass — it is a **bounded self-healing loop**: on any failure the Agent is re-prompted with the *exact* error and regenerates, until it succeeds or a budget binds, at which point the runtime falls back to a safe render. **Broken code is never served** (Constitution [Principle 3](./the-constitution.md) — deterministic output).

This loop lives entirely in `@ever-zero/runtime` (`packages/runtime/src/tiers/synthesis/`) and runs **only on the cold Tier-3 miss path** — a cache hit or a cheaper tier never reaches it.

## The attempt pipeline

One attempt runs four stages, short-circuiting to the first one that fails (`packages/runtime/src/tiers/synthesis/attempt.ts`):

```
generate → transpile → §58 gate (validate) → sandbox-load
```

1. **Generate** — the Agent produces component source. On a *retry*, the exact prior `CompileError` is appended to the prompt so the model repairs the actual failure rather than blindly resampling.
2. **Transpile** — the source is transpiled (Oxc by default); a transpile diagnostic fails the attempt.
3. **§58 gate (validate)** — the transpiled JS clears the [policy gate](./policy-gate-and-sandbox.md) under an **immutable safety profile**. A retry never widens capability or bypasses the gate.
4. **Sandbox-load** — the JS loads in the bounded sandbox ([the `node:vm` default](./policy-gate-and-sandbox.md#the-bounded-sandbox)); a load failure feeds the loop.

If all four pass, the attempt returns the compiled artifact.

## The bounded loop

`createHealController(deps).heal(intent, ctx)` (`heal-loop.ts`) drives those attempts as a retry loop:

- **Dual bound.** The loop stops at **N ≈ 3 attempts** *and* the per-request **§25 budget** — whichever binds first. `DEFAULT_HEAL_ATTEMPTS` is `3` (`codegen.ts`); the budget is checked *before* each attempt so the loop stops early rather than overrunning.
- **Escalation.** Each retry escalates generation parameters (temperature `+δ`; an optional model bump on the final attempt) so a re-prompt actually explores something new.
- **Re-prompt only on a usable diagnostic.** If a prior error carries no specific, repromptable message, the loop short-circuits straight to the fallback instead of resampling blind.
- **The gate is constant.** Every attempt passes the **same immutable §58 profile** — a retry can never become a privilege-escalation path.
- **Healed at most once.** A passing artifact is cached *and* promoted exactly like a first-pass render, so the next request for the same shape is a cheap-tier hit.

A `HealEvent` is emitted per attempt and per fallback for observability, and `heal` **never throws** on a generation failure — it falls back.

## Fallback — never broken code

When the attempts are exhausted (or the budget binds), the controller does **not** error the request. It falls back to the constrained DSL / a [Tier-2 template-filled render](./render-tiers.md) — a real, grounded plan — so a model that cannot produce compilable code degrades to a simpler page instead of a 500. This is the same *degrade-don't-fail* discipline the render tiers use.

## What triggers a re-run

The bridge (`codegen.ts`) is **inert for a well-formed plan**: a valid render plan lowers to a compilable `react/jsx-runtime` component (the [Render IR → TSX lowering](./synthesis-and-codegen.md), `lowerPlanToTsx`), which transpiles, clears the gate, and loads on attempt 1 — a `first-pass` outcome, with the streamed render unchanged. The loop **engages** only on a *genuine* failure: a malformed plan that lowers to source which truly cannot compile, or a plan that lowers to ambient-authority / off-allowlist code the §58 gate rejects. There is no synthetic "force-heal" marker — the failure is real, so the re-run is real.

The outcome is reported back to the caller as one of `first-pass` | `healed` | `fallback`, so you can observe whether the loop ran and re-ran.

## Related

- [Render Tiers & the Promotion Loop](./render-tiers.md) — where Tier-3 synthesis sits, and how a healed artifact is promoted down the cheap chain.
- [The §58 Policy Gate & Bounded Sandbox](./policy-gate-and-sandbox.md) — the gate every attempt clears and the isolate it loads into.
- [Agentic Primitives](./agentic-primitives.md) — the render-time tool loop, which shares the same bounded-then-degrade shape.
