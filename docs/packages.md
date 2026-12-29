---
title: Packages
sidebar_position: 4
---

# Packages

Three runnable apps live in `apps/`, seven foundation libraries in `packages/`, and every vendor-specific or optional capability is a plugin in `packages/plugins/`. There are **67** framework packages today — **7** foundation libraries, **57** plugins, and **3** apps — plus the runnable [`examples/`](https://github.com/ever-co/zero/tree/develop/examples) that exercise the real packages end-to-end. All are `workspace:*` members of the pnpm monorepo and use the `@ever-zero/*` scope (not on npm yet), and **every package, app, and example carries its own README** — the tables below link to them on GitHub. The plugin roster grows continuously; this page is a representative map rather than a generated registry — treat `packages/plugins/*` as the source of truth.

## Foundation (`packages/`)

| Package | Purpose |
|---------|---------|
| [`@ever-zero/core`](https://github.com/ever-co/zero/tree/develop/packages/core) | The seam contracts (Agent / Grounding / optional Decode), the structured `Output` plan shape, `SourceRef`, the `Untrusted<T>` brand, the Standard-Schema description layer, and data-repo conventions. The primitive is the **Agent**, not a bare model. |
| [`@ever-zero/kernel`](https://github.com/ever-co/zero/tree/develop/packages/kernel) | The small fixed core: loads plugins, runs the typed lifecycle bus, resolves config by deep-merge waterfall, and hands out capabilities via a typed registry. Provider resolution happens **once at boot** — the request path never re-resolves. |
| [`@ever-zero/runtime`](https://github.com/ever-co/zero/tree/develop/packages/runtime) | The request lifecycle: route → ground → constrain → project at the cheapest tier, with the promotion loop and the two-layer (exact + semantic) cache. Owns ordering and tier/cache logic only. |
| [`@ever-zero/plugin`](https://github.com/ever-co/zero/tree/develop/packages/plugin) | The base every plugin builds on: the `EverPlugin` contract, phantom-typed provider tokens & extension points, the `Registrar`, and `definePlugin`. Carries **no** vendor dependency. |
| [`@ever-zero/client`](https://github.com/ever-co/zero/tree/develop/packages/client) | The typed client SDK for a Zero project (spec 040): `createEverClient` with `fetch` / `stream` / `session` / `info` over a project's endpoints. Documented at length in [Client SDK](./reference/client-sdk.md). |
| [`@ever-zero/git-core`](https://github.com/ever-co/zero/tree/develop/packages/git-core) | Shared Git-provider substrate the `git-*` plugins build on (the isomorphic-git data-plane helpers + capability-flag scaffolding) — a library, not a `GitProvider`. |
| [`@ever-zero/plugin-admin`](https://github.com/ever-co/zero/tree/develop/packages/plugin-admin) | The manifest-only plugin-administration seam behind `0 plugin` (spec 053): the no-exec census, enable/disable/config over the selection surface, and the shared secret-descriptor resolver. |

## Plugins (`packages/plugins/`)

| Package | Purpose |
|---------|---------|
| [`@ever-zero/provider-ai-sdk`](https://github.com/ever-co/zero/tree/develop/packages/plugins/provider-ai-sdk) | Default `AgentProvider`, backed by the Vercel AI SDK 7 (+ AI Gateway, hosted-first). The model is one config field of the Agent, never the contract. |
| [`@ever-zero/kit-html`](https://github.com/ever-co/zero/tree/develop/packages/plugins/kit-html) | The default render kit: a json-render-style IR + Zod catalog, the inert-HTML renderer (Solid-island hook points, no iframes), the pre-compile **policy gate** (banned patterns, allowlists, budgets, SRI), and the site/app/mobile lowering seam. |
| [`@ever-zero/git-github`](https://github.com/ever-co/zero/tree/develop/packages/plugins/git-github) | `GitProvider` for GitHub: isomorphic-git (data plane) + Octokit (capability-flagged control plane); plus a read-only GitHub `DataSource`. Facts only. |
| [`@ever-zero/git-gitlab`](https://github.com/ever-co/zero/tree/develop/packages/plugins/git-gitlab) | `GitProvider` for GitLab: isomorphic-git + Gitbeaker (MR-as-PR). The swap-proof second provider. |
| [`@ever-zero/git-generic`](https://github.com/ever-co/zero/tree/develop/packages/plugins/git-generic) | `GitProvider` for **any** git remote — the universal floor. isomorphic-git data plane only; control-plane ops refuse with `UnsupportedCapability`. |
| [`@ever-zero/proto-rest`](https://github.com/ever-co/zero/tree/develop/packages/plugins/proto-rest) | REST + OpenAPI 3.1 at `/api` — the one data definition projected to addressable h3 routes serving the same fields as JSON for agents. |
| [`@ever-zero/proto-mcp`](https://github.com/ever-co/zero/tree/develop/packages/plugins/proto-mcp) | MCP server projection — exposes the data definition as MCP tools / resources / prompts (read-first, day-0). The agent path is the human path minus the lowering. |
| [`@ever-zero/proto-mcp-apps`](https://github.com/ever-co/zero/tree/develop/packages/plugins/proto-mcp-apps) | The **fourth** projection of the one UI plan (spec 025): lowers the same typed plan to a sandboxed MCP Apps `ui://` resource for agent hosts (Claude / ChatGPT / Goose), deriving CSP/permissions fail-closed from the grounded data. |
| [`@ever-zero/proto-graphql`](https://github.com/ever-co/zero/tree/develop/packages/plugins/proto-graphql) | GraphQL projection — lowers the data definition to Pothos object types + resolvers served at `/graphql` via graphql-yoga. Scaffolded now, ships later. |
| [`@ever-zero/llms-txt`](https://github.com/ever-co/zero/tree/develop/packages/plugins/llms-txt) | The static `/llms.txt` + `/llms-full.txt` discovery index — "Markdown for agents that read, MCP for agents that act." No third-party dependency. |
| [`@ever-zero/deploy-node`](https://github.com/ever-co/zero/tree/develop/packages/plugins/deploy-node) | `DeployTarget` for a standalone Node server via Nitro. Bun & Deno are reachable as Nitro **presets of this package**. |
| [`@ever-zero/deploy-vercel`](https://github.com/ever-co/zero/tree/develop/packages/plugins/deploy-vercel) | `DeployTarget` for Vercel: Build Output API + Fluid Compute + ISR/data-cache via the Nitro `vercel` preset. |
| [`@ever-zero/deploy-cloudflare`](https://github.com/ever-co/zero/tree/develop/packages/plugins/deploy-cloudflare) | `DeployTarget` for Cloudflare Workers: Static Assets (Tier-0) + Workers KV (Tier-1 + semantic cache) via the Nitro `cloudflare` preset. |
| [`@ever-zero/plugin-runtime-flue`](https://github.com/ever-co/zero/tree/develop/packages/plugins/plugin-runtime-flue) | **Opt-in** integration runtime (spec 044): runs a code-free data repo on **Flue** (`withastro/flue`, Apache-2.0, on `pi-ai`) by transpiling facts → a `createAgent` module via the generation layer and running it in-process behind `AgentRuntimeRef`. Integrates Flue's published surface only; **never a default** — the native runtime stays the default. |
| [`@ever-zero/catalog`](https://github.com/ever-co/zero/tree/develop/packages/plugins/catalog) | The two Zero-curated, ranked catalogs (spec 027): the Skills catalog and the tools/integrations/models extension catalog. Ships real ranked data + a typed lookup/ranking API, the short-name→real-package resolver `0 add` uses, and `installSkill`. Data, never code. |
| [`@ever-zero/plugin-self-building`](https://github.com/ever-co/zero/tree/develop/packages/plugins/self-building) | The offline demand-driven route-**synthesis** pipeline (spec 028): genesis → rollup of the `.ever/demand/` ledger → cluster → grounding-check → propose-route or log-content-gap → eval gate → reviewable Git commit. Emits data, never component code. |
| [`@ever-zero/plugin-ui`](https://github.com/ever-co/zero/tree/develop/packages/plugins/ui) | The `0 ui` dashboard — Zero's open-source, Git-backed control surface for teams and projects. An **optional**, runtime-installable plugin that runs over an `ever-workspace` repo. |

### Agent providers (`AgentProviderRef`)

The default is `provider-ai-sdk`; the rest are **opt-in**, never a default. The model is one config field of the Agent, never the contract.

| Package | Purpose |
|---------|---------|
| [`@ever-zero/provider-ai-anthropic`](https://github.com/ever-co/zero/tree/develop/packages/plugins/provider-ai-anthropic) | Direct-SDK Anthropic provider (gateway-bypass), env-gated `ANTHROPIC_API_KEY`; passes `cost.usd` through at cost (Anthropic reports no price, so it reads 0). |
| [`@ever-zero/provider-ai-openrouter`](https://github.com/ever-co/zero/tree/develop/packages/plugins/provider-ai-openrouter) | OpenRouter neutral-gateway provider, env-gated `OPENROUTER_API_KEY`; emits the at-cost `cost.usd` (usage accounting, BYOK upstream inference included). |
| [`@ever-zero/provider-ai-local`](https://github.com/ever-co/zero/tree/develop/packages/plugins/provider-ai-local) | OSS-default-eligible local OpenAI-compatible inference (Ollama / llama.cpp / LM Studio); no credentials, `cost.usd = 0`. |
| [`@ever-zero/provider-claude-code`](https://github.com/ever-co/zero/tree/develop/packages/plugins/provider-claude-code) | Shells a locally-installed Claude Code CLI (`claude`) in non-interactive print mode — pure local exec, no network, no secret. |
| [`@ever-zero/provider-codex`](https://github.com/ever-co/zero/tree/develop/packages/plugins/provider-codex) | Shells a locally-installed Codex CLI (`codex exec`) — pure local exec, no network, no secret. |

### Deploy targets (`DeployTarget`)

`deploy-node` is the OSS default; the cloud targets are opt-in and bake through the shared `deploy-container` helper.

| Package | Purpose |
|---------|---------|
| [`@ever-zero/deploy-container`](https://github.com/ever-co/zero/tree/develop/packages/plugins/deploy-container) | Shared OCI/Docker bake helper for the cloud targets (Nitro node-server bundle + a deterministic Dockerfile context) — a library, not a target. |
| [`@ever-zero/deploy-aws`](https://github.com/ever-co/zero/tree/develop/packages/plugins/deploy-aws) | AWS: S3/CloudFront (Tier-0) + DynamoDB/ElastiCache (Tier-1) + a Lambda-container/ECS pipeline. |
| [`@ever-zero/deploy-azure`](https://github.com/ever-co/zero/tree/develop/packages/plugins/deploy-azure) | Azure: Blob/Front Door (Tier-0) + Azure Cache (Tier-1) + a Functions-container/Container Apps pipeline. |
| [`@ever-zero/deploy-digitalocean`](https://github.com/ever-co/zero/tree/develop/packages/plugins/deploy-digitalocean) | DigitalOcean: Spaces/CDN (Tier-0) + Managed Redis (Tier-1) + an App Platform/Droplet pipeline. |
| [`@ever-zero/deploy-kubernetes`](https://github.com/ever-co/zero/tree/develop/packages/plugins/deploy-kubernetes) | BYO-Kubernetes: a Deployment behind an Ingress/CDN + PVC-backed Redis, into the customer's own cluster via the `KUBECONFIG` secret (by name). |

### Runtimes, runners & sandboxes

`runtime-native` and the in-process `process` runner + `node:vm` sandbox are the creds-free defaults; the rest are opt-in.

| Package | Purpose |
|---------|---------|
| [`@ever-zero/runtime-native`](https://github.com/ever-co/zero/tree/develop/packages/plugins/runtime-native) | The native, vendor-free `RuntimeProvider` for explicit `runtime: native` selection — wraps the default AgentProvider on a byte-identical hot path. |
| [`@ever-zero/plugin-runtime-eve`](https://github.com/ever-co/zero/tree/develop/packages/plugins/plugin-runtime-eve) | Opt-in runtime (spec 043) integrating Vercel's Eve (Apache-2.0) through its public `eve`/`eve/client` surface only, behind `AgentRuntimeRef`. Never a default. |
| [`@ever-zero/plugin-runner-rivet`](https://github.com/ever-co/zero/tree/develop/packages/plugins/plugin-runner-rivet) | Durable-execution provider (spec 055) binding `DurableExecutionProviderRef` to Rivet's actor model; the only secret is `RIVET_TOKEN` (by name). Opt-in. |
| [`@ever-zero/plugin-runner-temporal`](https://github.com/ever-co/zero/tree/develop/packages/plugins/plugin-runner-temporal) | Durable-execution provider (spec 055) binding `DurableExecutionProviderRef` to Temporal's workflow model; the only secret is `TEMPORAL_API_KEY` (by name). Opt-in. |
| [`@ever-zero/plugin-sandbox-agentos`](https://github.com/ever-co/zero/tree/develop/packages/plugins/plugin-sandbox-agentos) | AgentOS in-process VM sandbox (spec 054) behind the `ServerSandbox` seam (`sandbox: agentos`); deny-by-default egress, self-hosted mode creds-free. `node:vm` stays the locked default. |
| `@ever-zero/plugin-sandbox-vercel`, `@ever-zero/plugin-sandbox-e2b`, `@ever-zero/plugin-sandbox-daytona` | [Optional hosted sandboxes](./specs/057-optional-integrations/guide.md) for a host-approved task. |
| `@ever-zero/plugin-runner-workflow` | Workflow provider with run grants, status, cancellation and streams. |
| `@ever-zero/queue`, `@ever-zero/plugin-queue-vercel` | [Scoped jobs and durable receipts](./specs/061-portable-queues/spec.md) for SQLite or managed workers. |
| `@ever-zero/plugin-agent-delegation` | [Dispatch](./specs/060-agent-delegation/spec.md) to a permitted child with a shared budget. |
| `@ever-zero/plugin-recall` | [Read-only retrieval](./specs/064-scoped-recall/spec.md) for a local index, Supermemory or Mem0. |
| `@ever-zero/catalog` | Offline integration inventory for `0 integrations list` and `0 integrations plan`. |

### Rust crates

The [web host](./specs/058-portable-web/documents.md) and [agent runtime](./specs/062-rust-agent/usage.md) use separate Cargo manifests in `rust/web/` and `rust/agent/`. The [reading desk](./specs/062-rust-agent/site.md) links both crates.

### Client-execution tier (spec 026)

| Package | Purpose |
|---------|---------|
| [`@ever-zero/plugin-client-detect`](https://github.com/ever-co/zero/tree/develop/packages/plugins/plugin-client-detect) | Creds-free browser capability probe (Web Worker / WebGPU / WebLLM / Prompt API / Trusted-Types / WASM) behind `ever.client-detect`. |
| [`@ever-zero/plugin-client-sandbox-quickjs`](https://github.com/ever-co/zero/tree/develop/packages/plugins/plugin-client-sandbox-quickjs) | QuickJS-in-WASM client execution host behind the `ClientSandbox` seam — isolated VM, zero injected host capabilities. Never an iframe. |
| [`@ever-zero/plugin-client-sandbox-ses`](https://github.com/ever-co/zero/tree/develop/packages/plugins/plugin-client-sandbox-ses) | Lighter SES (lockdown + Compartment) client execution host behind the `ClientSandbox` seam — hardened OCap sandbox, no ambient authority. Never an iframe. |

### Secrets backends (`SecretsProviderRef`, spec 051)

| Package | Purpose |
|---------|---------|
| [`@ever-zero/provider-secrets-ever`](https://github.com/ever-co/zero/tree/develop/packages/plugins/provider-secrets-ever) | The default-eligible OSS backend: a full-CRUD sealed local store (`.ever/secrets.local.sealed`, aes-256-gcm, gitignored). Creds-free — generates a sealing key on first use. |
| [`@ever-zero/provider-secrets-ever-one`](https://github.com/ever-co/zero/tree/develop/packages/plugins/provider-secrets-ever-one) | Ever One backend (`secrets.provider: ever-one`): the hosted project's secrets — names via `/v1/secrets`, values by name only where Ever One exports them. Bundled with `0`. |
| [`@ever-zero/provider-secrets-doppler`](https://github.com/ever-co/zero/tree/develop/packages/plugins/provider-secrets-doppler) | Doppler backend (full CRUD over `/v3`); `DOPPLER_TOKEN` by name. Opt-in. |
| [`@ever-zero/provider-secrets-github`](https://github.com/ever-co/zero/tree/develop/packages/plugins/provider-secrets-github) | GitHub Actions Secrets backend — the write-only example (set/list/delete; `get` is unsupported, values seal one-way); `GITHUB_TOKEN` by name. Opt-in. |

### Renderers (fill kit-html's `RendererPlugin` contract)

| Package | Purpose |
|---------|---------|
| [`@ever-zero/render-react`](https://github.com/ever-co/zero/tree/develop/packages/plugins/render-react) | Opt-in React renderer for `output: app` sub-mode `rsc` (specs 004 + 018): lowers the one IR to deterministic, indexable HTML via `renderToStaticMarkup`. React SSR ships; full RSC deferred to v2. |
| [`@ever-zero/render-mobile`](https://github.com/ever-co/zero/tree/develop/packages/plugins/render-mobile) | Opt-in mobile renderer for `output: mobile` (spec 018): the same inert web build plus a Capacitor scaffold + `NativeShellArtifact` descriptor (stops at the scaffold; no native compile). |

### Export adapters (spec 046 · one-way, opt-in, never a default)

| Package | Purpose |
|---------|---------|
| [`@ever-zero/export-core`](https://github.com/ever-co/zero/tree/develop/packages/plugins/export-core) | The shared toolkit: the honest `FidelityMap` + reporter, the required-artifacts manifest, the secrets-by-name embed guard, the base `MaterializationProvider` skeleton, and the accumulating `ExportAdapterRef` registry. |
| [`@ever-zero/export-adapters`](https://github.com/ever-co/zero/tree/develop/packages/plugins/export-adapters) | Docs-only family overview (ships no code) — what an export adapter is and the eight in-scope targets. |
| [`@ever-zero/export-claude-code`](https://github.com/ever-co/zero/tree/develop/packages/plugins/export-claude-code) | Materialize the agent as a Claude Code project (instructions + Agent-Skills + MCP). |
| [`@ever-zero/export-codex`](https://github.com/ever-co/zero/tree/develop/packages/plugins/export-codex) | Materialize the agent as a Codex artifact. |
| [`@ever-zero/export-copilot`](https://github.com/ever-co/zero/tree/develop/packages/plugins/export-copilot) | Materialize the agent as GitHub Copilot repo instruction files. |
| [`@ever-zero/export-cursor`](https://github.com/ever-co/zero/tree/develop/packages/plugins/export-cursor) | Materialize the agent as Cursor editor rules/instructions. |
| [`@ever-zero/export-gemini`](https://github.com/ever-co/zero/tree/develop/packages/plugins/export-gemini) | Materialize the agent as a Gemini-family agent/config artifact. |
| [`@ever-zero/export-github`](https://github.com/ever-co/zero/tree/develop/packages/plugins/export-github) | Materialize the agent as a GitHub Models prompt/config artifact (key-bearing only for the opt-in publish leg). |
| [`@ever-zero/export-crewai`](https://github.com/ever-co/zero/tree/develop/packages/plugins/export-crewai) | Materialize the agent as a CrewAI crew/agent definition (code shape; `ai` path for tool bodies). |
| [`@ever-zero/export-openai`](https://github.com/ever-co/zero/tree/develop/packages/plugins/export-openai) | Materialize the agent as an OpenAI Agents-SDK program (code shape; `ai` path for tool bodies). |

### Grounding, governance, adoption & interop

| Package | Purpose |
|---------|---------|
| [`@ever-zero/plugin-grounding-data-repo`](https://github.com/ever-co/zero/tree/develop/packages/plugins/plugin-grounding-data-repo) | The built-in **default** `GroundingProvider`: a creds-free retriever over the local data repo, returning `Untrusted` `SourceRef[]` (empty on no match — never fabricates). |
| [`@ever-zero/compliance-sec`](https://github.com/ever-co/zero/tree/develop/packages/plugins/compliance-sec) | Opt-in SEC compliance framework (spec 047) mapping Reg BI / Reg S-P / Rule 17a-4 onto the always-on 039 governance engine; tighten-only, mints no primitive. |
| [`@ever-zero/plugin-logs`](https://github.com/ever-co/zero/tree/develop/packages/plugins/plugin-logs) | The queryable, provenance-rich log surface (spec 050): a dependency-free local `ever.output/logs.jsonl` store (default-on), the `LogsProvider` (query/tail), and the `/logs` dashboard page. |
| [`@ever-zero/shadow`](https://github.com/ever-co/zero/tree/develop/packages/plugins/shadow) | Shadow-mode (feature 014, token `shadow`): the reverse-proxy front + observe/learn/parity/cut-over loop that adopts a live origin from its traffic. PII/secret strip before any persist. |
| [`@ever-zero/traffic-prerender`](https://github.com/ever-co/zero/tree/develop/packages/plugins/traffic-prerender) | Traffic-aware pre-rendering (spec 012): the head-bounding policy (coverage → cap → budget → seed), the dated `.ever/traffic/` store, and the cross-cycle promotion diff over the runtime engine. |
| [`@ever-zero/plugin-opengap`](https://github.com/ever-co/zero/tree/develop/packages/plugins/plugin-opengap) | Opt-in compatibility plugin: recognize + run agents authored to the external OpenGap standard as-is behind the native seams (036/037/039); never vendors or forks GitAgent. |

## Apps (`apps/`)

| Package | Purpose |
|---------|---------|
| [`ever-zero-cli`](https://github.com/ever-co/zero/tree/develop/apps/cli) (`apps/cli`) | The `0` binary (bins `0`, `zero`, `ever-zero`): conventional verbs (oclif), the teaching commands, and the Ink agentic console. Installed via `ever-zero-cli`; `0 add` resolves through `@ever-zero/catalog`; tool calls execute through the `ToolHost` gate; an **offline provider** lets `0` run with **no model key**. |
| [`create-ever-zero`](https://github.com/ever-co/zero/tree/develop/apps/create-ever-zero) (`apps/create-ever-zero`) | The scaffolder — creates a new data repo (`ever.yml` + `.ever/`, no app code). |
| [`e2e`](https://github.com/ever-co/zero/tree/develop/apps/e2e) (`apps/e2e`) | The CLI-trajectory eval harness + the OpenTelemetry observability hook. |

## Examples (`examples/`)

Each example has its own README with run instructions and an honest "what's real vs mocked" note. See the [Examples](./examples.md) page for the full rundown.

| Example | What it shows |
|---------|---------------|
| [`hello-ever`](https://github.com/ever-co/zero/tree/develop/examples/hello-ever) (`@ever-zero-example/hello-ever`) | The end-to-end smoke: boots the **real** kernel, runtime, and `@ever-zero/kit-html` against the sample facts in `data/`, renders route `/`, and proves the faithfulness gate. |
| [`jobs-site`](https://github.com/ever-co/zero/tree/develop/examples/jobs-site) | The headline **code-free data repo**: jobs content + `ever.yml` + reviewable `.ever/` guidance — zero application code. |
| [`jobs-site-personalized`](https://github.com/ever-co/zero/tree/develop/examples/jobs-site-personalized) | The same jobs data with coarse visitor-class personalization — also a pure data repo. |
| [`jobs-site.test`](https://github.com/ever-co/zero/tree/develop/examples/jobs-site.test) (`@ever-zero/example-jobs-site`) | The acceptance harness pinning the jobs-site behaviors over deterministic seam fakes. |
