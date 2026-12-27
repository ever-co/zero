---
title: Determinism & Constrained Generation
sidebar_position: 6
description: How Ever Zero recovers determinism and safety from a probabilistic model — constrained decoding into a typed component kit, validated output, sandboxed execution, and reproducibility per (intent, data-version, model-version, seed).
---

# Determinism & Constrained Generation

Probabilistic planning is acceptable; probabilistic *output* is not. Ever Zero recovers
determinism and safety at the projection layer, so that what reaches the browser (or agent
client) is always valid, bounded, and sandboxed. This is Constitution Principle 3:
**probabilistic planning, deterministic output**.

:::note
Without constrained decoding, Ever Zero is a science experiment. With it, Ever Zero is a runtime.
:::


## The determinism recipe

Four layers compose the guarantee:

```
Probabilistic planning
  + constrained projection (token-level grammar masking)
  + validated component kit (schema-checked, frozen)
  + sandboxed execution (server-side / Web Worker)
= output you can cache, test, and trust
```

Each layer is described in detail below.


## Constrained decoding

Rather than letting the model emit free-form markup, Ever Zero constrains generation to a
grammar/schema using **token-level masking**. The model can only produce tokens that keep
the output on a valid path through the DSL grammar — it physically cannot wander off into
arbitrary HTML or code.

This is now fast and mainstream (2026 state of the art):

| Backend | Mechanism | Overhead per token |
|---|---|---|
| XGrammar | Default in vLLM, SGLang, TensorRT-LLM | < 40 µs |
| llguidance (Microsoft) | Rust Earley parser | ~ 50 µs |
| Outlines / Guidance | Widely-used alternatives | comparable |

One reported benchmark: post-processing errors dropped from 32% to 0.4% after switching to
constrained generation. Constraint also tends to be *faster* than free generation, because
the model never wastes tokens on paths the grammar forbids.

:::info
Constrained decoding guarantees the output **parses**. It cannot guarantee generated
TS/TSX **compiles**. The self-healing compile loop (§9.3) closes that residual gap — together
they make code-gen stable enough to cache, test, and trust.
:::


### The component DSL

The model emits a typed tree of *approved* components — validated by Zod / pydantic / serde
— not arbitrary markup or code. This is the json-render pattern, made native to
Ever Zero. Consequences:

- **Bounded output.** Only registered component types can ever appear.
- **Cacheable and diffable.** A typed tree can be diffed, replayed, and promoted across tiers.
- **Accessibility and brand by construction.** Policy rules enforced at the schema level, not as a
  post-processing lint.


## The component kit: seed it, then let it grow (§9.2)

A *definition* (a component type + its props schema + its render logic) is resolved and
**frozen before** a request arrives. What the model produces per request is an *instance* —
`JobsBoard` filled with this data — via constrained decoding. Render logic is never
regenerated on the hot path; `kitVersion` is a cache key precisely because of this
invariant.

Definitions are created at one of three times, forming a spectrum Ever Zero calls the
'seed-then-grow' lifecycle:

| Origin | When | Safety | How |
|---|---|---|---|
| **Authored** | Build time | Highest — same as any hand-written component | Developer writes it, or imports from shadcn / design system |
| **Model-bootstrapped, then frozen** | Offline, pre-deploy | High — gated by human review | Model proposes from brand tokens + data shapes; human commits |
| **Model-invented, then promoted** | Tier-3 synthesis on cache miss | Gated by promotion loop | Ad-hoc synthesis graduates into the frozen, reviewed kit via §8 promotion + §14 self-improvement |

:::tip
The kit is neither a static file nor a per-request invention: it is a *versioned, living
artifact* you seed (authored or model-bootstrapped + reviewed) and the promotion and
self-improvement loops grow. The core product dial — mostly-fixed vs. model-grown — maps
to the spectrum from json-render-like (safe and fast) to free-form generation (magical but
risky). Ever Zero's default stance: **start fixed, grow through gated promotion.**
:::


## Validate → repair → fall back

Every generated plan passes through three gates before it is served or cached:

1. **Schema validation.** The DSL output is checked against the component kit's Zod / serde
   schema.
2. **Repair.** Invalid output is healed using incremental parsing (A2UI-style); the valid
   subgraph is preserved and the broken fragment is reprompted or stripped.
3. **Fallback.** Persistent failure falls back to a safe, hand-written template. The user
   never sees a broken render.

The pipeline pseudocode from §7 makes this explicit:

```
plan     = await renderTiered(intent, data)         # Tier 0/1/2/3
safe     = validate(plan) or fallbackTemplate(intent, data)
cache.set(key, safe); telemetry.record(intent, safe)
return stream(project(safe, intent.audience))
```


## Self-healing code generation and Oxc (§9.3)

Constrained generation into a component DSL covers most responses. Truly novel
interactivity (Tier-3 synthesis) can require real TypeScript/JSX. The compile pipeline:

```
model emits TS/JSX  ->  Oxc transpile  ->  validate  ->  sandbox  ->  cache
      (Tier-3)          (Rust, ~ms)       (AST check)  (Worker/WASM)  (-> Tier 1)
      ^                                                                          
      └─── ↺ on failure: re-prompt with the exact error  (bounded retry, N≈3) ──┘
```

**Oxc** (`oxc-transform`) — the Rust TypeScript/JSX transformer, already the default in
Vite 8 / Rolldown (~4x faster than SWC, a fraction of the install size) — sits behind a
`Transformer` provider, so the compiler is swappable (SWC or esbuild can drop in without
touching the core, §30).

### Self-healing on compile failure

Generation is not single-shot. If Oxc transpile, AST/policy validation, or sandbox load
fails, Ever Zero re-prompts the model with the **exact compiler/validator error** (message,
location, offending span) and regenerates — looping until it compiles or a retry budget is
exhausted.

Default decision: **retry on the same model, raising only temperature** — so the
`(intent, data-version, model-version, seed)` reproducibility / golden-snapshot key is
preserved across the heal loop. A stronger-model final attempt is opt-in; when enabled it
records the escalated `model-version` in the cache key, so the golden snapshot stays pinned
to the escalated model. Reproducibility is never silently broken.

Why it matters:

| Approach | Pass rate (code-gen) |
|---|---|
| Single-shot generation (no heal) | ~ 76% |
| Compiler-error feedback loop (N ≈ 10 attempts) | ~ 90% |
| 10× brute-force resampling | Lower ROI than the feedback loop |

Sources: LLMloop (arxiv.org/abs/2603.23613), Self-Debug Chen et al. 2023
(arxiv.org/abs/2304.05128).

The heal loop runs inside the per-request budget (§25). On exhaustion it falls back to the
constrained DSL / Tier-2 template — broken code is never shipped. The healed artifact is
cached and promoted: **healed at most once**.

:::note
Self-healing complements constrained decoding: the grammar makes output structurally
valid; the heal loop fixes the semantic residue that only surfaces at compile time.
:::

**Non-negotiable guardrails on generated code:**

- AST-validated; ambient capabilities stripped.
- Run sandboxed (§9, §24) — generated code is never trusted.
- The *compiled* artifact is cached and promoted — never recompiled on the hot path.
- Default to the DSL; code-gen + Oxc is the escape hatch for genuinely novel interaction,
  not the common path.


## Interactivity without iframes (§9.4)

Ever Zero renders interactive output but **never uses an iframe**. Safety comes from a layered
stack instead.

Interactivity is served one of two ways: as server-rendered signal islands (the default),
or by governed client-side execution when policy allows. Both pass the same policy gate
(§58); placement is a policy choice, not an architectural fork.

| Layer | Mechanism |
|---|---|
| **Default path** | Agent output executes server/edge-side (Nitro / Oxc); browser receives already-rendered markup + serialized state — generated code never reaches the client as script |
| **Signal islands** | Solid's fine-grained signals make most interactivity reactive data flow, not arbitrary code — the surface for "model code in the browser" shrinks to near-zero (§61) |
| **Strict CSP** | `require-trusted-types-for 'script'` + nonces (Chromium-enforced) neutralizes DOM-XSS sinks; Shadow DOM encapsulates styles |
| **Client execution boundary** | Web Worker (separate global, no DOM, no cookies, CSP-locked `connect-src`, postMessage allow-list) |
| **Untrusted generated code** | QuickJS-in-WASM inside that Worker (guest gets no injected host capabilities — no host `fetch`), or an SES Compartment / `lockdown()` for in-realm OCap isolation |

**Decision (default): server-fallback.** When `require-trusted-types-for 'script'` cannot
be enforced by the browser (Firefox / Safari / WebKit), Ever Zero refuses client execution and
falls back to server rendering — the server fallback is the guarantee when even the Worker
/ WASM tier cannot be governed.

:::warning
An iframe is the easy sandbox, but a heavy, awkward boundary for *embedded* UI — and it is
banned by design. Moving execution to the server and shipping declarative, signal-hydrated
HTML, with CSP + Trusted Types + Shadow DOM as portable defense-in-depth and a Worker as
the only client-eval path, gives the same safety with none of the iframe baggage.
:::

**Scope of the no-iframe rule.** This rule governs the *human* projection — the markup
Ever Zero renders into a browser it controls. The agent-targeted MCP-Apps projection (§36) is
different: Ever Zero emits a self-contained `ui://` HTML resource that a foreign agent host
(Claude, ChatGPT, Goose) frames in its own sandboxed iframe per SEP-1865. There Ever Zero
honors the host's iframe-sandbox contract; the no-iframe stack above is precisely what
keeps that emitted bundle inert and safe to hand off.


## Reproducibility and golden snapshots (§9.1)

A given `(intent, data-version, model-version, seed)` is fully reproducible:

- **Golden snapshots.** For a fixed tuple, the projected output is pinned; diffs are
  reviewed like code. Constrained decoding makes these stable enough to be meaningful.
- **Schema & policy assertions.** Every generation is checked against the DSL schema,
  accessibility rules, brand/voice policy, and link integrity — on every request in dev, on
  samples in prod.
- **LLM-as-judge.** A separate model scores generations against a rubric (faithfulness to
  grounding, tone, completeness); scores feed both release gates and the improvement loop
  (§14).
- **Faithfulness checks.** Claims are verified against the data they cite; unsupported
  assertions are flagged or stripped — the core defense against hallucination.
- **A/B + canaries.** Prompt/kit/model changes roll out to a traffic fraction; engagement
  and eval scores decide promotion or rollback.

:::tip
You no longer assert that `/jobs` contains a specific string. You assert that the
*generator*, given this data, produces output that is valid, grounded, on-brand, and
accessible — across a corpus of intents. That corpus is both the regression suite and the
training signal for §14.
:::

### Two evaluation harnesses

Keep the *render* eval and the *CLI* eval separate:

| Harness | What it measures | Gate |
|---|---|---|
| **Render quality** (this page) | Faithfulness + policy + golden snapshots, scored by LLM-judge | Release gate for §14 self-improvement |
| **Agentic CLI behaviour** (`@ever-zero/e2e`) | Tool-call count, files touched, turns, errors — trajectory model | Pass-rate gate for the `0` console agent |

The same trajectory budget bounds the *render-time* tool loop (§16b), not just the `0`
console agent: a generative render is capped on tool-call count, turns, and errors via
`stopWhen: stepCountIs(N)`, so it can never thrash unbounded.


## Grounding data is untrusted input

Because real data is injected into the model's context, **prompt injection is a
first-class threat**: data can never issue instructions, channels are separated, and outputs
are filtered. See §24 for the full injection threat model.


## Summary: the full determinism stack

| Concern | Mechanism | Where specified |
|---|---|---|
| Output structure | Constrained decoding (XGrammar / llguidance / Outlines) into a typed DSL | §9, this page |
| Output validity | Zod / serde schema check + incremental repair + safe template fallback | §9, this page |
| Code correctness | Oxc compile + AST validation + bounded heal loop with compiler-error feedback | §9.3 |
| Client safety | Server-first execution, CSP + Trusted Types, Web Worker + QuickJS-WASM / SES | §9.4 |
| Reproducibility | `(intent, data-version, model-version, seed)` cache key + golden snapshots | §9.1, §10 |
| Injection defense | Untrusted data channels, output filtering, no data-borne instructions | §24 |
| Kit stability | Definitions frozen before request time; `kitVersion` in cache key | §9.2, §10 |


## Learn more

- [Part III - Architecture From First Principles](../design/03-architecture.md) — §9
  (Determinism, safety, and constrained generation), §9.1 (Evaluating and trusting a
  generative site), §9.2 (Where the component kit comes from), §9.3 (Beyond HTML:
  generating real code, compiled by Oxc), §9.4 (Interactivity without iframes)
