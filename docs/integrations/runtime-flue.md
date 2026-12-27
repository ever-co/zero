---
title: "Runtime: Flue"
sidebar_position: 3
description: "Run a code-free Ever Zero data repo on Flue via the opt-in @ever-zero/plugin-runtime-flue, which transpiles facts into a createAgent module and runs it in-process."
---

# Runtime: Flue

> **Status: implemented.** `@ever-zero/plugin-runtime-flue` ships in the Zero repo
> (`packages/plugins/plugin-runtime-flue`; spec `044-plugin-runtime-flue` is **Implemented**, and the
> seams it builds on — `035-runtime-provider` and `037-generation-layer` — are also **Implemented**).
> It remains an opt-in guest runtime, never a default.

`@ever-zero/plugin-runtime-flue` is an **opt-in integration plugin** that lets a code-free Zero
data repo run on **Flue** — the Astro team's open-source agent-harness framework
([`withastro/flue`](https://github.com/withastro/flue), **Apache-2.0**, built on `pi-ai`) —
**without ever requiring or committing code**. Flue is an external OSS project that Zero
**integrates through its public surface only**; Zero never vendors, forks, or copies Flue's
code, and the **native Zero runtime stays the default**. You engage Flue with a single token
in `ever.yml`; with it unselected the plugin contributes nothing.

> **This is an integration page.** Zero is its own AI-native web and agent framework that can
> *also* run an OSS runtime like Flue via an optional plugin — the same shape as the
> `@ever-zero/deploy-vercel` precedent. The runtime swaps behind a typed seam; it is never forked
> into the core (Principle 8). The feature is specified in `docs/specs/044-plugin-runtime-flue/`.

## Why a runtime *plugin*

The Constitution names the agent framework itself as a swappable interface: the fixed
substrate is exactly Vite, Nitro/h3, and the plugin kernel — **everything else, including the
agent framework, sits behind a typed seam and is swappable without touching the core**
(Principle 8). A guest runtime is therefore "just a plugin." Plugins install at runtime, under
least privilege, selected by token in `ever.yml`, with secrets referenced by name (Principle 9).

The plugin provides the runtime behind the **real `AgentRuntimeRef`** (035 — `boot` / `attach` /
`teardown` + `requestFacet()`, the request path; minting no new token, exactly as
`@ever-zero/runtime-native` does) and the **real `MaterializationProviderRef`** (037 — the data →
Flue-code transpile). Both are resolved once at boot; exactly one runtime impl wins per
environment, and selecting `runtime: flue` binds the Flue materialize provider as the one
materialize winner (`booted.materialize`).

## The load-bearing fact: a Flue agent *is* a TypeScript module

Unlike a runtime Zero supervises as a service, or a directory Zero recognizes in place, the
Flue integration is **data → Flue-code transpile**. A Flue agent is authored as a TypeScript
module via `createAgent(() => ({ model, tools, skills, sandbox, instructions }))` from
`@flue/runtime`. So the plugin **materializes** the
TypeScript that Flue needs from the repo's declarative facts, using Zero's generation /
materialization layer (`docs/specs/037-generation-layer/`):

| Flue artifact | How it is produced | Path |
|---|---|---|
| `agents/<name>.ts` (a `createAgent` default export, optional `route`) | **Deterministic** template — no model call | generation layer (037) |
| `tools/<name>.ts` (typed TS) — user-authored | **Copied as-is**, never touched | copied verbatim |
| `tools/<name>.ts` — from a `tools/<name>.yaml` spec or a tool learned in the `0` chat | **Constrained AI generation** (the same web-render engine), grounded in the spec | generation layer (037) |
| `skills/<name>/SKILL.md` | **Copied verbatim** — Agent-Skills, the same format across recognized runtimes (zero translation) | copied verbatim |

This split is the keystone of the generation layer: **deterministic templating** where a 1:1
map from a fact to its Flue form exists (the `model` string, the assembled `instructions`, the
`sandbox` choice, MCP / connection wiring, the agent scaffold itself), and **constrained AI
generation** only where it does not (a tool *body* with no deterministic mapping). The same
facts produce byte-identical output. A user-authored `tools/<name>.ts` is **never overwritten**
— the manifest is a gap list, not a clobber list (spec 044 FR-005 … FR-008).

```ts
// GENERATED build artifact — do not edit; edit facts and let Ever Zero regenerate.
import { createAgent, type AgentRouteHandler } from '@flue/runtime';
import { local } from '@flue/runtime/node';
import triage from '../skills/triage/SKILL.md' with { type: 'skill' };
import * as searchTools from '../tools/search.ts';

const instructions = `…assembled from .ever/instructions.md…`;

export default createAgent(() => ({
  model: 'anthropic/claude-sonnet-4-6',   // from ever.yml model selection (deterministic)
  tools: [...searchTools],                 // signature deterministic; body AI-generated
  skills: [triage],                        // copied verbatim from .ever/skills/triage/SKILL.md
  sandbox: local(),                        // sandbox: ever → node:vm; here Flue's local()
  instructions,
}));
```

### Generated code is a build artifact, never a fact

The data repo stays **code-free**: generated `agents/*.ts` and AI-authored `tools/*.ts` are
**build artifacts, never facts** (Principle 1 holds), and code is **never required** — the
native runtime needs none, and generation runs *only* because Flue was opted in. Every
generated TypeScript artifact is born `Untrusted<…>` and **cannot run, be cached as good, or be
committed** until it clears both the generation layer's eval-gate **and** the policy gate
(Principle 6):

- **L1 — typecheck** (always)
- **L2 — the runtime's own validator: a `flue` build** (always, invoked via Flue's public CLI)
- **L3 — an optional golden eval** (required before `commit: true`)

A copied `SKILL.md` is not code and is never gated as such. Selecting the Flue runtime changes
**no existing file** in the data repo (spec 044 FR-009, FR-010, FR-025).

## Run modes

By **default the plugin runs the materialized + gated agent in-process** via `@flue/runtime` —
the cleanest realization of "transpile then run," with no foreign service to supervise (the
asymmetry that separates Flue from a service-supervised runtime). On a render **cache miss** the
request-path facet imports the generated entry module and runs **one Flue turn** on Flue's
`pi-ai` substrate, mapping the harness result into Zero's `Output` (`generate`) and `Delta`
stream (`stream`: text→`partial`, tool→`tool-call`, done→`final`). On a cache **hit** no Flue
turn runs (spec 044 FR-011, FR-012).

| `runtime.flue.mode` | What it does | Credentials |
|---|---|---|
| `in-process` *(default)* | Imports the generated module via `@flue/runtime` and runs one Flue turn per cache miss — no service to supervise. | Creds-free for the test path (offline decode); a live model needs `secrets.model`. |
| `deploy` *(opt-in)* | Emits `export const route` (served via Hono) and wires Flue's deploy targets — Node, Cloudflare Workers, GitHub Actions, GitLab CI/CD, Daytona, Render — through `DeployTargetRef`. | Deploy creds required; without them it returns a typed `pending` status (**never a fabricated URL**). |
| `sdk` *(opt-in)* | Consumes a deployed Flue agent as a client via `@flue/sdk`. | Needs a real deployed base URL; `pending` until provided. |

Flue's HTTP `route` / deploy / `@flue/sdk` surface is **opt-in**: by default the generated agent
**omits** `export const route` and runs in-process. Enabling Flue never changes Zero's default
deploy target (spec 044 FR-023).

## Select it in `ever.yml`

One switch turns on the integration. Every other key is optional with a sane OSS default, and
the model credential is referenced **by name** (Principle 9 — secrets are never values in
`ever.yml`).

```yaml
# ever.yml — opt in to the Flue runtime. OSS defaults; secrets by name.
providers:
  agent: flue                    # ← the only required line to engage Flue
                                 #   (also: @ever-zero/plugin-runtime-flue | runtime-flue)

runtime:
  flue:
    mode: in-process             # in-process (DEFAULT) | deploy | sdk
    sandbox: ever                # ever (DEFAULT, node:vm) | runtime (Flue's local()/just-bash/remote/container)
    commit_generated: false      # cache-only by default; nothing enters git
  codegen:
    outDir: ever.output/flue     # gitignored build-cache dir for generated Flue .ts (the default)

materialize:
  seed: 7                        # pin for reproducible AI tool-body generation

secrets:
  model: ANTHROPIC_API_KEY       # by NAME only; never the value (pi-ai routes via this)
```

> The exact `ever.yml` spelling of the run-mode block is settled together with the final
> `runtime:` / `providers:` decision in features 035/037; the shape above matches
> `docs/specs/044-plugin-runtime-flue/quickstart.md`.

## CLI walkthrough

```bash
0 add @ever-zero/plugin-runtime-flue   # installs the plugin under least privilege (P9)
0 providers list                  # before selection: native runtime is still active
0 build                           # materialize the Flue project from facts (gate + cache)
0 dev                             # run the agent in-process (mode: in-process)
0 why /support                    # explain a rendered response (the existing branch)
```

A `0 build` against the Flue target shows the per-artifact dispatch — most artifacts are
deterministic or copied; only the tool *body* takes the AI path (creds-free here via Zero's
offline decode):

```text
[flue] target=runtime:flue artifacts=3   mode=in-process  sandbox=ever
[flue] agents/support.ts        -> deterministic (createAgent template)     bytes-stable
[flue] tools/search.ts          -> ai (AgentProviderRef.generate, offline)  seed=7
[flue]   ground=tools/search.yaml(schema)+instructions  constrain=typed-tool  Output=Untrusted
[flue] skills/triage/SKILL.md   -> copy (Agent-Skills, verbatim)            zero-translation
[flue] eval-gate: typecheck ok · flue build ok                              status=Trusted
[flue] cache put (runtime:flue, dataVersion d41…, seed 7, agents/support.ts)
[flue] -> wrote 3 artifacts to ever.output/flue/ (gitignored build cache)
```

`git status` shows **nothing new** — the facts tree is untouched and the Flue code lives in the
gitignored build cache.

## Cache, regeneration, and optional commit

Generated artifacts are keyed on **`(target, dataVersion, seed, artifactPath)`** (`target =
"runtime:flue"`, **one cache entry per artifact**) over the existing cache machinery; the hot path
never regenerates on a hit. Regeneration is
**per-artifact and content-addressed**: a fact edit that changes an artifact's canonicalized
inputs bumps only that artifact's `dataVersion` and re-runs generate + eval-gate for that **one**
artifact, while every other artifact (the agent scaffold, the other tools, each copied
`SKILL.md`) stays a hit. A cosmetic edit that leaves the canonical bytes unchanged stays a hit
(spec 044 FR-015, FR-017).

- **`commit_generated: false`** *(default)* — artifacts are written to an `ever.output/`-class
  **gitignored** build cache (`outDir`, default `ever.output/flue/**`); **nothing** lands under
  `.ever/` and nothing enters the git tree (FR-014).
- **`commit_generated: true`** *(opt-in)* — additionally writes the artifact into the tree as a
  **clearly-marked generated artifact** (a `@ever-generated` banner + `linguist-generated`
  marker + a `dataVersion` / `seed` drift line), reviewable in a PR **like a lockfile**, with a
  golden eval required first. It is **never** the source of truth — a hand-edit is overwritten by
  the next `dataVersion`-triggered regeneration (FR-016; Principle 10).

## Substrate, sandbox, MCP, and channels

- **Substrate.** `@flue/runtime` runs on **`pi-ai`** (`@earendil-works/pi-ai`), **not** the
  Vercel AI SDK; HTTP is served via **Hono**. The `model` field is derived from `ever.yml` as a
  **`pi-ai` model string** (e.g. `anthropic/claude-sonnet-4-6`) and routed via `pi-ai` — the
  plugin makes **no** AI-gateway / AI-SDK routing assumption (spec 044 FR-013).
- **Sandbox.** An `ever.yml` choice resolved at boot: Zero's native `ServerSandbox`
  (`node:vm`, the OSS **default**) **or** Flue's own `local()` / `just-bash` (pure-JS) / remote /
  container backends (opt-in). Selecting Flue never silently changes the sandbox (FR-018).
- **MCP.** An `ever.yml` choice: Zero's `@ever-zero/proto-mcp` (and `0 connect`) **or** Flue's
  `@modelcontextprotocol/sdk` — both speak the same MCP protocol, so the bridge is a thin
  selector, not a translation (FR-020).
- **Channels.** Flue ships Channels (Slack / Teams / Discord / GitHub). The native
  `ChannelProviderRef` seam and `AgentRuntimeRef` both ship (spec `038-channels` is Implemented), but
  **this plugin's Flue-channels bridge is still a placeholder** — surfacing Flue's own channels through
  `ChannelProviderRef` is a tracked follow-up owned by the channels feature, not built here (FR-024).
  Zero's own native channels are available independently — see [Add channels](../guides/add-channels.md).

## Least privilege and honest seams

The plugin declares a **least-privilege manifest** (Principle 9): filesystem scoped to read of
facts (`.ever/**`, `ever.yml`) plus read-write of the build cache (`outDir`/`ever.output/flue/**`);
**network empty by default** (hosts are added only when deploy/remote-sandbox is opted in, and
then only the `pi-ai` model endpoint plus any selected MCP server hosts — never a blanket allow,
never an AI-gateway host); and **secrets by name only**. No secret value may appear in
`ever.yml`, in a generated artifact, in a trace/log, or inside the sandbox (spec 044 FR-019,
NFR-002). The plugin imports only the **declared** Flue packages — `@flue/runtime` (+`/node`),
optionally `@flue/sdk` and the `flue` CLI — and **never** Flue internals or `pi-ai` directly
(FR-021); no Flue type or package leaks into `@ever-zero/core`, `@ever-zero/kernel`, `@ever-zero/runtime`, or
any other package (NFR-003/NFR-004).

The integration reports honestly and never fabricates results:

| Leg | Creds-free? | Behavior without creds |
|---|---|---|
| materialize (gather → deterministic generate → copy skills → typecheck) | **yes** | runs fully |
| AI tool-body generation | **yes** (offline decode) | deterministic offline plan honoring the typed `outputSchema` boundary |
| `flue build` eval-gate (L2) | **yes** | Flue's own validator runs locally |
| in-process run (`mode: in-process`) | **yes** | runs via `@flue/runtime` with offline decode |
| live model calls / real AI codegen | no | needs `secrets.model`; until then the offline path answers |
| `mode: deploy` / `mode: sdk` | no | reports a typed `pending` status naming the missing key — **never a fabricated URL** |

### Node floor

Flue's `@flue/runtime` requires **Node `>=22.19.0`**; Zero prefers `>=24`, which satisfies the
floor. The plugin records the floor in its manifest, and its `select` hook **fails closed** at
boot with an actionable message if the `@flue/runtime` dependency is not installed or the host
Node is below the floor — it never defers to a first-turn crash and never silently falls back to
the native runtime (spec 044 FR-022, NFR-008).

## What this integration is *not*

- It does **not** define the runtime seam (`AgentRuntimeRef`/`RuntimeProviderRef`) — that is
  minted and owned by `docs/specs/035-runtime-provider/`; this plugin **provides** it for Flue.
- It does **not** implement the eval-gate, cache, or commit policy of the generation layer —
  those are owned by `docs/specs/037-generation-layer/` and wrap **around** the provider. This
  plugin **provides a self-contained `MaterializationProviderRef`** (the deterministic-materialize-
  provider precedent) that supplies the Flue-specific deterministic templates, verbatim copy, and
  constrained AI tool codegen; the kernel threads the resolved default `AgentProvider` onto its
  factory ctx for the AI path.
- It does **not** resolve project layout (owned by `docs/specs/036-agent-layout-recognition/`)
  or define the policy gate / sandbox boundary (owned by the policy-gate feature) — both are
  consumed, never reimplemented.
- It is **not** an `Ever Zero → Flue` exporter. Zero runs Flue; it never publishes a Zero site *as* a
  standalone Flue app (the deliberate asymmetry: Zero is the superset host). Flue's deploy
  targets and `@flue/sdk` are opt-in execution options for the agent Zero transpiled, never a way
  to emit Zero-as-Flue.

The feature is purely **additive** (one opt-in package plus registrations against existing or
proposed seams) and **OSS-default-preserving** (the native runtime stays the default; with Flue
unselected the plugin contributes nothing). Full requirements and acceptance scenarios live in
`docs/specs/044-plugin-runtime-flue/`.
