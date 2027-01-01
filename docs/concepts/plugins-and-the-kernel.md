---
title: Plugins & the Kernel
sidebar_position: 5
---

# Plugins & the Kernel

Exactly **three** things are fixed in Ever Zero — Vite, Nitro/h3, and the **kernel** (`@ever-zero/kernel`). Everything else is a swappable plugin selected by token (Constitution [Principle 8](./the-constitution.md)). This page explains the model the kernel enforces; to *author* one, see [Writing a plugin](../guides/writing-a-plugin.md).

## Two registration shapes — and only two

A plugin contributes to the system in exactly two ways:

| Shape | API | Resolution |
|-------|-----|------------|
| **Provider** | `provides: [{ ref, impl }]` | exactly **one** wins per ref (first/bail) |
| **Contribution** | `register(reg)` → `reg.contribute(point, item)` | **all** accumulate, all active |

A provider answers "who implements this capability?" — and only one can. A contribution adds to an extension point — and every contribution is kept. The kernel's typed registry is the single place capabilities are bound and resolved.

The distinction determines how conflicts resolve (§32):

| | Provider (resolve-by-config) | Contribution (accumulate) |
|---|---|---|
| Cardinality | exactly one wins | many coexist |
| Resolved by | config / the model picks a token | all registered are active |
| Hook kind | first / bail | parallel / sequential |
| Examples | `GitProvider`, `AgentProvider`, `Transformer`, `RenderEngine`, `CacheProvider`, `AuthProvider`, `DeployTarget`, `DataSource` | API protocols, render kits, middleware, observability exporters, CLI commands |

*Table 15 (§32) — Swappable single providers vs accumulating contributions. Mapping each capability to the right shape keeps extension conflicts well-defined.*

:::note
A site can expose REST **and** GraphQL **and** MCP at once (contributions all run), while it always has exactly one Git host and one deploy target per environment (providers, one wins).
:::

## Resolution happens once, at boot

This is the load-bearing performance property: providers are resolved **once at boot**, never per request. The request path reads an already-decided winner. An `ever.yml` selection picks the winner among competing providers (first/bail in plugin order); an unselected ref with a single provider binds directly; two providers of the same unselected ref is an error you resolve with a selection.

```ts
// at boot:
const agent = registry.resolve(AgentProviderRef);   // decided once
// per request: the runtime uses `agent` directly — no re-resolution
```

## Tokens are imported, so mistakes are compile errors

A capability is a **phantom-typed token** you import:

```ts
import { AgentProviderRef } from "@ever-zero/core";

provides: [{ ref: AgentProviderRef, impl: myAgent }]
//                                   ^ must satisfy AgentProvider, or it won't compile
```

A mistyped capability reference or a wrong `impl` shape is a **type error**, not a runtime surprise. Provider refs end in `Ref` (`AgentProviderRef`); extension points end in `Point` (`ProtocolPoint`).

## The lifecycle

The kernel runs a typed lifecycle **once** and returns the resolved runtime. Each phase is contained: a throwing plugin is **degraded and attributed**, not allowed to abort the whole boot.

```
load → order/apply → config (waterfall) → resolve (providers + repo/model) →
register (contributions) → render:setup → server:setup
```

- **load** — validate each plugin's manifest as pure data (name, secret *names*, net hosts) **before** importing it; a malformed manifest is contained.
- **order/apply** — `enforce: pre|post` ordering and `apply: dev|build|deploy` (or a predicate) gating.
- **config** — a deep-merged waterfall produces the final config every provider sees.
- **resolve** — bind the winning providers + first-bail repo/model bindings.
- **register** — accumulate every enabled contribution.
- **setup** — hand the resolved providers + contributions to the runtime.

The lifecycle bus builds on three proven ideas from the JavaScript ecosystem (§31):

- **Typed lifecycle bus** (after UnJS *hookable* / webpack *tapable*) — plugins `tap` named phases; the kernel `call`s them. Each hook declares a *kind* taken from Rollup: **waterfall** (each plugin refines the previous result, used to merge config), **first/bail** (stop at the first plugin that answers, used to resolve a single provider), **sequential** (ordered, awaited — build/deploy), and **parallel** (unordered side-effects — telemetry).
- **Typed capability registry** (after Backstage's service-refs + extension-points) — capabilities are referenced by typed tokens, not strings; a plugin either *provides* a token (one implementation wins) or *contributes* to an extension point (many accumulate).
- **Config by deep-merge waterfall** (after Vite's `config` hook) — plugins contribute partial config; the kernel merges it; `ever.yml` (and the model) select providers by token.

### Full plugin surface

Every lifecycle hook a plugin may tap is shown below (§31, Listing 14):

```ts
interface EverPlugin {
  name: string                        // namespaced: "@ever-zero/git-github"
  enforce?: 'pre' | 'post'            // order vs core (Vite-style)
  apply?: Mode | ((cfg, env) => boolean)

  // 1 — provide a swappable provider (the registry picks one by config)
  provides?: { ref: ProviderRef<any>; impl: unknown; lifetime?: 'singleton'|'scoped' }[]

  // 2 — contribute to accumulating extension points
  register?(reg: Registrar): void     // reg.get(ProtocolPoint).add(graphql)

  // 3 — tap typed lifecycle hooks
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

*Listing 14 (§31) — the whole plugin surface. A plugin provides providers, contributes to extension points, and/or taps lifecycle hooks. Nothing else is required of it.*

## Discovery and runtime install

Plugins are discovered by scanning `node_modules` for `@ever-zero/*`, `@ever-zero/plugin-*`, or `ever-plugin-*` packages and reading each one's `ever` manifest **without importing it**. A fresh `0 add <name>` is picked up by re-scanning — **no core rebuild, no build-graph entry** (Constitution [Principle 9](./the-constitution.md)).

> Plugins handed to the kernel **programmatically** (`bootFromPlugins` / `discoveredFromPlugins` — the testing/embedding path) skip the node_modules name-shape gate: the developer supplied the object directly, so any valid package name is accepted. This is what lets an in-process fixture like the [hello-ever](../examples.md) example boot the real kernel.

## Least privilege

Every plugin runs under a capability-scoped context. Its manifest declares the resources it needs:

```jsonc
// package.json
"ever": {
  "provides": ["@ever-zero/core:agent-provider"],
  "needs": { "net": ["api.openai.com"], "secrets": ["AI_GATEWAY_API_KEY"] }
}
```

The kernel grants **only** those hosts and secret *names* — nothing else. Secrets are resolved through a secrets provider at boot and never stored in `ever.yml`. → [Writing a plugin → Capabilities & secrets](../guides/writing-a-plugin.md#capabilities-and-secrets).

Plugin safety rests on four properties (§33):

- **Namespaced and encapsulated** — capabilities are namespaced (ESLint-style) and registered in scoped contexts (Fastify-style); redeclaring a token in the same scope is an error, not a silent clobber.
- **Declared capabilities, least privilege** — the manifest declares the tokens the plugin provides and the resources it needs (network hosts, secrets, filesystem); the kernel grants only those.
- **Isolated failure** — a plugin that throws during a lifecycle phase is attributed and contained (Backstage-style): one bad extension degrades a capability, it does not crash the renderer.
- **Same trust boundary as generated code** — anything a plugin causes to be rendered or run passes the same constrained-decoding, validation, and sandbox guarantees as model output (§9, Appendix F). A plugin widens what the site can *do*, never what it is allowed to *bypass*.

:::warning
Two providers of the same ref with no `ever.yml` selection is a **boot error**. This is intentional: the kernel will not silently pick one. Resolve it with an explicit selection in `ever.yml` or by removing one of the competing plugins.
:::

For a full treatment of provider vs contribution semantics see [Providers vs Contributions](../extending/providers-vs-contributions.md); for the full plugin safety model see [Plugin Safety](../extending/plugin-safety.md).

## The core vs plugin boundary

The modularity invariant (§30): if a capability names a vendor, a protocol, or a runtime, it belongs in a plugin — not the core. The core may define the *interface* and ship a *default adapter*, but swapping that adapter must never require touching the core or any other plugin.

| Layer | In the core (the contract) | In plugins (the choices) |
|---|---|---|
| Agent | `AgentProvider` · `GroundingProvider` | AI SDK 7 (default), LangGraph, Mastra, LlamaIndex; vLLM/Ollama/WebLLM |
| Source | `GitProvider` · `DataSource`; the data-repo conventions | GitHub, GitLab, Gitea, Bitbucket, Azure, generic-SSH; Postgres, Contentful, Sanity, S3, search |
| Interface | the render pipeline + a typed data schema | REST/OpenAPI, GraphQL, tRPC, MCP, MCP-Apps/A2UI, llms.txt |
| Presentation | `RenderEngine` + component-kit + projection seam | json-render (default); Solid / React / Lit / HTML renderers; design systems |
| Build / transform | `Transformer` (parse · transform · codegen) | Oxc (default), SWC, esbuild |
| Cache / storage | `CacheProvider` (two-layer) | unstorage drivers: memory / FS / Redis / KV |
| Delivery | the build-output contract + request pipeline | Vercel, Cloudflare, Node / Bun / Deno, Docker/k8s; auth, rate-limit, observability |

*Table 14 (§30) — The core owns interfaces; plugins own choices. Each row is independently swappable without touching the others.*

## The seam map

Every swappable seam, its token, and its default provider is tabulated on the [Architecture](../architecture.md#the-substrate-fixed-vs-everything-else-a-plugin) page; the [Packages](../packages.md) page maps each to its `@ever-zero/*` package.

## Learn more

- [Part VII · The Modular Architecture](../design/07-modular-architecture.md) — §30 small core, §31 the plugin kernel, §32 providers vs contributions, §33 plugin safety (the design deep-dive)
- [Providers vs Contributions](../extending/providers-vs-contributions.md) — when to use each shape and how conflict resolution works
- [Plugin Safety](../extending/plugin-safety.md) — least privilege, namespacing, isolated failure, and the trust boundary in depth
