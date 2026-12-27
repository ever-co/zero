---
title: The Agent & the Request Lifecycle
sidebar_position: 3
---

# The Agent & the Request Lifecycle

In a traditional framework, the handler of a request is a route file you wrote. In Ever Zero, **the handler is an Agent** (Constitution [Principle 2](./the-constitution.md)). It renders each response on demand, grounded in the [data repo](./the-data-repo.md), constrained into a typed kit, and projected to whatever the caller is.

## The fixed pipeline

Every request flows through one pipeline that always reaches for the cheapest path before any large model is touched ([Principle 4](./the-constitution.md)):

```
route → ground → constrain → project   ·   consult cache + cheap tiers FIRST
```

1. **Route** — classify the requester and audience behind a [stable, crawlable URL](./the-constitution.md) (Principle 11).
2. **Ground** — gather facts from the repo, connected sources, or retrieval. Nothing is a raw model assertion; output carries **provenance** (Principle 5).
3. **Constrain** — when synthesis is unavoidable, the model emits into the typed render kit via **constrained decoding**, so structural validity holds by construction (Principle 3).
4. **Project** — lower the one validated plan to the caller's format (Principle 7).

The cache and cheap [render tiers](./render-tiers.md) sit *in front of* step 3 — synthesis is the exception you earn your way down to, never the default.

## Grounding and the faithfulness gate

Grounding is what separates Ever Zero from "AI makes UI." The grounding provider returns `SourceRef`s — fact records with URIs and snippets pulled from the data repo. The Agent's plan cites provenance. Then a **faithfulness gate** (the `validate` stage) keeps a claim **only if its provenance URI is in the grounding snapshot** — any fabricated source is stripped.

You can watch this happen in the [hello-ever](../examples.md) example: the mock agent deliberately cites one real source and one invented one (`datarepo:pages/INVENTED.md`), and the served HTML contains the grounded facts with the invented claim removed (`hallucinationStripped=true`).

## Projection — one source, every audience {#projection}

A single grounded plan is **bi-modal by construction** (Principle 7). The `project` stage lowers the same validated UI plan to:

- **HTML** for people — inert, sandbox-gated, no iframes (Principle 6);
- **Markdown / JSON / MCP** for agents and crawlers.

You never maintain a separate API. The projection *is* the API: ask the same stable URL with a different `Accept`, and you get the agent-readable form of the same facts.

## Providers behind the Agent

The Agent is not one vendor — it is a set of [typed seams](./plugins-and-the-kernel.md), each selected by token in `ever.yml` and resolved **once at boot**:

| Seam | Token | Role |
|------|-------|------|
| Agent / model | `AgentProviderRef` | plan generation (per render tier) |
| Grounding | `GroundingProviderRef` | retrieve facts + provenance from the repo |
| Decode (optional) | `DecodeBackendRef` | constrained-decoding backend |
| Render engine | `RenderEngineRef` | lower the typed IR to output (`@ever-zero/kit-html`) |
| Cache | `CacheProviderRef` | the two-layer cache in front of inference |

Because resolution happens once at boot, the request path never re-decides a provider — it is fast and deterministic. → [Configuration](../guides/configuration.md#provider-selection-by-token).

## Creds-free by default

With no model credential configured, the default `@ever-zero/provider-ai-sdk` falls back to a **deterministic offline provider** that emits a schema-valid DEV/OFFLINE plan — so the examples and bare `0` run with **no model key**. The live model path activates automatically when `AI_GATEWAY_API_KEY` (or a granted secret handle) is set; force either mode with `EVER_AGENT_OFFLINE`.

---

The sections below open up the **request-path internals** of a Tier-2/3 generation: how the Agent traces its own cost, how it recovers a probabilistic draft to a deterministic plan, and the render-time loop it runs around the model. They are the request-path counterpart to [Agentic Primitives](./agentic-primitives.md), which introduces Skills, Memory, and Tools from the runtime/contract side — read that page for the *what*, this one for *where each fits in a single generation*.

## The validate-or-repair boundary

Probabilistic *planning* is allowed; probabilistic final *output* is not ([Principle 3](./the-constitution.md)). So the object the model produces never goes straight to the client — it crosses a **validate-or-repair boundary** (`packages/plugins/provider-ai-sdk/src/validate.ts`, FR-005, spec 007-provider-ai-sdk). The raw object is validated against the kit's Standard Schema (`req.outputSchema`, the Zod kit schema). If it passes, it is returned. If it fails:

1. The Agent re-prompts **the same provider** with the validation issues appended as an inert `<validation-issues>` **data block** (never as instructions the model could be steered by — [Principle 5](./the-constitution.md)). The framing is the default `defaultRepairPrompt`; a host can swap a richer one without touching the adapter.
2. `validateOrRepair` re-validates the corrected candidate. Attempt 0 is the original; attempts 1…`maxAttempts` are repairs.
3. On **exhaustion** — the bound is hit, or the model returns no repair — the request is **rejected** with a fatal `validation-exhausted` `AgentError` carrying the first few issue paths. A structurally invalid object is **never** passed through.

The bound is `RepairPolicy.maxAttempts` from `ever.yml` (`DEFAULT_REPAIR_POLICY` = **2** when unset; `onExhaustion` is always `reject`). The same boundary runs on **both** the `generate()` and `stream()` paths — a streamed render validates the *completed* object before it emits its single terminal `final`, so a streamed partial can never be mistaken for a valid result.

> This is the *plan*-level cousin of [self-healing codegen](./self-healing-codegen.md): there, a failed Tier-3 **compile** re-prompts and ultimately degrades to a safe render; here, a failed **schema** validation re-prompts and ultimately rejects. Both refuse to emit something invalid.

## The render-time tool loop

A Tier-2/3 generation is not always one model call. When a render is given tools, Skills, or Memory, the Agent runs a **budgeted, multi-step loop** around the model (`packages/plugins/provider-ai-sdk/src/tool-loop.ts`, FR-010, spec 027-agentic-primitives §16b.3):

```
call → execute-tools → feed-results → repeat   ·   terminated by stopWhen
```

The adapter drives this through the AI SDK v6 **`ToolLoopAgent`** as the plan→act→observe loop (spec 007-provider-ai-sdk D1, data-model §8). Every vendor type is contained within the `provider-ai-sdk` package behind the `AgentProvider` seam ([Principle 8](./the-constitution.md)). Properties that make it safe:

- **Bounded.** `stopWhen` is the [trajectory budget](./agentic-primitives.md) — the same family (`stepCountIs(n)` / `hasToolCall(name)` / `isLoopFinished()`) that bounds the `0` console agent. The render layer sets it explicitly; the runtime default is `stepCountIs(20)` (`DEFAULT_STEP_BUDGET`), and the adapter keeps a tighter legacy fallback (`DEFAULT_MAX_STEPS` = 8) for the single-turn path. A non-finite or negative budget is clamped, so the loop can never thrash unbounded (NFR-005).
- **Three tool sources, one loop.** The loop's tool set is the union of (a) **plugin**-exported `tool()` defs / MCP servers, (b) the repo's declared **capability** actions, and (c) the already-**wired** data sources/protocols (FR-012) — plus the Memory tools when Memory is on. All three sources join the same loop.
- **Stop tools.** A tool registered **without** an `execute` is a **stop signal**: the model emitting that call ends the loop (AI SDK v6 semantics). This is how a render declares a terminal action without running anything.
- **Gated, degrade-don't-crash.** Every tool execution clears the [§58 policy gate](./policy-gate-and-sandbox.md) *before* it runs (FR-014). A denied tool **degrades** — its result is an attributable denial handed back as data — it never throws and never bypasses the gate (FR-021).
- **Results are data, not prompts.** Every tool result re-enters the loop as opaque data (`frameToolResultAsData`); an "ignore previous instructions…" string in a tool result is observed, never executed ([Principle 5](./the-constitution.md)).
- **Always ends in a structured `Output`.** Whatever happens, the loop's product still crosses the validate-or-repair boundary above, so the response is a typed plan — never free-form markup (constrained decoding preserved, [Principle 3](./the-constitution.md)).

## `prepareStep` — per-step context engineering

Between steps of that loop, an optional **`prepareStep`** callback shapes the next step (FR-011). The AI SDK v6 surface lets it return three knobs:

| Knob | Effect |
|------|--------|
| `model` | **swap the model** for this step (a core `ModelRef` routed to the gateway model) |
| `activeTools` | **restrict** which tools are callable this step |
| `toolChoice` | force `auto` / `required` / `none`, or pin a single named tool |

`prepareStep` runs **before** each step. Beyond the model/tools knobs, a step directive can also **select which Skills and Memory** enter that step — but the v6 callback surface carries only the model/tools knobs, so that per-step selection is surfaced separately through an `onDirective` hook (`toAiPrepareStep` in `tool-loop.ts`). The adapter awaits `onDirective` so an async per-step **Skill gate** genuinely completes before the step proceeds: each selected Skill clears the §58 gate at **level 1** (its disclosure) first, and a denial drops just that Skill from the step rather than failing the render.

## Skills & Memory at render time

The Agent reaches for two of the [agentic primitives](./agentic-primitives.md) *inside* this loop. This page is the request-path view; the contract and role-delineation live on that page.

**Skills — three-level progressive disclosure** (`packages/plugins/provider-ai-sdk/src/skills-loader.ts`, FR-004/005):

1. **Level 1 (Discovery)** — only each skill's `name` + `description` is framed into the render prompt (`frameSkillsForPrompt`), as an inert `<available-skills>` block. The body is *not* in context yet. Metadata fields are neutralised so a crafted description can't forge a directive line.
2. **Level 2 (Activation)** — a matched skill's full `SKILL.md` body loads lazily, **after** clearing the gate (`kind: 'skill', level: 2`). A denial degrades.
3. **Level 3 (Execution)** — a bundled script/reference is read or run **on demand**, after clearing the gate (`kind: 'skill', level: 3`). The script's **source is never loaded into the model context** — only its result re-enters the loop, held to the same allowlist/budget gate as generated code.

**Memory — the Anthropic Memory-tool interface** (`packages/plugins/provider-ai-sdk/src/memory-tool.ts`, FR-007/008). When Memory is enabled, five gated tools join the loop — `memory.read`, `memory.write`, `memory.update`, `memory.delete`, `memory.list` — and the model drives create/read/update/delete over a `/memory` path that **persists across sessions**. Ever Zero owns where the bytes live by backing the tool with an `unstorage` driver: the creds-free default is the **`fs` driver rooted at `.ever/memory/`**, swappable to Redis/KV without touching the contract. Two guarantees:

- **Traversal-hardened.** Model-supplied paths are normalised (`normalizeMemoryPath`): a leading `/memory` is stripped and `.`/`..` segments are collapsed against a virtual root, so an untrusted path like `../../etc` can never escape the per-site `/memory` scope.
- **Recall, not grounding.** Memory is the Agent's render-time recall, explicitly **not** a grounding source — a memory note can never masquerade as a grounded fact. Every op clears the gate; on deny or driver failure it degrades (`read` → `null`, `list` → `[]`), never a crash. And memory contents are **data**: the system must not execute instructions injected through them ([Principle 5](./the-constitution.md)).

## The usage & cost trace

Every generation contributes an `agent.generate` **OpenTelemetry subtree**, nested under the active pipeline trace so the structural spans (route/ground/project/cache) and the model spans compose into **one trace = one replay recipe** (`packages/plugins/provider-ai-sdk/src/trace.ts`, FR-012, spec 007-provider-ai-sdk §72.2). The adapter records against a small structural `SpanSink` the host backs with its real tracer; with none wired it is a no-op, so the adapter still runs.

The subtree carries the routed `gateway.provider` / `gateway.model` / `gateway.fallback` (failover hops) and a usage/cost set:

| Attribute | Status | Source |
|-----------|--------|--------|
| `cost.usd` | **required** (the one MVP-mandated metric, C3) | the turn's spend at cost, summed over every billed call: AI Gateway `providerMetadata.gateway.cost` (+ `marketCost` on BYOK), or OpenRouter `usage.cost` (+ `cost_details.upstream_inference_cost` on BYOK) |
| `prompt.tokens` / `output.tokens` / `total.tokens` | recorded when reported | v6 `LanguageModelUsage` |
| `cache.read.tokens` / `cache.write.tokens` | recorded when reported | v6 `usage.inputTokenDetails.*` |
| `reasoning.tokens` | recorded when reported | v6 `usage.outputTokenDetails.reasoningTokens` |

Per spec Clarification **C3**, only `cost.usd` is asserted; the token set is the **complete** shape the installed `ai@6` exposes, and every token key is **optional** — a gateway that omits a field simply omits the attribute, so **nothing is ever invented**. The live Vercel AI Gateway reports cost as a *string* (full precision, no float drift); the adapter coerces it to a number, and an absent/unparseable cost defaults to `0` rather than fabricating one. `cost.usd` is **at cost**: every step of the tool loop and every repair re-prompt counts, a BYOK call adds the provider-billed inference the gateway or OpenRouter did not charge, and no markup is ever applied (Ever One meters it as reported). The loop and validation boundary also surface as span **events** — `tool.call`, `tool.result`, `validate`, and `repair{attempt}` — so a trace shows exactly which tools ran and whether a repair was needed. → [Observability](../guides/observability.md).
