---
title: The Extension Catalog
sidebar_position: 6
description: A non-exhaustive map of every swappable layer in Zero — organized by category, with provider/contribution shape, first-party status, and when to pick each option.
---

# The Extension Catalog

Every capability Ever Zero exposes is a plugin. The kernel defines typed tokens and extension points (§31, §32); plugins fill them. This page maps the full surface: what plugs in, at which layer, with what shape, and when to pick it.

Two shapes govern every row in the tables below (§32):

- **Provider** — answers *which one?* Exactly one implementation wins per environment, selected by `ever.yml`. Examples: Git host, Agent, deploy target.
- **Contribution** — answers *what else?* Many accumulate and all run. Examples: protocols, middleware, Skills, CLI commands.

`0 add <name>` installs a plugin at runtime; the Agent reads its manifest and appends the one line to `ever.yml` that switches it on (§46). No core change, no build re-wire.

:::info How to read this catalog
This is the *understanding-level* map, not the package registry. First-party plugins (those that ship in `packages/plugins/`, §65.3) are marked **(1P)**. Package names follow the `provider-ai-NAME` / `git-NAME` / `proto-NAME` / `deploy-NAME` convention from the monorepo; third-party packages are `ever-plugin-NAME` (§31). Rows marked **(planned)** have no package yet; the seam they would use exists.
:::

---

## §72.1 The Source Layer — Git Hosts and Data Sources

The data repo holds FACTS ONLY (§13, §45). Which Git host holds it is a **provider** with two capability tiers: a universal data-plane (isomorphic-git) and a capability-flagged control-plane (§35, Appendix J).

| Plugin | Token | Shape | Backing | Control-plane caps |
|---|---|---|---|---|
| `git-github` **(1P)** | `GitProviderRef` | provider | isomorphic-git + Octokit | pr, webhooks, checks, releases, repo:create |
| `git-gitlab` **(1P)** | `GitProviderRef` | provider | isomorphic-git + Gitbeaker | mr-as-pr, webhooks, checks |
| `git-gitea` **(planned)** | `GitProviderRef` | provider | isomorphic-git + Gitea REST | pr, webhooks |
| `git-bitbucket` **(planned)** | `GitProviderRef` | provider | isomorphic-git + BB REST | pr, webhooks |
| `git-azure` **(planned)** | `GitProviderRef` | provider | isomorphic-git + Azure DevOps REST | pr, checks |
| `git-generic` **(1P)** | `GitProviderRef` | provider | isomorphic-git / simple-git (raw SSH) | none — the universal floor |

Data sources are providers too, behind the `DataSource` interface (`query` at render, `import` into the repo as files, `subscribe` for webhook re-sync, §35):

| Plugin | Token | Shape | Backing |
|---|---|---|---|
| `source-postgres` **(1P)** | `DataSourceRef` | provider | Drizzle / Prisma / Kysely (also MySQL, SQLite) |
| `source-contentful` **(1P)** / `source-sanity` **(planned)** | `DataSourceRef` | provider | vendor SDK, import → repo |
| `source-keystatic` **(1P)** / `source-tina` **(planned)** | `DataSourceRef` | provider | git-native CMS (no import step) |
| `source-s3` **(1P)** | `DataSourceRef` | provider | S3 API (also R2, B2, MinIO) |
| `source-typesense` **(1P)** / `source-meili` **(planned)** | `DataSourceRef` | provider | search / vector query |

Because a Git host and a data source are *different tokens*, a site runs exactly one of each at once: GitHub for facts **and** Postgres for live rows is the common shape (Appendix H). Auth is always by reference — `tokenEnv: GITHUB_TOKEN` (§33), never inline.

---

## §72.2 The Agent Layer — The Pluggable Mind

The unit is the **Agent**, not a bare model; the model is one field of it (§34). Every framework is an adapter of one `AgentProvider` token, so exactly one Agent runtime wins per environment, while the model and routing inside it are config.

| Plugin | Token | Shape | Location | Zero rank / when to pick |
|---|---|---|---|---|
| `provider-ai-sdk` **(1P)** | `AgentProviderRef` | provider | hosted via AI Gateway (default) | **Default** — pick unless you have a GPU or a hard data-residency rule |
| `provider-ai-langchain` **(planned)** | `AgentProviderRef` | provider | LangGraph durable / human-in-loop | When you need durable, human-in-loop trajectories |
| `provider-ai-anthropic` / `provider-ai-openrouter` **(1P)** | `AgentProviderRef` | provider | direct vendor SDK / neutral gateway | When you must pin one vendor or a direct billing relationship |
| `provider-ai-local` **(1P)** | `AgentProviderRef` | provider | local OpenAI-compatible inference (Ollama / llama.cpp / LM Studio) | Local dev / air-gapped; `cost.usd = 0` |
| `provider-claude-code` / `provider-codex` **(1P)** | `AgentProviderRef` | provider | shell a locally-installed agent CLI | Reuse an existing `claude` / `codex` CLI (its own auth; no Zero secret) |
| `provider-ai-vllm` / `provider-ai-sglang` **(planned)** | `AgentProviderRef` | provider | self-hosted GPU + constrained decode | Self-host with GPU; best constrained-decode control |
| `provider-ai-ollama` **(planned)** | `AgentProviderRef` | provider | local workstation | Local dev / air-gapped; not for prod scale |
| `provider-ai-webllm` **(planned)** | `AgentProviderRef` | provider | in the visitor's browser (§12) | Server-optional client tier only (§12.1) |
| `grounding-llamaindex` / `grounding-vector` **(planned)** | `GroundingProviderRef` | provider | RAG behind the model contract | Pick when grounding is RAG-heavy over large corpora |

:::note One adapter, three locations
Because hosted gateways, vLLM/SGLang/Ollama, and WebLLM nearly all speak an OpenAI-compatible shape, the cost of a new Agent location is small (§34). What differs is *constrained decoding*: local engines add XGrammar / llguidance grammar masking, which is what makes a local render as cacheable as a hosted one (§9, §10). The default is hosted — most users have no GPU.
:::

---

## §72.3 The Build / Transform Layer

Generated code is compiled by a **Transformer** provider before it is cached (§9.3) — one wins; swap the compiler without touching the core.

| Plugin | Token | Shape | Notes |
|---|---|---|---|
| Oxc **(1P, in `runtime`)** | `TransformerRef` | provider | default parse · transform · codegen; WASM fallback |
| `transform-swc` **(planned)** | `TransformerRef` | provider | drop-in for teams standardized on SWC |
| `transform-esbuild` **(planned)** | `TransformerRef` | provider | fastest bundling path; fewer transforms |

---

## §72.4 The Presentation Layer — RenderEngine and Renderers

Zero builds **on** json-render as the default RenderEngine and IR (§58). The engine and the renderer are *separate* providers, so you can keep the json-render IR and lower it to a different framework.

| Plugin | Token | Shape | Notes |
|---|---|---|---|
| json-render **(1P, in `runtime`)** | `RenderEngineRef` | provider | default Tier-2 engine + JSON IR (§58) |
| `kit-html` **(1P)** | `RendererRef` | provider | inert HTML + Solid signal islands (default, no iframes, §9.4) |
| `kit-solid` **(planned)** | `RendererRef` | provider | richer interactive Solid kit (`@json-render/solid`) |
| `render-react` **(1P)** | `RendererRef` | provider | React kit — second-class but supported |
| `kit-lit` **(planned)** | `RendererRef` | provider | web-components / framework-neutral |
| design-system kits | `RendererRef` | provider | your company's catalog as a kit; tokens theme it (§58) |

---

## §72.5 The Interface Layer — Protocols (These Accumulate)

Protocols are the first large block of **contributions**: a site exposes REST **and** GraphQL **and** MCP at once, all projected from one Standard-Schema data definition (§36). All register against `ProtocolPoint`.

| Plugin | Point | Shape | Surface · built on |
|---|---|---|---|
| `proto-rest` **(1P)** | `ProtocolPoint` | contribution | REST + OpenAPI at `/api` (h3 + zod-openapi) |
| `proto-mcp` **(1P)** | `ProtocolPoint` | contribution | tools / resources / prompts (MCP SDK) |
| `llms-txt` **(1P)** | `ProtocolPoint` | contribution | `/llms.txt` + `/llms-full.txt` |
| `proto-graphql` **(1P)** | `ProtocolPoint` | contribution | `/graphql` (Pothos + graphql-yoga) — see §74.1 |
| `proto-trpc` **(planned)** | `ProtocolPoint` | contribution | internal typed RPC (tRPC v11) |
| `proto-mcp-apps` **(1P)** | `ProtocolPoint` | contribution | interactive agent UI — MCP Apps SEP-1865 (`ui://` resource, host-sandboxed; §9.4 scoped to human output) |

:::note Content-negotiation is the cheapest agent surface
Every page is already content-negotiable as Markdown (§36) — no protocol plugin required. MCP is for agents that *act*; Markdown for agents that *read*.
:::

---

## §72.6 The Delivery Layer — Deploy Targets (Provider, One Per Env)

| Plugin | Token | Shape | Approach (§37) |
|---|---|---|---|
| `deploy-node` **(1P)** | `DeployTargetRef` | provider | standalone h3 server; disk / Redis cache |
| `deploy-vercel` **(1P)** | `DeployTargetRef` | provider | Build Output API + Fluid Compute + ISR |
| `deploy-cloudflare` **(1P)** | `DeployTargetRef` | provider | OpenNext / Workers; Static Assets + KV |
| `deploy-bun` / `deploy-deno` | `DeployTargetRef` | provider | Nitro presets (not separate pkgs, §65.3) |
| `deploy-container` **(1P)** | `DeployTargetRef` | provider | container image; any reverse proxy |
| (ever.co) | `DeployTargetRef` | provider | first-party managed; every loop on by default |

The `CacheProvider` is an orthogonal provider — unstorage drivers (memory / FS / Redis / KV) chosen per deploy (§10) — so the two-layer exact+semantic cache is portable across all targets.

---

## §72.7 Cross-Cutting — Auth (Provider) and Skill-Wrappers (Contribution)

Auth is a *provider* behind one session/RBAC contract the Agent references for field-level authorization (§37). Analytics and error-tracking are *contributions* that wrap an Agent Skill (§63). The split matters: you authenticate one way, but you can run PostHog **and** Sentry **and** OpenTelemetry together.

| Plugin | Token / Point | Shape | Notes | Zero rank / when to pick |
|---|---|---|---|---|
| `auth-betterauth` **(1P-ish, default)** | `AuthProviderRef` | provider | self-hosted, no lock-in — the `EverAuthAdapter` local impl | **Default** — local/self-hosted, no vendor lock-in |
| `auth-clerk-adapter` **(planned)** | `AuthProviderRef` | provider | managed identity — the hosted `EverAuthAdapter` | **Default on ever.co** — managed multi-tenant identity |
| `auth-workos` / `auth-authjs` **(planned)** | `AuthProviderRef` | provider | swap-ins behind the same `auth:` surface | Enterprise SSO (WorkOS) / existing Auth.js setup |
| `analytics-posthog` **(planned)** | `ObservabilityPoint` | contribution | wraps PostHog's AI setup Skill (§63) | **Recommended** analytics default — product + AI events |
| `analytics-sentry` **(planned)** | `ObservabilityPoint` | contribution | wraps Sentry's official agent Skill (§63) | **Recommended** error-tracking default |
| `otel` **(planned)** | `ObservabilityPoint` | contribution | OpenTelemetry auto-instrumentation | When you already run an OTel collector / vendor-neutral |
| `ratelimit` **(planned)** | `MiddlewarePoint` | contribution | token-bucket / sliding-window, per route or tool | Pick to bound denial-of-wallet on novel intents (§72.5) |
| `sitemap` / `i18n` **(planned)** | various points | contribution | generated from content + locales | Add `sitemap` for SEO; `i18n` when locales exist |

---

## §72.8 The Skills Catalog

The rows above rank *plugins* — providers and contributions. The other curated index Zero ships is the **Skills catalog**: a ranked index of `SKILL.md` skills the render Agent loads by progressive disclosure (§16b).

A Skill is a folder with a `SKILL.md` (YAML frontmatter `name` + `description`, then a Markdown body, plus optional bundled scripts/references) — Anthropic's open, cross-platform format. Discovery is progressive by design: **the catalog ships only each skill's name + description** (the first disclosure level — "just enough to know when it applies"), and `0 add <skill>` pulls the full skill into `.ever/skills/`, where its body and bundled files load on activation when a request matches.

| Skill | Family | Zero rank / when to pick |
|---|---|---|
| `query-postgres` / `understand-schema` | data-source | **Default** for any Postgres-backed site — taught at migration (§24.1) |
| `posthog-setup` (vendor) | integration | **Recommended** — the AI setup wizard the `analytics-posthog` plugin wraps (§63) |
| `sentry-agent` (vendor) | integration | **Recommended** — Sentry's official agent skill (§63) |
| `seo-audit` / `i18n-content` | content / SEO | Pick for content-heavy or multi-locale sites |

A skill's recipe (`SKILL.md` + references) is a **fact** committed under `.ever/skills/` (§13.1, §16b) — it travels with the data repo and is portable across models, exactly like state and the teaching journal; any code it bakes is cached *outside* the repo (§45). So the Skills catalog is to know-how what the plugin catalog is to capabilities: `0 add` is the one verb, progressive disclosure is the load model, and the data repo is where the chosen skills live.

---

## §72.9 The `0` UI Dashboard — An Optional Plugin

The dashboard is itself a plugin (`packages/plugins/ui`, installed with `0 add ui`), not a built-in (§67). It is Git-backed by an `ever-workspace` registry repo (team + projects, each project pointing at its own data repo) and contributes new CLI commands and console tools (CLI contributions, §40), plus a browser PTY relay (wterm). It belongs in this catalog precisely *because* it is removable: the dashboard is one more thing the core does not assume.

---

## Summary Table

For quick cross-layer orientation, Table 23 from §48 (§12 design doc):

| Category | Shape | Examples |
|---|---|---|
| Git host | provider | GitHub, GitLab, Gitea/Forgejo, Bitbucket, Azure, generic-SSH |
| Model / agent | provider | AI SDK (+gateway), LangGraph, Mastra; vLLM, Ollama, WebLLM |
| Grounding / RAG | provider | repo retriever (default), LlamaIndex, vector DBs |
| Data source | provider | Postgres/MySQL (Drizzle/Prisma/Kysely), Contentful, Sanity, Strapi, S3, Typesense |
| API protocol | contribution | REST/OpenAPI, GraphQL, tRPC, MCP, MCP-Apps, A2UI, llms.txt |
| Deploy target | provider | Ever Zero, Vercel, Cloudflare, Node, Docker/k8s |
| Auth | provider | Better Auth (default), Clerk, WorkOS |
| Render kit | provider | HTML (default), Solid, React; Lit (neutral); design systems / themes |
| Cross-cutting | contribution | rate limit, OpenTelemetry, analytics, i18n, sitemap |
| CLI | contribution | new `0` commands, console tools, slash commands (§40) |
| Skills | contribution | `SKILL.md` skills (data-source, vendor §63, SEO/i18n) — ranked in the Skills catalog |
| Tools | contribution | AI-SDK `tool()` / MCP servers — joined to the render tool loop (§16b) |

*Every box a vendor might own is a plugin; the core owns only the interfaces between them.*

:::warning The test of the architecture
Run your finger down this catalog and try to name a capability that *must* be edited into the core rather than added as a plugin (§48). Git host, Agent, transformer, render engine, renderer, protocol, data source, deploy target, auth, analytics, even the dashboard are all rows here — every one swappable in `ever.yml`. If you can find one that is not, the architecture has a gap.
:::

---

## Authoring Your Own Extension

All plugins author against `@ever-zero/plugin` and are loaded by `@ever-zero/kernel` (§31, §73). The three shapes — provider, contribution, hooks — are all expressed via `definePlugin`:

```ts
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

// (3) HOOKS — refine config, observe lifecycle
export const tuned = definePlugin({
  name: 'ever-plugin-tuned',
  enforce: 'post',
  hooks: {
    config: (cfg) => ({ render: { budget: { tier3PerMin: 10 } } }),
    observe: (e) => metrics.emit(e),
  },
})
```

Tokens are *imported* from `@ever-zero/plugin`, never referenced by string — a bad capability reference is a compile error, not a silent miss. A plugin's `package.json` carries an `ever` manifest declaring what it `provides`, what points it `contributes` to, and the `needs` (net hosts, secrets, fs) the kernel grants under least privilege (§33, §73.2).

See [../extending/plugin-sdk.md](../extending/plugin-sdk.md) for the full SDK reference, lifecycle sequence, and manifest schema.

---

## Learn More

- [Part XII · Configuration & Extending](../design/12-configuration-and-extending.md) — §48 The extension catalog; §47 Authoring an extension; the full `ever.yml` reference
- [Part XXI · Extending Ever Zero](../design/21-extending-ever-zero.md) — §72 full catalog by layer; §73 the `@ever-zero/plugin` SDK; §74 three worked extensions (GraphQL, analytics, custom DataSource)
