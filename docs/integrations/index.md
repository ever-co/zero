---
title: Optional integrations
sidebar_position: 1
description: "Choose runtime, memory, sandbox, integration and delivery providers for an Ever Zero application."
---

# Optional integrations

A project starts on the native runtime. A host can choose its inference adapter, conversation runtime, memory, sandbox, queue and deployment independently. The [site and agent guide](../guides/site-and-agent.md) shows working local applications in TypeScript and Rust.

## The philosophy

- Keep facts and reviewed teaching in the data repository. Install executable modules in the host or in an isolated provider project.
- Resolve named credentials inside the host and grant only the required accounts, operations, network destinations and files. Authenticate the active reader before loading a private session.
- Treat generated output, recalled notes and connection results as untrusted data. Apply the normal policy gate and schema validation before using a result.
- Select each provider through its public interface. The host checks optional capabilities before displaying a control. Preserve the existing session binding across retries.

## How an integration is selected

The kernel selects one implementation for each required provider token. Contributions such as additional export targets can accumulate. Some libraries provide factories that a trusted host must instantiate explicitly. Installing a dependency by itself does not activate a service.

To use the native runtime explicitly, set `runtime: native` in `ever.yml`. For an independently running service, follow the [Eve provider configuration](./runtime-eve.md). The [Flue provider](./runtime-flue.md) runs its generated agent module in process. Grant each runtime the resources required by its selected features.

## Installable agent integrations

```sh
0 integrations list
0 integrations list --all
0 integrations plan channel/slack
```

The [catalog guide](../specs/057-optional-integrations/guide.md) covers channels, connections, extensions, memory engines and instrumentation. The default listing contains 135 entries. The extended inventory adds 17 tools and setup variants. Of the 152 entries, 146 have registry installation plans. Six require an operator to select a configuration, review an extension or prepare a separate application. Inspect a plan before installing it.

| Need | Host choices |
|---|---|
| A private conversation | [Native or service sessions](../specs/059-agent-operations/spec.md) in TypeScript and [local text sessions](../specs/062-rust-agent/usage.md) in Rust |
| A tool or external operation | [Turn catalog](../specs/063-turn-composition/guide.md), [MCP client](../specs/057-optional-integrations/guide.md) or [a scoped API read](../specs/065-api-connections/guide.md) |
| Agent memory | Native note storage with SQLite, Redis or private Blob. Separate [recall](../specs/064-scoped-recall/spec.md) through a local index, Supermemory or Mem0 |
| Hosted isolation | E2B, Daytona or the Vercel Sandbox provider under the host's sandbox policy |
| Durable work | [Queue transport](../specs/061-portable-queues/spec.md) through SQLite or the Vercel Queues provider, alongside the selected runner |
| Multiple agents | [Delegation](../specs/060-agent-delegation/spec.md) with scoped capabilities and bounded work |

## Available integrations

Zero ships the following opt-in integrations. Each is documented in full in its own
specification directory (and, for the plugin packages, its `README`); cite those for the exact
contract, configuration, honest-seams list, and boundaries.

| Integration | Package(s) | What it integrates (external OSS project + license) | Seam it plugs into | Spec |
|---|---|---|---|---|
| **Eve runtime** | `@ever-zero/plugin-runtime-eve` | **Eve** — Vercel's framework for durable backend AI agents (Apache-2.0); an agent is an `agent/` directory, run by the `eve` CLI on a Nitro HTTP host | Runtime seam (`AgentRuntimeRef` / `RuntimeProviderRef`) | `docs/specs/043-plugin-runtime-eve/` |
| **Flue runtime** | `@ever-zero/plugin-runtime-flue` | **Flue** — the Astro team's agent-harness framework (`withastro/flue`, Apache-2.0); a Flue agent **is a TypeScript module** (`createAgent(() => ({…}))`, built on `pi-ai`) | Runtime seam (`AgentRuntimeRef` / `RuntimeProviderRef`) | `docs/specs/044-plugin-runtime-flue/` |
| **OpenGap-standard recognition** | `@ever-zero/plugin-opengap` | **OpenGap** — the git-native MD/YAML open standard for defining an agent as a repository (MIT / Apache-2.0); reference CLI `opengap`, reference runtime GitAgent | Layout-recognition seam (`ProjectLayoutRef`) | `docs/specs/045-opengap-recognition/` |
| **Export adapters** | `@ever-zero/export-*` (e.g. `-claude-code`, `-openai`, `-gemini`, `-crewai`, `-cursor`, `-copilot`, `-codex`, `-github`) | One-way export of a Zero agent into an **external agent framework's own artifact** (each project's public conventions/tooling only) | Generation/materialization seam (`MaterializationProviderRef`) — the deterministic special case | `docs/specs/046-export-adapters/` |
| **SEC compliance controls** | `@ever-zero/compliance-sec` | The **U.S. SEC** regulatory framework (Reg BI, Reg S-P, Rule 17a-4) — a regulator, encoded as declarative control data | Governance / risk-tier seam (`GovernanceProvider`) | `docs/specs/047-compliance-sec/` |

### Runtimes: Eve and Flue

A **runtime** is the engine around the Agent — lifecycle, durable sessions, inbound channels,
schedules — and it is modeled as one swappable seam. The **native Zero runtime is the
default**; **Eve** and **Flue** are two **opt-in guest runtimes**, each shipping one
implementation of the runtime seam behind the same contract. They differ only in **how** the
external engine is integrated:

- The **Eve provider** connects to or supervises a running service
  and drives it through Eve's public client (`eve` / `eve/client`) and the stable `/eve/v1`
  protocol — `subprocess` / `attach` / `remote` run modes. "Ready" is gated on a real Eve
  health response; a base URL is never fabricated. Because an Eve agent's authored unit is
  **code** under `agent/`, the plugin declares an Eve required-artifacts manifest and hands off
  to the generation layer — your facts repo stays code-free.
- **Flue** authors each agent as a **TypeScript module**, so the integration is **data →
  Flue-code transpile** through the generation layer: deterministic templating for the agent
  entry / model / instructions / sandbox, constrained AI generation for tool bodies, and
  byte-for-byte copy for Agent-Skills `SKILL.md`. The default run mode is **in-process** via
  Flue's published `@flue/runtime`; `deploy` (via the `flue` CLI) and consuming a deployed
  agent (via `@flue/sdk`) are opt-in escalations. Flue is built on `pi-ai`, not the AI SDK —
  that substrate stays inside the plugin and never changes Zero's defaults.

Both reach their engine **only** through published packages, CLI, and protocol; both are
**opt-in** and leave the native runtime as the default. See
`docs/specs/043-plugin-runtime-eve/` and `docs/specs/044-plugin-runtime-flue/` (and the
package `README`s) for the run modes, capability bridging, and honest-seams detail. The first
runtime-plugin proposal is feature 044.

### Standard recognition: OpenGap

The **OpenGap** integration is a **recognition** integration, not a foreign engine. It teaches
Zero's native layout-recognition seam the OpenGap convention so Zero can **recognize an OpenGap
repository as it sits on disk** — its `agent.yaml` manifest; `SOUL.md` / `RULES.md` /
`DUTIES.md` / `PROMPT.md` / sectioned `AGENTS.md` instructions; `skills/<name>/SKILL.md`;
`tools/<name>.yaml`; `memory/`, `knowledge/`, `hooks/`, `workflows/`, `compliance/`, and
`agents/<name>/` — and **run it on Zero's native runtime**.

- **Recognition is read-only.** No file is moved, renamed, or rewritten; there is no
  "convert to `.ever/`" mode. `git status` is empty after recognition. `agent.yaml` and
  `ever.yml` coexist, untouched.
- **It is the cheapest integration and the first to land.** OpenGap is declarative MD/YAML that
  maps almost entirely onto facts Zero already has, so the native run path needs **no external
  runtime and no generated code**.
- **Agent-Skills are a free win.** OpenGap `skills/<name>/SKILL.md` is the **identical
  Agent-Skills format** Zero uses — loaded as-is, copied byte-for-byte if a code-shaped guest
  needs the slot, never translated.
- **Honest mapping.** A code-shaped guest runtime (opted in separately) triggers the generation
  layer for code-shaped slots; `compliance.risk_tier` maps onto the native risk-tier engine and
  honors **SEC** only, reporting other frameworks `partial`. Unmapped capabilities are reported
  `partial`, never dropped.

See `docs/specs/045-opengap-recognition/` for the recognition contract, run modes, and the
honest recognition report.

### Export adapters

An **export adapter** materializes a Zero agent **into an external agent framework's own
artifact** — Claude Code, the OpenAI Agents SDK, Gemini, CrewAI, Cursor, Copilot, Codex, GitHub
Models — so you can take your agent into a tool you already use. An adapter is **not** a new
engine: it is the **deterministic special case of the generation/materialization layer**
(`docs/specs/037-generation-layer/`). Each adapter registers one target behind that one seam
and **delegates the pipeline, cache, eval-gate, commit policy, and provenance entirely to it**,
contributing only its target's manifest, deterministic templates, the constrained shape for
elements that must be AI-generated, its target validator wiring, and an **honest fidelity map**
over a fixed element catalog (sub-agents and hooks are the commonly-lossy elements; they are
downgraded or omitted exactly as the map declares, never faked).

Export is **one-way** and run by the `0 export <target>` verb
(`docs/specs/042-cli-agent-verbs/`). Importing a target into Zero is the layout-recognition /
migration features, not an export adapter. Deliberately **not shipped**: the commercial `lyzr`
target and niche targets — requesting an unshipped target is a typed unrecognized-target error,
never a half-faked stub. See `docs/specs/046-export-adapters/`.

### Compliance frameworks: SEC

The **risk-tier governance engine** is **native** (`docs/specs/039-risk-tiers/`): a declared
`risk_tier` selects a permission-mode / policy-gate posture, always present. A **compliance
framework** is an **opt-in package** that registers framework-specific, tier-conditional
controls **behind** that engine. The **SEC framework** (`@ever-zero/compliance-sec`) is the first
and, for v1, the **only** such package — the bare risk-tier engine stays the default.

It encodes the SEC's published rules (Reg BI, Reg S-P, Rule 17a-4) as declarative control data
and composes them with your tier as a **supervisory minimum tier**, a **Rule 17a-4
recordkeeping profile** (write-once, tamper-evident, retention-tagged, reproducible) over the
engine's audit sink, and **boot-time disclosure validation**. Every SEC control may only
**tighten** the floor your tier set, never weaken it. It mints **no** governance primitive, and
it **does not certify SEC compliance and is not a substitute for legal counsel** — it provides
the mechanical controls and reports what remains your responsibility. The registry is
extensible: other regulators are future packages behind the same seam. See
`docs/specs/047-compliance-sec/`.

## What stays native (not on this page)

Public routing, document rendering, request admission, agent contracts, the policy gate and the CLI belong to the framework. See the [capability map](../specs/056-portable-agent-runtime/capabilities.md) for what changes when a provider changes.
