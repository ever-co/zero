---
title: Part VII · The Modular Architecture
sidebar_position: 16
description: "Ever Zero's core is exactly two things: an Agent (the AgentProvider) that renders responses — a model is just one field of it (§34) — and a runtime that grounds"
format: md
---

# Part VII · The Modular Architecture

## 30. A small core, and everything else a plugin

Ever Zero's core is exactly two things: an **Agent** (the AgentProvider) that renders responses — a model is just one *field* of it (§34) — and a **runtime** that grounds, constrains, caches, and serves them over a Git data repo. Everything else — which Git host, which model vendor, which agent framework, which API protocols, where it deploys, how it authenticates — is a *plugin*. The framework ships opinionated defaults, but it hard-codes none of them.

This inverts how frameworks usually grow. Most start small and accrete vendor assumptions until "the GitHub one" or "the LangChain one" is wired through the core. Ever Zero keeps the core ignorant: it knows the *shape* of a Git provider, a model provider, a deploy target — never a specific one. The model itself can read which capabilities are installed and configure them.

> **[KEY] The modularity invariant**
> 
> If a capability names a vendor, a protocol, or a runtime, it belongs in a plugin — not the core. The core may define the *interface* and ship a *default adapter*, but swapping that adapter must never require touching the core or any other plugin.

| Layer | In the core (the contract) | In plugins (the choices) |
| --- | --- | --- |
| Agent | AgentProvider · GroundingProvider | AI SDK 6 (default), LangGraph, Mastra, LlamaIndex; vLLM/Ollama/WebLLM |
| Source | GitProvider · DataSource; the data-repo conventions | GitHub, GitLab, Gitea, Bitbucket, Azure, generic-SSH; Postgres, Contentful, Sanity, S3, search |
| Interface | the render pipeline + a typed data schema | REST/OpenAPI, GraphQL, tRPC, MCP, MCP-Apps/A2UI, llms.txt |
| Presentation | RenderEngine + component-kit + projection seam (§9.2, §58) | json-render (default RenderEngine); renderers Solid / React / Lit / HTML; design systems |
| Build / transform | Transformer (parse · transform · codegen, §9.3) | Oxc (default), SWC, esbuild — swap the compiler without touching the core |
| Cache / storage | CacheProvider (two-layer, §10) | unstorage drivers: memory / FS / Redis / KV — swap the store per deploy |
| Delivery | the build-output contract + request pipeline | Vercel, Cloudflare, Node / Bun / Deno, Docker/k8s; auth, rate-limit, observability |

*Table 14 — The core owns interfaces; plugins own choices. Each row is independently swappable without touching the others.*

> **[KEY] What is fixed, and what is a plugin**
> 
> **The fixed substrate is three things:** the **build/dev tool (Vite)**, the **server substrate (Nitro / h3)**, and the **plugin kernel** itself (§31). These are the ground every plugin stands on — the one commitment Ever Zero makes.
> 
> **Everything else is a provider behind an interface** — explicitly including the parts people assume are baked in. The **Agent** is `AgentProvider` (AI SDK is only the default adapter, §34); the **code transformer** is `Transformer` (Oxc is the default — drop in SWC or esbuild, §9.3); the **Tier-2 render engine** is `RenderEngine` (json-render is the default, §58); and the **renderer runtime** (Solid / React / Lit), **Git host**, **cache store**, **auth**, **deploy target**, and **API protocols** are all providers or contributions. If it names a vendor or a library, you can replace it without forking Ever Zero.

The rest of this part defines the machinery that makes that true: the plugin kernel (§31), the two shapes every extension takes (§32), and how untrusted third-party plugins stay safe (§33). Part VIII then walks each swappable layer in depth.


### 31. The plugin kernel

The kernel is deliberately small: it loads plugins, runs a typed lifecycle, resolves configuration, and hands out capabilities through a registry. It builds on three proven ideas from the JavaScript ecosystem.

- **A typed lifecycle bus** (after UnJS *hookable* / webpack *tapable*). Plugins `tap` named phases; the kernel `call`s them. Each hook declares a *kind* taken from Rollup: **waterfall** (each plugin refines the previous result — used to merge config), **first/bail** (stop at the first plugin that answers — used to resolve a single provider), **sequential** (ordered, awaited — build/deploy), and **parallel** (unordered side-effects — telemetry).
- **A typed capability registry** (after Backstage's service-refs + extension-points, with *awilix*-style lifetimes). Capabilities are referenced by typed tokens, not strings; a plugin either *provides* a token (one implementation wins) or *contributes* to an extension point (many accumulate).
- **Config by deep-merge waterfall** (after Vite's `config` hook). Plugins contribute partial config; the kernel merges it; `ever.yml` (and the model) select providers by token. Ordering uses Vite's `enforce: pre|post` and `apply: dev|build|deploy`.

```
interface EverPlugin {
  name: string                        // namespaced: "@ever-zero/git-github"
  enforce?: 'pre' | 'post'            // order vs core (Vite-style)
  apply?: Mode | ((cfg, env) => boolean)

  // 1 - provide a swappable provider (the registry picks one by config)
  provides?: { ref: ProviderRef<any>; impl: unknown; lifetime?: 'singleton'|'scoped' }[]

  // 2 - contribute to accumulating extension points
  register?(reg: Registrar): void     // reg.get(ProtocolPoint).add(graphql)

  // 3 - tap typed lifecycle hooks
  hooks?: Partial<{
    config:          (cfg, env) => Partial<Config> | void   // waterfall, deep-merged
    'repo:resolve':  (ctx) => RepoBinding  | null            // first / bail
    'model:resolve': (ctx) => ModelBinding | null            // first / bail
    'render:setup':  (ctx) => void
    'server:setup':  (server) => void
    build:           (ctx) => void                           // sequential
    deploy:          (ctx) => void                           // sequential
    observe:         (event) => void                         // parallel
  }>
}
```
*Listing 14 — the whole plugin surface. A plugin provides providers, contributes to extension points, and/or taps lifecycle hooks. Nothing else is required of it.*

Discovery and install follow the npm/oclif model that Astro, Vite, and the Salesforce CLI already proved: extensions are packages named `@ever-zero/plugin-NAME` or `ever-plugin-NAME` carrying an `ever` manifest field that declares the tokens they provide and the points they contribute to. `0 add <name>` installs one at runtime; the manifest lets the **model** reason about a capability *before* it is installed.


### 32. Two shapes of extension: providers and contributions

Every extension is one of two shapes, and the distinction is the single most important design decision in the system, because it determines how conflicts resolve.

|  | Provider (resolve-by-config) | Contribution (accumulate) |
| --- | --- | --- |
| Cardinality | exactly one wins | many coexist |
| Resolved by | config / the model picks a token | all registered are active |
| Hook kind | first / bail | parallel / sequential |
| Examples | GitProvider, AgentProvider, Transformer, RenderEngine, CacheProvider, AuthProvider, DeployTarget, DataSource | API protocols, render kits / renderers, middleware, observability exporters, CLI commands |

*Table 15 — Swappable single providers vs accumulating contributions. Mapping each capability to the right shape is what keeps extension conflicts well-defined.*

A **provider** answers "which one?" — there is one Git host, one model backend, one deploy target per environment, chosen by `ever.yml` and resolvable by the model; the registry uses a bail hook so the first match wins. A **contribution** answers "what else?" — a site can expose REST *and* GraphQL *and* MCP at once, run several middlewares, and emit to multiple telemetry sinks; contributions register against a typed extension point and all of them run.


### 33. Keeping third-party plugins safe

A modular system invites untrusted code. Ever Zero treats plugins the way it treats the model and the data (Appendix F): useful, but not trusted by default.

- **Namespaced and encapsulated.** Capabilities are namespaced (ESLint-style) and registered in scoped contexts (Fastify-style) so two plugins cannot silently clobber each other; redeclaring a token in the same scope is an error, not a surprise.
- **Declared capabilities, least privilege.** A plugin's manifest declares the tokens it provides and the resources it needs (network hosts, secrets, filesystem); the kernel grants only those. Secrets are referenced by name (e.g. `GITHUB_TOKEN`) and resolved through a secrets provider — never stored in `ever.yml`.
- **Isolated failure.** A plugin that throws during a lifecycle phase is attributed and contained (Backstage-style): one bad extension degrades a capability, it does not crash the renderer.
- **The same trust boundary as generated code.** Anything a plugin causes to be rendered or run passes the same constrained-decoding, validation, and sandbox guarantees as model output (§9, Appendix F). A plugin widens what the site can *do*, never what it is allowed to *bypass*.

> **[PRO] Why modularity matters**
> 
> A small, governed core with a typed plugin API turns Ever Zero from a product into a *platform*: third parties ship Git hosts, model backends, protocols, and deploy targets without a pull request to the core, and the ecosystem — not the maintainers — sets the pace of integration.

