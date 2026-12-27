---
title: ever.yml Field Reference
sidebar_position: 3
description: "Complete reference for every top-level key in ever.yml — accepted config filenames, precedence, provider vs. contribution shape, and secrets-by-name."
---

# ever.yml Field Reference

`ever.yml` is the single declarative file that names which provider wins for each swappable layer and which contributions are switched on. It is a **fact about the project** — YAML, never code (Constitution P1, §45) — so it lives in the data repo root alongside your content and the Agent edits it when you `0 add` a capability (§40).

:::info
There is no `ever.config.ts`. Configuration is data, not a program. Every line you change in `ever.yml` swaps a vendor; no application code moves.
:::

---

## Accepted filenames and precedence

Any of the following names at a folder root is recognized as a config marker:

```
ever.yml      .ever.yml      ever.json      .ever.json      ever      .ever
```

All six forms are equivalent — with or without the leading dot, with or without a file extension. The extensionless forms (`ever`, `.ever`) are parsed as YAML (a JSON superset). The canonical name for the **repo root** config is `ever.yml`.

:::warning
**Two naming rules worth pinning down.**

**Collision:** a file and a directory cannot share a name. Where the `.ever/` *folder* lives (the repo root), the root config must use a non-colliding name — `ever.yml` is canonical; bare `.ever` as a *file* is only valid inside subfolders.

**Duplicates:** if two accepted config names appear in the same folder, Zero fails fast rather than guessing which takes precedence.
:::

---

## Provider keys vs. contribution lists

Every top-level key in `ever.yml` has one of two shapes (the §32 distinction):

| Shape | Behaviour | Examples |
|---|---|---|
| **Provider** — `provider:` | One implementation wins per environment; the registry resolves the winner at boot, never per-request | `git`, `model`, `deploy`, `auth`, `kit`, `grounding` |
| **Contributions** — list | All listed items accumulate; order does not matter | `extensions`, `data` |

Provider keys accept a single id (string or short object); the `extensions` key accepts a list of ids that `0 add` appends to automatically.

---

## Complete field table

*Table 27 — Every top-level key. Provider keys take one id; the `extensions` key takes a list. The model can edit any of them as a reviewed diff (§46).*

| Key | Selects | Shape · § |
|---|---|---|
| `site` | name, locales, base metadata | value · §46 |
| `git` | the Git host provider | provider · §35 |
| `model` | model / **agent** provider + route/fallback + structured mode. Resolved through the kernel's `agent` selection layer (token `ever.agent`) — see the note below | provider · §34 |
| `grounding` | retriever / RAG source (see the *design-level keys* note below) | provider · §34 |
| `data` | data sources (sql / cms / object / search) (see the *design-level keys* note below) | providers · §35 |
| `extensions` | enabled protocol & cross-cutting contributions | contributions · §36–§37 |
| `runtime` | the agent-runtime provider (`AgentRuntimeRef`); `native` is the default — additional runtimes are opt-in | provider · 035 |
| `materialize` | the generation/materialization provider (`MaterializationProviderRef`) | provider · 037 |
| `channels` | the inbound channel provider (`ChannelProviderRef`) | provider · 038 |
| `deploy` | the delivery target | provider · §37 |
| `auth` | the auth provider + RBAC policy (see the *design-level keys* note below) | provider · §37 |
| `kit` | the render kit / design system | provider · §9.2, §45 |
| `render` | tier policy + budgets + cache TTLs; also selects the render **engine** (`RenderEngineRef`, token `ever.render`, spec 019) | value + provider · §8, §25 |
| `transformer` | the source transformer provider (`ever.transformer`) | provider · §35 |
| `cache` | the cache-store provider (`ever.cache`) | provider · §8 |
| `secrets` | named references to env / secret manager; `secrets.provider` selects the backend | value + provider · §33 |
| `output` | render output mode (site / app / mobile) | value · §61 |
| `evals` | quality gates + thresholds | value · §9.1 |
| `improve` | self-improvement policy (mode, eval bar) | value · §14, §29 |
| `deployments` | the deployments-history provider (`DeploymentsProviderRef`) | provider · 049 |
| `logs` | the logs provider (`LogsProviderRef`); `observability.exporter` selects the persistent exporter | provider · 050 |
| `domains` | the domains provider (`DomainsProviderRef`) | provider · 052 |
| `sandbox` | the server-sandbox backend (`SandboxProviderRef`) | provider · 054 |
| `runner` | the durable-execution backend (`DurableExecutionProviderRef`) | provider · 055 |
| `compliance` | always-on risk-tier governance (`compliance.frameworks: [...]` selects opt-in frameworks) | always-on · 039/047 |
| `layout` | always-on project-layout overrides (`ProjectLayoutRef`) | always-on · 036 |
| `plugins.<name>.options` | generic per-plugin config block, validated against the plugin's `configSchema` | value · 053 |

:::note The `model` key resolves through the `agent` selection layer
The kernel's authoritative selection registry names the model-provider layer `agent` (token
`ever.agent`, `packages/kernel/src/config/selection-layers.ts`). `model:` is the data-repo
spelling used throughout these docs; the provider it selects is bound at boot as the winner of
`ever.agent`. When you inspect resolution with `0 providers list`, it appears under the
**Agent / model provider** layer.
:::

:::caution Design-level keys — `auth`, `data`, `grounding` (external sources)
The `auth`, `data`, and external-source `grounding` selections are **design-level**: the
example providers (`better-auth`/`clerk`/`workos`, `postgres`/`contentful`/`s3`,
`llamaindex`) do **not** ship as plugins yet, and the shipped `0` boot path does not project
top-level `auth:` / `data:` / `grounding:` keys into the kernel selection. The one grounding
provider that **does** ship is the creds-free default `@ever-zero/plugin-grounding-data-repo`
(the local data-repo retriever), which is always on without a `grounding:` key. External
DataSource kinds (SQL / CMS / object store / search-vector) are tracked as in-progress work
(spec 008). Treat these rows as the intended shape, not a wired selection.
:::

---

## Annotated example

```yaml
# ever.yml — declarative facts about the project (YAML, never code, §45)
site:   { name: acme, locales: [en] }
output: site                       # 'app' | 'mobile' — the renderer (§61)
git:    github                     # gitlab | gitea | generic            (§35)
model:  { provider: aisdk, route: [anthropic, openai] }   # gateway fallback (§34)
deploy: vercel                     # cloudflare | node | docker          (§37)
extensions: [mcp, rest, auth]      # 0 add ... appends here              (§40)
secrets: { github: env:GITHUB_TOKEN, db: env:DATABASE_URL }  # by reference (§33)
render: { tiers: auto, budget: { tier3PerMin: 30 } }         # §8, §25
```

*Listing 17 — `ever.yml` selects the Git host, the Agent + model + fallback, the deploy target, and the enabled extensions. Swapping any line swaps a vendor; no code moves.*

:::tip
**Config is data the model can edit.** Because provider selection is declarative, the console can change it by conversation: "move us to GitLab and self-host the model" becomes `git: gitlab` plus a local `model.provider`, applied as a reviewable diff. The registry (§32) resolves the rest.
:::

---

## Key-by-key reference

### `site`

Site-wide metadata. Merged into every rendered page's base metadata.

```yaml
site:
  name: acme          # required; used in titles, OG tags, and the agent identity
  locales: [en, fr]   # BCP 47 codes; first entry is the default locale
```

Shape: **value** (§46). Not a provider — no plugin resolution; the runtime reads this map directly.

---

### `git`

Selects the Git host provider for content reads, webhook subscriptions, commit-back (self-improvement diffs), and the data-repo control plane (§35).

```yaml
git: github          # string shorthand
# — or —
git: { provider: gitlab, baseUrl: https://git.acme.internal }
```

Accepted short ids: `github`, `gitlab`, `gitea`, `generic`. Shape: **provider** (§35) — one wins; swap the value to swap the host. The `generic` provider works with any Git server reachable over HTTPS + a PAT.

---

### `model`

Selects the model provider, the gateway route/fallback chain, and structured-output mode for the render Agent (§34).

```yaml
model:
  provider: aisdk                    # the AI-SDK AgentProvider (default)
  route: [anthropic, openai]         # gateway fallback order
  structured: constrained-decoding   # 'constrained-decoding' | 'tool-call' (§9)
```

Short form: `model: aisdk` (no route — uses the provider's default). Shape: **provider** (§34). Swapping `provider` here swaps the entire Agent implementation (AI SDK, LangGraph, Mastra, vLLM, Ollama, WebLLM, …) without touching code.

The provider this key selects is bound at boot as the winner of the kernel's **`agent`**
selection layer (token `ever.agent`). `0 providers list` reports it under the
*Agent / model provider* layer. Shipped agent providers: `@ever-zero/provider-ai-sdk` (default),
`@ever-zero/provider-ai-anthropic`, `@ever-zero/provider-ai-openrouter`, `@ever-zero/provider-ai-local`,
`@ever-zero/provider-claude-code`, `@ever-zero/provider-codex`.

---

### `grounding`

Selects the retrieval / RAG source that grounds the Agent in repo facts before synthesis (§34). Defaults to the built-in repo retriever (vector index of the data repo). Override to plug in LlamaIndex, a managed vector DB, or another retrieval provider.

```yaml
grounding: repo                 # default: built-in repo retriever
# — or —
grounding: { provider: llamaindex, index: acme-prod }
```

Shape: **provider** (§34).

:::caution What ships today
The **default** grounding provider — `@ever-zero/plugin-grounding-data-repo`, the creds-free local
data-repo retriever — is always on and requires no `grounding:` key. External retrievers such
as `llamaindex` are **design-level**: no such plugin ships yet, and the boot path does not
project a top-level `grounding:` selection into the kernel. Treat the override form as the
intended shape.
:::

---

### `data`

Lists external data source providers the Agent may query during grounding and rendering (§35). Each entry is a provider that exposes a typed data surface (SQL, CMS, object store, search index).

```yaml
data:
  - { provider: postgres, connection: secrets:db }
  - { provider: contentful, space: secrets:cf_space }
  - { provider: s3, bucket: acme-media }
```

Shape: **providers** (list, §35) — all listed sources accumulate; the Agent can query any of them within the constrained tool loop (§16b). Skills in `.ever/skills/` teach it how (e.g. `query-postgres.md`).

:::caution What ships today
External DataSource kinds (SQL / headless CMS / object store / search-vector) are **in-progress
work** (spec 008): the `postgres` / `contentful` / `s3` provider plugins do not ship yet, and the
boot path does not project a top-level `data:` selection into the kernel. This row documents the
intended shape; the always-on default is the local data-repo retriever (see `grounding`).
:::

---

### `extensions`

Lists the protocol and cross-cutting contribution plugins that are switched on for this site (§36–§37). `0 add <name>` appends here automatically.

```yaml
extensions: [mcp, rest, auth, graphql, i18n]
```

Shape: **contributions** (list) — all accumulate. Order does not determine priority; each plugin registers to the relevant extension point independently. See the [extension catalog](../design/12-configuration-and-extending.md#48-the-extension-catalog) for the full map of categories and examples.

---

### `deploy`

Selects the delivery target provider (§37). Determines the build adapter, edge-config format, and deployment pipeline.

```yaml
deploy: vercel          # shorthand
# — or —
deploy: { provider: node, port: 3000 }
```

Accepted short ids: `vercel`, `cloudflare`, `node`, `docker`. Shape: **provider** (§37) — one wins per environment. `0 deploy` reads this key to drive the pipeline.

---

### `auth`

Selects the authentication provider and optional RBAC policy (§37).

```yaml
auth: better-auth          # default — self-hosted, open-source
# — or —
auth: { provider: clerk, publishableKey: secrets:clerk_pub }
```

Accepted providers: `better-auth` (default), `clerk`, `workos`. Shape: **provider** (§37). The RBAC policy (roles, route guards) is expressed as additional keys within the `auth` object and is kept in the data repo alongside the provider selection.

:::caution What ships today
The auth provider plugins (`better-auth` / `clerk` / `workos`) are **design-level** — none ships
yet, and the boot path does not project a top-level `auth:` selection into the kernel (the
`ever.auth` selection layer exists but is unreachable from `ever.yml` via `0`). This row
documents the intended shape.
:::

---

### `kit`

Selects the render kit — the design system and component vocabulary the Agent emits into (§9.2, §45).

```yaml
kit: html          # default — the built-in HTML kit
# — or —
kit: { provider: react, theme: acme-brand }
```

Shape: **provider** (§9.2, §45) — one kit wins. Swap the kit value to swap the entire design system; the Agent's output is always constrained to the kit's typed schemas, so swapping kits is safe by construction. Custom schemas live in `.ever/kit/`.

---

### `secrets`

Maps logical names to environment-variable or secret-manager references (§33). Secrets are **never stored inline** — only the reference is committed to the repo.

```yaml
secrets:
  github:   env:GITHUB_TOKEN
  db:       env:DATABASE_URL
  cf_space: env:CONTENTFUL_SPACE_ID
```

Each value has the form `env:VAR_NAME` (resolved from the process environment) or, with an appropriate secrets provider configured, `secret:PATH` (resolved from a secret manager). Within `data:`, `auth:`, and other provider configs, reference these by `secrets:<key>` — e.g. `connection: secrets:db`.

Shape: **value** (§33) — a plain map, not a provider selection.

#### `secrets.provider` — the secrets backend (051)

The **one** backend that resolves secret *values* by name (`SecretsProviderRef`, token `ever.secrets`) is selected here. The `0 secret` verb and the `secret:NAME` handle form resolve through the winning backend; `env:NAME` always resolves from process env.

```yaml
secrets:
  provider: ever        # ever (default) | github | doppler
  github: env:GITHUB_TOKEN   # by-name references, unchanged
```

Accepted ids: `ever` (the creds-free OSS sealed local store, full CRUD — the default-eligible selection), `github` (GitHub Actions Secrets, write-only), `doppler` (full CRUD). Shape: **provider** — one backend wins at boot (validated in the kernel `SELECTION_LAYERS` registry). See [053/051 quickstart](../specs/051-secrets-providers/quickstart.md).

:::warning
Never put raw secret values in `ever.yml`. The file is committed to Git. Only the *name* of the secret belongs here; the runtime resolves the value at startup through the injected environment or secrets provider (Constitution P9).
:::

---

### `render`

Render tier policy, per-tier generation budgets, and cache TTLs (§8, §25).

```yaml
render:
  tiers: auto                   # 'auto' | explicit tier list
  budget:
    tier3PerMin: 30             # max Tier-3 (full synthesis) renders/minute
  cache:
    ttl: { tier1: 3600, tier2: 300 }   # seconds
```

`tiers: auto` lets the runtime choose the cheapest tier that satisfies the request (Tier 0 prebake → Tier 1 cached → Tier 2 template-fill → Tier 3 synthesis). Set explicit tier lists to restrict which tiers are active. `budget.tier3PerMin` is a hard cap on full-synthesis renders — a safety valve against unbounded inference spend (§25).

Shape: **value** (§8, §25).

---

### `output`

Selects the renderer variant — which rendering surface the framework compiles the kit for (§61).

```yaml
output: site      # default: HTML site (SSR + static, §61)
# — or —
output: app       # SPA / hybrid app mode
output: mobile    # React Native / native mobile target
```

Shape: **value** (§61).

---

### `evals`

Quality-gate configuration for the self-improvement loop (§9.1). Thresholds here determine whether a proposed improvement diff passes the eval gate and is committed.

```yaml
evals:
  faithfulness: 0.85    # minimum faithfulness score (0–1)
  quality: 0.80         # minimum overall quality score
  gate: strict          # 'strict' (all goldens must pass) | 'majority'
```

Goldens live in `.ever/evals/`. Shape: **value** (§9.1).

---

### `improve`

Self-improvement policy — controls when and how the Agent proposes improvements to content, instructions, and kit schemas (§14, §29).

```yaml
improve:
  mode: suggest         # 'suggest' (open PRs) | 'auto' (auto-merge if eval passes) | 'off'
  evalBar: 0.85         # eval threshold required before a diff is proposed
  scope: [instructions, kit]   # what the loop may propose changes to
```

Shape: **value** (§14, §29). All proposals land as reviewable, reversible Git commits regardless of `mode` (Constitution P10).

---

### `deployments`

Selects the deployments-history provider (`DeploymentsProviderRef`, token `ever.deployments`) that backs `0 deployments` and the dashboard Deployments page (049). Defaults to the creds-free local `DeployStore` over `ever.output/deployments.json`; a hosted target's durable provider replaces it behind the same seam.

```yaml
deployments: ever          # default: the local DeployStore
# — or —
deployments: { provider: <hosted-id> }
```

Shape: **provider** (049). See [049 quickstart](../specs/049-deployments/quickstart.md).

---

### `logs` / `observability.exporter`

Selects the logs provider (`LogsProviderRef`, token `ever.logs`) that backs `0 logs` and the dashboard Logs page (050). The persistent exporter is selected separately via `observability.exporter`.

```yaml
logs: ever                       # default: the built-in queryable log store
observability:
  exporter: otel:log-store       # default (050); `none` opts out of persistence
```

`observability.exporter` accepts `otel:log-store` (the default persistent store, feeding the Logs page + `0 logs`) or `none` (the MUST-remain opt-out — disables the store; no logs persist). Shape: **provider** (`logs`) + **value** (`observability.exporter`) (050). See [050 quickstart](../specs/050-logs/quickstart.md).

---

### `domains`

Selects the domains provider (`DomainsProviderRef`, token `ever.domains`) that backs the `0 domains` add/verify/attach/detach flow and the dashboard Domains page (052). Defaults to the creds-free local store at `.ever/domains.json`; an explicitly-selected-but-missing provider fails on the typed not-provisioned path.

```yaml
domains: ever              # default: the local .ever/domains.json store
# — or —
domains: { provider: <hosted-id> }
```

Shape: **provider** (052). See [052 quickstart](../specs/052-domains/quickstart.md).

---

### `sandbox`

Selects the server-sandbox backend (`SandboxProviderRef`, token `ever.sandbox`) that runs cleared generated code (054). The locked OSS `node:vm` floor is the default; `agentos` (rivet-dev/agentos, an Apache-2.0 in-process VM kernel) is an OSS opt-in.

```yaml
sandbox: node:vm           # default (OSS-locked floor)
# — or —
sandbox: agentos           # OSS opt-in backend
```

Accepted ids: `node:vm` (default), `agentos`, `vercel-sandbox` (opt-in commercial). A selected-but-unbound backend surfaces a typed `SandboxSelectionError` at boot (degrading to `node:vm` where declared). Shape: **provider** (054). See [054 quickstart](../specs/054-server-sandbox-providers/quickstart.md).

---

### `runner`

Selects the durable-execution backend (`DurableExecutionProviderRef`, token `ever.durable-execution`) that hosts long-lived durable jobs — the hosted console + re-bake jobs (055). The creds-free `process` runner is the default; `rivet` (rivet-dev/rivet, an Apache-2.0 actor runtime) is an OSS opt-in; the transport-agnostic `DurableChannel` also fits Temporal / Trigger.dev.

```yaml
runner: process            # default (creds-free local/process floor)
# — or —
runner: rivet
runners:
  rivet:
    endpoint: https://rivet.acme.internal   # non-secret endpoint (by value)
  temporal:
    address: temporal.acme.internal:7233     # non-secret address
    namespace: default
    taskQueue: ever-durable
```

The non-secret `runners.{rivet,temporal}.*` endpoint/address/namespace/taskQueue live in `ever.yml`; the runner's credential is referenced **by name** through `secrets:` (Principle 9), never inline. Shape: **provider** (055). See [055 quickstart](../specs/055-durable-execution-providers/quickstart.md).

---

### `plugins.<name>.options`

A generic per-plugin configuration block (053). Written by `0 plugin config <name> --options '<json>'` and validated against the plugin's `configSchema` **before** the write; a schemaless plugin's options are written and flagged `unvalidated`.

```yaml
plugins:
  "@ever-zero/proto-mcp-apps":
    options: { delivery: text, mutationApproval: host, failClosedCsp: deny }
```

The block flows to the kernel as `pluginOptions[<name>]`, validated before the plugin module is imported; a misconfigured block degrades **only that one plugin**. A secret-shaped literal **value** is refused — bind by NAME. Shape: **value** (053). See [053 quickstart](../specs/053-plugin-management/quickstart.md).

---

## Sub-folder markers

The same six accepted filenames work inside any sub-folder as per-folder markers. A sub-folder marker supports a smaller key set (`use`, `route`, `schema`, `describe`) rather than the full global config. See [The Data Repo Structure — Marker files and precedence](./data-repo-structure.md#marker-files-and-precedence) for the complete per-folder key reference.

---

## Model-editable config

Because `ever.yml` is a fact file in the data repo, the Agent can propose changes to it through the same self-improvement pipeline used for content — a reviewable diff, eval-gated, committed to Git (§46). Running `0 add mcp` appends `mcp` to the `extensions` list in exactly this way. Nothing in the framework requires a human to hand-edit `ever.yml`; the console can do it by conversation.

---

## Learn more

- [Appendix I · ever.yml Field Reference](../design/appendix-i-ever-yml-reference.md) — the source table and §NN mapping for every key
- [§45–§46 · Configuration & Provider Selection](../design/12-configuration-and-extending.md) — the full architectural rationale: why config is data, how the registry resolves providers, and how the Agent edits config
- [Configuration guide](../guides/configuration.md) — step-by-step walkthroughs: adding a provider, switching deploy targets, managing secrets
