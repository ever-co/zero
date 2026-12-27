---
title: Part IV · Implementation — TypeScript First
sidebar_position: 13
description: "Before any of the three implementations, there is one artifact that matters most: a published, language-agnostic protocol. The project's instinct is right"
format: md
---

# Part IV · Implementation — TypeScript First

## 16. Spec first: the Ever Zero Protocol

Before any of the three implementations, there is one artifact that matters most: a published, language-agnostic *protocol*. The project's instinct is right — write a spec that can be translated to all languages, so every other company and framework can adopt it and the communities pick it up.

Treating Ever Zero as a *protocol with reference implementations* (the way HTTP or HTML are specs that anyone can implement) is both an engineering discipline and a distribution strategy. It forces the architecture to be modular and language-neutral, and it lets the idea spread beyond a single codebase.


#### What the Ever Zero Protocol specifies

- **The component DSL** — the typed vocabulary the model emits into, with a formal schema (expressible as JSON Schema, mirrored in Zod / pydantic / serde).
- **The render contract** — `resolve → ground → (skills + memory + tools) → render → project`: how a request resolves, grounds on data, runs the Agent with its agentic primitives (§16b), and projects to HTML / Markdown / JSON / MCP.
- **The AgentProvider interface** — `generate / stream` + structured `Output`, so any Agent backend (AI SDK, LangGraph, Mastra, direct OpenAI/Anthropic SDKs, local vLLM/Ollama, in-browser WebLLM) is interchangeable (§34).
- **The agentic-primitives contract** — how Skills (`SKILL.md`), Memory (`.ever/memory/`), and Tools (AI-SDK `tool()` / MCP) are declared, discovered by progressive disclosure, and made available to the Agent at render time, under the permission gate (§58). Defined in full in §16b.
- **The connection convention** — third-party systems are reached through their *official SDKs*, never raw `fetch`, behind the source/agent adapters (§35) — for uniform auth, retries, and types.
- **The cache protocol** — key composition, versioning (data/model/kit), and invalidation semantics (§10).
- **The grounding / data-repo format** — how a data repo declares content, the context-vs-RAG split, capabilities/actions, and agent state.
- **The root `ever.yml` + `.ever/` conventions** — the project manifest (models, data sources, component kit, policies, cache rules, evals) and the data-repo layout (§13.1).
- **A conformance test suite** — golden inputs/outputs every runtime must satisfy, so the three implementations are provably equivalent.

> **[KEY] Why spec-first is the strategic choice**
> 
> The defensible, durable asset is the *protocol* plus the *conformance suite*. Reference implementations in three languages are how you reach every developer community at once; the spec is how the idea outlives any one of them and invites cloud providers and other frameworks to implement it too.


## 16b. Agentic primitives: Skills, Memory, Tools the render Agent uses

The render-time Agent is not a one-shot text generator: it gets three first-class, *optional*, gated capabilities it can use *while generating a render*: **Skills** (portable know-how), **Memory** (durable recall), and **Tool-calling** (a bounded loop that fetches data and invokes actions). The render contract grows a step between ground and render — `resolve → ground → (skills + memory + tools) → render → project` — and grounding stays a separate contract (§13).

All three are *optional* and *gated*: a site that wants pure, deterministic template-fill uses none of them; a site that needs the Agent to query a database, recall a past decision, or follow a vendor recipe turns them on. Every tool call, skill activation, and memory read/write passes the policy-before-execution gate (§58). The same trajectory budget that bounds the `0` console agent (§9.1) bounds the render-time loop, so a generative render can never thrash unbounded.


### 16b.1 Skills — SKILL.md, loaded by progressive disclosure

A Skill is a folder containing a `SKILL.md` file: YAML front-matter carrying a required `name` (≤ 64 chars; lowercase, digits, hyphens) and `description` (non-empty, ≤ 1024 chars), followed by a Markdown body of instructions. A skill may bundle scripts, references, and templates the body links to. This is Anthropic's **open Agent-Skills standard** — portable across Claude.ai, Claude Code, the Agent SDK, and the Developer Platform — so an Ever Zero skill is not an Ever Zero-only artifact.

Skills load by **three-level progressive disclosure**, the property that keeps the render prompt small: (1) only `name` + `description` enter the prompt at first — "just enough for the model to know when each skill should be used without loading all of it into context"; (2) the full `SKILL.md` body loads only when a request matches; (3) bundled files and scripts are read or executed on demand, the model running a script without ever loading it into context. The lifecycle is **Discovery → Activation → Execution.**

Ever Zero honors the facts/code split (§45): a skill's *recipe* — its `SKILL.md` plus references — is a fact committed under `.ever/skills/` (§13.1); any code the skill bakes is cached outside the repo, never committed. Skills are the unit of know-how the doc already names — the migration skills of §24.1 ("query Postgres", "understand the schema") and the vendor skills wrapped by §63 plugins.


### 16b.2 Memory — a model-driven directory under .ever/memory/

Memory is a per-site directory at `.ever/memory/` exposed to the Agent through the **Anthropic Memory-tool interface**: a client-side tool with which the model creates, reads, updates, and deletes files under a `/memory` path that persists across sessions. Ever Zero owns where the bytes live — it backs the tool with its `unstorage` driver (FS / Redis / KV, §43), so the same memory persists across runtimes. Anthropic reports up to ~84% token reduction in long workflows by not re-loading context the Agent has already recorded.

> **[KEY] Memory vs. state.json vs. journal**
> 
> Three durable `.ever/` artifacts now coexist, and they do not overlap. **`state.json`** is *machine-written* A/B and promotion outcomes (§13.1). **`journal/`** is the replayable *teaching history* of human prompts (§38.1). **`memory/`** is the *Agent's own* durable scratch and recall at render time — the render-time sibling of the self-improvement journal. Memory is per-site, versioned with the repo like the rest of `.ever/`, and distinct from grounding (RAG over the data repo).


### 16b.3 Tool-calling — a budgeted render-time loop

During a render the Agent runs a **bounded tool loop** — the AI SDK 6 `ToolLoopAgent`, already the reference adapter (§17). The loop runs call → execute-tools → feed-results → repeat, terminated by `stopWhen` (default `stepCountIs(20)`; also `hasToolCall(name)` / `isLoopFinished()`). A **`prepareStep`** callback runs before each step and does per-step context engineering: it can swap the model, restrict the active tool set (`activeTools` / `toolChoice`), and select which skills, tools, and memory enter that step — all under the permission gate (§58).

Tools come from three sources: (a) plugin-exported `tool()` definitions or **MCP servers** (§40); (b) the repo's declared capabilities surfaced as actions (§13.1); (c) the data sources and protocols already wired. MCP itself defines three server primitives — **tools** (functions the model invokes), **resources** (data it reads), and **prompts** (templated workflows) — over JSON-RPC 2.0 with capability negotiation; function calling is the model API, MCP the integration layer above it, and modern setups use both.

> **[KEY] Optional, gated, and bounded**
> 
> Skills, memory, and tools are capabilities the Agent *may* use, never a requirement of a render. Each is governed by the policy-before-execution gate (§58), each tool/skill/memory access is selected per step by `prepareStep`, and the whole loop is capped by the trajectory budget (tool-call count, turns, errors — §9.1). Tool and skill outputs still flow into the same structured `Output`; grounding stays a separate contract (§13).


## 17. TypeScript — the reference implementation

TypeScript is non-negotiable and should lead: as the project notes, nearly every AI framework targets Python or TypeScript, and TS uniquely spans the web-developer and AI-developer communities. The goal is to *reuse the npm ecosystem*, never to rebuild Node.

- **Transport/host:** Nitro v3 (h3 v2) — one substrate, portable across Node, Bun, Deno, and the edge via deploy presets; streaming and unstorage built in (§43).
- **Inference adapter:** the Vercel AI SDK 6 (and AI Gateway for routing/fallback) as one `AgentProvider`; provider structured-output (`Output`) gives constrained decoding.
- **Render-time tool loop:** the render Agent uses AI SDK 6 `ToolLoopAgent` with `stopWhen` (budget) and `prepareStep` (per-step skill/tool/memory selection) for the §16b tool loop.
- **Component DSL & Tier-2 engine:** Ever Zero builds on **json-render** (Apache-2.0) — a Zod catalog whose `catalog.prompt()` constrains the decode, a streamable JSON IR, and shipped renderers — rather than rebuilding one.
- **Projection & hydration:** the json-render IR lowers to **Solid** signal islands by default (React second); output ships as inert HTML + signal islands, never iframes (§9.4).
- **Warm/build & cache:** Vite for warm-time pre-generation and bundling; edge KV + a vector store for the two-layer cache; deployable to Fluid Compute / edge functions.

> **[PRO] Reuse, don't rebuild**
> 
> Ever-TS is a thin, opinionated runtime *on top of* npm — HTTP, AI SDK, Zod, a renderer, a cache — not a new platform. Developers keep their packages, their deploy targets, and their mental model; Ever Zero supplies the model-as-server loop around them.


#### Build it on Vite

Ever-TS should not hand-roll a dev server, bundler, or HMR — it should be a **Vite** (vite.dev) plugin/app. An entire framework can be built as a Vite plugin. Vite gives Ever-TS its dev server with instant HMR, the plugin pipeline, the **Environment API** (one app, many runtimes — Node, Bun, Deno, edge/workerd), and a production build via Rollup / Rolldown, transformed by **Oxc** (§9.3) — the same transformer that also compiles the model's generated code. Vite is the build foundation and **Nitro** the deploy/runtime substrate (deploy presets + the unstorage cache, §37); Ever-TS adds the model-as-server loop on top. Reuse, not reinvent.


## 18. Python — the data- and ML-native runtime (deferred)

**Deferred past the TypeScript MVP (§44).** Python is where most models, data pipelines, and retrieval stacks already live; a later Ever-Python runtime lets teams put the framework *next to* their model and data with no language boundary — reusing PyPI rather than reinventing it. The shape it would take:

- **Transport/host:** an ASGI app (Starlette / FastAPI) on Uvicorn or Granian; native async streaming.
- **Component DSL:** pydantic models define and validate the kit — the natural Python mirror of the Zod/serde schema.
- **Constrained decoding:** Outlines, XGrammar, or llguidance — first-class in the Python inference ecosystem (vLLM/SGLang) for guaranteed-valid output.
- **Inference:** local via vLLM / transformers / llama-cpp-python, or hosted via the openai/anthropic SDKs / litellm — all behind the same adapter.
- **Projection & cache:** Jinja2 for deterministic projection templates; redis + FAISS/Milvus for the two-layer cache.


## 19. Rust — the performance host (coming soon)

> **Status: in the works, coming soon**
>
> The text below is the original design, written when Rust was deferred. A Rust runtime is now being built, next to TypeScript, which stays the reference. The current planned stack is in [One App, Three Runtimes](../architecture/three-runtimes.md).

**Deferred past the TypeScript MVP (§44).** Rust is for teams who want ultimate performance out of the box — the ideal language for the *host shell* (§15): networking, cache, routing, sandboxing, where predictable low latency and memory safety matter most, fronting render cores written in any language. The shape it would take:

- **Transport/host:** tokio + axum/hyper for HTTP/WS; the host's concurrency and tail latency are where Rust shines.
- **Component DSL:** serde + schemars for (de)serialization and schema generation from the shared spec.
- **Constrained decoding:** llguidance is *Rust-native* (~50 µs/token); local inference via candle, mistral.rs, or llama.cpp bindings — Ever-Rust can run the whole loop natively.
- **Projection & cache:** minijinja/askama for projection; redis or embedded sled plus an HNSW index for the semantic cache.
- **Sandbox:** wasmtime to execute generated interactive code under a hard capability boundary.

> **The Rust host can wrap the others**
> 
> Because the host/renderer seam is clean, a Rust host can serve a TypeScript or Python render core over the adapter — giving teams Rust-grade transport and caching even while generating with a Python model stack.


## 20. One app, three runtimes

Because behavior is pinned by the spec and the conformance suite, a single Ever Zero app — its data repo, root `ever.yml`, generated kit, and policies — runs on any of the three runtimes. The choice becomes operational (team language, perf needs, deploy target), not architectural.

| Concern | TypeScript | Python | Rust |
| --- | --- | --- | --- |
| HTTP / WS host | Nitro v3 (h3 v2) | Starlette / FastAPI | axum / hyper + tokio |
| DSL schema | Zod | pydantic | serde + schemars |
| Constrained decode | AI SDK / json-render | Outlines / XGrammar | llguidance (native) |
| Projection / renderer | json-render -> Solid | Jinja2 | minijinja / askama |
| Local inference | → vLLM / bindings | vLLM / transformers | candle / mistral.rs |
| Hosted model | AI SDK / Gateway | litellm / SDKs | async-openai / reqwest |
| Cache (L1/L2) | edge KV + vector | redis + FAISS | sled/redis + HNSW |
| Sandbox | Worker / workerd | wasmtime-py | wasmtime |

*Table 5 — The same concerns, mapped to idiomatic libraries per language. Every cell reuses an existing ecosystem; none rebuilds the runtime.*

```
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

Recommended sequencing, following the project's own lean: ship the **spec** and the **TypeScript** reference first (largest community, fastest iteration), bring up **Rust** for the high-performance host, and keep **Python** close behind for data/ML-native teams — all gated by the shared conformance suite.

