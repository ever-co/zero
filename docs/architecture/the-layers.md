---
title: The Swappable Layers
sidebar_position: 5
description: "The four swappable layers that sit above Ever Zero's fixed substrate: Agent (the pluggable mind), Source (Git providers & data sources), Interface (one schema, many protocols), and Delivery (deploy targets & cross-cutting)."
---

# The Swappable Layers

Constitution Principle 8 states that everything except Vite, Nitro/h3, and the kernel is a swappable plugin. That commitment organises into four distinct layers, each replaceable without touching the others. The model is a *field* inside the Agent layer; a CMS is an adapter inside the Source layer; REST and MCP are projections inside the Interface layer; Vercel is a preset inside the Delivery layer.

## Agent layer — the pluggable mind (§34)

The most important thing Ever Zero keeps pluggable is the AI itself — and the unit is an **Agent**, not a bare model. What produces a response reads the data repo, calls tools, may emit a structured UI plan (§58), and renders. A single model completion is merely the *simplest* agent. The model is one field of the Agent, and LangChain (or any framework) is one *adapter*, not the architecture.

The core defines two contracts and nothing more:

- **`AgentProvider`** — `generate()` and `stream()`, mirroring the AI SDK v6 `Agent` interface. It runs the plan → act → observe loop with tools and may end in a structured **`Output`** (the UI plan / IR, §58, §61). The model behind it is a config field (a gateway `provider/model` string). Structured output is validated; on local runtimes (vLLM / SGLang / Ollama) it is grammar-constrained (XGrammar / llguidance), which makes a render cacheable (§9, §10).
- **`GroundingProvider`** — `retrieve(query, filters)` (plus optional rerank), keeping RAG out of the model contract so a vector DB or LlamaIndex is just an adapter.

| Role | Reference adapter (default) | Other adapters |
| --- | --- | --- |
| Agent (the unit) | AI SDK 6 `ToolLoopAgent` (`Agent` is an interface) | LangGraph, Mastra, LlamaIndex; direct OpenAI / Anthropic SDKs |
| Model + routing | AI Gateway — hosted, `provider/model` strings, fallback | vLLM · SGLang · Ollama (local); WebLLM (in-browser) |
| Grounding / RAG | built-in retriever over the data repo | LlamaIndex.TS, vector DBs, hybrid search |
| Constrained decode | provider structured mode + validate / repair | XGrammar / llguidance / Outlines via vLLM · SGLang · Ollama |

*Table 16 — The Agent layer is adapters all the way down; the model is a field of the Agent, hosted by default. The core imports none of these — only the chosen adapter does.*

:::note Agent, not Model — and hosted by default
The unit is the **Agent** (AI SDK v6's own framing: `Agent` is an interface, `ToolLoopAgent` the default). LangGraph, Mastra, LlamaIndex, and the direct vendor SDKs each *implement* `AgentProvider`; the model is a swappable field. The default is a **hosted** Agent via the gateway — most users have no GPU. Local (vLLM/Ollama) and in-browser (WebLLM) are first-class but opt-in. Because nearly every engine speaks an OpenAI-compatible shape, one adapter covers all three locations (§12).
:::

**Cross-references:** [`../concepts/the-agent.md`](../concepts/the-agent.md) · [`../concepts/grounding.md`](../concepts/grounding.md) · [`../guides/writing-a-plugin.md`](../guides/writing-a-plugin.md)

## Source layer — Git providers & data sources (§35)

The data repo lives in Git — but *whose* Git is a plugin. GitHub and GitLab are equal citizens; so are Gitea/Forgejo, Bitbucket, Azure DevOps, and a plain SSH remote. The `GitProvider` interface splits into two capability tiers so it degrades gracefully:

- **The data-plane** (works everywhere, including raw SSH): clone, pull, read tree/blob at a ref, commit, branch, push. Backed by *isomorphic-git* (pure-JS, runs in browser/edge/serverless) by default, or *simple-git* (wraps the git binary) where a binary exists.
- **The control-plane** (API-only, capability-flagged): open a pull/merge request, manage webhooks, status checks, releases, repo creation. Backed by the host's SDK — Octokit (GitHub), Gitbeaker (GitLab), or `fetch` against Gitea/Bitbucket/Azure REST.

A provider advertises its `capabilities` (`pr`, `webhooks`, `checks`, …) so the renderer and CLI never assume a feature a plain remote lacks; the generic SSH provider is the universal floor.

Data sources follow the same pattern via a `DataSource` interface with three operations:

- `query` — live read at render time
- `import` — pull a CMS into the repo as files (§24.3 story)
- `subscribe` — webhook-driven re-sync

| Kind | Capability | Example adapters |
| --- | --- | --- |
| Git host | data-plane + control-plane (flagged) | GitHub, GitLab, Gitea/Forgejo, Bitbucket, Azure, generic-SSH |
| SQL | query at render | Postgres/MySQL/SQLite via Drizzle, Prisma, Kysely |
| CMS | import → repo · subscribe | Keystatic & TinaCMS (git-native), Contentful, Sanity, Strapi, Payload, WordPress |
| Object store | read/write assets | S3 · R2 · B2 · MinIO (S3 API); Azure Blob (own adapter) |
| Search | query / vector | Typesense, Meilisearch, Elasticsearch |

*Table 17 — Source adapters. Auth is always by reference (e.g. `tokenEnv: GITHUB_TOKEN`), never inline; short-lived scoped tokens are preferred (GitHub App, GitLab project token).*

**Cross-references:** [`../concepts/the-data-repo.md`](../concepts/the-data-repo.md) · [`../concepts/grounding.md`](../concepts/grounding.md)

## Interface layer — one schema, many protocols (§36)

Ever Zero serves humans and agents from one core (§3); the *protocols* it exposes are extensions. A site declares a typed data schema once, and each protocol extension projects that schema into its own surface. Ever Zero deliberately does not over-invest in APIs: **REST (on Nitro/h3) + MCP + llms.txt + GraphQL** all ship; tRPC is a later extension.

| Extension | Surface | Built on | Generated from |
| --- | --- | --- | --- |
| `@ever-zero/proto-mcp` (day 0) | agent tools / resources / prompts | `@modelcontextprotocol/sdk` | schema → MCP resources + tools |
| `@ever-zero/proto-rest` (day 0) | REST + OpenAPI at `/api` | Nitro h3 + zod-openapi | schema → routes + spec |
| `@ever-zero/llms-txt` (day 0) | `/llms.txt` + `/llms-full.txt` | static generation | content → index |
| `@ever-zero/proto-graphql` (shipped) | GraphQL at `/graphql` | Pothos + graphql-yoga | schema → types + resolvers |
| `@ever-zero/proto-trpc` (later) | internal typed RPC | tRPC v11 | TS types (no codegen) |
| `@ever-zero/proto-mcp-apps` (post-MVP) | interactive agent UI | MCP Apps SEP-1865 (`ui://` resource, host-sandboxed iframe) | reuses the render kit |

*Table 18 — Protocol extensions, MVP-first. The linchpin is **Standard Schema** (Zod/Valibot/…): the same field definitions feed REST, MCP, and GraphQL, so one schema serves humans and agents at once.*

:::info The agent web, for free
Because MCP, h3, and Yoga all build on Fetch + Standard Schema, exposing a Model Context Protocol server is the *same* data definition that drives the human REST/GraphQL. MCP Apps hands an agent host Ever Zero's own components as a sandboxed `ui://` app, generated from the same plan — a fourth projection beside REST/MCP/Markdown. The bi-modal thesis (§3) collapses to one schema, two audiences.
:::

The simplest agent surface needs no protocol at all: because the projector already emits Markdown (§3, §9.2), every page is available by content negotiation (`Accept: text/markdown` or a `.md` URL). MCP is the protocol for agents that *act*; Markdown is the format for agents that *read*.

### The MCP-Apps projection

The projector lowers the same UI plan (§3) to a `text/html;profile=mcp-app` `ui://` resource. `@ever-zero/proto-mcp-apps` — built on `@modelcontextprotocol/ext-apps` — registers the resource, wires tools via `_meta.ui.resourceUri` with a `visibility` policy (default `["model","app"]`; mutating tools require `"app"` plus host approval), and derives the `_meta.ui.csp` connect/resource/frame allow-lists from the data versions the component was grounded against. The foreign agent host (Claude, ChatGPT, Goose) frames and sandboxes the bundle per SEP-1865; the only live surface is the standard `ui/*` JSON-RPC-over-postMessage bridge.

One plan now lowers to four projections: human HTML, JSON/MCP, Markdown, and the MCP-Apps interactive UI.

:::warning No iframes on human surfaces
The host-mandated iframe sandbox in MCP Apps is the *agent host's* trust boundary, not the human surface. Constitution Principle 6 ("no iframes ever") governs the human HTML surface only; it does not conflict with MCP Apps SEP-1865, which is an agent-targeted projection running inside the agent host's own sandbox.
:::

**Cross-references:** [`../concepts/bi-modal-web.md`](../concepts/bi-modal-web.md) · [`../concepts/output-modes.md`](../concepts/output-modes.md) · [`../guides/protocols.md`](../guides/protocols.md)

## Delivery layer — deploy targets & cross-cutting extensions (§37)

Where an Ever Zero app runs is an adapter, the way Astro, Nuxt, and SvelteKit do it: one app, many targets, chosen at deploy time (§15.3). In the TypeScript MVP those adapters are **Nitro deploy presets** and the cache layer is **unstorage** (§43), so "deploy anywhere" is inherited, not rebuilt.

| Target | Adapter approach | Tier-0 / Tier-1 mapping |
| --- | --- | --- |
| Ever Zero (ever.co) | first-party managed | edge prebake + cache; every loop on by default |
| Vercel | Build Output API · Fluid Compute | static output + ISR / data cache |
| Cloudflare | OpenNext · Workers | Static Assets (Tier-0) + KV (Tier-1 / semantic cache) |
| Node / Bun / Deno | standalone server (web-standard h3 via Nitro) | disk / Redis cache |
| Docker / k8s | container image + Deployment | Redis / disk cache; any reverse proxy |

*Table 19 — Deploy adapters. The traffic signal and prebake decision (§8.1) belong to the runtime, so traffic-aware pre-rendering is portable across all targets.*

### Cross-cutting extensions

Cross-cutting concerns are extensions too, each `0 add`-installable and model-configurable:

- **Auth** — Better Auth as the self-hosted default; Clerk and WorkOS as managed adapters behind one session/RBAC contract the model can reference for field-level authorization.
- **Rate limiting** — a token-bucket / sliding-window the model attaches per route or per tool.
- **Observability** — OpenTelemetry auto-instrumentation of the HTTP and data layers.

None of these live in the core.

**Cross-references:** [`../concepts/caching.md`](../concepts/caching.md) · [`../concepts/render-tiers.md`](../concepts/render-tiers.md) · [`../guides/deploying.md`](../guides/deploying.md) · [`../guides/observability.md`](../guides/observability.md)

## Summary

| Layer | What it replaces | Fixed substrate below it |
| --- | --- | --- |
| Agent | AI model, agent framework, RAG engine | `@ever-zero/core` seam contracts |
| Source | Git host, CMS, SQL DB, object store | `@ever-zero/kernel` plugin loader |
| Interface | REST, MCP, GraphQL, tRPC, llms.txt | Nitro/h3 (Fetch-based router) |
| Delivery | Deploy target, auth, rate limiting, observability | Nitro presets + unstorage |

Every layer is governed by the same plugin contract (`definePlugin`, `provides`, `register`, `hooks`). Swapping any one layer has no effect on the others.

## Learn more

- [`../design/08-swappable-layers.md`](../design/08-swappable-layers.md) — full design deep-dive covering §34–§37 in detail
