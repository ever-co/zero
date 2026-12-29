---
title: Optional integrations
sidebar_position: 1
description: "Ever Zero is its own AI-native web & agent framework that can ALSO integrate select external OSS projects through opt-in plugins, behind swappable seams — never by copying them. This page lists the available integrations and states the philosophy."
---

# Optional integrations

Ever Zero is **its own framework** — an AI-native web framework (an Agent renders each web
response from a data repo of facts) **and** an agent framework (the same facts define and run
autonomous agents), both **native** on Zero's own runtime, from one **code-free** data repo.
Everything described elsewhere in these docs is a native Zero capability.

On top of that native foundation, Zero can **ALSO integrate a small set of external
open-source projects** — through **opt-in plugins**, **behind swappable seams**. It does this
the way an editor supports a file format, or the way Zero's deploy layer already supports a
managed host behind `DeployTargetRef`: by **selecting** an implementation in `ever.yml`,
resolved once at boot. Zero **never copies, vendors, forks, or derives from** any of these
projects — it uses only their **public surface** (package / SDK / CLI / protocol, or
documented file conventions), and the **native Zero path always stays the default**.

> **The litmus test for this whole section:** Zero is its own framework that *can also*
> run or integrate these OSS tools via optional plugins. If a
> sentence here ever reads as "Zero is X re-skinned," it is wrong: every integration is an
> external project plugged in behind a seam, opt-in, with the native path untouched.

## The philosophy

Every integration on this page obeys the same rules. These are not aspirations; they are the
binding shape of each integration plugin.

- **Native first, integrations opt-in.** A fresh, code-free project boots and renders on the
  **native Zero runtime** with zero integration wiring. No integration is ever a default
  (**OSS-only defaults**). An integration engages **only** when you select it in `ever.yml`;
  installing the package alone does nothing.
- **Behind a swappable seam (Principle 8).** Each integration plugs in behind a **typed seam**
  that `@ever-zero/core` owns — the runtime seam, the generation/materialization seam, the
  governance seam, and so on. **The core owns the interface; a plugin owns the choice.** For
  the winner-take-all seams, **exactly one implementation wins per environment**, selected by
  token in `ever.yml` and **resolved once at boot by `@ever-zero/kernel`** — *swap it, never fork
  the core.*
- **Public surface only — never a copy.** Zero reaches an external project **only** through its
  published package / SDK / CLI / protocol, or its **documented file conventions**. It does
  **not** import an internal subpath, vendor source, fork, or reimplement the project's code;
  the project's internals stay the project's. No external type crosses a `@ever-zero/core` seam.
- **Each is an external OSS project Zero *integrates*.** Every integration below names the
  external project together with **its own license**, and presents it as something Zero
  **integrates**, never as something Zero imitates or is derived from.
- **Facts stay facts; code is never required (Principle 1).** Several integrations target a
  runtime whose authored unit is **code**. That makes **no** difference to your data repo: it
  stays declarative facts. When a selected target needs code, the integration declares a
  **required-artifacts manifest** and hands off to the **generation / materialization layer**
  (`docs/specs/037-generation-layer/`), which produces those artifacts as **gated build
  artifacts** — cached outside the repo, optionally committed as a clearly-marked reviewable
  artifact like a lockfile, **never the source of truth, never required**.
- **Least privilege, secrets by name (Principle 9).** Each integration declares the resources
  it needs (network hosts, secrets, filesystem scope) under least privilege; the kernel grants
  only those. **Secrets are referenced by name** and resolved through the secrets provider —
  never stored in `ever.yml`, never inlined into a generated artifact (a value that looks like
  an inlined secret fails loud).
- **Untrusted until the gate clears (Principle 6).** Anything an integration produces or
  receives — a generated artifact, a runtime's stream/message content — is **`Untrusted`**
  until the **policy gate** clears it. An integration introduces no path that marks output
  trusted or bypasses the gate, and external content is fed as **data, never a new prompt**.
- **Honest seams — reported, never faked.** An integration reports what it can and cannot do.
  Capabilities a target lacks in the active mode are surfaced as a typed, attributable "not
  provided" (or `partial`); env-gated legs report a typed `pending` status rather than
  fabricating a URL or a result. A fresh checkout's default test suite is green **without**
  credentials.

## How an integration is selected

Integrations are selected like every other plugin — through the kernel's declarative-selection
waterfall. The kernel never opens `ever.yml` itself; the host/CLI parses it and passes the
selection in. Two shapes occur:

- **A winner-take-all seam** (the runtime, a compliance framework) is selected as a
  **provider**: one implementation wins for that seam.
- **An accumulating contribution** (recognizing a layout convention; adding an export target)
  is selected as an **extension** or invoked by a CLI verb; contributions accumulate.

```yaml
# ever.yml — every integration is OPT-IN. Omit it and the native path wins (the OSS default).
# A token is matched as @ever-zero/plugin-X / ever-plugin-X / X (the kernel's provider model).

providers:
  agent: "@ever-zero/plugin-runtime-eve"   # winner-take-all: one runtime wins per environment

extensions:
  - "@ever-zero/plugin-opengap"            # accumulating: recognize an external layout convention

compliance:
  frameworks:
    - "@ever-zero/compliance-sec"          # opt in a compliance framework behind the risk-tier engine

secrets:                              # NAMES only — never values (Principle 9)
  model: AI_GATEWAY_API_KEY
```

## Installable agent integrations

Use the [optional integration guide](../specs/057-optional-integrations/guide.md) to choose among channels, connections, extensions, memory engines and instrumentation. `0 integrations list` reads the offline catalog. Use `0 integrations plan <id>` to inspect one item before installation. Read the [service provider guide](./runtime-eve.md) for an attached or supervised deployment.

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

> **Status: implemented.** The seams these integrations plug into all ship today: the runtime seam
> (`docs/specs/035-runtime-provider/`), the layout-recognition seam
> (`docs/specs/036-agent-layout-recognition/`), the generation/materialization layer
> (`docs/specs/037-generation-layer/`), the channel seam (`docs/specs/038-channels/`), and the
> risk-tier governance engine (`docs/specs/039-risk-tiers/`) are all marked **Implemented** in
> `docs/specs/README.md`. Each integration package (043–047) is **Implemented** in this repository (not on npm yet),
> and stands on its own specification. Every integration is opt-in and additive — the native path is
> shipped and unaffected throughout.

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

Most of what Zero does has **no** external integration and never will need one — it is native:
the web-and-agent rendering pipeline, the data repo of facts, the Agent and the request-path
`AgentProvider`, the plugin kernel, the `.ever/` layout, instruction files, Agent-Skills, tools
and sub-agents, the policy gate and sandbox, memory, and the `0` CLI. The integrations on this
page are **additive** options layered on that native foundation. Choosing none of them is the
normal, fully-supported case; choosing one never rewrites your data repo, never touches
`@ever-zero/core`, and never costs you a capability you did not opt into.
