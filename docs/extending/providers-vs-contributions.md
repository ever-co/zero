---
title: Providers vs. Contributions
sidebar_position: 5
description: The two shapes every Ever Zero extension takes — a provider answers "which one?" while a contribution answers "what else?" — and why the distinction determines how conflicts resolve.
---

# Providers vs. Contributions

Every plugin extension is one of exactly two shapes: a **provider** or a **contribution**. This distinction is the single most important design decision in the plugin system (§32), because it determines how conflicts are resolved and how capabilities compose at runtime.

## The two shapes

| | Provider (resolve-by-config) | Contribution (accumulate) |
| --- | --- | --- |
| Cardinality | exactly one wins | many coexist |
| Resolved by | config / the model picks a token | all registered are active |
| Hook kind | `first` / bail | `parallel` / `sequential` |
| Examples | `GitProvider`, `AgentProvider`, `Transformer`, `RenderEngine`, `CacheProvider`, `AuthProvider`, `DeployTarget`, `DataSource` | API protocols, render kits / renderers, middleware, observability exporters, CLI commands |

*Table 15 — Swappable single providers vs. accumulating contributions. Mapping each capability to the right shape is what keeps extension conflicts well-defined.*

## Providers: "which one?"

A **provider** answers a single-choice question. There is one Git host, one model backend, one deploy target per environment. The registry uses a **bail hook**: the first plugin that responds to a `ProviderRef` token wins, and subsequent plugins for that same ref are skipped.

Selection happens through `ever.yml` and — uniquely — through the model itself, which can read which provider tokens are installed and reason about them before a request is rendered. Provider resolution happens **once at boot**; the hot request path never re-resolves.

```ts
// A plugin declares that it provides the GitProvider token.
// Only one such declaration can be active per environment.
provides: [
  { ref: GitProviderRef, impl: githubAdapter, lifetime: 'singleton' }
]
```

Swapping a provider — from GitHub to GitLab, from AI SDK to vLLM, from Vercel to Cloudflare — requires only a config change in `ever.yml`; no core code and no other plugin is touched. This is the modularity invariant (§30): if a capability names a vendor or runtime, it belongs in a provider plugin, not the core.

## Contributions: "what else?"

A **contribution** answers an additive question. A site can expose REST *and* GraphQL *and* MCP simultaneously, run multiple middlewares in sequence, and emit telemetry to several sinks at once. Contributions register against a typed **extension point** and all of them run.

```ts
// A plugin contributes to the ProtocolPoint extension point.
// Multiple plugins may contribute; all registered handlers run.
register(reg: Registrar) {
  reg.get(ProtocolPoint).add(graphqlAdapter);
}
```

There is no conflict to resolve with contributions: by definition every registered contribution is active. The hook kind (`parallel` for side-effects, `sequential` for ordered build/deploy phases) controls execution order, not selection.

## Why the mapping matters

Assigning a capability to the wrong shape produces either silent conflicts or unnecessary exclusivity:

- Treating a **protocol** as a provider means adding GraphQL would require removing REST — clearly wrong.
- Treating the **Git host** as a contribution means two Git adapters might race to answer the same repo-resolve request — also wrong.

The framework's existing capability assignments follow this rule strictly. When writing a new plugin, the first question is always: does this capability answer "which one?" or "what else?"

## How the kernel wires both shapes

The plugin kernel (§31) exposes both shapes through a single `EverPlugin` interface:

```ts
interface EverPlugin {
  name: string                        // namespaced: "@ever-zero/git-github"
  enforce?: 'pre' | 'post'            // order vs core (Vite-style)
  apply?: Mode | ((cfg, env) => boolean)

  // Shape 1 — provider (the registry picks one by config)
  provides?: { ref: ProviderRef<any>; impl: unknown; lifetime?: 'singleton' | 'scoped' }[]

  // Shape 2 — contribution (accumulate at a typed extension point)
  register?(reg: Registrar): void     // reg.get(ProtocolPoint).add(graphql)

  // Lifecycle hooks — orthogonal to both shapes; all matching hooks run per their kind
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

*Listing 14 (§31) — the whole plugin surface. A plugin may declare providers, register contributions, tap lifecycle hooks, or any combination of the three.*

The `provides` array maps directly to bail hooks (first match wins). The `register` callback maps directly to parallel/sequential hooks (all run). A single plugin may declare both if it ships a provider and also contributes to an extension point.

:::note
Provider tokens are **imported** TypeScript values, not strings. A typo in a `ProviderRef` is a compile error, not a silent miss at runtime.
:::

:::tip
When the model resolves which providers are active, it reads the manifest field each plugin carries. This means the model can reason about an uninstalled capability — and prompt the user to `0 add <name>` — before the plugin is present.
:::

:::warning
Redeclaring the same provider token in the same scope is an error, not a silent override. The kernel enforces namespaced, encapsulated registration (§33) so two plugins cannot clobber each other.
:::

## Lifecycle hook kinds (reference)

Hooks are orthogonal to provider vs. contribution, but they use the same resolution model:

| Hook kind | Behaviour | Used for |
| --- | --- | --- |
| `waterfall` | each plugin refines the previous result | config deep-merge |
| `first` / bail | stop at the first non-null return | provider resolution (`repo:resolve`, `model:resolve`) |
| `sequential` | ordered, awaited | `build`, `deploy` |
| `parallel` | unordered side-effects | `observe` (telemetry) |

## Learn more

- [Part VII · The Modular Architecture](../design/07-modular-architecture.md) — full treatment of the plugin kernel (§31), the two extension shapes (§32), and third-party plugin safety (§33).
