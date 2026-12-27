---
title: "Runtime: Eve"
sidebar_position: 2
description: "Run a code-free Ever Zero data repo on Eve via the opt-in @ever-zero/plugin-runtime-eve integration — materialized from facts, supervised over Eve's public client, never a default."
---

# Runtime: Eve

> **Status: implemented.** `@ever-zero/plugin-runtime-eve` ships in the Zero repo
> (`packages/plugins/plugin-runtime-eve`; spec `043-plugin-runtime-eve` is **Implemented**). It remains
> an opt-in integration plugin — never a default. The full design is spec
> `docs/specs/043-plugin-runtime-eve/` (spec, plan, contracts, data-model, quickstart).

[Eve](https://github.com/vercel/eve) is Vercel's open-source (**Apache-2.0**), filesystem-first
framework for durable backend AI agents. You author an Eve agent as an `agent/` directory of
TypeScript and Markdown "slots," and the `eve` CLI **discovers → compiles to `.eve/` artifacts →
runs** the agent on a Nitro HTTP host, with the Workflow DevKit for durability and a pluggable
sandbox backend.

`@ever-zero/plugin-runtime-eve` is an **opt-in plugin that integrates Eve as a Zero runtime**. It is the
runtime for Eve, behind Zero's runtime seam — **one wins per environment, selected in `ever.yml`,
resolved once at boot by `@ever-zero/kernel`; swap it, never fork the core** (Constitution Principle 8).
It follows the same pattern as the `@ever-zero/deploy-vercel` integration: Eve is an **external OSS
project Zero integrates**, not something Zero copies, vendors, forks, or derives from. The plugin
uses **only Eve's public surface** — the `eve` / `eve/client` package, the stable **`/eve/v1`** HTTP
protocol, and the `eve` CLI.

This is an integration page, so it names the product. Everything below frames Eve strictly as an
integration target.

## Why this is an integration (not a fork)

Eve exposes **no public in-process Node API** to load, compile, and run an agent — its public
barrel exports only `defineAgent` / `defineRemoteAgent`; the compiler, discovery, harness, and
runtime are framework internals. A host can therefore only drive a **running** Eve service over
HTTP. So the integration is **service supervision**: Zero stands up (or attaches to) a running Eve
service and drives it through Eve's own typed client and protocol.

Two halves make a code-free Zero data repo runnable on Eve:

1. **Materialize** Eve's `agent/` project from the data repo's declarative facts, through Zero's
   generation/materialization layer (spec `docs/specs/037-…` — `MaterializationProviderRef`). The data repo never has to contain code (Principle 1).
2. **Supervise + drive** that Eve service through the typed `eve/client` (`Client` /
   `ClientSession`), surfacing Eve through the runtime seam's lifecycle facets (request path,
   durable sessions, channels, schedules).

Zero wraps Eve in its own grounding, web rendering, cache tiers, policy gate, and bi-modal
projection. Eve is the inner runtime; Zero is the superset host.

## Opt-in only — the native runtime stays the default

The Eve runtime is **opt-in and never a default**. With no runtime selection — or with the plugin
not installed — the **native Zero runtime** remains the default, and a code-free project boots and
renders with zero Eve wiring. This is the OSS-only-defaults rule: Eve is a Vercel-ecosystem
framework, so it can only ever be opt-in. Installing the plugin imposes no cost on the native path;
with no selection, the Eve dependency never loads (spec 043 NFR-001/NFR-004).

```bash
0 providers list   # lists resolved providers (alias: 0 adapters); with no agent provider selected -> the native runtime
```

## The seam it provides

The plugin **provides** the runtime seam **`AgentRuntimeRef` / `RuntimeProviderRef`** (minted by
spec `docs/specs/035-…`: a rich runtime seam with lifecycle,
sessions, channels, schedules). It does **not** mint that seam; it supplies one implementation of
it. In a v1 form it attaches at the already-shipped `AgentProviderRef` (`generate` / `stream` → a
validated `Output`); the v2 form is the additive `AgentRuntimeRef` (`boot` / `attach` / `dispose`
plus the session/channel/schedule facets). The v1 `AgentProvider` is a strict subset of the v2
`AgentRuntime` — nothing is removed.

Zero's `AgentProvider` contract is real today and already blesses this kind of implementation: its
source comment names "LangGraph, Mastra, LlamaIndex, and direct vendor SDKs each implement this
SAME contract, across hosted / local / in-browser backends"
(`packages/core/src/agent/agent-provider.ts`). An Eve-over-`eve/client` provider is exactly a
hosted backend reached over HTTP.

## Select it in `ever.yml`

The entire user-facing switch is one selection token plus an optional `runtime.eve` options block.
The token is matched in the three standard provider-resolution forms
(`@ever-zero/plugin-runtime-eve` / `ever-plugin-runtime-eve` / `eve`). Your data repo stays
**code-free facts** — Eve's `agent/*.ts` is generated as a build artifact, never committed unless
you opt in.

```yaml
# ever.yml — opt into the Eve runtime (the native runtime remains the default otherwise).
providers:
  agent: "@ever-zero/plugin-runtime-eve"   # or "ever-plugin-runtime-eve" / "eve"

runtime:
  eve:
    mode: subprocess        # DEFAULT: plugin runs `eve build` + `eve start` and supervises it
    sandbox: just-bash      # OSS default; docker / microsandbox opt-in; vercel opt-in only
    commit_generated: false # the agent/ tree stays in the gitignored build cache (Principle 1)
    # eveVersion: "0.11.7"  # pin the pre-1.0 Eve version; never float

# Secrets are referenced BY NAME only (Principle 9) — values live in your env / secret store.
secrets:
  model: AI_GATEWAY_API_KEY          # the model credential, by name
  route_auth: EVE_ROUTE_AUTH_TOKEN   # the /eve/v1 route-auth bearer, by name
```

Changing the one `providers.agent` line is the whole switch — remove it and you are back on the
native runtime. Selecting Eve never moves or rewrites a file in your data repo. The kernel receives
the selection through its declarative-selection waterfall (it never opens `ever.yml` itself); the
options block is deep-merged and validated against the spec's
`contracts/plugin-runtime-eve.schema.json`.

### Config reference

| `ever.yml` path | Type | Default | Notes |
|---|---|---|---|
| `providers.agent` | selection token | — (native runtime) | `@ever-zero/plugin-runtime-eve` / `ever-plugin-runtime-eve` / `eve`; omit → native default (Eve is never the default) |
| `runtime.eve.mode` | `subprocess` \| `attach` \| `remote` | `subprocess` | `attach` is selected implicitly when `EVE_BASE_URL` is present |
| `runtime.eve.sandbox` | `just-bash` \| `docker` \| `microsandbox` \| `vercel` | `just-bash` | OSS default; the commercial `vercel` backend is opt-in only |
| `runtime.eve.commit_generated` | boolean | `false` | cache-only by default; on opt-in the generated tree is committed as a marked artifact |
| `runtime.eve.eveVersion` | string | pinned by the plugin | Eve is pre-1.0 — pin, never float |
| `runtime.eve.codegen.outDir` | string | a gitignored `ever.output/`-class dir | the build cache the supervised `eve build` is pointed at; never under `.ever/` |
| `secrets.<name>` | env-var name | — | name → env var; values never appear in `ever.yml` |

## Run modes

How the Eve service is obtained is a plugin-config choice (spec 043 FR-007).
The **request path is identical across all three modes** (an `eve/client` `ClientSession` over
`/eve/v1`); only `boot` / `attach` / `dispose` differ.

| Mode | Who runs Eve | `eve/client` target | Build step | Best for |
|---|---|---|---|---|
| `subprocess` (default) | the plugin (`eve build` + `eve start` child) | `127.0.0.1:<port>/eve/v1` | the plugin runs `eve build` | local dev, single-tenant self-host |
| `attach` | an external operator / hosted tier | `EVE_BASE_URL` + `/eve/v1` | already built upstream | hosted multi-tenant, a shared Eve |
| `remote` | an external operator (an explicit alias of `attach`) | `EVE_BASE_URL` + `/eve/v1` | already built upstream | a deliberately-named remote deployment |

- **subprocess** — the plugin runs `eve build` then `eve start` (or `eve dev` in development) as a
  supervised child process, gates "ready" on the `/eve/v1` health route, and stops the child
  cleanly on teardown. It does not reimplement Eve's discovery/compile/run. In this mode the plugin
  also provisions the self-host substrate Eve needs: a durable workflow store (`.workflow-data`),
  the OSS `just-bash` sandbox, the model credential (by name), and route-auth (by name).
- **attach** — the plugin connects the `eve/client` `Client` to an already-running Eve at
  `EVE_BASE_URL` (an optional bearer secret by name) and verifies health/info **without spawning a
  process**. A blank/whitespace credential is treated as **absent** (fail loud) — never sent as an
  empty bearer.
- **remote** — drives a managed Eve deployment through the same client + protocol, with credentials
  by name.

> **Fail loud, never silent.** If you select the Eve token but the plugin is not installed,
> resolution fails with a clear, actionable, token-named error — never a silent fallback to a
> different (possibly commercial) engine. If a subprocess service fails to start, or an
> attach/remote service is unreachable, boot fails loud with the run mode, the base URL or spawn
> target, and the health-probe result.

## How facts become Eve's `agent/` tree

You author **facts**, not code. The plugin registers an Eve materialization target; the generation
layer (spec 037) compiles those facts into exactly the `agent/` slots Eve's compiler
expects. A minimal code-free repo:

```
my-site/
  ever.yml
  .ever/
    instructions.md           # -> agent/instructions.md          (deterministic)
    skills/
      triage/SKILL.md         # -> agent/skills/triage/SKILL.md   (copied VERBATIM)
  tools/
    search.yaml               # -> agent/tools/search.ts          (AI-codegen to typed TS)
```

The materialization map (build artifacts only, cached outside `.ever/`):

| Your fact | Materialized Eve artifact | Eve `define*` | Strategy |
|---|---|---|---|
| `ever.yml` model/runtime + assembled identity | `agent/agent.ts` | `defineAgent` from `eve` | deterministic |
| `.ever/instructions.md` (+ recognized `SOUL.md` / `RULES.md`) | `agent/instructions.md` | `defineInstructions` (or flat md) | deterministic |
| `tools/<n>.yaml` or a tool learned in the `0` CLI chat | `agent/tools/<n>.ts` | `defineTool` from `eve/tools` | **constrained AI generation** (typed TS) |
| declared MCP / OpenAPI connections | `agent/connections/<n>.ts` | `defineMcpClientConnection` / `defineOpenAPIConnection` | deterministic |
| declared channels (root-only; opt-in) | `agent/channels/<n>.ts` | `defineChannel` from `eve/channels` | deterministic |
| `ever.yml schedule:` (root-only; opt-in) | `agent/schedules/<n>.ts` | `defineSchedule` from `eve/schedules` | deterministic |
| `.ever/skills/<n>/SKILL.md` | `agent/skills/<n>/SKILL.md` | `defineSkill` from `eve/skills` | **verbatim copy** (zero-translation) |

The skills win is free: Zero, Eve, and the broader ecosystem all use the same Anthropic
**Agent-Skills `SKILL.md`** format, so skills are copied byte-for-byte with no translation.

A few Eve specifics the materializer honors: Eve identity is **path-derived** (no `name`/`id`
fields), so the materializer never synthesizes identifiers; only `skills/` and `sandbox/workspace/**`
reach the runtime workspace; `channels/` and `schedules/` are **root-only** (never under
`agent/subagents/<id>/`); and there is no `lib/` to emit (a Zero data repo has no shared code).

### The hard rule holds

Code is never *required*. The generated `agent/` tree is a build artifact (Principle 1), born
`Untrusted`, eval-gated by **typecheck + `eve info`** (Eve's own validator, run through its public
CLI), and cached by `(target, dataVersion, seed)`. Generation/eval-gate/cache are the generation
layer's job (spec 037); this plugin only **declares the required-artifacts manifest** and wires
**reload-on-regenerate**. When a fact changes, only the affected artifact is regenerated and the
supervised/attached service is reloaded for the new artifacts; an unchanged fact set is a cache hit
with no regeneration.

If you **bring your own** real Eve `agent/` project (an imported repo), Zero uses your artifacts
as-is and materializes only what is missing — it never overwrites hand-authored Eve code and never
moves files. When materialization is not enabled and an artifact is missing, the runtime reports a
typed **pending** status (which artifacts, target = Eve); it never fabricates `agent.ts` /
`tools/*.ts` and never requires committing code to the facts repo.

## How a request is served

On a cache **miss**, the runtime's request-path facet (an `AgentProvider` backed by `eve/client`)
opens or continues an Eve **session**, drives **one Eve turn** over `/eve/v1`, maps Eve's NDJSON
event stream to Zero `Delta`s, and returns the final plan as an `Untrusted<Output>`. The hot path
is cache-first, so most renders never start a turn.

```ts
// Illustrative — the request-path facet drives a RUNNING Eve service via the official eve/client.
// (Proposed; not an implementation. Eve is driven only through its public client, never hand-rolled.)
import { Client } from "eve/client";   // Eve's PUBLIC client — never a hand-rolled HTTP call

// (inside the Eve request-path facet, simplified)
const client = new Client({ baseUrl: svc.baseUrl, headers: svc.authHeaders() });
const session = await client.createSession({ message: intent, context: grounding });
for await (const event of session.stream({ signal })) {
  // map Eve NDJSON events -> Ever Zero Delta (partial | tool-call | final); brand the final Untrusted<>
}
```

**One Zero render request maps to exactly one Eve turn** (cache-first). Durable sessions, multi-turn
conversations, and parked work (HITL approval, interactive OAuth) are reserved for the channel and
schedule paths, not the render path. Every result is born `Untrusted` and must clear the §58 policy
gate before it backs a render — the plugin introduces no trusted/bypass path from Eve's stream, and
Eve message/stream content is treated as **data, never a new prompt** (Principles 5 and 6).

## Capabilities — surfaced honestly

The runtime surfaces Eve's lifecycle capabilities through the seam's facets, and reports anything it
does not provide in the active mode as **absent** rather than faking it (spec 043 FR-009/FR-013):

| Capability | What it is | How Zero surfaces it |
|---|---|---|
| Request path | `generate` / `stream` → validated `Output` | the `eve/client`-backed `AgentProvider` facet; one turn per render (cache-first) |
| Durable sessions | Eve's session → turn → step model (survives restarts; can span days) | the sessions facet; resume/durability stays Eve's (the Workflow DevKit), surfaced not reimplemented |
| Channels | Eve's eight: HTTP, Slack, Discord, Telegram, Twilio, Teams, Linear, GitHub | bridged onto Zero's `ChannelProviderRef` (spec 038) where it exists; declared otherwise |
| Schedules | cron / scheduled turns | fired by Nitro's scheduled-task runner in `subprocess`; reported host-fired under `attach`/`remote` |
| Connections | MCP clients + OpenAPI operations as tools | bridged through Ever Zero's MCP surface (`@ever-zero/proto-mcp` / `0 connect`) or Eve's own connections |
| Sandbox | the execution boundary for `bash` / file tools | an `ever.yml` choice: Zero's `ServerSandbox` (`node:vm` default) **or** an Eve backend |

## Secrets, least privilege, and the sandbox

The plugin declares a **least-privilege `needs` manifest** and the kernel grants exactly that
(Principle 9):

- **Network** — an egress allow-list (default deny-all): the model endpoint, selected MCP/OpenAPI
  hosts, only the enabled channel platforms, and (in `attach`) the remote Eve origin. Never a
  blanket allow.
- **Secrets** — by name only: the model credential, `EVE_BASE_URL` (attach/remote), the route-auth
  bearer(s), and per-channel tokens for enabled channels. Each must also appear in `ever.yml`
  `secrets:`; a blank/whitespace value is treated as **absent**; no secret value appears in
  `ever.yml` or in any trace/log.
- **Filesystem** — write only the build cache (the `.workflow-data` store and the materialized
  `agent/` tree); never the data repo.
- **Sandbox** — the OSS default is `just-bash` (pure-JS, no commercial dependency). `docker` and
  `microsandbox` are opt-in; the commercial `vercel` backend is **opt-in only, never a default**.

Critically, **secrets never enter the sandbox**: Eve's model never sees them, and Eve's built-in
`bash` / file tools run in the app runtime and proxy into the sandbox.

## Public-surface-only, pre-1.0 posture

The plugin integrates Eve through its **public package, CLI, and protocol only** — `eve` /
`eve/client`, the `eve` CLI, and `/eve/v1`. It **never vendors, forks, copies, or reimplements**
Eve's compiler, discovery, harness, runtime, or workflow internals; **no Eve type, package,
version, or `/eve/v1` shape may cross `@ever-zero/core`'s seams** — `eve` and `eve/client` are imported
only inside the plugin package. Because Eve is pre-1.0, the plugin pins the Eve version, speaks the
protocol only through the official client (so a protocol change is absorbed by upgrading Eve), and
surfaces unmet-peer (`ai`, the AI SDK v7) or engine-floor (Node ≥ 24) diagnostics from Eve's own
toolchain rather than shimming internals. Any deliberate non-use of `eve/client` (for example a thin
health probe) is documented.

## Boundaries

By design, this plugin does **not** own:

- the runtime seam itself (`AgentRuntimeRef`) — minted by spec `docs/specs/035-…`; this plugin only
  provides an implementation, and the one-winner rule plus the native default are 035's;
- the generation/materialization engine (`MaterializationProviderRef`, spec `docs/specs/037-…`) —
  this plugin declares the Eve required-artifacts manifest and the reload wiring, and generates
  nothing itself;
- the native inbound-channels seam (`ChannelProviderRef`, spec `docs/specs/038-…`) — this plugin
  only bridges Eve's channels onto it;
- the project-layout / recognition seam (`ProjectLayoutRef`, spec `docs/specs/036-…`) — this plugin
  consumes a resolved layout;
- the policy gate and sandbox internals — consulted/required, owned elsewhere;
- Eve's durable-execution internals (the Workflow DevKit world, run/step resume) — Eve's own
  implementation detail, surfaced through capabilities, never reimplemented.

The **Flue** runtime plugin (`@ever-zero/plugin-runtime-flue`), the OpenGap-standard
recognition layer, the export adapters (`@ever-zero/export-*`), and `@ever-zero/compliance-sec` are separate
features that provide the same seam differently. Zero's own client SDK (`@ever-zero/client`, spec
`docs/specs/040-…`) is orthogonal and unrelated to `eve/client`.

## See also

- Spec: `docs/specs/043-plugin-runtime-eve/` — the full specification, plan, contracts, data model,
  and quickstart for this integration.
- The runtime seam this plugin provides: spec `docs/specs/035-…` (`AgentRuntimeRef`).
- The generation layer it consumes: spec `docs/specs/037-…` (`MaterializationProviderRef`).
- Eve (the integrated external OSS project): <https://github.com/vercel/eve> (Apache-2.0).
