---
title: "Synthesis & Codegen: From Plan to Safe Code"
sidebar_position: 7
---

# Synthesis & Codegen: From Plan to Safe Code

[Tier-3 synthesis](./render-tiers.md) is where a genuinely novel request earns a model call. But the model does not return a finished page — it returns a **plan**: a typed json-render IR (a `PlanNode` tree). Most of the time that plan is projected straight to inert HTML by the kit. The interesting path is when synthesis has to emit real component **code**: the plan is first *lowered* to a `react/jsx-runtime` component, then *transpiled* to runnable JavaScript, then *loaded* into a bounded sandbox — and only an artifact that clears all three is ever cached or served. This page walks that lowering → transpile → sandbox spine (design-doc §9.3, spec 029-self-healing-codegen). The [self-healing loop](./self-healing-codegen.md) is what wraps these three stages in bounded retries; here we look at the stages themselves.

Everything below lives in `@ever-zero/runtime` (`packages/runtime/src/tiers/synthesis/`) and runs **only on the cold Tier-3 miss path** — a cache hit or a cheaper tier never reaches it (Constitution [Principle 4](./the-constitution.md)).

## Why lower a plan to code at all

Constrained decoding (Constitution [Principle 3](./the-constitution.md)) guarantees the model's output *parses* — it cannot guarantee that the TS/TSX it implies actually *compiles* or that the code is *safe to run*. The synthesis tier closes that gap by treating the plan as genuine source and running it through the same compile + policy + sandbox stages real code must survive. For that loop to be honest, the first input must be real component code, not a JSON dump of the IR — so the runtime **lowers** the plan to source deterministically (`lower-tsx.ts`).

One attempt runs four short-circuiting stages (`packages/runtime/src/tiers/synthesis/attempt.ts`, FR-001/FR-003):

```
generate → transpile → §58 gate (validate) → sandbox-load
```

The first one to fail stops the attempt and produces a typed `CompileError` carrying the failing stage — `transpile`, `validate`, or `sandbox-load` — which is exactly what the [self-healing loop](./self-healing-codegen.md) feeds back to the model on a retry.

## Stage 1 — codegen lowering (IR → TSX)

`lowerPlanToTsx(root)` (`lower-tsx.ts`) walks the validated `PlanNode` tree and emits a real, compilable React component **source string**. The module it produces imports `jsx`/`jsxs` from `react/jsx-runtime` (the one factory the §58 strict allowlist permits) and exports a single zero-arg function component:

```ts
import { jsx, jsxs } from "react/jsx-runtime";

export const Component = () => (
  jsxs("header", { children: [ jsx("h1", { children: "We're hiring" }), /* … */ ] })
);

export default Component;
```

The lowering mirrors the kit's inert-HTML shape (`@ever-zero/kit-html`) so the **same catalog vocabulary lowers to the same semantic elements** on both the HTML and the codegen surfaces. A frozen `ELEMENT_REGISTRY` maps each component `type` to a host element (and an optional heading tag that lifts the node's visible text into a real heading):

| Component | Host element | Heading |
|-----------|--------------|---------|
| `Hero` / `Banner` | `<header>` | `<h1>` |
| `Section` | `<section>` | `<h2>` |
| `Card` / `JobCard` | `<article>` | `<h3>` |
| `List` / `ItemList` / `JobsBoard` | `<ul>` | (children become `<li>`) |
| `Link` / `CTA` / `NavLink` | `<a>` | (recognized href → real `href`) |
| *anything else* | `<section>` | — |

A component absent from the registry lowers to the generic `<section>` carriage — so an unknown component never breaks codegen. The node's recognized text prop (`title`, `heading`, `label`, …, first present wins) becomes the heading or an inert text node; every other scalar prop rides as an inert `data-prop-*` attribute, exactly as the HTML renderer exposes it; an `<a>`'s recognized href (`href`, `url`, `to`, `link`) becomes a live `href`.

The lowering is **deterministic** (NFR-001, Principle 3): prop keys are sorted, every scalar is emitted as a stable JS literal, and `jsxs` is used for multiple children / `jsx` for one — so a fixed plan lowers to byte-identical source. No clock, randomness, or I/O.

### When the plan is malformed: a typed error, not a guess

The lowering is **total on a well-formed plan** and throws a typed `CodegenLoweringError` on a malformed one — a non-object IR, a missing/empty/non-identifier `type`, a missing `props`, a non-scalar prop value, or a non-finite number. The error carries the dotted IR `path` to the offending node (e.g. `children.0.children.2`) so the message is repromptable.

The bridge (`codegen.ts` `codegenSourceFor`) does **not** swallow that error and substitute a fake. It catches the `CodegenLoweringError` and emits source that **genuinely fails the transpile stage** — a module with an unterminated template literal whose lowering reason rides in a comment above it — so the heal loop re-runs on a real `transpile` failure, never a synthetic marker. (A legacy `__forceHeal` probe and `planIsMarkedBad` remain exported for stability but are no longer consulted; the failure is real, so the re-run is real.)

## Stage 2 — the transpile seam (TSX → CJS)

The lowered (or model-emitted) TS/TSX is compiled to runnable **CommonJS** by the transpile seam (`default-seams.ts` `defaultTranspile` / `compileToCjs`). CJS is the target on purpose: the bounded `node:vm` sandbox runs a bare context, where an ESM `export` cannot execute.

The seam resolves the best available backend **once** and memoizes it:

| Backend | When | Notes |
|---------|------|-------|
| `oxc-transform` | installed | the fast default; emits ESM, down-leveled to CJS |
| `typescript` | the bundled compiler | `transpileModule` with `jsx: react-jsx`, module `CommonJS` |
| `ts-strip` | no compiler dep | a conservative Node-builtin type-strip + ESM→CJS rewrite |

All three are creds-free and run with no network. A real syntax error surfaces as a typed `transpile` `CompileError` — with line/column when the backend reports them (`feedback.ts` `transpileError`, FR-002) — which is the load-bearing detail the loop re-prompts with. Each backend is gated only on presence in `node_modules`, so the contract never forks (Principle 8, NFR-007); `oxc-transform` is optional and `typescript` is a generic compiler, not a swappable-capability vendor.

## Stage 3 — the §58 policy gate (validate)

Before the transpiled JS can load, it must clear the **§58 policy gate** under an **immutable safety profile** — the same gate every tool call, skill script, and memory access clears (see [The §58 Policy Gate & Bounded Sandbox](./policy-gate-and-sandbox.md)). The synthesis seam (`defaultPolicyGate`) runs the `@ever-zero/core` static analysis (`analyzeSource`) over the JS under the locked `strict` profile (`DEFAULT_HEAL_PROFILE`). The analysis applies three checks in transpile order (`packages/core/src/policy/gate-default.ts`):

1. **Banned-pattern floor** — the ambient-authority escapes *no* profile may use (`eval`, `new Function`, dynamic `import(expr)` / `require(expr)`, `process.env`/`exit`, `__proto__` writes, `child_process`/`fs` reach). This floor always applies, even to `trusted`.
2. **Import + host allowlist** — every static module specifier and URL host must be permitted. The `strict` profile allows exactly `react`, `react/jsx-runtime`, and `react/jsx-dev-runtime`, and no network hosts — so a clean lowered component clears it, while off-allowlist code is rejected `module-not-allowed` / `network-not-allowed`.
3. **Budget cap** — source over the profile's byte cap (64 KiB under `strict`) is rejected `budget-exceeded`.

A reject is a typed `validate` `CompileError` carrying the exact `ruleId` and `rejectReason` (FR-014) — the precise constraint the model's repair must target. The profile is **constant across every attempt**: a retry can never widen capability or open a path around the gate (FR-011, NFR-003). On the synthesis path the gate is the floor a stricter production gate (in `@ever-zero/kit-html`) sits on top of.

## Stage 4 — the bounded `node:vm` sandbox (load)

Gate-cleared JS is finally loaded into the bounded sandbox (`defaultSandbox` → `@ever-zero/core` `runBounded`, `packages/core/src/policy/sandbox-default.ts`). This is the **locked, creds-free default** every deployment runs: a Node `vm` context with **zero ambient host authority** and a **hard timeout**.

- **No host globals.** The guest sees a deliberately minimal context — `Math`, `JSON`, and a `module`/`exports` slot only. There is **no `process`, no `fetch`, no `setTimeout`, no `console`, no `global`** — the "generated code gains no ambient authority" rule, *enforced* rather than merely typed.
- **Controlled module access.** `require` is injected only for explicit, gate-cleared `moduleShims`; the synthesis seam supplies inert stand-ins for the allowlisted specifiers (a legit `require("react/jsx-runtime")` resolves to an inert `jsx` factory) and **throws for any other specifier** — never the host's real loader. `codeGeneration.wasm` is `false`.
- **Hard timeout.** The load runs under a hard timeout (default 1000 ms, `DEFAULT_SANDBOX_TIMEOUT_MS`); on hitting it the result is a `terminated` `sandbox-load` failure. The timeout Error is minted in the vm's own realm, so it is classified by duck-typing the message, never the prototype chain — `terminated` is *reported, never trusted*.
- **Never a silent no-op.** If no backend exists at all (e.g. a pure-browser build with no `node:vm`), the seam surfaces the typed `SandboxNotProvisionedError` as a `sandbox-load` error so the caller degrades — a non-run is never treated as a success.

On a clean load the seam returns a `HealedArtifact` carrying the compiled JS, keyed by its true per-request provenance (data-version, model-version, kit-version, seed) so it never collides with a stale cache entry across a bump.

> The `vm` boundary is a **soft isolate** — same OS process, shared event loop — not a hard security boundary against a determined attacker. It *is* a real, bounded, capability-stripped execution guard and the creds-free default; a deployment that needs a hard boundary provisions a heavier backend (isolated-vm / e2b, or the Vercel Sandbox Firecracker microVM) behind the same seam, used only when its dependency is installed. See [the bounded sandbox](./policy-gate-and-sandbox.md#the-bounded-sandbox) for the full backend table.

## How it ties together

For a well-formed plan, all four stages pass on attempt 1: the lowered source transpiles, clears the gate, and loads — a `first-pass` outcome, with the streamed render unchanged. The pipeline only re-runs when a stage *genuinely* fails: a malformed plan that lowers to source that cannot compile, or a plan that lowers to ambient-authority / off-allowlist code the gate rejects. That re-run is the [self-healing loop](./self-healing-codegen.md) — bounded by N≈3 attempts and the §25 budget, re-prompting with the exact `CompileError`, and degrading to a served [Tier-2 template](./render-tiers.md) rather than ever shipping broken code.

## Generating real TS/TSX, compiled by Oxc (§9.3)

Constrained generation into a component DSL covers most responses. Tier-3 synthesis goes further: the model can emit real **TypeScript / JSX**, and a fast compiler turns it into browser-safe JavaScript before it is sandboxed and served. This is what elevates Tier-3 from "render some HTML" to "generate a working component" — the difference between a brochure and an app (design-doc §9.3).

### Why Oxc is the right compiler here

The transpile seam (Stage 2 above) resolves the best available backend at startup and memoizes the choice. **`oxc-transform`** is the fast default: the Rust TypeScript/JSX transformer that is already the default in Vite 8 / Rolldown, roughly 4x faster than SWC and a fraction of the install size. Using it means the *same* transformer compiles Ever Zero's own build and the model's generated components — one toolchain, consistent output. Oxc sits behind a `Transformer` provider (parse / transform / codegen) so the compiler is swappable; SWC or esbuild can drop in without touching the core (design-doc §30). The backend selection hierarchy (priority 1 `oxc-transform` → 2 `typescript` → 3 `ts-strip`) is detailed in [Stage 2](#stage-2--the-transpile-seam-tsx--cjs) above.

### The full Tier-3 codegen pipeline

```
model emits TS/JSX  →  Oxc transpile  →  §58 validate  →  sandbox load  →  cache
      (Tier-3)          (Rust, ~ms)       (AST check)    (Worker/WASM)    (→ Tier 1)
           ^                                                                        |
           └──── ↺ on failure: re-prompt with the exact error (bounded, N≈3) ──────┘
```

The compiled artifact is cached and promoted — it is transpiled and healed **at most once**. On all subsequent hits the cache serves the pre-compiled JS (Tier 1 / Tier 0) with no re-generation.

### Tier-3's role in the promotion loop

Tier-3 synthesis is the **entry point for genuinely novel requests** that no cheaper tier can serve: the cache missed, no template matches, and the Agent must synthesize a new component from scratch. Once that component clears all four stages and is cached, it immediately becomes a Tier-1 hit for identical intents. If the same *shape* of request recurs, the promotion loop distills a reusable template (Tier 2); truly stable, high-traffic routes are prebaked at the next warm cycle (Tier 0). Cost and latency therefore decay over time — Tier-3 is the expensive exception you earn your way out of, not the steady state.

:::note Default to the DSL
Most responses stay constrained template-fill (Tier 2). Code-gen + Oxc is the escape hatch for the rare, genuinely novel interaction. The guardrails are non-negotiable: generated code is AST-validated, stripped of ambient capabilities, sandboxed, and the compiled artifact (not the source) is what gets cached and promoted.
:::

### Self-healing on compile failure

If any stage fails, the [self-healing loop](./self-healing-codegen.md) re-prompts the model with the exact typed `CompileError` — carrying the failing stage, rule ID, and location — and regenerates within the same §25 budget cap. See [Self-Healing Codegen](./self-healing-codegen.md) for the full bounded re-prompt specification.

## Related

- [Self-Healing Codegen](./self-healing-codegen.md) — the bounded re-prompt loop that wraps these four stages and falls back instead of failing.
- [The §58 Policy Gate & Bounded Sandbox](./policy-gate-and-sandbox.md) — the gate stage 3 clears and the isolate stage 4 loads into, in full.
- [Render Tiers & the Promotion Loop](./render-tiers.md) — where Tier-3 synthesis sits and how a healed artifact is promoted down the cheap chain.
- [The Agent](./the-agent.md) — what produces the plan this pipeline lowers.

## Learn more

- [Part III · Architecture From First Principles](../design/03-architecture.md) — §9.3 covers "Beyond HTML: generating real code, compiled by Oxc" and the self-healing compile loop in full, including the constrained-decoding + heal-loop interaction, the swappable `Transformer` provider, and the cost/pass-rate research backing the retry design.
