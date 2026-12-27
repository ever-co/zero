---
title: The Ever Zero Protocol
sidebar_position: 5
description: "The language-agnostic contracts that let one Zero app run on three runtimes — TypeScript, Python, and Rust — with provable equivalence."
---

# The Ever Zero Protocol

Before any runtime is written there is one artifact that matters most: a published, language-agnostic **protocol**. Treating Zero as a *protocol with reference implementations* — the way HTTP or HTML are specs that anyone can implement — is both an engineering discipline and a distribution strategy. It forces the architecture to be modular and language-neutral, and it lets the idea spread beyond a single codebase. (§16)

The defensible, durable asset is the *protocol* plus its *conformance suite*. Reference implementations in three languages are how you reach every developer community at once; the spec is how the idea outlives any one of them and invites cloud providers and other frameworks to implement it too.

## What the protocol specifies

The Zero Protocol defines seven contracts. Every conformant runtime must satisfy all seven.

| Contract | What it pins |
|---|---|
| **Component DSL** | The typed vocabulary the model emits into — a formal schema (JSON Schema, mirrored in Zod / pydantic / serde) |
| **Render contract** | `resolve → ground → (skills + memory + tools) → render → project` — how a request resolves, grounds on data, runs the Agent, and projects to HTML / Markdown / JSON / MCP |
| **AgentProvider interface** | `generate / stream` + structured `Output` — any Agent backend is interchangeable (§34) |
| **Agentic-primitives contract** | How Skills (`SKILL.md`), Memory (`.ever/memory/`), and Tools are declared, discovered by progressive disclosure, and made available at render time under the permission gate (§58) |
| **Connection convention** | Third-party systems reached through their *official SDKs*, never raw `fetch`, behind source/agent adapters (§35) |
| **Cache protocol** | Key composition, versioning (`dataVersion` / `modelVersion` / `kitVersion`), and invalidation semantics (§10) |
| **Grounding / data-repo format** | How a data repo declares content, the context-vs-RAG split, capabilities/actions, and agent state — plus the root `ever.yml` and `.ever/` conventions (§13.1) |

A **conformance test suite** — golden inputs/outputs every runtime must satisfy — is what keeps the TypeScript, Python, and Rust implementations provably equivalent.

## The render contract (§E.1)

The render pipeline has exactly four steps. Only `render()` may call a model.

```ts
// A Request becomes an Intent; Intent + Grounding becomes a Plan; a Plan projects out.
type Audience = 'human-html' | 'agent-md' | 'agent-json' | 'mcp' | 'crawler'
interface Intent  { route: string; params: Record<string,string>;
                    audience: Audience; visitor: VisitorContext }
interface Grounding { context: Json; rag?: Retriever; dataVersion: string }
interface Plan    { node: DSLNode; tier: 0|1|2|3; provenance: SourceRef[] }
interface Renderer {
  resolve(req: Request): Intent
  ground(i: Intent): Promise<Grounding>
  render(i: Intent, g: Grounding): Promise<Plan>     // tiered; may stream
  project(p: Plan, a: Audience): Stream<Bytes>        // cheap & deterministic
}
```

*Listing 10 — resolve → ground → render → project. Only render() may call a model.*

The `tier` field on `Plan` records which render tier produced the response: 0 = prebake, 1 = cached, 2 = template-fill, 3 = synthesis. Cheaper tiers are always consulted before any model call (Constitution P4).

## The component DSL (§E.2)

The model never emits raw markup. It emits a tree of approved components validated against the component kit's schema. Structural validity is what makes output cacheable, safe, and projectable to any audience.

```ts
// The model emits a tree of APPROVED components, never raw markup.
interface DSLNode {
  type: string                // must exist in the component kit
  props: Json                 // validated against the kit's schema for `type`
  children?: DSLNode[]
}
// Links are typed: a Route must resolve against the manifest or generation fails.
type Route = { __route: true; path: string }
```

*Listing 11 — Structural validity is what makes output cacheable, safe, and projectable to any audience.*

:::warning No hallucinated routes
A typed `Route` must resolve against the site manifest. If it does not, generation fails — it does not emit a broken link. This is Constitution P5 (no hallucinated facts) applied to navigation.
:::

## The AgentProvider interface (§E.3)

The core primitive is an **Agent**, not a bare model. Skills, memory, and tools are available to `render()`; grounding stays a separate contract.

```ts
// The core primitive is an Agent, not a bare model (§34).
// Skills (SKILL.md), memory (Anthropic memory-tool interface), and tools (AI-SDK
// ToolLoopAgent) are available to render(); grounding stays a separate contract.
interface AgentProvider {
  // render() may run a bounded tool loop, not only emit a tree (§16b).
  generate(p: Prompt, o?: GenOpts): Promise<Output>        // structured UI plan / IR
  stream(p: Prompt, o?: GenOpts): AsyncIterable<Delta>     // ends in a structured Output
}
interface GenOpts {
  skills?: SkillRef[]       // SKILL.md folders, progressive disclosure (§16b)
  memory?: MemoryStore      // .ever/memory/ via the memory-tool interface
  tools?: ToolSet           // AI-SDK tool() defs / MCP servers, joined to the loop
  stopWhen?: StopCondition  // trajectory budget, e.g. stepCountIs(N)
}
// Grounding is a separate contract - RAG / embeddings stay out of the Agent contract.
interface GroundingProvider {
  retrieve(query: string, filters?: Json): Promise<SourceRef[]>
  embed?(text: string): Promise<Vector>
}
// Optional low-level backend (local runtimes): raw + grammar-constrained decode.
interface DecodeBackend {
  complete(p: Prompt, o?: GenOpts): Promise<string>
  constrain(p: Prompt, g: Grammar): AsyncIterable<Token>   // schema-guaranteed output
}
// Backends - hosted (gateway, default), local (vLLM/SGLang/Ollama), in-browser (WebLLM).
```

*Listing 12 — The unit is the Agent (generate / stream + structured Output); the model, its location, and the decode backend are deployment details, not architectural ones.*

The separation matters: any Agent backend — AI SDK, LangGraph, Mastra, direct OpenAI/Anthropic SDKs, local vLLM/Ollama, in-browser WebLLM — is interchangeable behind `AgentProvider`. The `GroundingProvider` and `DecodeBackend` are separate seams, so retrieval and constrained-decode strategies can also be swapped without touching the render contract.

## Agentic primitives (§16b)

The render-time Agent gets three first-class, *optional*, gated capabilities it can use *while generating a render*. The render contract grows a step between ground and render: `resolve → ground → (skills + memory + tools) → render → project`.

All three are **optional** and **gated**: a site that wants pure, deterministic template-fill uses none of them. Every tool call, skill activation, and memory read/write passes the policy-before-execution gate (§58).

### Skills — SKILL.md, loaded by progressive disclosure (§16b.1)

A Skill is a folder containing a `SKILL.md` file: YAML front-matter with a required `name` (≤ 64 chars; lowercase, digits, hyphens) and `description` (non-empty, ≤ 1024 chars), followed by a Markdown body of instructions. Skills load by **three-level progressive disclosure**:

1. Only `name` + `description` enter the prompt at first — enough for the model to know when each skill should be used without loading all of it into context.
2. The full `SKILL.md` body loads only when a request matches.
3. Bundled files and scripts are read or executed on demand, the model running a script without ever loading it into context.

The lifecycle is **Discovery → Activation → Execution.** A skill's recipe — its `SKILL.md` plus references — is a fact committed under `.ever/skills/` (§13.1); any code the skill bakes is cached outside the repo, never committed. This is Anthropic's open Agent-Skills standard — portable across Claude.ai, Claude Code, the Agent SDK, and the Developer Platform.

### Memory — a model-driven directory under `.ever/memory/` (§16b.2)

Memory is exposed to the Agent through the **Anthropic Memory-tool interface**: a client-side tool with which the model creates, reads, updates, and deletes files under a `/memory` path that persists across sessions. Zero backs the tool with its `unstorage` driver (FS / Redis / KV, §43), so the same memory persists across runtimes.

:::note Three distinct durable artifacts
Three `.ever/` artifacts coexist without overlapping:

- **`state.json`** — machine-written A/B and promotion outcomes (§13.1).
- **`journal/`** — the replayable teaching history of human prompts (§38.1).
- **`memory/`** — the Agent's own durable scratch and recall at render time — the render-time sibling of the self-improvement journal.

Memory is per-site, versioned with the repo, and distinct from grounding (RAG over the data repo).
:::

### Tool-calling — a budgeted render-time loop (§16b.3)

During a render the Agent runs a **bounded tool loop** — the AI SDK 6 `ToolLoopAgent` in the TypeScript reference. The loop runs call → execute-tools → feed-results → repeat, terminated by `stopWhen` (default `stepCountIs(20)`; also `hasToolCall(name)` / `isLoopFinished()`).

A **`prepareStep`** callback runs before each step and does per-step context engineering: it can swap the model, restrict the active tool set (`activeTools` / `toolChoice`), and select which skills, tools, and memory enter that step — all under the permission gate (§58).

Tools come from three sources:
- Plugin-exported `tool()` definitions or MCP servers (§40)
- The repo's declared capabilities surfaced as actions (§13.1)
- Data sources and protocols already wired

MCP defines three server primitives — **tools** (functions the model invokes), **resources** (data it reads), and **prompts** (templated workflows) — over JSON-RPC 2.0 with capability negotiation. Function calling is the model API; MCP is the integration layer above it.

:::info Optional, gated, and bounded
Skills, memory, and tools are capabilities the Agent *may* use, never a requirement of a render. Each is governed by the policy-before-execution gate (§58), each access is selected per step by `prepareStep`, and the whole loop is capped by the trajectory budget (tool-call count, turns, errors — §9.1). Tool and skill outputs still flow into the same structured `Output`; grounding stays a separate contract (§13).
:::

## The cache protocol (§E.4)

```ts
interface Cache {
  get(key: CacheKey): Promise<Plan | null>     // L1 exact, then L2 semantic
  set(key: CacheKey, plan: Plan, ttl?: Seconds): Promise<void>
  invalidate(tag: Tag): Promise<void>          // e.g. on a data-repo push
}
type CacheKey = Hash<{ route; intent; audience; visitorClass;
                       dataVersion; modelVersion; kitVersion }>
```

*Listing 13 — Versioned keys make invalidation correct by construction.*

The key includes `dataVersion`, `modelVersion`, and `kitVersion`. A data-repo push invalidates all plans whose key carries the old data version without touching plans keyed to unrelated versions. L1 is an exact-match lookup (edge KV); L2 is a semantic lookup (vector similarity) for fuzzy reuse of prior renders.

## One app, three runtimes (§20)

Because behavior is pinned by the spec and the conformance suite, a single Zero app — its data repo, root `ever.yml`, generated kit, and policies — runs on any of the three runtimes. The choice is operational (team language, performance needs, deploy target), not architectural.

| Concern | TypeScript | Python | Rust (planned) |
|---|---|---|---|
| HTTP / WS host | Nitro v3 (h3 v2) | Starlette / FastAPI | Axum + Tower + Hyper on Tokio |
| DSL schema | Zod | pydantic | Serde + Schemars |
| Constrained decode | AI SDK / json-render | Outlines / XGrammar | llguidance (native) |
| Projection / renderer | json-render → Solid | Jinja2 | MiniJinja |
| Local inference | → vLLM / bindings | vLLM / transformers | candle / mistral.rs |
| Hosted model | AI SDK / Gateway | litellm / SDKs | async-openai / reqwest |
| Cache (L1/L2) | edge KV + vector | redis + FAISS | sled/redis + HNSW |
| Sandbox | Worker / workerd | wasmtime-py | Wasmtime |

*Table 5 — The same concerns, mapped to idiomatic libraries per language. Every cell reuses an existing ecosystem; none rebuilds the runtime.*

Every cell reuses an existing ecosystem. Zero-TS in particular is a thin, opinionated runtime *on top of* npm — HTTP, AI SDK, Zod, a renderer, a cache — not a new platform.

:::tip The Rust host can wrap the others
Because the host/renderer seam is clean, a Rust host can serve a TypeScript or Python render core over the adapter — giving teams Rust-grade transport and caching even while generating with a Python model stack.
:::

The recommended sequencing is: ship the **spec** and the **TypeScript** reference first (largest community, fastest iteration), bring up **Rust** for the high-performance host ([in the works, coming soon](../architecture/three-runtimes.md)), and keep **Python** close behind for data/ML-native teams — all gated by the shared conformance suite.

## The root `ever.yml` (§13.1)

The repo-root manifest ties models, RAG defaults, cache, and the improvement loop together. Per-folder markers and `.ever/` do the rest.

```yaml
# ever.yml — repo-root config (also accepts .ever.yml | ever.json | .ever.json | ever)
name: acme-careers
models:
  classify: { adapter: webllm,  model: phi-3.5-mini }     # cheap, in-browser/local
  fill:     { adapter: local,   model: llama-3.1-8b }     # Tier-2 template-fill
  synth:    { adapter: gateway, model: claude-opus-4-x }  # rare Tier-3 synthesis
rag:    { embed: bge-small, index: hnsw }      # defaults for folders marked use=rag
routes: { base: '/' }                          # folders declare their own routes
cache:  { layers: [exact, semantic], invalidate: on-data-version }
improve:{ mode: reviewed-pr, evals: .ever/evals }    # self-improvement, gated
# content folders live at the repo root; the generated kit lives in .ever/kit/ (see 13.1)
```

*Listing 4 — The repo-root `ever.yml` ties models, RAG defaults, cache, and the improvement loop together; per-folder markers and `.ever/` (§13.1) do the rest.*

## Seam interfaces and conformance

The protocol defines **seam interfaces** — contracts at the boundary between swappable parts. A runtime is conformant when it satisfies all four seams:

1. **`Renderer`** — the four-step render contract (`resolve / ground / render / project`).
2. **`AgentProvider`** — `generate / stream` producing a structured `Output`; the agentic primitives (`GenOpts`) available optionally.
3. **`GroundingProvider`** — `retrieve` and optional `embed`; deliberately separate from the Agent so retrieval strategies are independently swappable.
4. **`Cache`** — versioned `get / set / invalidate` with the composite key schema.

A **`DecodeBackend`** is an optional fifth seam for local runtimes that need grammar-constrained decoding (`constrain`). The TypeScript reference implements it via AI SDK's structured output; Rust uses llguidance natively (~50 µs/token); Python uses Outlines or XGrammar.

The normative conformance suite provides golden `(Intent, Grounding) → Plan` pairs each runtime must reproduce exactly. The suite exercises all four render tiers, all audience projections (`human-html`, `agent-md`, `agent-json`, `mcp`, `crawler`), cache invalidation on data-version bump, and the progressive-disclosure lifecycle for skills.

:::note Spec is illustrative, not final
The TypeScript-like types in Appendix E are a first sketch — enough to show the protocol is small and implementable in any language. The normative spec expresses these as JSON Schema, mirrored in Zod / pydantic / serde. See [Appendix E](../design/appendix-e-the-protocol.md) for the full sketch.

Note: the Appendix E sketch uses `resolve` / `render` for the steps the `@ever-zero/runtime` package implements as `route` / `constrain` (constrained decoding). The canonical pipeline is `route → ground → constrain → project`; the sketch names are illustrative aliases from the original design paper.
:::

## Learn more

- [Part IV · Implementation — TypeScript First](../design/04-implementation-typescript-first.md) — §16 Spec first: the Ever Zero Protocol; §16b agentic primitives; §17–20 the three runtimes.
- [Appendix E · The Ever Zero Protocol (Sketch)](../design/appendix-e-the-protocol.md) — the four TypeScript-like contract listings in full (E.1–E.4).
