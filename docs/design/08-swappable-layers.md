---
title: Part VIII · The Swappable Layers
sidebar_position: 17
description: "The most important thing Zero keeps pluggable is the AI itself — and the unit is an Agent, not a bare model. What produces a response reads the data repo,"
format: md
---

# Part VIII · The Swappable Layers

## 34. The Agent layer (the pluggable mind)

The most important thing Ever Zero keeps pluggable is the AI itself — and the unit is an **Agent**, not a bare model. What produces a response reads the data repo, calls tools, may emit a structured UI plan (§58), and renders; a single model completion is merely the *simplest* agent. The model is one *field* of the Agent, and LangChain (or any framework) is one *adapter* — not the architecture.

The core defines two contracts and nothing more:

- **`AgentProvider`** — `generate()` and `stream()`, mirroring the AI SDK v6 `Agent` interface: it runs the plan→act→observe loop with tools and may end in a structured **`Output`** — the UI plan / IR (§58, §61). The model behind it is a config field (a gateway `provider/model` string); structured output is validated, and on local runtimes (vLLM / SGLang / Ollama) grammar-constrained (XGrammar / llguidance), which is what makes a render cacheable (§9, §10).
- **`GroundingProvider`** — `retrieve(query, filters)` (+ optional rerank), keeping RAG out of the model contract so a vector DB or LlamaIndex is just an adapter.

| Role | Reference adapter (default) | Other adapters |
| --- | --- | --- |
| Agent (the unit) | AI SDK 6 `ToolLoopAgent` (Agent is an interface) | LangGraph, Mastra, LlamaIndex; direct OpenAI / Anthropic SDKs |
| Model + routing | AI Gateway — hosted, `provider/model` strings, fallback | vLLM · SGLang · Ollama (local); WebLLM (in-browser) |
| Grounding / RAG | built-in retriever over the data repo | LlamaIndex.TS, vector DBs, hybrid search |
| Constrained decode | provider structured mode + validate / repair | XGrammar / llguidance / Outlines via vLLM·SGLang·Ollama |

*Table 16 — The Agent layer is adapters all the way down; the model is a field of the Agent, hosted by default. The core imports none of these — only the chosen adapter does.*

> **[KEY] Agent, not Model — and hosted by default**
> 
> The unit is the **Agent** (AI SDK v6's own framing: `Agent` is an interface, `ToolLoopAgent` the default); LangGraph, Mastra, LlamaIndex, and the direct vendor SDKs each *implement* `AgentProvider`, while the model is a swappable field. The default is a **hosted** Agent via the gateway — most users have no GPU; local (vLLM/Ollama) and in-browser (WebLLM) are first-class but opt-in. Because nearly every engine speaks an OpenAI-compatible shape, one adapter covers all three locations (§12).


### 35. The source layer: Git providers & data sources

The data repo lives in Git — but *whose* Git is a plugin. GitHub and GitLab are equal citizens; so are Gitea/Forgejo, Bitbucket, Azure DevOps, and a plain SSH remote. The `GitProvider` interface splits into two capability tiers so it degrades gracefully:

- **The data-plane** (works everywhere, even raw SSH): clone, pull, read tree/blob at a ref, commit, branch, push. Backed by *isomorphic-git* (pure-JS, runs in browser/edge/serverless) by default, or *simple-git* (wraps the git binary) where one exists.
- **The control-plane** (API-only, capability-flagged): open a pull/merge request, manage webhooks, status checks, releases, repo creation. Backed by the host's SDK — Octokit (GitHub), Gitbeaker (GitLab), or `fetch` against Gitea/Bitbucket/Azure REST.

A provider advertises its `capabilities` (`pr`, `webhooks`, `checks`, …) so the renderer and CLI never assume a feature a plain remote lacks; the generic SSH provider is the universal floor. Data sources follow the same pattern via a `DataSource` interface: `query` (live read at render), `import` (pull a CMS into the repo as files — the §24.3 story), and `subscribe` (webhook-driven re-sync).

| Kind | Capability | Example adapters |
| --- | --- | --- |
| Git host | data-plane + control-plane (flagged) | GitHub, GitLab, Gitea/Forgejo, Bitbucket, Azure, generic-SSH |
| SQL | query at render | Postgres/MySQL/SQLite via Drizzle, Prisma, Kysely |
| CMS | import → repo · subscribe | Keystatic & TinaCMS (git-native), Contentful, Sanity, Strapi, Payload, WordPress |
| Object store | read/write assets | S3 · R2 · B2 · MinIO (S3 API); Azure Blob (own adapter) |
| Search | query / vector | Typesense, Meilisearch, Elasticsearch |

*Table 17 — Source adapters. Auth is always by reference (e.g. `tokenEnv: GITHUB_TOKEN`), never inline; short-lived scoped tokens preferred (GitHub App, GitLab project token).*


### 36. The interface layer: one schema, many protocols

Zero serves humans and agents from one core (§3); the *protocols* it exposes are extensions. A site declares a typed data schema once, and each protocol extension projects that schema into its own surface — "need a public API or an agent endpoint? add the extension and the Agent wires it to your data." Zero deliberately does *not* over-invest in APIs: the MVP ships **REST (on Nitro/h3) + MCP + llms.txt** from day 0; GraphQL and tRPC are later extensions; MCP Apps (SEP-1865) ships as an agent-targeted projection — its host-mandated iframe sandbox is the agent host's trust boundary, not the human surface the no-iframe rule (§9.4) governs.

| Extension | Surface | Built on | Generated from |
| --- | --- | --- | --- |
| @ever-zero/proto-mcp  (day 0) | agent tools / resources / prompts | @modelcontextprotocol/sdk | schema → MCP resources + tools |
| @ever-zero/proto-rest  (day 0) | REST + OpenAPI at /api | Nitro h3 + zod-openapi | schema → routes + spec |
| @ever-zero/llms-txt  (day 0) | /llms.txt + /llms-full.txt | static generation | content → index |
| @ever-zero/proto-graphql  (later) | GraphQL at /graphql | Pothos + graphql-yoga | schema → types + resolvers |
| @ever-zero/proto-trpc  (later) | internal typed RPC | tRPC v11 | TS types (no codegen) |
| @ever-zero/proto-mcp-apps  (extension, post-MVP) | interactive agent UI | MCP Apps SEP-1865 (ui:// resource, host-sandboxed iframe) | reuses the render kit |

*Table 18 — Protocol extensions, MVP-first. The linchpin is **Standard Schema** (Zod/Valibot/…): the same field definitions feed REST, MCP, and (later) GraphQL, so one schema serves humans and agents at once.*

> **[KEY] The agent web, for free**
> 
> Because MCP, h3, and Yoga all build on Fetch + Standard Schema, exposing a Model Context Protocol server is the *same* data definition that drives the human REST/GraphQL — and MCP Apps hands an agent host Zero's own components as a sandboxed ui:// app, generated from the same plan — a fourth projection beside REST/MCP/Markdown. The bi-modal thesis (§3) collapses to one schema, two audiences.

And the simplest agent surface needs no protocol at all: because the projector already emits Markdown (§3, §9.2), every page is available by content negotiation (`Accept: text/markdown` or a `.md` URL) — the cheap, model-native read that reading agents prefer and that `llms.txt` formalizes. MCP is the protocol for agents that *act*; Markdown is the format for agents that *read*.

**The MCP-Apps projection.** The projector lowers the *same* UI plan (§3) to a `text/html;profile=mcp-app` `ui://` resource. `@ever-zero/proto-mcp-apps` — built on `@modelcontextprotocol/ext-apps` — registers the resource, wires tools via `_meta.ui.resourceUri` with a `visibility` policy (default `["model","app"]`; mutating tools require `"app"` plus host approval), and derives the `_meta.ui.csp` connect/resource/frame allow-lists from the data versions the component was grounded against (restrictive by default; `permissions` only where the component needs them). The foreign agent host (Claude, ChatGPT, Goose) frames and sandboxes the bundle per SEP-1865; the only live surface is the standard `ui/*` JSON-RPC-over-postMessage bridge. One plan now lowers to four projections — human HTML, JSON/MCP, Markdown, and the MCP-Apps interactive UI.


### 37. The delivery layer: deploy targets & cross-cutting extensions

Where a Zero app runs is an adapter, the way Astro, Nuxt, and SvelteKit do it: one app, many targets, chosen at deploy time (§15.3). In the TypeScript MVP those adapters are **Nitro deploy presets** and the cache layer is **unstorage** (§43), so "deploy anywhere" is inherited, not rebuilt.

| Target | Adapter approach | Tier-0 / Tier-1 mapping |
| --- | --- | --- |
| Ever Zero (ever.co) | first-party managed | edge prebake + cache; every loop on by default |
| Vercel | Build Output API · Fluid Compute | static output + ISR / data cache |
| Cloudflare | OpenNext · Workers | Static Assets (Tier-0) + KV (Tier-1 / semantic cache) |
| Node / Bun / Deno | standalone server (web-standard h3 via Nitro) | disk / Redis cache |
| Docker / k8s | container image + Deployment | Redis / disk cache; any reverse proxy |

*Table 19 — Deploy adapters. The traffic signal and prebake decision (§8.1) belong to the runtime, so traffic-aware pre-rendering is portable across all of them.*

Cross-cutting concerns are extensions too: **auth** (Better Auth as the self-hosted default; Clerk and WorkOS as managed adapters behind one session/RBAC contract the model can reference for field-level authorization), **rate limiting** (a token-bucket / sliding-window the model attaches per route or per tool), and **observability** (OpenTelemetry auto-instrumentation of the HTTP and data layers). None live in the core; each is `0 add`-installable and model-configurable.

