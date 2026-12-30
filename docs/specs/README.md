# Ever Zero Specs — Roadmap Index

This directory holds the [Spec Kit](https://github.com/github/spec-kit) feature specs for **Ever Zero**, the AI-native web framework. Each subfolder is a single feature, named `<NNN>-<slug>`, and contains the full Spec Kit set: `spec.md`, `plan.md`, `research.md`, `data-model.md`, `quickstart.md`, `contracts/`, and `tasks.md`. The numbers 020–024 are reserved. Later entries use the linked acceptance tasks and implementation guides.

Every feature `spec.md` opens with a metadata line carrying its **Feature Key**, **Product** (`framework` for the open-core engine, `ui` for the optional dashboard), **Status**, and the design-doc references it implements. Many specs are **Draft**; several have advanced as their code landed. The early pair carry an "Implementation Status & Alignment" section — **[006-cli-console](006-cli-console/spec.md)** (*Implemented (core)*) and **[011-scaffolder-init](011-scaffolder-init/spec.md)** (*Implemented (MVP; specs aligned to shipped code)*) — and the whole **[048–055](#dashboard-operational-surfaces--plugin-control-v4)** is now *Implemented* (aligned to shipped code). The per-spec **Status** column in the tables below is the source of truth.

This README is a navigational map: a grouped table of every spec plus a dependency-sensible **build order** so you know what to land first.

The tables mark the group a spec belongs to: **(v2)** covers 025–034 (client execution tier, agentic primitives, self-building routes, self-healing, remote watching, cohorts, ops verbs), **(v3)** covers 035–047 (the agent-framework layer and its opt-in integrations, also described under `docs/integrations/`), **(v4)** covers 048–053 (dashboard surfaces and plugin control) and **(v5)** covers 054–055 (server sandbox and durable runner backends).

## Feature index

Grouped by architectural layer. Build order is given in the next section.

### Foundation — kernel & contracts

| Feature key | Title | Product | One-line summary | Status |
|---|---|---|---|---|
| [001-plugin-kernel](001-plugin-kernel/spec.md) | Plugin kernel & typed capability registry | framework | The small fixed core that loads every extension and hands out capabilities (providers, contributions, lifecycle hooks) through one typed registry, keeping third-party code namespaced and least-privileged. | Implemented |
| [002-core-contracts](002-core-contracts/spec.md) | Core contracts: Agent, Grounding, Decode | framework | Defines the two seam interfaces (Agent + Grounding) plus the model boundary in `packages/core`, so any model/retrieval/decode backend is swappable without touching the core. | Implemented |

### Runtime & rendering

| Feature key | Title | Product | One-line summary | Status |
|---|---|---|---|---|
| [003-runtime-lifecycle](003-runtime-lifecycle/spec.md) | Runtime: request lifecycle, render tiers, cache | framework | The fixed pipeline that serves every request — ingress, ground, cache probe, then (only on a miss) generate at the cheapest of four render tiers — with a promotion loop and two-layer cache. | Implemented |
| [004-render-ir](004-render-ir/spec.md) | Presentation: json-render IR, catalog & renderers | framework | The two-layer presentation system: a framework-agnostic UI IR + typed catalog (Layer 1) and pluggable renderer runtimes that lower it to Solid/React/Lit (Layer 2). *Updated for v2: one plan → four projections (adds the MCP-Apps `ui://` surface) + the execution-placement axis.* | Implemented |
| [026-client-execution-tier](026-client-execution-tier/spec.md) | Governed client-side execution tier (v2) | framework | Adds a placement decision *after* the policy gate clears: run cleared output server/edge (default), in a Vercel Sandbox microVM, or in a governed, opt-in client tier (capability-stripped Web Worker → QuickJS-WASM/SES) — never iframes; default profiles deny client execution. | Implemented |
| [029-self-healing-codegen](029-self-healing-codegen/spec.md) | Self-healing compile loop for Tier-3 codegen (v2) | framework | Turns the single-pass Tier-3 pipeline (emit TS/TSX → Oxc → validate → sandbox) into a bounded retry loop: re-prompt with the exact compile/validate error, escalate, and fall back to the Tier-2 template on exhaustion (N≈3) — "healed at most once". | Implemented |
| [030-progressive-instant-home](030-progressive-instant-home/spec.md) | Instant home + background build of the tail (v2) | framework | The killer-demo policy: bind time-to-live-site to one route (the home page) live on a preview URL in seconds, then build the remaining declared routes and Tier-3 components as a background tail, each route resolving skeleton → final in place. | Implemented |
| [012-traffic-prerender](012-traffic-prerender/spec.md) | Traffic-aware pre-rendering (TPR) | framework | Records per-route demand, commits a versioned summary back into `.ever/traffic/`, and prebakes only the hot head of the curve so the prebake set is auditable Git history. | Implemented |
| [016-policy-gate](016-policy-gate/spec.md) | Policy gate for generated code; no-iframe interactivity | framework | A mandatory gate that vets any generated *code* (Tier-3 path) for banned patterns, allowlists, and budgets before compile, and delivers interactivity via hardened islands/Workers — never iframes. *Updated for v2: the gate also decides execution placement and hosts the self-heal failure hook.* | Implemented |
| [018-output-modes](018-output-modes/spec.md) | Output modes: site / app / mobile | framework | Adds an `output` axis (`site`/`app`/`mobile`) over the one UI plan, so renderer plugins lower the same plan to static HTML, hydrated islands, or a native shell. | Implemented |

### Providers & source layer

| Feature key | Title | Product | One-line summary | Status |
|---|---|---|---|---|
| [007-provider-ai-sdk](007-provider-ai-sdk/spec.md) | Default AgentProvider on AI SDK 6 | framework | The first-party reference Agent adapter: a plan→act→observe tool loop ending in a validated UI plan, routed hosted-first through a multi-provider gateway with failover. | Implemented |
| [027-agentic-primitives](027-agentic-primitives/spec.md) | Agentic primitives — Skills, Memory, Tools + catalogs (v2) | framework | Gives the render-time Agent three optional, gated capabilities while generating — Skills (`SKILL.md` under `.ever/skills/`), Memory (`.ever/memory/`), and bounded Tool-calling — extending the render contract to `resolve → ground → (skills + memory + tools) → render → project`, plus two curated ranked catalogs. | Implemented |
| [008-git-providers](008-git-providers/spec.md) | Git providers & data sources | framework | The GitProvider capability (read/write the data repo across GitHub/GitLab/plain Git) plus the DataSource capability (read/import live external data), forming the source layer. | Implemented |
| [009-interface-protocols](009-interface-protocols/spec.md) | Interface protocols: REST, MCP, GraphQL, llms.txt | framework | Projects one typed data definition onto multiple machine surfaces (REST+OpenAPI, MCP, llms.txt now; GraphQL later), each a swappable protocol plugin generated from the same schema. *Updated for v2: now four agent surfaces — adds the MCP-Apps `ui://` projection (025).* | Implemented |
| [025-mcp-apps-projection](025-mcp-apps-projection/spec.md) | MCP Apps / MCP-UI agent projection (v2) | framework | A fourth projection of the UI plan: `@ever-zero/proto-mcp-apps` lowers the same typed plan to a sandboxed MCP Apps `ui://` resource (`text/html;profile=mcp-app`, SEP-1865) for agent hosts (Claude, ChatGPT, Goose), with CSP/permissions derived from the grounded data. | Implemented |
| [010-deploy-targets](010-deploy-targets/spec.md) | Deploy targets (Nitro presets) | framework | The DeployTarget capability: a per-environment provider that packages a build and maps render tiers/cache onto a host (Node, Vercel, Cloudflare; Bun/Deno as presets). | Implemented |

### CLI & console

| Feature key | Title | Product | One-line summary | Status |
|---|---|---|---|---|
| [005-cli-verbs](005-cli-verbs/spec.md) | The 0 CLI command surface (oclif + teaching) | framework | The full `0` verb surface — project/deploy verbs plus novel teaching, automation, and adoption verbs — where the human coaches and the model edits the data repo, journaled for replay. *Updated for v2: the conventional ops set is split out to 034.* | Implemented |
| [006-cli-console](006-cli-console/spec.md) | The agentic 0 console (Ink + wterm) | framework | The bare-`0` agentic chat console (teach → edit → re-render) with slash commands, a permission model, durable sessions, and a browser-streaming web-terminal relay. | Implemented (core) |
| [034-cli-ops-verbs](034-cli-ops-verbs/spec.md) | CLI ops verbs + console primitives (v2) | framework | The v2 parity layer on both `0` faces: the full ops verb set (`env`/`link`/`pull`/`promote`/`rollback`/`logs`/`inspect`/`domains`/`alias`) plus console primitives (Plan mode, sub-agents, hooks, config & profiles, slash commands). | Implemented |

### Onboarding & adoption

| Feature key | Title | Product | One-line summary | Status |
|---|---|---|---|---|
| [011-scaffolder-init](011-scaffolder-init/spec.md) | Scaffolder & in-place init / autodiscovery | framework | First-run onboarding: `create-ever-zero` scaffolds a fresh data repo, while bare `0` inspects the directory and branches into scaffold / autodiscovery / in-place init. | Implemented (MVP) |
| [015-migration](015-migration/spec.md) | Migration & CMS import | framework | The source-based on-ramp: reads an existing Next.js/Astro app, keeps shapes and intent (not markup) as schemas/skills/tools, imports headless-CMS content as files, and doubles as the benchmark. | Implemented |
| [014-shadow-mode](014-shadow-mode/spec.md) | Shadow-mode adoption | framework | A third on-ramp for unreadable sites: front a live origin as a reverse proxy, privately learn an Ever Zero copy from traffic, diff parity per route, then cut routes over with origin fallback. | Implemented |

### Self-improvement, evals & observability

| Feature key | Title | Product | One-line summary | Status |
|---|---|---|---|---|
| [013-self-improvement](013-self-improvement/spec.md) | Self-improvement loop, teaching journal & replay | framework | Appends every teaching intent to a replayable journal in `.ever/journal/`, enables `0 replay` to reconstruct learned behaviour on a new model, and lands loop improvements as reviewed Git commits. *Updated for v2: the loop now reads the unmet-demand ledger and may grow the site's structure (028), not just tune delivery.* | Implemented |
| [028-self-building-routes](028-self-building-routes/spec.md) | Self-building site — demand-driven route synthesis (v2) | framework | Makes the route set itself a generated, demand-driven artifact: harvests unmet demand (404s, no-result searches, missing agent requests, low-faithfulness renders) into a diffable `.ever/demand/` ledger, then proposes/eval-gates/commits new routes where grounding data can answer faithfully — and logs the rest as content gaps. | Implemented |
| [017-eval-harnesses](017-eval-harnesses/spec.md) | Two eval harnesses + observability | framework | Two separate eval surfaces — render-faithfulness (gating the self-improvement loop) and CLI-trajectory (CI-gated) — plus OpenTelemetry so every generation and agent run is replayable. | Implemented |

### Delivery, personalization & examples (v2)

| Feature key | Title | Product | One-line summary | Status |
|---|---|---|---|---|
| [031-remote-watch-deploy](031-remote-watch-deploy/spec.md) | Local preview + remote watches the data repo (v2) | framework | Separates the two roles cleanly: `0` renders local previews on the developer's machine, while the deployed target keeps itself in sync by watching the data repo — every commit is the publish gesture and the remote re-renders (tier-aware, revalidating by data-version) without anyone re-running the CLI. | Implemented |
| [032-personalization-cohorts](032-personalization-cohorts/spec.md) | Login personalization via cohorts (v2) | framework | A login (LinkedIn / Facebook OAuth) sets a coarse visitor *class* — not a per-person variant — derived from the thin free-scope claims (`locale` + referrer + optional one-tap role), so the same route renders a cohort skin/ordering cached per `(route, class)` with no raw PII in the shared cache. | Implemented |
| [033-jobs-site-example](033-jobs-site-example/spec.md) | Killer example — the self-updating jobs site (v2) | framework | The headline worked example: point `0` at a folder of jobs (front-matter Markdown or raw PDFs) and get a live, self-updating jobs website with zero application code — a reference fixture under `examples/` that makes load-bearing the rule "a folder of documents with an inferable item schema becomes a routed collection, not just a RAG corpus". | Implemented |

### Dashboard (optional plugin)

| Feature key | Title | Product | One-line summary | Status |
|---|---|---|---|---|
| [019-ui-plugin](019-ui-plugin/spec.md) | @ever-zero/plugin-ui dashboard plugin (0 ui) | ui | The optional, runtime-installable dashboard whose state lives in an `ever-workspace` Git repo (no DB); it is itself an Ever Zero app, backed by a two-backend `EverAuthAdapter` (Better Auth / Clerk). | Implemented |

### Agent framework & runtimes (v3)

Native agent-framework capabilities (035–042) and the opt-in integration plugins (043–047)
that run/recognize external open-source agent projects, export to external frameworks, or add
domain compliance — each behind a swappable seam, opt-in, never a default. The integrations
are also documented under `docs/integrations/`.

| Feature key | Title | Product | One-line summary | Status |
|---|---|---|---|---|
| [035-runtime-provider](035-runtime-provider/spec.md) | Runtime provider seam (`AgentRuntimeRef`) | framework | The rich runtime seam — lifecycle, sessions, channels, schedules — with `AgentProvider` as its request-path facet; the native runtime is the default, additional runtimes are opt-in plugins. **(v3)** | Implemented |
| [036-agent-layout-recognition](036-agent-layout-recognition/spec.md) | Agent layout & convention recognition | framework | `ProjectLayoutRef` recognizes multiple agent layouts/conventions as-is (`.ever/` default; `ever.yml` `layout:` override; logged precedence) with no file moving. **(v3)** | Implemented |
| [037-generation-layer](037-generation-layer/spec.md) | Generation / materialization layer | framework | `MaterializationProviderRef` compiles declarative facts into a selected runtime's artifacts on demand (deterministic + AI), eval-gated, cached, optionally committed — code never required. **(v3)** | Implemented |
| [038-channels](038-channels/spec.md) | Inbound channels (`ChannelProviderRef`) | framework | Native inbound messaging behind a swappable seam; pluggable channel kinds; auth + least privilege; payloads `Untrusted` until the gate clears. **(v3)** | Implemented |
| [039-risk-tiers](039-risk-tiers/spec.md) | Risk tiers & governance engine | framework | An `ever.yml` `compliance.risk_tier` mapped to permission-mode / policy-gate strictness; compliance frameworks are a registry of opt-in packages. **(v3)** | Implemented |
| [040-client-sdk](040-client-sdk/spec.md) | Ever Zero client SDK | framework | A typed client SDK for embedding/consuming an Ever Zero deployment across the bi-modal surfaces. **(v3)** | Implemented |
| [041-agent-instructions](041-agent-instructions/spec.md) | Agent instruction files & unified `AGENTS.md` | framework | Recognizes instruction-layer files (a unified sectioned `AGENTS.md` + identity/rules/duties/prompt files) as facts, folded into prompt assembly. **(v3)** | Implemented |
| [042-cli-agent-verbs](042-cli-agent-verbs/spec.md) | CLI agent verbs | framework | Additive `0` verbs: `0 export`, `0 skills list`, `0 adapters` / `0 providers list`, `0 new`. **(v3)** | Implemented |
| [043-plugin-runtime-eve](043-plugin-runtime-eve/spec.md) | Runtime integration: Eve | framework | Opt-in plugin running the external OSS Eve framework as an Ever Zero runtime, materialized from facts via Eve's public surface — never a default. **(v3 · integration)** | Implemented |
| [044-plugin-runtime-flue](044-plugin-runtime-flue/spec.md) | Runtime integration: Flue | framework | Opt-in plugin transpiling facts into an external OSS Flue harness module and running it in-process — never a default. **(v3 · integration)** | Implemented |
| [045-opengap-recognition](045-opengap-recognition/spec.md) | OpenGap standard recognition | framework | Opt-in plugin recognizing agents authored to the external OpenGap open standard, run as-is via the layout + generation seams. **(v3 · integration)** | Implemented |
| [046-export-adapters](046-export-adapters/spec.md) | Export adapters for external frameworks | framework | Opt-in adapters materializing an Ever Zero agent into external frameworks' artifacts (one-way interop, honest fidelity). **(v3 · integration)** | Implemented |
| [047-compliance-sec](047-compliance-sec/spec.md) | Compliance framework: SEC | framework | An opt-in compliance-framework package on the risk-tier engine (SEC controls mapped to tiers / the gate). **(v3 · integration)** | Implemented |

### Dashboard operational surfaces & plugin control (v4)

The dashboard's operational surfaces and the per-project plugin-control layer. **048** is the
extensibility spine (page registry + `UiSurfacePoint` + JSON API + content-kind IR); **049–053** each
add a swappable provider seam, its default impl, and a dashboard page, reusing 048's shared kinds. Each
has a counterpart in the hosted platform that consumes — never forks — it.

| Feature key | Title | Product | One-line summary | Status |
|---|---|---|---|---|
| [048-ui-surface-contributions](048-ui-surface-contributions/spec.md) | @ever-zero/plugin-ui surface contributions (page registry · JSON API) | ui | The dashboard extensibility spine: a `DashboardPage` registry replacing the hardcoded route switch, a kernel `UiSurfacePoint` so any plugin contributes pages, five additive content kinds (`nav`/`table`/`key-value`/`log-stream`/`metric`), a versioned `/_ever/api/v1/` JSON API + `parseRenderedView` + a `./api` export, and an injectable `AuthorizationPort`. **(v4)** | Implemented |
| [049-deployments](049-deployments/spec.md) | Deployments surface (`DeploymentsProviderRef`) | framework | A canonical `Deployment` entity (a real `queued→building→ready→error` lifecycle over the existing provisioning/alias state), a `DeployStore`, `DeployTargetOps.list/get`, a `0 deployments` verb, and a dashboard Deployments page — making today's fire-and-forget deploy a queryable history. **(v4)** | Implemented |
| [050-logs](050-logs/spec.md) | Logs surface (`LogsProviderRef`) | framework | A queryable/tailable `LogEntry` (the provenance-rich `RenderTrace` + level/source/deploymentId) behind a `LogsProvider`, a persistent exporter on the OTel `SpanExporter` seam, live tail over the relay, and a dashboard Logs page. **(v4)** | Implemented |
| [051-secrets-providers](051-secrets-providers/spec.md) | Pluggable secrets — "Ever Zero Secrets" (`SecretsProviderRef`) | framework | Makes the secrets backend a swappable plugin (ever default / GitHub Secrets / Doppler), widens `SecretsProvider` (list/set/delete/scope, write-only-tolerant `get`), implements the `secret:`/`env:` handle form, and adds a `0 secret` verb + a dashboard "Ever Zero Secrets" page. **(v4)** | Implemented |
| [052-domains](052-domains/spec.md) | Domains — add existing (`DomainsProviderRef`) | framework | Add an existing domain → DNS-TXT/CNAME verify → attach to project(s) behind a `DomainsProvider` + a `DnsResolver` seam, backing the existing-but-unprovisioned `0 domains`/`0 alias` verbs. No registration/purchase; edge-routing deferred. **(v4)** | Implemented |
| [053-plugin-management](053-plugin-management/spec.md) | Plugin / integration management (`describeProjectPlugins`) | framework | A host-agnostic plugin-admin layer: `InstalledPlugin` enumeration (manifest + enabled + selection layers + config + grant), manifest enrichment (`category`/`kind`/`selectionKey`/secret descriptors), a generic `plugins.<name>.options` block, and a dashboard Plugins page — so any framework plugin is discoverable, activatable, and configurable per project. **(v4)** | Implemented |

### Execution backends — server sandbox & durable runner (v5)

Two swappable execution backends so a project/deployment can choose its compute. **054** formalizes the existing server-sandbox seam as a selectable provider and adds AgentOS; **055** adds a new durable-execution seam for long-lived background jobs and adds Rivet. Both have a hosted counterpart in the hosted platform.

| Feature key | Title | Product | One-line summary | Status |
|---|---|---|---|---|
| [054-server-sandbox-providers](054-server-sandbox-providers/spec.md) | Server-sandbox providers (`SandboxProviderRef`) | framework | Formalizes the existing `@ever-zero/core` server-sandbox seam (`ServerSandbox`/`SandboxProvider`, locked `node:vm` OSS default) as an `ever.sandbox`-selectable provider, and adds **AgentOS** (rivet-dev/agentos, Apache-2.0 in-process VM kernel) as an OSS opt-in backend — exposed via the 048 surface + 053 plugin management, with a typed degrade-to-`node:vm`. **(v5)** | Implemented |
| [055-durable-execution-providers](055-durable-execution-providers/spec.md) | Durable-execution / runner providers (`DurableExecutionProviderRef`) | framework | A new swappable seam for the backend that hosts long-lived durable jobs (the hosted console + re-bake jobs), generalizing the platform runner — a creds-free local/process default + **Rivet** (rivet-dev/rivet, Apache-2.0 actor runtime), with the transport-agnostic `DurableChannel` fitting Temporal / Trigger.dev. **(v5)** | Implemented |
| [056-portable-agent-runtime](056-portable-agent-runtime/spec.md) | Portable agent runtime | framework | [Acceptance tasks](056-portable-agent-runtime/tasks.md) | In progress |
| [057-optional-integrations](057-optional-integrations/spec.md) | Optional integrations and execution providers | framework | [Acceptance tasks](057-optional-integrations/tasks.md) | In progress |
| [058-portable-web](058-portable-web/spec.md) | Web application and Rust conformance | framework | [Acceptance tasks](058-portable-web/tasks.md) | In progress |
| [059-agent-operations](059-agent-operations/spec.md) | Durable conversations and agent operations | framework | [Acceptance tasks](059-agent-operations/tasks.md) | In progress |
| [060-agent-delegation](060-agent-delegation/spec.md) | Scoped agent delegation | framework | [Acceptance tasks](060-agent-delegation/tasks.md) | Implemented |
| [061-portable-queues](061-portable-queues/spec.md) | Portable job queues | framework | [Acceptance tasks](061-portable-queues/tasks.md) | Implemented |
| [062-rust-agent](062-rust-agent/spec.md) | Rust agent runtime | framework | [Acceptance tasks](062-rust-agent/tasks.md) | Implemented |
| [063-turn-composition](063-turn-composition/spec.md) | Private tool discovery and turn composition | framework | [Acceptance tasks](063-turn-composition/tasks.md) | Implemented |
| [064-scoped-recall](064-scoped-recall/spec.md) | Scoped recall providers | framework | [Acceptance tasks](064-scoped-recall/tasks.md) | Implemented |
| [065-api-connections](065-api-connections/spec.md) | Scoped API reads | framework | [Acceptance tasks](065-api-connections/tasks.md) | Implemented |
| [066-conversation-channels](066-conversation-channels/spec.md) | Scoped channel delivery | framework | [Acceptance tasks](066-conversation-channels/tasks.md) | In progress |
| [067-conversation-clients](067-conversation-clients/spec.md) | Browser conversation clients | framework | [Acceptance tasks](067-conversation-clients/tasks.md) | In progress |
| [068-agent-protocols](068-agent-protocols/spec.md) | Agent and editor protocols | framework | [Acceptance tasks](068-agent-protocols/tasks.md) | In progress |
| [069-agent-workspace](069-agent-workspace/guide.md) | Private text workspaces | framework | [Service binding](069-agent-workspace/service.md) | In progress |
| [070-release-controls](070-release-controls/spec.md) | Server configuration and feature flags | framework | [Acceptance tasks](070-release-controls/tasks.md) | In progress |
| [071-operational-telemetry](071-operational-telemetry/spec.md) | Operational telemetry | framework | [Acceptance tasks](071-operational-telemetry/tasks.md) | In progress |
| [072-sandbox-sessions](072-sandbox-sessions/spec.md) | Persistent sandbox sessions | framework | [Acceptance tasks](072-sandbox-sessions/tasks.md) | In progress |
| [073-session-records](073-session-records/spec.md) | Conditional session records | framework | [Acceptance tasks](073-session-records/tasks.md) | In progress |
| [074-turn-steering](074-turn-steering/spec.md) | Correct a running private turn | framework | [Acceptance tasks](074-turn-steering/tasks.md) | In progress |
| [075-model-context](075-model-context/spec.md) | Per-model context windows | framework | [Acceptance tasks](075-model-context/tasks.md) | In progress |

## Suggested build order

The order below is dependency-sensible: each phase builds only on capabilities already landed. Within a phase, items are independent and can proceed in parallel.

1. **Kernel & plugin substrate** — [001-plugin-kernel](001-plugin-kernel/spec.md). The fixed core, typed registry, and `@ever-zero/plugin` authoring surface that every other feature plugs into. Nothing else can be a provider or contribution until this exists.

2. **Core contracts** — [002-core-contracts](002-core-contracts/spec.md). The Agent + Grounding seam interfaces in `packages/core`. Everything downstream talks to these typed tokens, never to vendors.

3. **Runtime** — [003-runtime-lifecycle](003-runtime-lifecycle/spec.md). The request pipeline, render tiers, promotion loop, and cache that consume the contracts and drive every request.

4. **Render layer** — [004-render-ir](004-render-ir/spec.md). The UI IR + catalog and the renderer providers the runtime lowers responses through. Required before any output can reach a client.

5. **Providers** — [007-provider-ai-sdk](007-provider-ai-sdk/spec.md) (default Agent), [008-git-providers](008-git-providers/spec.md) (source layer), [010-deploy-targets](010-deploy-targets/spec.md) (delivery), then [009-interface-protocols](009-interface-protocols/spec.md) (machine surfaces). These fill the swappable seams so a real site can generate, ground, deploy, and expose protocols. (007 and 008 are the critical pair — generation needs an Agent and grounding needs a Git data repo.)

6. **CLI & console** — [005-cli-verbs](005-cli-verbs/spec.md) (verb surface) then [006-cli-console](006-cli-console/spec.md) (agentic console + web-terminal relay), then **(v2)** [034-cli-ops-verbs](034-cli-ops-verbs/spec.md) (the Vercel/Claude-Code parity layer over both). The operator surface over the runtime and providers above; 034 only needs 005/006 to exist.

7. **Onboarding** — [011-scaffolder-init](011-scaffolder-init/spec.md). The first-run scaffolder / autodiscovery / in-place init that stands up a data repo using the CLI and providers.

8. **Rendering refinements & v2 execution model** — [012-traffic-prerender](012-traffic-prerender/spec.md) (TPR), [018-output-modes](018-output-modes/spec.md) (site/app/mobile), [016-policy-gate](016-policy-gate/spec.md) (Tier-3 code safety + the v2 placement decision and self-heal hook), then the v2 trio that builds on the gate — **(v2)** [026-client-execution-tier](026-client-execution-tier/spec.md) (placement: server/edge · Sandbox · governed client) and **(v2)** [029-self-healing-codegen](029-self-healing-codegen/spec.md) (the bounded heal loop), both extending 016; and **(v2)** [025-mcp-apps-projection](025-mcp-apps-projection/spec.md) (the fourth `ui://` projection, needing 004's IR + 009's protocol point). These extend the runtime/render layers once the core path works.

9. **Render-time agentic primitives (v2)** — **(v2)** [027-agentic-primitives](027-agentic-primitives/spec.md). Skills, Memory, and Tools the render Agent uses mid-generation; binds the 007 Agent, the 008 data repo, and the 016 gate, so it lands after all three.

10. **Self-improvement, evals & self-building (v2)** — [017-eval-harnesses](017-eval-harnesses/spec.md) (the gating harnesses + observability), then [013-self-improvement](013-self-improvement/spec.md) (journal, replay, reviewed-commit loop), then **(v2)** [028-self-building-routes](028-self-building-routes/spec.md) (demand-ledger-driven route synthesis). The loop depends on the render-faithfulness harness as its gate, so land evals first; 028 extends the same loop with structure-growth and reuses the 012 demand signal.

11. **Delivery & UX refinements (v2)** — **(v2)** [031-remote-watch-deploy](031-remote-watch-deploy/spec.md) (remote watches the data repo; needs 008 GitProvider webhooks + 010 deploy targets), **(v2)** [030-progressive-instant-home](030-progressive-instant-home/spec.md) (instant home + background tail; needs the render path, 029 heal loop, and 031 preview/deploy split), and **(v2)** [032-personalization-cohorts](032-personalization-cohorts/spec.md) (login-set cohort skins cached per `(route, class)`; needs an auth provider + the cache key). Polish over a working core path.

12. **Advanced adoption** — [015-migration](015-migration/spec.md) (source-based import + benchmark) then [014-shadow-mode](014-shadow-mode/spec.md) (reverse-proxy parity learning). Both lean on grounding, providers, and the eval/benchmark machinery from earlier phases.

13. **Worked example (v2)** — **(v2)** [033-jobs-site-example](033-jobs-site-example/spec.md). The self-updating jobs-site reference fixture composes already-landed machinery (import, grounding, cache/invalidation, the self-improvement loop, optionally 032 cohorts), so it lands once those parts work end-to-end.

14. **Dashboard** — [019-ui-plugin](019-ui-plugin/spec.md). The optional `@ever-zero/plugin-ui` plugin and its `EverAuthAdapter`; it is itself an Ever Zero app, so it depends on essentially the whole stack and lands last.

### Agent framework & runtimes (v3) — build order

These land after the core path (phases 1–6) exists; all are additive and opt-in.

15. **Native runtime & generation foundation** — [035-runtime-provider](035-runtime-provider/spec.md), [037-generation-layer](037-generation-layer/spec.md), [036-agent-layout-recognition](036-agent-layout-recognition/spec.md), [041-agent-instructions](041-agent-instructions/spec.md), [040-client-sdk](040-client-sdk/spec.md). The runtime seam, the generation/materialization layer, layout recognition, instruction-file recognition, and the SDK — the foundation every runtime and integration builds on.

16. **Integrations (opt-in)** — [045-opengap-recognition](045-opengap-recognition/spec.md) (open-standard recognition, easiest), then [043-plugin-runtime-eve](043-plugin-runtime-eve/spec.md), then [044-plugin-runtime-flue](044-plugin-runtime-flue/spec.md). Each runs/recognizes an external project behind the runtime seam, materialized via 037; opt-in, never a default.

17. **Governance, channels, CLI & export** — [039-risk-tiers](039-risk-tiers/spec.md) + [047-compliance-sec](047-compliance-sec/spec.md), [038-channels](038-channels/spec.md), [042-cli-agent-verbs](042-cli-agent-verbs/spec.md), [046-export-adapters](046-export-adapters/spec.md). Parallelizable once the foundation (phase 15) lands.

### Dashboard operational surfaces (v4) — build order

These land after the dashboard (phase 14) and the deploy/CLI-ops layers (phases 5–6) exist; all are additive.

18. **UI surface spine first** — [048-ui-surface-contributions](048-ui-surface-contributions/spec.md). The page registry, `UiSurfacePoint`, shared content kinds, and JSON API every other v4 page depends on. Nothing in 049–053 can register a page until this lands.

19. **Operational provider seams (parallel after 048)** — [049-deployments](049-deployments/spec.md), [050-logs](050-logs/spec.md), and [052-domains](052-domains/spec.md) in parallel; then [051-secrets-providers](051-secrets-providers/spec.md) and [053-plugin-management](053-plugin-management/spec.md) (053 reuses 051's `SecretDescriptor`). Each defines a swappable provider seam + default impl + a dashboard page over 048's kinds. 049/050 build on the deploy/ops contracts (010/034); 053 builds on the kernel discovery/selection surface (001/035).

### Execution backends (v5) — build order

20. **Execution backends** — [054-server-sandbox-providers](054-server-sandbox-providers/spec.md) extends the existing `@ever-zero/core` sandbox seam (add the `ever.sandbox` selection + AgentOS backend), and [055-durable-execution-providers](055-durable-execution-providers/spec.md) adds the new durable-runner seam (+ Rivet). Both are additive over existing seams; 054 builds on 048/053 for UI exposure; 055 generalizes the hosted `ConsoleRunner`. The hosted selection belongs to the hosted platform.

## Implementation map

Where each spec lands in the monorepo. This is a navigational aid only — the per-spec `tasks.md` and (for advanced specs) the spec's "Implementation Status & Alignment" section remain the authority on what is actually shipped versus planned. The workspace globs (`pnpm-workspace.yaml`) are `apps/*`, `examples/*`, `packages/*`, and `packages/plugins/*`. Fixed-core and contract packages live under `packages/`; every swappable provider/contribution is a plugin under `packages/plugins/`; runnable surfaces are under `apps/`; worked examples under `examples/`.

### Fixed core & contracts (`packages/`)

| Feature key | Implemented in | Notes |
|---|---|---|
| 001-plugin-kernel | `@ever-zero/kernel`, `@ever-zero/plugin` | The fixed core (`packages/kernel`: registry, discovery, grants, lifecycle, safety) plus the authoring SDK (`packages/plugin`: `define-plugin`, capabilities, points, manifest, placement). |
| 002-core-contracts | `@ever-zero/core` | Seam contracts in `packages/core` — `agent/`, `grounding/`, `decode/`, plus `tokens.ts`, `untrusted.ts`, `data-repo.ts`, and the `schema/` (Standard-Schema) layer. |
| 003-runtime-lifecycle | `@ever-zero/runtime` | The request pipeline in `packages/runtime` — `pipeline/`, `tiers/`, `tier-routing/`, `cache/`, `hooks.ts`, `handle.ts`, `budget/`, `concurrency/`. |
| 004-render-ir | `@ever-zero/catalog` (+ `@ever-zero/kit-html` renderer) | The UI IR + typed catalog (Layer 1) and a renderer runtime (Layer 2); additional renderer plugins are swappable behind `RendererRef`. |

### Providers & source layer (`packages/plugins/`)

| Feature key | Implemented in | Notes |
|---|---|---|
| 007-provider-ai-sdk | `@ever-zero/provider-ai-sdk` | The default first-party `AgentProvider`. |
| 008-git-providers | `@ever-zero/git-github`, `@ever-zero/git-gitlab`, `@ever-zero/git-generic` | The `GitProvider` capability across hosts; `git-generic` covers plain Git. |
| 009-interface-protocols | `@ever-zero/proto-rest`, `@ever-zero/proto-mcp`, `@ever-zero/proto-graphql`, `@ever-zero/llms-txt` | One typed data definition projected onto each machine surface; each protocol is a swappable `ProtocolPoint` plugin. |
| 025-mcp-apps-projection | `@ever-zero/proto-mcp-apps` | The fourth, interactive `ui://` agent projection (SEP-1865). |
| 010-deploy-targets | `@ever-zero/deploy-node`, `@ever-zero/deploy-vercel`, `@ever-zero/deploy-cloudflare` | The `DeployTarget` capability, one preset per host. |

### CLI, console & onboarding (`apps/`)

| Feature key | Implemented in | Notes |
|---|---|---|
| 005-cli-verbs · 006-cli-console · 034-cli-ops-verbs | `apps/cli` (binary `0`) | One binary, two faces: the verb surface, the agentic console, and the v2 ops/console-parity layer. |
| 011-scaffolder-init | `apps/create-ever-zero` (+ bare `0` in `apps/cli`) | `create-ever-zero` scaffolds a fresh data repo; bare `0` branches into scaffold / autodiscovery / in-place init. |

### Runtime-resident v2 capabilities (`@ever-zero/runtime`)

Several v2 specs ship as subsystems inside `packages/runtime/src/` rather than as standalone packages:

| Feature key | Implemented in | Notes |
|---|---|---|
| 012-traffic-prerender | `runtime/.../traffic/` | Per-route demand recording + versioned prebake summary. |
| 016-policy-gate · 026-client-execution-tier | `core/.../policy/`, `runtime/.../placement/` | The gate (in `@ever-zero/core`) and the post-gate placement decision (server/edge · Sandbox · governed client) in `@ever-zero/runtime`. |
| 027-agentic-primitives | `core/.../agentic/`, `runtime/.../agentic/` | Render-time Skills / Memory / Tools seams. |
| 028-self-building-routes | `runtime/.../demand/` (+ `@ever-zero/plugin-self-building`) | The unmet-demand ledger plus the demand-driven route-synthesis plugin. |
| 030-progressive-instant-home | `runtime/.../instant-home/`, `runtime/.../background-tail/` | Instant home then background tail of the remaining routes. |
| 031-remote-watch-deploy | `runtime/.../watch/` | Remote watches the data repo; every commit is the publish gesture. |
| 032-personalization-cohorts | `runtime/.../personalization/`, `runtime/.../audience/` | Cohort skins cached per `(route, class)`. |
| 017-eval-harnesses | `runtime/.../trace/` (+ harness fixtures) | OpenTelemetry tracing for replayable generations and agent runs. |

> Specs without a dedicated row above (013-self-improvement, 014-shadow-mode, 015-migration, 018-output-modes, 029-self-healing-codegen) are realized across the same core/runtime/plugin packages and their CLI verbs; consult each spec's `plan.md`/`tasks.md` for the exact file map.

### Dashboard & worked examples

| Feature key | Implemented in | Notes |
|---|---|---|
| 019-ui-plugin | `@ever-zero/plugin-ui` (`packages/plugins/ui`) | The optional dashboard plugin + `EverAuthAdapter`; itself an Ever Zero app. |
| 033-jobs-site-example | `examples/jobs-site` (+ `examples/jobs-site.test`) | The headline self-updating jobs-site fixture, exercised end-to-end. |
| 032-personalization-cohorts (demo) | `examples/jobs-site-personalized` | The cohort-personalized variant of the jobs-site example. |
| — (smoke fixture) | `examples/hello-ever` | Minimal end-to-end wiring of the real framework packages over local facts. |

### Dashboard operational surfaces & plugin control (v4)

| Feature key | Implemented in | Notes |
|---|---|---|
| 048-ui-surface-contributions | `@ever-zero/plugin-ui` (+ `@ever-zero/plugin` `UiSurfacePoint`) | The page registry replaces `serve.ts`'s route switch; the new content kinds widen `render/kit/catalog.ts`; the JSON API is an additive `dispatch` branch + a `./api` package export; `UiSurfacePoint` is a new accumulating point in `packages/plugin/src/points.ts`. |
| 049-deployments | `@ever-zero/core` (`Deployment`/`DeployStore`) + `apps/cli` (ops `list/get`, `0 deployments`) + `@ever-zero/plugin-ui` (page) | New `DeploymentsProviderRef`; extends `DeployTargetOps` (vendored `ops/contracts.ts`); a default `DeployStore` over the `ever.output` manifest seam. |
| 050-logs | `@ever-zero/core`/`@ever-zero/runtime` (`LogsProvider`/`LogEntry`, exporter) + `@ever-zero/plugin-logs` (`packages/plugins/logs` — the default provider/exporter) + `apps/cli` (`0 logs`) + `@ever-zero/plugin-ui` (page) | New `LogsProviderRef`; tightens `ObservabilityContribution.Event`; a queryable exporter behind the `apps/e2e` OTel `SpanExporter` seam; relay live-tail. |
| 051-secrets-providers | `@ever-zero/plugin`/`@ever-zero/kernel` (`SecretsProviderRef`, widened `SecretsProvider`) + plugins `provider-secrets-{ever,github,doppler}` + `apps/cli` (`0 secret`) + `@ever-zero/plugin-ui` (page) | New `ever.secrets` token resolved at boot; the `secret:`/`env:` handle form; three backend plugins under `packages/plugins/`. |
| 052-domains | `@ever-zero/core` (`DomainsProvider`/`Domain`/`DnsResolver`) + `apps/cli` (backs `0 domains`/`0 alias`) + `@ever-zero/plugin-ui` (page) | New `DomainsProviderRef`; additive `deploy.domains[]` on the registry entry; a default `DnsResolver` over `node:dns/promises`. |
| 053-plugin-management | `@ever-zero/kernel` (`SELECTION_LAYERS`) + new `@ever-zero/plugin-admin` (`packages/plugin-admin` — `describeProjectPlugins`, `PluginAdminProviderRef`) + `apps/cli` (`0 plugin`, write helpers, generic options bridge) + `@ever-zero/plugin-ui` (page) | A host-agnostic enumerator extracted so the CLI and the platform share one impl; additive manifest fields (`category`/`kind`/`selectionKey`/secret descriptors); a generic `plugins.<name>.options` bridge. |

### Execution backends (v5)

| Feature key | Implemented in | Notes |
|---|---|---|
| 054-server-sandbox-providers | `@ever-zero/core` (formalize `SandboxProviderRef` over the existing `policy/sandbox.ts` seam) + `@ever-zero/plugin-sandbox-agentos` + `@ever-zero/plugin-ui` (Sandbox surface) | Additive `ever.sandbox` token + `sandbox:` selection over the existing `ServerSandbox`/`SandboxProvider`; `node:vm` stays the locked OSS default; `agentos` added to the open `ServerSandboxBackend` union as an OSS opt-in (not commercial). |
| 055-durable-execution-providers | `@ever-zero/core`/`@ever-zero/plugin` (`DurableExecutionProviderRef`, `DurableChannel`) + `@ever-zero/kernel` (`DurableRegistry` on `ResolvedRuntime.durable`) + a creds-free local/`process` default + `@ever-zero/plugin-runner-rivet` + `@ever-zero/plugin-runner-temporal` + `apps/cli` | A new durable-job seam generalizing the hosted `ConsoleRunner` (transport-agnostic `DurableChannel`); Rivet + Temporal providers; seam fits Trigger.dev; orthogonal to the 035 agent runtime. **In-repo OSS consumer of the seam is DEFERRED** — the seam is booted and resolves a winner, but the first real caller of `start`/`attach`/`end` is the hosted platform's wrap (see `durable-registry.ts`). |
