# Ever Zero

**The AI-native web framework.** Instead of authored pages, a pluggable **Agent** renders
each web response on demand — HTML for people; Markdown, JSON, or MCP for agents — grounded
in a Git **data repo of facts**, wrapped in a runtime that makes generation fast, safe, and
deterministic at the edge. You curate data and teaching, not code.

> **A site without application code.** The data repo holds content, `ever.yml` and reviewable
> `.ever/` guidance. The Agent renders the site from those files.

License: **Apache-2.0** — the whole framework, including the `@ever-zero/plugin-ui` dashboard plugin.

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Status](https://img.shields.io/badge/Status-Pre--alpha-yellow.svg)](#-status)
[![CI](https://github.com/ever-co/zero/actions/workflows/ci.yml/badge.svg)](https://github.com/ever-co/zero/actions/workflows/ci.yml)
![visitors](https://visitor-badge.laobi.icu/badge?page_id=ever-co.zero)

---

## Sites, applications and agents

Start with [document routes and static export](docs/specs/058-portable-web/documents.md). Keep private mutations behind [server actions](docs/specs/058-portable-web/actions.md) and connect a [conversation](docs/specs/059-agent-operations/application.md) to an authorized session. The [integration catalog](docs/specs/057-optional-integrations/guide.md) is available offline with `0 integrations list`. Run the [TypeScript trail guide](examples/portable-app/) or the [Rust reading desk](rust/examples/site-agent/) to try an offline application. Both examples combine public documents and private conversations. Run the [local agent example](examples/agent-loopback/) to try an authenticated service turn without cloud credentials.

TypeScript and [Rust](rust/web/) serve public and private documents, export HTML, JSON and Markdown, and share request, route, action admission, stream and rendering fixtures. Both hosts can [arrange approved sections](docs/specs/058-portable-web/grounded-pages.md) with a saved layout or an optional model. Rust supports a bounded set of 14 components. The TypeScript host also runs the plugin system. The [Rust agent crate](rust/agent/) runs local conversations with memory or SQLite. Both languages exercise the same [agent scenarios](docs/specs/062-rust-agent/conversation-v1.json). Use [durable actions](docs/specs/059-agent-operations/durable-ledger.md) and [queues](docs/specs/061-portable-queues/spec.md) when work must survive a restart. Use the [capability table](docs/specs/056-portable-agent-runtime/delivery.md) to choose a host and the [roadmap](docs/specs/056-portable-agent-runtime/plan.md) to check upcoming work.

Run `0 integrations providers` to see the available TypeScript and Rust bindings. For example, `0 integrations plan host/events/registration --host rust` identifies the crate, feature and method for a [shared event registration](docs/specs/065-api-connections/registrations.md). A worker can also [send an approved follow-up](docs/specs/066-conversation-channels/notices.md) and let a worker in the other language recognize its receipt.

## 💡 The thesis

A traditional web framework asks you to *author the response*: you write components, routes,
and templates, and ship that code. Ever Zero framework inverts it. The unit you maintain is a **Git data repo
of facts** — true statements about your business as declarative YAML and content — and the
**handler of each request is an Agent**, not a route file. At request time the Agent is
grounded in those facts and live data, constrained into a typed render kit, and projected to
whatever the caller is: a browser, a crawler, or an autonomous agent.

What makes this work is the **runtime discipline** that lets a smart
model be cheap, fast, and trustworthy in production: cache-first ordering, constrained decoding
to deterministic output, grounding with provenance, a policy-before-execution gate, and a
reviewable self-improvement loop. Those rules are fixed in the
[**Constitution**](.specify/memory/constitution.md) and are non-negotiable; everything else is a
swappable plugin.

## 🧩 The substrate (fixed) vs. everything else (a plugin)

Exactly **three** things are fixed. Everything else sits behind a typed interface and is
selected by token in `ever.yml` — swap it, never fork the core (Constitution Principle 8).

**The fixed substrate**

- **Vite** — build & dev tooling.
- **Nitro v3 / h3** — the portable server + deploy presets (Node, Bun, Deno, edge).
- **The plugin kernel** (`@ever-zero/kernel`) — loads plugins, runs the lifecycle, resolves config,
  hands out capabilities through one typed registry.

**Everything else is a swappable plugin** — selected by token, resolved once at boot:

| Seam | Interface (token) | Default provider |
|------|-------------------|------------------|
| Agent | `AgentProviderRef` | AI SDK 7 + AI Gateway (hosted-first) |
| Grounding | `GroundingProviderRef` | retrieval over the data repo |
| Decode (optional) | `DecodeBackendRef` | constrained-decoding backend |
| Render engine (UI IR) | `RenderEngineRef` | `@ever-zero/kit-html` (json-render-style IR) |
| Transformer | `TransformerRef` | Oxc (`oxc-transform`) |
| Git provider | `GitProviderRef` | GitHub / GitLab / generic |
| Cache | `CacheProviderRef` | unstorage two-layer cache |
| Deploy target | `DeployTargetRef` | Node / Vercel / Cloudflare |

"The Ever Zero way" is the *interfaces*, not a vendor list: the core owns interfaces, plugins own
choices.

## 📦 The packages

Four runnable apps live in `apps/`, the foundation libraries in `packages/`, and every
vendor-specific or optional capability is a plugin in `packages/plugins/`. There are **~70**
packages — **7** foundation libraries (`core`, `kernel`, `plugin`,
`runtime`, `client`, `git-core`, `plugin-admin`), **~55** plugins, and **4** apps — plus the
runnable [`examples/`](examples/) (e.g. `@ever-zero-example/hello-ever`, the jobs-site fixtures) that
exercise the real packages end-to-end. The tables below highlight the core families; see
`packages/plugins/` for the full, current set. All are `workspace:*` members of the pnpm monorepo, and
**every package, app, and example carries its own README** — the tables below link to them.

### Foundation (`packages/`)

| Package | Purpose |
|---------|---------|
| [`@ever-zero/core`](packages/core/) | The seam contracts (Agent / Grounding / optional Decode), the structured `Output` plan shape, `SourceRef`, the `Untrusted<T>` brand, the Standard-Schema description layer, and data-repo conventions. The primitive is the **Agent**, not a bare model. |
| [`@ever-zero/kernel`](packages/kernel/) | The small fixed core: loads plugins, runs the typed lifecycle bus, resolves config by deep-merge waterfall, and hands out capabilities via a typed registry. Provider resolution happens **once at boot** — the request path never re-resolves. |
| [`@ever-zero/runtime`](packages/runtime/) | The request lifecycle: route → ground → constrain → project at the cheapest tier, with the promotion loop and the two-layer (exact + semantic) cache. Owns ordering and tier/cache logic only. |
| [`@ever-zero/plugin`](packages/plugin/) | The base every plugin builds on: the `EverPlugin` contract, phantom-typed provider tokens & extension points, the `Registrar`, and `definePlugin`. Carries **no** vendor dependency. |
| [`@ever-zero/client`](packages/client/) | The thin, transport-only client SDK: addresses a running Ever Zero deployment's stable bi-modal surfaces (`html`/`markdown`/`json`/`mcp`) behind a swappable `ClientTransport` seam. Imports `@ever-zero/core` as types only; renders/grounds/generates nothing locally. |
| [`@ever-zero/git-core`](packages/git-core/) | The shared substrate every `git-*` provider adapter builds on: the source-layer `GitProvider` type contract (capability tokens, data-plane values, auth-by-reference handle, control-plane I/O) plus host-agnostic `CapabilitySet` helpers. Only what is byte-identical across `git-generic`/`git-github`/`git-gitlab`. |
| [`@ever-zero/plugin-admin`](packages/plugin-admin/) | The one shared, host-agnostic plugin-management seam (spec 053): makes a project's installed plugins visible, activatable, and configurable — `describeProjectPlugins`, the `PluginAdminProvider` read/write surface behind `PluginAdminProviderRef`, and the pure `ever.yml` helpers the CLI and platform both write selection through. |

### Plugins (`packages/plugins/`)

| Package | Purpose |
|---------|---------|
| [`@ever-zero/provider-ai-sdk`](packages/plugins/provider-ai-sdk/) | Default `AgentProvider`, backed by the Vercel AI SDK 7 (+ AI Gateway, hosted-first). The model is one config field of the Agent, never the contract. |
| [`@ever-zero/kit-html`](packages/plugins/kit-html/) | The default render kit: a json-render-style IR + Zod catalog, the inert-HTML renderer (Solid-island hook points, no iframes), the pre-compile **policy gate** (banned patterns, allowlists, budgets, SRI), and the site/app/mobile lowering seam. |
| [`@ever-zero/git-github`](packages/plugins/git-github/) | `GitProvider` for GitHub: isomorphic-git (data plane) + Octokit (capability-flagged control plane); plus a read-only GitHub `DataSource`. Facts only. |
| [`@ever-zero/git-gitlab`](packages/plugins/git-gitlab/) | `GitProvider` for GitLab: isomorphic-git + Gitbeaker (MR-as-PR). The swap-proof second provider. |
| [`@ever-zero/git-generic`](packages/plugins/git-generic/) | `GitProvider` for **any** git remote — the universal floor. isomorphic-git data plane only; control-plane ops refuse with `UnsupportedCapability`. |
| [`@ever-zero/proto-rest`](packages/plugins/proto-rest/) | REST + OpenAPI 3.1 at `/api` — the one data definition projected to addressable h3 routes serving the same fields as JSON for agents. |
| [`@ever-zero/proto-mcp`](packages/plugins/proto-mcp/) | MCP server projection — exposes the data definition as MCP tools / resources / prompts (read-first, day-0). The agent path is the human path minus the lowering. |
| [`@ever-zero/proto-mcp-apps`](packages/plugins/proto-mcp-apps/) | The **fourth** projection of the one UI plan (spec 025): lowers the same typed plan to a sandboxed MCP Apps `ui://` resource (`text/html;profile=mcp-app`, SEP-1865) for agent hosts (Claude / ChatGPT / Goose), deriving CSP/permissions fail-closed from the grounded data. Contributes to `ProtocolPoint`. |
| [`@ever-zero/proto-graphql`](packages/plugins/proto-graphql/) | GraphQL projection — lowers the data definition to Pothos object types + resolvers served at `/graphql` via graphql-yoga. Shipped (spec 009 Implemented). |
| [`@ever-zero/llms-txt`](packages/plugins/llms-txt/) | The static `/llms.txt` + `/llms-full.txt` discovery index — "Markdown for agents that read, MCP for agents that act." No third-party dependency. |
| [`@ever-zero/deploy-node`](packages/plugins/deploy-node/) | `DeployTarget` for a standalone Node server via Nitro. Bun & Deno are reachable as Nitro **presets of this package** — there is no `deploy-bun`/`deploy-deno`. |
| [`@ever-zero/deploy-vercel`](packages/plugins/deploy-vercel/) | `DeployTarget` for Vercel: Build Output API + Fluid Compute + ISR/data-cache via the Nitro `vercel` preset. |
| [`@ever-zero/deploy-cloudflare`](packages/plugins/deploy-cloudflare/) | `DeployTarget` for Cloudflare Workers: Static Assets (Tier-0) + Workers KV (Tier-1 + semantic cache) via the Nitro `cloudflare` preset. |
| [`@ever-zero/export-core`](packages/plugins/export-core/) | The shared toolkit for the **opt-in** `@ever-zero/export-*` adapter family (spec 046): the honest ten-element `FidelityMap` + reporter, the required-artifacts manifest/artifact builders, the secrets-by-name embed guard, and the base `MaterializationProvider` skeleton that **delegates the whole engine to 037** (`materialize`). Adds packages only — never modifies the core. |
| [`@ever-zero/export-*`](packages/plugins/export-adapters/) | Eight **opt-in, one-way** export adapters (spec 046) — each registers a deterministic **037 `MaterializationTarget`** for one external agent framework and delegates generate/eval-gate/cache/commit to `@ever-zero/runtime`. Never a default: with no target named, none load and 037's engine is never entered. Family overview + the per-target packages: [`packages/plugins/export-adapters/README.md`](packages/plugins/export-adapters/). |
| [`@ever-zero/catalog`](packages/plugins/catalog/) | The two Ever Zero-curated, ranked catalogs (spec 027): the Skills catalog (ranked `SKILL.md` index, name+description only — disclosure level 1) and the tools/integrations/models extension catalog (with a "Ever Zero rank / when to pick" dimension). Ships **real ranked data** + a typed lookup/ranking API, the short-name→real-package resolver (`resolveCatalogPackage`) `0 add` uses, and `installSkill` — `0 add <skill>` really pulls a skill into `.ever/skills/` (the level-2/3 body fetch is the one remaining registry seam, `bodyPending`). Data, never code. |
| [`@ever-zero/plugin-self-building`](packages/plugins/self-building/) | The offline demand-driven route-**synthesis** pipeline (spec 028): genesis → rollup of the `.ever/demand/` ledger → cluster → grounding-check → propose-route or log-content-gap → eval gate → reviewable Git commit. Builds on the runtime's serve-time demand harvest; emits data, never component code. |
| [`@ever-zero/plugin-ui`](packages/plugins/ui/) | The `0 ui` dashboard — Ever Zero's open-source, Git-backed control surface for teams and projects. An **optional**, runtime-installable plugin that runs over an `ever-workspace` repo. |

The table above highlights the core families; `packages/plugins/` ships **more** shipped, opt-in plugins across the same seams (each a `workspace:*` member with its own README). Additional families include:

- **AI providers** — `provider-ai-anthropic`, `provider-ai-openrouter`, `provider-ai-local`, `provider-claude-code`, `provider-codex` (alternate `AgentProvider`s beside the default `provider-ai-sdk`).
- **Deploy targets** — beyond `deploy-node`/`deploy-vercel`/`deploy-cloudflare`: `deploy-aws`, `deploy-azure`, `deploy-digitalocean`, `deploy-kubernetes`, `deploy-container`.
- **Client execution tier** — `client-detect`, `client-sandbox-quickjs`, `client-sandbox-ses` (the governed client boundary of spec 026).
- **Render engines** — `render-react`, `render-mobile` (the `RenderEngineRef` seam beside `kit-html`).
- **Runners & sandboxes** — `runner-rivet`, `runner-temporal`, `runner-workflow` (durable execution, spec 055) and `sandbox-agentos`, `sandbox-vercel`, `sandbox-e2b`, `sandbox-daytona` (spec 054).
- **Secrets providers** — `provider-secrets-ever`, `provider-secrets-ever-one` (Ever One's hosted store), `provider-secrets-doppler`, `provider-secrets-github` (secrets-by-name resolution).
- **Grounding, logs, traffic & compliance** — `grounding-data-repo`, `logs`, `traffic-prerender`, `shadow`, `compliance-sec`, `runtime-native`.
- **Opt-in guest runtimes** — `plugin-runtime-eve`, `plugin-runtime-flue`, `plugin-opengap` (never a default; each an opt-in integration behind `AgentRuntimeRef`).
- **Export adapters** — the concrete `export-*` targets (`export-claude-code`, `export-codex`, `export-copilot`, `export-crewai`, `export-cursor`, `export-gemini`, `export-github`, `export-openai`) behind `export-core`/`export-adapters`.

### Apps (`apps/`)

| Package | Purpose |
|---------|---------|
| [`ever-zero-cli`](apps/cli/) (`apps/cli`) | The `0` binary (bins `0`, `zero`, `ever-zero`): conventional verbs (oclif), the teaching commands, and the Ink agentic console. Installed via `ever-zero-cli`; `0 add` resolves through `@ever-zero/catalog`; tool calls execute through the `ToolHost` gate; an **offline provider** lets `0` run with **no model key**. |
| [`create-ever-zero`](apps/create-ever-zero/) (`apps/create-ever-zero`) | The scaffolder — creates a new data repo (`ever.yml` + `.ever/`, no app code). |
| [`e2e`](apps/e2e/) (`apps/e2e`) | The CLI-trajectory eval harness + the OpenTelemetry observability hook. |

### Examples (`examples/`)

Each example has its own README with run instructions and a note on what is real and what is mocked.

| Example | What it shows |
|---------|---------------|
| [`hello-ever`](examples/hello-ever/) (`@ever-zero-example/hello-ever`) | The end-to-end smoke: boots the **real** kernel, runtime, and `@ever-zero/kit-html` against the sample facts in `data/`, renders route `/`, and proves the faithfulness gate. Only the model + retrieval are mocked (a deterministic in-file echo agent — no model key, no network). Run: `pnpm --filter @ever-zero-example/hello-ever start`. |
| [`jobs-site`](examples/jobs-site/) | The headline **code-free data repo**: jobs content + `ever.yml` + reviewable `.ever/` guidance — zero application code. |
| [`jobs-site-personalized`](examples/jobs-site-personalized/) | The same jobs data with coarse visitor-class personalization (`auth: auth:oauth` + a `personalization:` block, cached per `(route, visitorClass)`); identity never enters a shared cache key, and the canonical render is never displaced. Also a pure data repo. |
| [`jobs-site.test`](examples/jobs-site.test/) (`@ever-zero/example-jobs-site`) | The acceptance harness pinning the jobs-site behaviors — inference flip, confidence-gated extraction, scoped invalidation, bi-modal projection, golden snapshots, personalization — over deterministic seam fakes. Run: `pnpm --filter @ever-zero/example-jobs-site test`. |

## ⚡ The request lifecycle

Every request flows through one fixed pipeline that always reaches for the cheapest path
before any large model is touched (Constitution Principle 4 — **cache-first; inference is the
exception**):

```
route → ground → constrain → project  ·  consult cache + cheap tiers FIRST
```

1. **Route** — classify the requester and audience behind a stable, crawlable URL.
2. **Ground** — gather facts from the data repo, connected sources, or retrieval; nothing is a
   raw model assertion, and output carries provenance (Principle 5).
3. **Constrain** — when synthesis is unavoidable, the model emits into the typed render kit via
   constrained decoding, so structural validity is guaranteed by construction, never hoped for
   (Principle 3).
4. **Project** — lower the one validated UI plan to the caller's format: HTML for humans;
   Markdown / JSON / MCP for agents (Principle 7 — one source, every audience).
5. **Cache** — the two-layer cache (L1 exact + L2 semantic) sits *in front of* inference, keyed
   on `kitVersion`, intent, data-version, and seed.

**Render tiers (cheapest first) and 3 → 1 promotion.** The runtime serves at the cheapest tier
that can answer:

- **Tier 0 — prebake**: committed static output (the hot head of the traffic curve).
- **Tier 1 — cached**: a prior projection served straight from the cache.
- **Tier 2 — template-fill**: a distilled template filled with grounded data, no synthesis.
- **Tier 3 — synthesis**: full per-request generation — the exception you earn your way down to.

A **promotion loop** watches demand and pushes hot routes *up* the cheap chain: a Tier-3
synthesis that recurs is distilled into a Tier-2 template and ultimately **promoted to a Tier-1
cached / Tier-0 prebaked** entry, so the steady state serves most traffic without inference at
all. Promotions land as auditable Git history in `.ever/traffic/`.

## 🗃️ The data repo: FACTS, NEVER CODE

This is the load-bearing inversion of the whole framework (Constitution Principle 1):

- The data repo stores **only what is true** about the project — content, configuration,
  guidance, schemas, and state. It **never** stores code.
- Components, styles, and anything the Agent generates are *technology, not facts*: they are
  built and cached **outside** the repo and are never committed to it.
- Configuration is **declarative YAML** (`ever.yml`) — never an `ever.config.ts`.
- An Ever Zero repo a person opens reads like a **description of the business**, not a codebase.

That is what makes the repo portable across model and kit changes, reviewable by
non-engineers, and the integration bus every subsystem reads from and writes to. The
framework-owned `.ever/` folder (instructions, state, kit assets, evals, rolled-up traffic) is
committed and reviewable; its kit assets are build inputs versioned with the kit, so the data
repo proper stays code-free.

## 🔌 Authoring a plugin

Every plugin is a typed object passed to `definePlugin`. Tokens are *imported*, so referencing a
non-existent capability is a **compile error**, never a silent runtime miss. `definePlugin` is a
work-free typed identity helper (`definePlugin(x) === x`) — discovery, config-waterfall,
resolution, and lifecycle are all the kernel's job, so a plugin module can be imported for its
shape without side effects.

```ts
import {
  definePlugin,
  DataSourceRef,        // a phantom-typed ProviderRef<DataSource>: exactly one wins
  ProtocolPoint,        // an ExtensionPoint: all contributions accumulate
} from "@ever-zero/plugin";

export default definePlugin({
  name: "ever-plugin-demo",
  // Providers: one implementation wins per ref, selected by ever.yml (or the Agent).
  provides: [{ ref: DataSourceRef, impl: (ctx) => new DemoSource(ctx) }],
  // Contributions: every plugin's contributions to a point accumulate.
  register(reg) {
    reg.get(ProtocolPoint).add({ path: "/demo", build: handler });
  },
  // Lifecycle hooks the kernel calls in phase order.
  hooks: { observe: (e) => log(e) },
});
```

Known provider refs include `AgentProviderRef`, `CacheProviderRef`, `RenderEngineRef`,
`TransformerRef`, `GitProviderRef`, `DeployTargetRef`, `AuthProviderRef`, and `DataSourceRef`
(exported from `@ever-zero/plugin`), plus `GroundingProviderRef` and the optional `DecodeBackendRef`
(seam tokens exported from `@ever-zero/core`). Known extension points include `CommandPoint`,
`MiddlewarePoint`, `ProtocolPoint`, `RenderKitPoint`, `ObservabilityPoint`, `SkillPoint`, and
`ToolPoint`. Plugins **install at runtime**
(`0 add <name>`) under least privilege — each declares the resources it needs (network hosts,
secrets, filesystem) in its manifest, and the kernel grants only those (Principle 9). Secrets
are referenced by name and resolved through a secrets provider — never stored in `ever.yml`.

## 0️⃣ The Zero (`0`) CLI

The `0` binary is the front door. Beyond conventional project verbs (`init`, `dev`, `build`,
`deploy`, `add`, `remove`, `plugins`, `check`, `validate`, `eval`, `review`, `promote`,
`rollback`, `migrate`, `ui`, …) it ships an **ops surface** (spec 034) — `env`, `link`, `pull`, `logs`, `inspect`, `domains`,
`alias`, `login`, `status` — plus automation verbs (`watch`, `loop`, `workflow`, `schedule`,
`agents`, `connect`). On top of those it exposes a set of **teaching commands** that change the
*facts and guidance* in the data repo — never code — so the next render improves:

| Command | What it does |
|---------|--------------|
| `0 fact` | Teach a fact — the model files it where it belongs (→ content). |
| `0 correct` | Fix a wrong belief (→ the relevant content). |
| `0 forget` | Retract stale knowledge as an intent — the model removes it from content. |
| `0 prefer` | Record a soft preference (→ `.ever/instructions.md`). |
| `0 always` | Record a hard rule that is always honoured (→ `.ever/instructions.md`). |
| `0 never` | Record a prohibition — never do this (→ `.ever/instructions.md`). |
| `0 tone` | Record the rendering voice/tone (→ `.ever/instructions.md`). |
| `0 goal` | Record a standing objective for the autonomous loop. |
| `0 learn` | Ingest a file or site as an intent — distilled into durable content + a reusable skill. |
| `0 content` | Bulk-import data records (markdown / yaml / json), or run a read-only schema check. |
| `0 connect` | Bind a live data source as an intent — the model writes the wiring plus a skill. |
| `0 why` | Surface which facts, skills, and data source produced a given render. |
| `0 replay` | Re-run the teaching journal over the current model + kit. |
| `0 shadow` | Front a live origin as a transparent proxy; learn an Ever Zero copy from its traffic. |

Each teaching/automation intent lands as a reviewable Git diff in the data repo (Constitution
Principle 10), and the autonomous `0 loop` refuses to start without an explicit budget.

Running the bare `0` with no arguments opens the **Ink-based agentic console** — a
chat for teaching your site, with a live preview URL in the footer. `0 ui`
opens the optional `@ever-zero/plugin-ui` dashboard over your workspace repo.

The `0` binary ships in the **`ever-zero-cli`** package (bins `0`, `zero`, `ever-zero`). `0 add <name>` resolves through
**`@ever-zero/catalog`**: a catalogued skill is pulled into `.ever/skills/` (via `installSkill`), and a
plugin short-name resolves to its real `@ever-zero/*` package (via `resolveCatalogPackage`) and is wired
into `ever.yml` as a reviewable data diff. Console tool calls execute through the **`ToolHost`** — the
single gated path a plugin/MCP tool reaches the agent. Crucially, `0` is **demoable creds-free**: when
no model credential is configured, `@ever-zero/provider-ai-sdk`'s offline provider answers with a
deterministic, schema-valid DEV/OFFLINE plan, so bare `0` and the examples run with **no model key**;
the real model path activates automatically when `AI_GATEWAY_API_KEY` (or a granted secret handle) is
set (force either way with `EVER_AGENT_OFFLINE`).

## 🚀 Quickstart

Requires **Node 26.15.1 or later** and **pnpm 9.15.0** (see `package.json` `engines` / `packageManager`).
The monorepo is orchestrated by **Turborepo** (`turbo.json`) — every root script below is a
`turbo run` pipeline with `^build` dependency ordering and caching.

```bash
pnpm install                 # install the workspace

# Run the end-to-end example: boots the kernel, resolves providers (mocking ONLY the
# model + retrieval), builds the runtime, renders route "/", and lowers the IR to HTML.
pnpm --filter @ever-zero-example/hello-ever start
# (equivalently: tsx examples/hello-ever/src/run.ts)

pnpm build                   # build every package (docs site excluded; turbo-ordered)
pnpm typecheck               # type-check every package
pnpm test                    # run the vitest suites

pnpm dev:docs                # serve the documentation site locally (apps/docs)
pnpm build:docs              # build the documentation site
```

The example at `examples/hello-ever/` wires the **real** framework packages (`@ever-zero/kernel`,
`@ever-zero/runtime`, `@ever-zero/kit-html`, `@ever-zero/core`, `@ever-zero/plugin`) end-to-end against the sample
facts in `examples/hello-ever/data/`; nothing in the pipeline itself — cache, tier selection,
the faithfulness gate, projection — is mocked.

The packages are **not on npm yet**. The `ever-zero-cli` and `create-ever-zero` names on npm hold placeholder releases
that do nothing, and the `@ever-zero/*` packages are not published. After `pnpm build`, use the source
launchers to load the workspace packages. Pick a fresh directory outside any existing Git checkout.

```bash
node scripts/zero.mjs --help
node scripts/create-ever-zero.mjs acme --target-dir ../acme --yes
```

See [Getting Started](docs/getting-started.md) for running the CLI inside a project. The CLI
package defines four aliases for the same program, `0`, `zero`, `ever-zero` and `ever-zero-cli`.
In PowerShell a bare `0` is a number. Use the source launcher or, once installed, `zero build`
(or `ever 0 build` with the [Ever router](https://github.com/ever-co/cli)).

## 📊 Status

**Pre-alpha.** The architecture is described in the [design docs](docs/design/), and each feature has a
[Spec Kit](https://github.com/github/spec-kit) folder under [`docs/specs/`](docs/specs/). The **Status** column in
[`docs/specs/README.md`](docs/specs/README.md) says which ones are implemented.

- Rendering, the CLI and the examples run without a model key, through the deterministic offline provider. A real model is
  used when `AI_GATEWAY_API_KEY` (or a granted secret) is present.
- Deploy plugins need the credentials of their target. Without them they report a typed *pending* status.
- Parts that are not finished carry a `TODO(...)` marker in the code.

APIs in this repo are pre-alpha and may change until the milestones in the design doc land.

## 🌐 Ever Zero and the hosted platform

- **This repo** (`ever-co/zero`) — the framework, **Apache-2.0**, including the `@ever-zero/plugin-ui` dashboard.
  Ever Zero is an **Ever Labs** product.
- **one-app.ever.co** ([`ever-co/one`](https://github.com/ever-co/one)) — Ever One, a hosted platform that wraps
  `@ever-zero/plugin-ui` and adds multiple teams, billing, and hosted execution. It is optional: you can run and
  self-host everything in this repo.

## 🤖 AI full disclosure

- This software is developed with strong assistance from AI and with humans leading the vision,
  ideas, testing, and debugging. We say this openly because it shaped how the project was built.
  If you are not happy with AI-developed code, this software is not for you.

## 📚 Documentation

- **Docs site** — [`apps/docs/`](apps/docs/) is a Docusaurus 3 app that renders the markdown
  content in the root [`docs/`](docs/) folder. Run it with `pnpm dev:docs`, build with
  `pnpm build:docs`.
- **Specs** — the Spec Kit feature specs live under [`docs/specs/`](docs/specs/).
- **Design** — the design document (Parts I–XXIV + appendices) lives under [`docs/design/`](docs/design/).
- **Agent guidance** — [`CLAUDE.md`](CLAUDE.md) is the canonical instruction file for AI coding
  assistants; [`AGENTS.md`](AGENTS.md) is the multi-agent entry point that routes to it.

## 🍺 Contribute

- Please give us a ⭐ on GitHub — it **helps**!
- Read [`CONTRIBUTING.md`](CONTRIBUTING.md), and report security problems as [`SECURITY.md`](SECURITY.md) describes.
- Found a bug or have a feature idea? Open an issue at
  [ever-co/zero/issues](https://github.com/ever-co/zero/issues).
- Pull requests are always welcome! Please base them against the `develop` branch, keep changes
  **additive** (never remove features or break public APIs), and make sure `pnpm build`,
  `pnpm typecheck`, and `pnpm test` are green.

## ⚖️ License

[Apache-2.0](./LICENSE).

Ever® and Ever Zero™ are trademarks of Ever Co. LTD.
