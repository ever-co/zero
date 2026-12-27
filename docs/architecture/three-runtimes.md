---
title: One App, Three Runtimes
sidebar_position: 3
description: "One Ever Zero protocol, three language runtimes: TypeScript (reference, MVP), Python (data/ML-native, deferred), and Rust (performance host, coming soon) — all conformance-tested against the same spec."
---

# One App, Three Runtimes

The Ever Zero Protocol is a published, language-agnostic spec — the same way HTTP or HTML are
specs that anyone can implement. Three runtimes share that single protocol: TypeScript
ships first and stays the reference implementation, Python follows for data/ML-native teams,
and Rust, in the works and coming soon, provides the high-performance host. A single Ever
Zero app (its data repo, `ever.yml`, generated kit, and policies) runs on any of the three;
the choice is operational, not architectural.

## The spec that makes it possible (§16)

Before any runtime, there is one artifact that matters most: the **Ever Zero Protocol** — a
formal spec with a published conformance test suite that every runtime must satisfy.

What the protocol specifies:

- **The component DSL** — the typed vocabulary the Agent emits into, with a formal schema
  expressible as JSON Schema, mirrored in Zod / pydantic / serde.
- **The render contract** — `resolve → ground → (skills + memory + tools) → render →
  project`: how a request resolves, grounds on data, runs the Agent with its agentic
  primitives (§16b), and projects to HTML / Markdown / JSON / MCP.
- **The AgentProvider interface** — `generate / stream` + structured `Output`, so any
  Agent backend (AI SDK, LangGraph, Mastra, direct OpenAI/Anthropic SDKs, local
  vLLM/Ollama, in-browser WebLLM) is interchangeable (§34).
- **The agentic-primitives contract** — how Skills (`SKILL.md`), Memory (`.ever/memory/`),
  and Tools (AI SDK `tool()` / MCP) are declared, discovered by progressive disclosure, and
  made available to the Agent at render time, under the permission gate (§58).
- **The connection convention** — third-party systems reached through their official SDKs,
  never raw `fetch`, behind source/agent adapters (§35).
- **The cache protocol** — key composition, versioning (`data/model/kit`), and invalidation
  semantics (§10).
- **The grounding / data-repo format** — how a data repo declares content, the
  context-vs-RAG split, capabilities/actions, and agent state.
- **The root `ever.yml` + `.ever/` conventions** — the project manifest and data-repo
  layout (§13.1).
- **A conformance test suite** — golden inputs/outputs every runtime must satisfy, so all
  three implementations are provably equivalent.

:::info Why spec-first is the strategic choice
The defensible, durable asset is the *protocol* plus the *conformance suite*. Reference
implementations in three languages are how you reach every developer community at once; the
spec is how the idea outlives any one of them and invites cloud providers and other
frameworks to implement it too.
:::

---

## § 17 — TypeScript: the reference implementation

TypeScript is non-negotiable and leads. Nearly every AI framework targets Python or
TypeScript, and TS uniquely spans the web-developer and AI-developer communities. The goal
is to *reuse the npm ecosystem*, never to rebuild Node.

| Concern | Choice |
| --- | --- |
| Transport / host | Nitro v3 (h3 v2) — portable across Node, Bun, Deno, and edge via deploy presets; streaming and unstorage built in (§43) |
| Inference adapter | Vercel AI SDK 6 + AI Gateway as one `AgentProvider`; structured `Output` gives constrained decoding |
| Render-time tool loop | AI SDK 6 `ToolLoopAgent` with `stopWhen` (budget) and `prepareStep` (per-step skill/tool/memory selection) — the §16b loop |
| Component DSL & Tier-2 engine | **json-render** (Apache-2.0) — a Zod catalog whose `catalog.prompt()` constrains the decode, a streamable JSON IR, and shipped renderers |
| Projection & hydration | json-render IR lowers to **Solid** signal islands by default (React second); inert HTML + signal islands, never iframes (§9.4) |
| Warm/build & cache | Vite for warm-time pre-generation and bundling; edge KV + vector store for the two-layer cache; deployable to Fluid Compute / edge functions |

:::tip Reuse, don't rebuild
Ever-TS is a thin, opinionated runtime *on top of* npm — HTTP, AI SDK, Zod, a renderer, a
cache — not a new platform. Developers keep their packages, their deploy targets, and their
mental model; Ever Zero supplies the model-as-server loop around them.
:::

### Build foundation: Vite + Nitro

Ever-TS does not hand-roll a dev server, bundler, or HMR — it is a **Vite** plugin/app.
An entire framework can be built as a
Vite plugin. Vite gives Ever-TS:

- Dev server with instant HMR
- The plugin pipeline
- The **Environment API** (one app, many runtimes — Node, Bun, Deno, edge/workerd)
- A production build via Rollup / Rolldown, transformed by **Oxc** (§9.3) — the same
  transformer that compiles the Agent's generated code

**Nitro** is the deploy/runtime substrate (deploy presets + the unstorage cache, §37).
Ever-TS adds the model-as-server loop on top. Reuse, not reinvent.

---

## § 18 — Python: the data- and ML-native runtime (deferred)

:::note Deferred past the TypeScript MVP (§44)
Python ships after the TS reference stack is stable, not before.
:::

Python is where most models, data pipelines, and retrieval stacks already live; a
Ever-Python runtime lets teams put the framework *next to* their model and data with no
language boundary — reusing PyPI rather than reinventing it.

| Concern | Choice |
| --- | --- |
| Transport / host | ASGI app (Starlette / FastAPI) on Uvicorn or Granian; native async streaming |
| Component DSL | pydantic models — the natural Python mirror of the Zod/serde schema |
| Constrained decoding | Outlines, XGrammar, or llguidance — first-class in vLLM/SGLang |
| Inference | Local via vLLM / transformers / llama-cpp-python, or hosted via openai/anthropic SDKs / litellm |
| Projection & cache | Jinja2 for deterministic projection templates; redis + FAISS/Milvus for the two-layer cache |

---

## § 19 — Rust: the performance host (coming soon)

:::note In the works, coming soon
We are building a Rust runtime for Ever Zero (M6 in the §44 milestone plan). It comes next to
the TypeScript runtime on Vite and Nitro, which stays the reference, and it will be compared
head-to-head with it on performance.
:::

Rust is for teams who want ultimate performance out of the box — the ideal language for
the *host shell* (§15): networking, cache, routing, sandboxing, where predictable low
latency and memory safety matter most, fronting render cores written in any language.

The planned stack. It is a plan and may change before release:

| Concern | Planned choice |
| --- | --- |
| Transport / host | Axum, Tower, and Hyper on Tokio for HTTP/WS; rustls for TLS |
| Component DSL | Serde + Schemars for (de)serialization and schema generation from the shared spec |
| Constrained decoding | llguidance is *Rust-native* (~50 µs/token); local inference via candle, mistral.rs, or llama.cpp bindings |
| Projection & cache | MiniJinja for projection; redis or embedded sled plus an HNSW index for the semantic cache |
| Sandbox | Wasmtime — hard capability boundary for generated interactive code |
| Databases | SQLx |
| API description | OpenAPI, generated through utoipa |
| Traces and logs | tracing |

:::tip The Rust host can wrap the others
Because the host/renderer seam is clean, a Rust host can serve a TypeScript or Python
render core over the adapter — giving teams Rust-grade transport and caching even while
generating with a Python model stack.
:::

---

## § 20 — One app, three runtimes

Because behavior is pinned by the spec and the conformance suite, a single Ever Zero app — its
data repo, root `ever.yml`, generated kit, and policies — runs on any of the three
runtimes. The choice becomes operational (team language, perf needs, deploy target), not
architectural.

| Concern | TypeScript | Python | Rust (planned) |
| --- | --- | --- | --- |
| HTTP / WS host | Nitro v3 (h3 v2) | Starlette / FastAPI | Axum + Tower + Hyper on Tokio |
| DSL schema | Zod | pydantic | Serde + Schemars |
| Constrained decode | AI SDK / json-render | Outlines / XGrammar | llguidance (native) |
| Projection / renderer | json-render → Solid | Jinja2 | MiniJinja |
| Local inference | → vLLM / bindings | vLLM / transformers | candle / mistral.rs |
| Hosted model | AI SDK / Gateway | litellm / SDKs | async-openai / reqwest |
| Cache (L1/L2) | edge KV + vector | redis + FAISS | sled/redis + HNSW |
| Sandbox | Worker / workerd | wasmtime-py | Wasmtime |

*Table 5 — The same concerns, mapped to idiomatic libraries per language. Every cell reuses an existing ecosystem; none rebuilds the runtime.*

The `ever.yml` at the repo root ties the app together regardless of which runtime hosts it:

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

**Recommended sequencing**: ship the **spec** and the **TypeScript** reference first
(largest community, fastest iteration), bring up **Rust** for the high-performance host
(in the works, coming soon), and keep **Python** close behind for data/ML-native teams —
all gated by the shared conformance suite.

---

## § 43 — The TypeScript reference stack (MVP)

The MVP is TypeScript-only; Python is deferred (§18), and a Rust runtime is in the works and
coming soon (§19). One language shipped end-to-end beats three half-built — and TypeScript
wins the MVP because the model, the web, the CLI (Ink), the AI SDK, and every protocol and
deploy adapter already live in one ecosystem.

| Concern | MVP choice | Alternatives behind the interface |
| --- | --- | --- |
| Language / runtime | TypeScript on Node 24 LTS (Bun / Deno too) | one ecosystem for Agent + web + CLI; web-standard runtime |
| Build / dev | Vite 8 (Rolldown + Oxc) | the vinext foundation; HMR + Environment API |
| Server / deploy | Nitro v3 (h3 v2, Rolldown) | no Hono — h3 routes; deploy-anywhere (Node/Bun/Deno/CF/Vercel) |
| Plugin kernel | hookable + a typed token registry | tapable; awilix lifetimes; Backstage-style refs |
| Model provider | Vercel AI SDK 6 + AI Gateway | LangGraph, Mastra, vLLM/Ollama, WebLLM |
| Structured output | AI SDK Output + Zod (validate / repair) | XGrammar / llguidance via vLLM/SGLang/Ollama |
| Compile generated TSX | Oxc (oxc-transform) | shares the build transformer — not SWC (§9.3) |
| CLI | oclif (verbs) + Ink 7 (console) | citty if cold-start matters |
| Git data-plane | isomorphic-git | simple-git where a git binary exists |
| Schema | Standard Schema (Zod) | Valibot, ArkType, raw JSON Schema |
| Cache | two-layer (exact + semantic) over unstorage | Redis / KV / disk drivers (§10) |
| Deploy (MVP) | Nitro presets: Node · Bun · Deno · Vercel · Cloudflare | Docker / k8s; ever.co managed (§37) |

*Table 21 — The MVP reference stack. Every "choice" is the default behind an interface the architecture already defined; none is load-bearing for the design.*

:::info Runtimes: develop on Node, deploy on any of the three
Ever Zero targets **Node 24 (Active LTS), Bun, and Deno** — with an honest split. *Deploying*
to Bun or Deno is first-class from day 0: Nitro ships production `bun`, `deno-server`, and
`deno-deploy` presets, and every Ever Zero dependency (unstorage, Better Auth, AI SDK,
json-render, isomorphic-git) is runtime-agnostic. The *dev server and build* run best on
Node 24, because Vite does not yet bless Bun/Deno for `0 dev`. The one native binary, Oxc
(`oxc-transform`), ships a WASM fallback for runtimes where its NAPI build will not load.
So the shipped site runs natively on whichever runtime you deploy to; the authoring tool
stays on Node.
:::

### Monorepo layout

The repo is a monorepo of small packages, keeping the core minimal and everything else
published independently:

```
apps/
  cli              the 0 binary (oclif verbs) + the Ink agentic console
  create-ever-zero      the scaffolder           e2e   end-to-end tests
packages/
  core             the two contracts (Agent + render runtime) + data-repo conventions
  kernel           plugin loader · lifecycle hooks · typed registry · config resolver
  runtime          request lifecycle · tiers · cache · grounding · self-improvement
  plugin           base classes / interfaces every plugin builds on (kernel loads them)
  plugins/
    ui                 the 0 ui dashboard — OPTIONAL plugin (0 add ui); an Ever Zero app (§67)
    provider-ai-sdk    default AgentProvider (AI SDK 6 + Gateway); -langchain/-claude later
    git-github · git-gitlab · git-generic        GitProvider adapters
    proto-rest · proto-graphql · proto-mcp-apps       protocol extensions
    deploy-node · deploy-vercel · deploy-cloudflare    (Bun/Deno are Nitro presets)
    kit-html         the default render kit (projection + sandbox)
```

*Listing 15 — Monorepo layout. Runnable apps in `apps/`; framework libraries in
`packages/`; every vendor-specific plugin in `packages/plugins/`. The core carries no
vendor dependency; plugins do.*

### MVP milestone plan (§44)

Milestones each produce something runnable, so the design is validated continuously rather
than at the end. The migration corpus of §24.2 is the standing test harness throughout:

| Milestone | Lands | Proves |
| --- | --- | --- |
| M0 · Spec & kernel | the protocol (Appendix E); plugin kernel, registry, config | the seams are real and typed |
| M1 · Render core | data repo, grounding, Tier-0/1, two-layer cache, one render kit | a static-feeling site from data, no app code |
| M2 · The CLI | create-ever-zero; `0 dev/build`; the Ink console + permission model | the end-user authoring loop |
| M3 · Providers | GitHub + GitLab + generic Git; AI SDK Agent + gateway; Node/Bun/Deno/Vercel/CF/Docker deploy | vendor-swappability, for real |
| M4 · Interfaces & migration | REST + MCP + llms.txt; Next/Astro + CMS import; shadow-mode proxy (§24.6) | bi-modal output; parity by converting a Vercel Next.js sample |
| M5 · Tiers 2–3 & self-improvement | constrained template-fill, synthesis, promotion, prebake, preview environments (§62) | cost/latency decay; the self-improvement loop (§14, §8.1) |
| M6 · Rust clone (in the works, coming soon) | re-implement the spec in Rust (the §15 host shell) | head-to-head performance vs TS — then maybe Python (§29) |

*Table 22 — A milestone plan in which every step is runnable and tested by migration.*

:::info Why TypeScript first — and what it does not preclude
Shipping one runtime well makes the spec (Appendix E) concrete and battle-tested. A **Rust
clone is in the works and coming soon (M6)**, for a head-to-head performance comparison; a
Python runtime (data / ML-native) comes only if the first customers want it. The spec is what
lets both follow without diverging (§20) — the MVP narrows the *implementation*, never the
*protocol*.
:::

---

## Learn more

- [Part IV · Implementation — TypeScript First](../design/04-implementation-typescript-first.md) — full §16–§20 coverage: the Ever Zero Protocol spec, agentic primitives, all three runtimes in depth.
- [Part XI · The TypeScript Reference Stack](../design/11-building-the-mvp.md) — §43 reference stack, §44 milestones, and the migration-corpus test harness.
