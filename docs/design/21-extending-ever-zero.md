---
title: Part XXI · Extending Ever Zero
sidebar_position: 30
description: "Part VII established the rule — a small governed core, everything else a plugin (§30) — and Part VIII walked the swappable layers one by one (§34–§37). Thi"
format: md
---

# Part XXI · Extending Ever Zero

## 72. The extension catalog & authoring

Part VII established the rule — a small governed core, everything else a plugin (§30) — and Part VIII walked the swappable layers one by one (§34–§37). This chapter is the payoff: the full catalog of what plugs in, the SDK you author against, and three worked extensions that make the slogan concrete. The slogan is **"need X? add the extension, and the Agent configures it."** No build re-wiring, no pull request to the core (§30, §33) — `0 add <name>` installs at runtime, the Agent reads the manifest and writes the one line of `ever.yml` that switches it on (§46).

Two ideas govern everything below, both from §32. A **provider** answers *which one?* — exactly one wins per environment, resolved by config through a `first/bail` hook (Git host, Agent, Transformer, RenderEngine, renderer, CacheProvider, DataSource, AuthProvider, DeployTarget). A **contribution** answers *what else?* — many accumulate and all run (protocols, middleware, observability sinks, CLI commands, Skills). The catalog is organized so the shape of each row is never in doubt.

> **[KEY] How to read this catalog**
> 
> This is the *understanding-level* map, not the package registry. First-party plugins (those that ship in `packages/plugins/`, §65.3) are marked **(1P)**; everything else is the shape the ecosystem fills in, exactly as Vite, Astro, and oclif ecosystems did. Package names follow the `provider-ai-NAME` / `git-NAME` / `proto-NAME` / `deploy-NAME` convention from the monorepo (§65.3); third-party packages are `@ever-zero/plugin-NAME` or `ever-plugin-NAME` (§31).


### 72.1 The source layer — Git hosts and data sources

The data repo is FACTS ONLY (§13, §45); *whose* Git holds it is a provider with two capability tiers — a universal data-plane and a capability-flagged control-plane (§35, Appendix J).

| Plugin | Token | Shape | Backing | Control-plane caps |
| --- | --- | --- | --- | --- |
| `git-github` (1P) | GitProviderRef | provider | isomorphic-git + Octokit | pr, webhooks, checks, releases, repo:create |
| `git-gitlab` | GitProviderRef | provider | isomorphic-git + Gitbeaker | mr-as-pr, webhooks, checks |
| `git-gitea` | GitProviderRef | provider | isomorphic-git + Gitea REST | pr, webhooks |
| `git-bitbucket` | GitProviderRef | provider | isomorphic-git + BB REST | pr, webhooks |
| `git-azure` | GitProviderRef | provider | isomorphic-git + Azure DevOps REST | pr, checks |
| `git-generic` (1P) | GitProviderRef | provider | isomorphic-git / simple-git (raw SSH) | none — the universal floor |

Data sources are providers too, behind the `DataSource` interface (`query` at render, `import` into the repo as files, `subscribe` for webhook re-sync, §35):

| Plugin | Token | Shape | Backing |
| --- | --- | --- | --- |
| `source-postgres` | DataSourceRef | provider | Drizzle / Prisma / Kysely (also MySQL, SQLite) |
| `source-contentful` / `source-sanity` | DataSourceRef | provider | vendor SDK, import → repo |
| `source-keystatic` / `source-tina` | DataSourceRef | provider | git-native CMS (no import step) |
| `source-s3` | DataSourceRef | provider | S3 API (also R2, B2, MinIO) |
| `source-typesense` / `source-meili` | DataSourceRef | provider | search / vector query |

Because a Git host and a data source are *different tokens*, a site runs exactly one of each at once: GitHub for facts **and** Postgres for live rows is the common shape (Appendix H). Auth is always by reference — `tokenEnv: GITHUB_TOKEN` (§33), never inline.


### 72.2 The Agent layer — the pluggable mind

The unit is the **Agent**, not a bare model; the model is one field of it (§34). Every framework is an adapter of one `AgentProvider` token, so exactly one Agent runtime wins per environment, while the model and routing inside it are config.

| Plugin | Token | Shape | Location | Zero rank / when to pick |
| --- | --- | --- | --- | --- |
| `provider-ai-sdk` (1P) | AgentProviderRef | provider | hosted via AI Gateway (default) | **Default** — pick unless you have a GPU or a hard data-residency rule |
| `provider-ai-langchain` | AgentProviderRef | provider | LangGraph durable / human-in-loop | When you need durable, human-in-loop trajectories |
| `provider-ai-claude` / `provider-ai-open-ai` | AgentProviderRef | provider | direct vendor SDK | When you must pin one vendor (billing, contract) |
| `provider-ai-vllm` / `provider-ai-sglang` | AgentProviderRef | provider | self-hosted GPU + constrained decode | Self-host with GPU; best constrained-decode control |
| `provider-ai-ollama` | AgentProviderRef | provider | local workstation | Local dev / air-gapped; not for prod scale |
| `provider-ai-webllm` | AgentProviderRef | provider | in the visitor's browser (§12) | Server-optional client tier only (§12.1) |
| `grounding-llamaindex` / `grounding-vector` | GroundingProviderRef | provider | RAG behind the model contract | Pick when grounding is RAG-heavy over large corpora |

> **One adapter, three locations**
> 
> Because hosted gateways, vLLM/SGLang/Ollama, and WebLLM nearly all speak an OpenAI-compatible shape, the cost of a new Agent location is small (§34). What differs is *constrained decoding*: local engines add XGrammar / llguidance grammar masking, which is what makes a local render as cacheable as a hosted one (§9, §10). The default is hosted — most users have no GPU.


### 72.3 The build / transform layer

Generated code is compiled by a **Transformer** provider before it is cached (§9.3) — one wins, swap the compiler without touching the core.

| Plugin | Token | Shape | Notes |
| --- | --- | --- | --- |
| Oxc (1P, in `runtime`) | TransformerRef | provider | default parse · transform · codegen; WASM fallback |
| `transform-swc` | TransformerRef | provider | drop-in for teams standardized on SWC |
| `transform-esbuild` | TransformerRef | provider | fastest bundling path; fewer transforms |


### 72.4 The presentation layer — RenderEngine and renderers

Zero builds **on** json-render as the default RenderEngine and IR (§58); the engine and the renderer are *separate* providers, so you can keep the json-render IR and lower it to a different framework.

| Plugin | Token | Shape | Notes |
| --- | --- | --- | --- |
| json-render (1P, in `runtime`) | RenderEngineRef | provider | default Tier-2 engine + JSON IR (§58) |
| `kit-html` (1P) | RendererRef | provider | inert HTML + Solid signal islands (default, no iframes, §9.4) |
| `kit-solid` | RendererRef | provider | richer interactive Solid kit (`@json-render/solid`) |
| `kit-react` | RendererRef | provider | React kit — second-class but supported |
| `kit-lit` | RendererRef | provider | web-components / framework-neutral |
| design-system kits | RendererRef | provider | your company's catalog as a kit; tokens theme it (§58) |


### 72.5 The interface layer — protocols (these accumulate)

Protocols are the first big block of **contributions**: a site exposes REST **and** GraphQL **and** MCP at once, all projected from one Standard-Schema data definition (§36). All register against `ProtocolPoint`.

| Plugin | Point | Shape | Surface · built on |
| --- | --- | --- | --- |
| `proto-rest` (1P) | ProtocolPoint | contribution | REST + OpenAPI at /api (h3 + zod-openapi) |
| `proto-mcp` (1P) | ProtocolPoint | contribution | tools / resources / prompts (MCP SDK) |
| `llms-txt` (1P) | ProtocolPoint | contribution | /llms.txt + /llms-full.txt |
| `proto-graphql` | ProtocolPoint | contribution | /graphql (Pothos + graphql-yoga) — see §74.1 |
| `proto-trpc` | ProtocolPoint | contribution | internal typed RPC (tRPC v11) |
| `proto-mcp-apps` | ProtocolPoint | contribution | interactive agent UI — MCP Apps SEP-1865 (ui:// resource, host-sandboxed; §9.4 scoped to human output) |

Note the cheapest agent surface needs no protocol at all: every page is already content-negotiable as Markdown (§36). MCP is for agents that *act*; Markdown for agents that *read*.


### 72.6 The delivery layer — deploy targets (provider, one per env)

| Plugin | Token | Shape | Approach (§37) |
| --- | --- | --- | --- |
| `deploy-node` (1P) | DeployTargetRef | provider | standalone h3 server; disk / Redis cache |
| `deploy-vercel` (1P) | DeployTargetRef | provider | Build Output API + Fluid Compute + ISR |
| `deploy-cloudflare` (1P) | DeployTargetRef | provider | OpenNext / Workers; Static Assets + KV |
| `deploy-bun` / `deploy-deno` | DeployTargetRef | provider | Nitro presets (not separate pkgs, §65.3) |
| `deploy-docker` | DeployTargetRef | provider | container image; any reverse proxy |
| (ever.co) | DeployTargetRef | provider | first-party managed; every loop on by default |

The CacheProvider is an orthogonal provider — unstorage drivers (memory / FS / Redis / KV) chosen per deploy (§10) — so the two-layer exact+semantic cache is portable across all targets.


### 72.7 Cross-cutting — auth (provider) and the Skill-wrappers (contribution)

Auth is a *provider* behind one session/RBAC contract the Agent references for field-level authorization (§37); analytics and error-tracking are *contributions* that wrap an Agent Skill (§63). The split matters: you authenticate one way, but you can run PostHog **and** Sentry **and** OpenTelemetry together.

| Plugin | Token / Point | Shape | Notes | Zero rank / when to pick |
| --- | --- | --- | --- | --- |
| `auth-betterauth` (1P-ish, default) | AuthProviderRef | provider | self-hosted, no lock-in — the `EverAuthAdapter` local impl | **Default** — local/self-hosted, no vendor lock-in |
| `auth-clerk-adapter` | AuthProviderRef | provider | managed identity — the hosted `EverAuthAdapter` | **Default on ever.co** — managed multi-tenant identity |
| `auth-workos` / `auth-authjs` | AuthProviderRef | provider | swap-ins behind the same `auth:` surface | Enterprise SSO (WorkOS) / existing Auth.js setup |
| `analytics-posthog` | ObservabilityPoint | contribution | wraps PostHog's AI setup Skill (§63) | **Recommended** analytics default — product + AI events |
| `analytics-sentry` | ObservabilityPoint | contribution | wraps Sentry's official agent Skill (§63) | **Recommended** error-tracking default |
| `otel` | ObservabilityPoint | contribution | OpenTelemetry auto-instrumentation | When you already run an OTel collector / vendor-neutral |
| `ratelimit` | MiddlewarePoint | contribution | token-bucket / sliding-window, per route or tool | Pick to bound denial-of-wallet on novel intents (§72.5) |
| `sitemap` / `i18n` | various points | contribution | generated from content + locales | Add `sitemap` for SEO; `i18n` when locales exist |


### 72.8 The Skills catalog

The rows above rank *plugins* — providers and contributions. The other curated index Zero ships is the **Skills catalog**: a ranked index of `SKILL.md` skills the render Agent loads by progressive disclosure (§16b). A Skill is a folder with a `SKILL.md` (YAML frontmatter `name` + `description`, then a Markdown body, plus optional bundled scripts/references) — Anthropic's open, cross-platform format. Discovery is progressive by design: **the catalog ships only each skill's name + description** (the first disclosure level — "just enough to know when it applies"), and `0 add <skill>` pulls the full skill into `.ever/skills/`, where its body and bundled files load on activation when a request matches.

The catalog is curated and ranked the same way the plugin rows are — Zero-recommended skills surface first, by job:

| Skill | Family | Zero rank / when to pick |
| --- | --- | --- |
| `query-postgres` / `understand-schema` | data-source | **Default** for any Postgres-backed site — taught at migration (§24.1) |
| `posthog-setup` (vendor) | integration | **Recommended** — the AI setup wizard the `analytics-posthog` plugin wraps (§63) |
| `sentry-agent` (vendor) | integration | **Recommended** — Sentry's official agent skill (§63) |
| `seo-audit` / `i18n-content` | content / SEO | Pick for content-heavy or multi-locale sites |

A skill's *recipe* (`SKILL.md` + references) is a **fact** committed under `.ever/skills/` (§13.1, §16b) — it travels with the data repo and is portable across models, exactly like state and the teaching journal; any code it bakes is cached *outside* the repo (§45). So the Skills catalog is to know-how what the plugin catalog is to capabilities: `0 add` is the one verb, progressive disclosure is the load model, and the data repo is where the chosen skills live.


### 72.9 The 0 ui dashboard — an optional plugin

The dashboard is itself a plugin (`packages/plugins/ui`, installed with `0 add ui`), not a built-in (§67). It is Git-backed by an `ever-workspace` registry repo (team + projects, each project pointing at its own data repo) and contributes new CLI commands and console tools (CLI contributions, §40), plus a browser PTY relay (wterm). It belongs in this catalog precisely *because* it is removable: the dashboard is one more thing the core does not assume.

> **[KEY] The test of the architecture (restated)**
> 
> Run your finger down this catalog and try to name a capability that *must* be edited into the core rather than added as a plugin (§48). Git host, Agent, transformer, render engine, renderer, protocol, data source, deploy target, auth, analytics, even the dashboard are all rows here — every one swappable in `ever.yml`. If you can find one that is not, the architecture has a gap.


## 73. The @ever-zero/plugin authoring SDK

A plugin authors against **`@ever-zero/plugin`** (the base package every plugin builds on, §65.3) and is loaded by **`@ever-zero/kernel`** (§31). The whole surface is the `EverPlugin` shape of Listing 14 (§31) — three things, in priority order:

- **`provides`** — register one implementation of a typed token (a provider; one wins, §32).
- **`register(reg)`** — add to a typed extension point (a contribution; many accumulate, §32).
- **`hooks`** — tap the typed lifecycle bus (`config`, `repo:resolve`, `model:resolve`, `render:setup`, `server:setup`, `build`, `deploy`, `observe`).

`definePlugin` is the single entry point — a typed identity helper (it does no work; it gives you inference and validates the shape). Tokens are imported from `@ever-zero/plugin`, never referenced by string, so a typo is a compile error, not a silent miss.

```
// the three shapes, side by side — all via definePlugin
import { definePlugin, GitProviderRef, ProtocolPoint } from '@ever-zero/plugin'

// (1) PROVIDER — one wins, chosen by ever.yml
export const gitlab = definePlugin({
  name: '@ever-zero/git-gitlab',
  provides: [{ ref: GitProviderRef, impl: (ctx) => new GitLabProvider(ctx.auth) }],
})

// (2) CONTRIBUTION — accumulates against a point
export const graphql = definePlugin({
  name: '@ever-zero/proto-graphql',
  register(reg) { reg.get(ProtocolPoint).add({ path: '/graphql', build: makeYoga }) },
})

// (3) HOOKS — refine config, resolve, observe
export const tuned = definePlugin({
  name: 'ever-plugin-tuned',
  enforce: 'post',                              // order vs core (Vite-style)
  hooks: {
    config: (cfg) => ({ render: { budget: { tier3PerMin: 10 } } }),  // waterfall
    observe: (e) => metrics.emit(e),                                 // parallel
  },
})
```


### 73.1 The lifecycle, end to end

A plugin's life is a typed sequence the kernel drives (§31). Understanding it is most of understanding the SDK:

```
load        kernel reads package.json "ever" manifest (provides / needs)
            -> grants only the declared net hosts, secrets, fs (§33)
config      every plugin's config() runs as a WATERFALL, deep-merged;
            ever.yml (and the Agent) then SELECT a token per provider layer
resolve     repo:resolve / model:resolve run FIRST/BAIL -> the one winner binds
register    contributions add to their points (all kept)
render:setup / server:setup   the runtime wires the resolved providers + points
build       SEQUENTIAL: transform (Oxc) -> bake -> emit ever.output/
deploy      SEQUENTIAL: the resolved DeployTarget ships the artifact
observe     PARALLEL: telemetry sinks fire (no ordering, side-effects only)
```

The hook *kinds* are the contract: `config` is a waterfall (refine the accumulated config), the two `:resolve` hooks are first/bail (the first plugin that answers binds the singleton), `build`/`deploy` are sequential and awaited, `observe` is parallel and fire-and-forget. A plugin that throws in any phase is attributed and contained — one bad extension degrades a capability, it does not crash the renderer (§33).


### 73.2 The manifest the model reads *before* install

This is the linchpin of the "the Agent configures it" story. A plugin's `package.json` carries an `ever` manifest (§47, Appendix J) declaring the tokens it *provides*, the points it *contributes* to, and the resources it *needs*:

```
// ever-plugin-acme-shop/package.json (excerpt)
{ "name": "ever-plugin-acme-shop",
  "ever": {
    "provides":      ["ever.datasource"],          // a DataSource token
    "contributes":   ["ever.protocol"],            // also adds a /shop API
    "needs":  { "net": ["api.acme-shop.com"], "secrets": ["ACME_SHOP_KEY"] },
    "configSchema":  "./ever.schema.json"          // Standard-Schema of its options
  } }
```

Because the manifest is data — a Standard-Schema `configSchema` plus declared `needs` — the Agent can **reason about a capability before installing it** (§31, §33). When you say "pull our catalog from the Acme shop API", the Agent searches the registry, reads this manifest, sees it provides a DataSource and needs `ACME_SHOP_KEY`, checks that secret is present, and *only then* runs `0 add ever-plugin-acme-shop` — writing the resolved options into `ever.yml` as a reviewable diff (§46). Least-privilege grants flow straight from `needs`: the kernel hands the plugin exactly those hosts and secrets, nothing more (§33).

> **[KEY] Config is data the model edits**
> 
> The manifest is read-only metadata; `ever.yml` is the writable selection (§46). "Add X" never edits the core or hand-writes wiring — it (1) installs the package, (2) lets the Agent validate `needs` against the environment, (3) appends the provider/contribution to `ever.yml` as a diff. The registry's resolve hooks do the rest. That is the entire mechanism behind "the Agent configures it."


## 74. Three worked extensions

Three at understanding level — enough to see the shape, not the line-by-line. Each closes the loop from a sentence of intent to a running capability.


### 74.1 "0 add graphql" — a protocol contribution from one schema

This is the canonical *contribution*: GraphQL coexists with the REST and MCP a site already serves (§36), and it is **generated from the same Standard-Schema data definition** rather than hand-written. The plugin lowers the schema to Pothos types and serves them with graphql-yoga — both Fetch-native, so they slot straight into the h3 server (§36).

```
~/acme $ 0
> expose a graphql endpoint for the same content
  ? add @ever-zero/proto-graphql? it CONTRIBUTES to /graphql alongside your REST + MCP (y) y
  + 0 add @ever-zero/proto-graphql
  + read manifest: contributes ever.protocol · needs nothing new
  + ever.yml: extensions += graphql
  + built 9 GraphQL types + resolvers from the data schema (Pothos)
  + /graphql live (yoga)  ·  /api (REST) + /mcp unchanged       preview updated
```

```
// @ever-zero/proto-graphql — the whole idea, as a contribution
import { definePlugin, ProtocolPoint } from '@ever-zero/plugin'
import SchemaBuilder from '@pothos/core'
import { createYoga } from 'graphql-yoga'

export default definePlugin({
  name: '@ever-zero/proto-graphql',
  register(reg) {
    reg.get(ProtocolPoint).add({
      path: '/graphql',
      build: (dataSchema) => {                       // dataSchema = the Standard-Schema (§36)
        const b = new SchemaBuilder({})
        for (const t of dataSchema.types) b.objectType(t.name, mapFields(t))  // schema -> Pothos
        return createYoga({ schema: b.toSchema() })  // Fetch handler -> h3 mounts it
      },
    })
  },
})
```

The point: no resolver was written by hand, and REST + MCP did not move. One schema, three audiences — the bi-modal thesis (§3) made literal. tRPC is the same shape with no codegen at all (it rides TS types).


### 74.2 An analytics plugin that wraps an Agent Skill

This shows the **facts → repo, code → cache** discipline (§45, §63) at its sharpest, and that analytics is a *contribution* (you can run PostHog and Sentry together). The plugin is a thin typed harness around a vendor `SKILL.md` — PostHog publishes an AI setup wizard, so Zero inherits its maintenance instead of re-implementing it.

```
> add posthog analytics
  + 0 add @ever-zero/analytics-posthog  (bundles posthog's setup SKILL.md)
  + ever.yml: analytics += posthog ; secrets.posthog = env:POSTHOG_KEY   (FACTS, committed)
  + ran skill -> baked instrumentation into ever.output/  (CODE, cached — NOT committed)
  + contributes to ObservabilityPoint alongside any existing sinks      preview updated
```

```
// @ever-zero/analytics-posthog — a Skill-wrapping contribution
import { definePlugin, ObservabilityPoint, runSkill } from '@ever-zero/plugin'

export default definePlugin({
  name: '@ever-zero/analytics-posthog',
  hooks: {
    // FACTS go to ever.yml (provider choice + env-var NAME); CODE is baked to the cache.
    build: async (ctx) => {
      const result = await runSkill('./skills/posthog-setup', { mode: ctx.outputMode })
      ctx.cache.write('analytics/posthog', result.code)   // outside the data repo (§45)
    },
  },
  register(reg) {
    reg.get(ObservabilityPoint).add({ name: 'posthog', emit: (e) => /* baked client */ })
  },
})
```

The split everywhere in Zero: the **Skill** is *how to do it*, the **plugin** is *the typed contract that runs it*, the **cache** holds *the baked result*, the **data repo** holds *only the fact* `analytics: posthog` (§63). Because nothing is committed, pinning a newer skill version simply re-bakes on the next build — the integration keeps itself current with zero code in your repo.


### 74.3 A custom DataSource — a provider you write yourself

The third closes the "need X" loop for the long tail: a system Zero has never heard of. A DataSource is a *provider* (one wins for that token), and it is the same one-file shape as the GitLab provider of Appendix J — just a different interface. Here, an internal "Acme Shop" REST inventory, queried live at render and groundable by the Agent (§13, §35).

```
// ever-plugin-acme-shop — a custom DataSource PROVIDER
import { definePlugin, DataSourceRef } from '@ever-zero/plugin'

class AcmeShopSource implements DataSource {
  id = 'acme-shop'
  constructor(private key: string) {}              // from needs.secrets, by reference (§33)

  // live read at render time — feeds grounding + the render kit (§13, §58)
  async query(q: { sku?: string; category?: string }) {
    const r = await fetch(`https://api.acme-shop.com/v1/items?${new URLSearchParams(q)}`,
                          { headers: { authorization: `Bearer ${this.key}` } })
    return (await r.json()).items
  }
  // optional: pull a snapshot into the repo as files (the §24.3 import story)
  async import(into) { /* write items as content/products/SKU.md */ }
  async subscribe(onChange) { /* register webhook -> re-render affected pages */ }
}

export default definePlugin({
  name: 'ever-plugin-acme-shop',
  provides: [{ ref: DataSourceRef, impl: (ctx) => new AcmeShopSource(ctx.secret('ACME_SHOP_KEY')) }],
})
```

With the package published and its manifest (§73.2) in place, the end-user experience is one sentence: *"list our in-stock products on /shop from the Acme inventory."* The Agent finds the plugin, reads `needs` (the `ACME_SHOP_KEY` secret), confirms it is set, runs `0 add ever-plugin-acme-shop`, writes `source: acme-shop` into `ever.yml`, and renders `/shop` from a live `query()` — humans get HTML, agents get the same items as MCP resources (§36). No core change, no build re-wire, one diff to the data repo. That is the whole promise of Part XII, executed: **the catalog has the seam, the SDK has the shape, and the Agent does the wiring.**

