---
title: "OpenGap standard support"
sidebar_position: 4
description: "Recognize and run agents authored to the OpenGap open standard as-is via the opt-in @ever-zero/plugin-opengap — open-standard support behind Zero's native seams, no file moved, no code required."
---

# OpenGap standard support

[OpenGap](https://github.com/open-gitagent/opengap) is an external, open-source, git-native
**open standard** for defining an agent as a directory of declarative files in a git
repository — "clone a repo, get an agent." Zero **supports** that standard the way an editor
supports an open file format: the opt-in `@ever-zero/plugin-opengap` plugin lets Zero **recognize**
a repository authored to OpenGap and **run it on Zero's own native runtime, exactly as it sits
on disk** — no file moved, no code required.

This is **open-standard support, not a fork**. Zero uses only the standard's **public,
documented surface** (its file conventions and its published `agent.yaml` JSON Schema, plus —
for an opt-in run mode — its public CLI). Zero does **not** vendor, copy, import, or derive
from the standard's reference runtime; the standard is integrated under its own license
(MIT / Apache-2.0). Everywhere else in Zero the same capabilities are described in generic,
native terms — only this page, the plugin's package, and its spec name the standard.

:::note Implemented
`@ever-zero/plugin-opengap` ships in the Zero repo (`packages/plugins/plugin-opengap`; spec
`045-opengap-recognition` is **Implemented**), and the three native seams it builds on are also
**Implemented**: layout recognition (`docs/specs/036-agent-layout-recognition/`), the
generation/materialization layer (`docs/specs/037-generation-layer/`), and the runtime provider seam
(`docs/specs/035-runtime-provider/`). Everything here is **additive**: it changes no existing `.ever/`
or native behavior, and it is off unless you select it.
:::

## Why a standard, and why support it

OpenGap fills the **definition layer** for agents: edge standards specify tool calls and
agent-to-agent messaging, while OpenGap specifies *what the agent is* — its identity, rules,
skills, memory, tools, sub-agents, hooks, workflows, and compliance posture — as plain
Markdown and YAML in a git repo. That is complementary to Zero, and Zero already has the three
native seams needed to honor such a layout without inventing a parallel runtime:

- **Layout recognition** (`ProjectLayoutRef`, `docs/specs/036`) — locate each concept wherever
  the repository already keeps it, as-is.
- **Generation / materialization** (`MaterializationProviderRef`, `docs/specs/037`) — compile
  declarative facts into a target runtime's required artifacts on demand, *only* when a
  code-shaped guest is opted in.
- **Runtime provider** (`AgentRuntimeRef`, `docs/specs/035`) — the swappable engine behind the
  Agent; the native runtime is the default.

The plugin contributes **OpenGap-shaped recognition knowledge and one deterministic
materialization target** to those existing seams. It is framed exactly like the
`@ever-zero/deploy-vercel` precedent: a single capability — *standards support* — selected in
`ever.yml`, resolved once at boot by `@ever-zero/kernel`, swappable, **never a fork of the core**
(Constitution **Principle 8**).

## What it recognizes

When the plugin is enabled and an OpenGap repository is **detected** — the standard's required
`agent.yaml` manifest **and** `SOUL.md` identity file are both present — Zero resolves every
recognized concept at its OpenGap location and feeds it to the **same** native consumer Zero
already uses. Recognition supplies *locations and content as data*; it re-implements nothing.

| OpenGap convention | Recognized as | Fed to (native, unchanged) |
|---|---|---|
| `agent.yaml` (manifest; the only schema'd file) | declarative selection facts (model/runtime/skills/tools/agents/compliance) | the declarative selection the host passes to the kernel |
| `SOUL.md` (identity) + `RULES.md` + `DUTIES.md` + `PROMPT.md` + sectioned `AGENTS.md` | instruction sources, in a deterministic documented order | instruction assembly (`docs/specs/041`) |
| `skills/<name>/SKILL.md` | the **identical Agent-Skills format Zero already loads** | the skills loader / catalog — **verbatim, zero-translation** |
| `memory/` (incl. `MEMORY.md` / `context.md` / `key-decisions.md` / `memory.yaml` / `daily-log/`) | a memory source | the existing memory store |
| `knowledge/` | grounding content | grounding |
| `tools/<name>.yaml` (MCP-compatible, JSON-Schema I/O) | a declarative tool definition | the tool model |
| `agents/<name>/` (recursive) or `agents/<name>.md` | sub-agent delegation targets | the sub-agent registry |
| `hooks/` (`hooks.yaml` + scripts; narrative `bootstrap.md` / `teardown.md`) | hook definitions, **as data** | the hook surface |
| `workflows/` | workflow definitions, **as data** | the workflow surface |
| `compliance/` declared `risk_tier` | a risk tier | the native risk-tier engine (`docs/specs/039`) |

Two facts make this cheap rather than a rewrite:

- **Skills are a free win.** OpenGap `skills/<name>/SKILL.md` is the same Agent-Skills standard
  Zero uses, so skill files are loaded **byte-for-byte, verbatim** — never rewritten, never
  AI-processed, never schema-transformed. When a code-shaped guest needs the slot, the file is
  `copy`-strategy materialized (copied, never generated).
- **Memory lines up nearly for free.** Zero's memory tool already normalizes a leading
  `memory/` prefix, so OpenGap's bare `memory/` is recognized for the existing store **without a
  schema change**; the OpenGap substructure files become conventional note paths.

Recognition is **read-only and non-destructive**: after it runs, `git status` is clean —
`agent.yaml`, `SOUL.md`, `skills/`, and every other file are byte-identical. There is **no
"convert to `.ever/`" step**, and the act of recognizing a hook, skill, workflow, or tool
**never executes it** (Constitution **Principle 1**, **Principle 5**).

## Enable it in `ever.yml`

OpenGap support is **opt-in**. The native `.ever/` runtime is the default; a project that does
not name the plugin behaves exactly as it does today. Your `agent.yaml` stays untouched beside
`ever.yml` — it is read as facts, never transcribed.

```yaml
# ever.yml — opt in to OpenGap recognition. The native runtime stays the default.
# Your existing agent.yaml / SOUL.md / skills/ live untouched beside this file.
extensions:
  - "@ever-zero/plugin-opengap"     # enable `opengap` recognition + run on the native runtime
opengap:
  runMode: native              # run the recognized agent natively — no codegen, no credential
  compliance:
    enforce: advisory          # `strict` lets a recognized risk_tier BLOCK via the 039 engine
secrets:
  model: MODEL_API_KEY         # NAME only (Principle 9); used solely if a guest needs AI codegen
```

```bash
0 dev              # boots; the recognized OpenGap agent runs on the native runtime
0 providers list   # lists resolved providers (alias: 0 adapters) + that the opengap convention is contributed
0 why layout       # (proposed) explain which files were recognized, and at what support level
```

- **`runMode: native`** (the default for this plugin) requires **no external runtime, no
  generated code, and no credential** — OpenGap's "code never required" philosophy and Zero's
  Principle 1 coincide exactly. Remove the extension and you are back to plain native Zero.
- **`runMode: materialize`** activates the generation layer (`docs/specs/037`) — used only when
  you *also* select a separate, opt-in **code-shaped guest runtime** that needs typed artifacts.
- **`runMode: standard-cli`** drives the agent through the OpenGap standard's **public CLI** and
  is **environment-gated**: with no toolchain or token discoverable it reports a typed `pending`
  status rather than faking a run. It still **never imports or vendors** the reference runtime.

Secrets are referenced **by name** and resolved from your host secret store or environment —
never stored in `ever.yml` (**Principle 9**).

## Running: native first, code only on demand

How an OpenGap repo runs depends on one question — **does the selected runtime need code?**

- **Native runtime (default).** The recognized declarative facts are assembled and served
  directly. The generation engine is **never entered**; **zero code is generated**. This is the
  fully-OSS, code-free path.
- **A code-shaped guest runtime (opt-in).** Some runtimes' authored unit *is* code (an agent
  that is a TypeScript module, tools that are typed `.ts`). For those, Zero still never requires
  code in your repo. For any artifact such a guest requires that OpenGap expresses
  *declaratively* — for example a `tools/<name>.yaml` with no hand-written implementation — the
  plugin registers a **deterministic materialization target** with `MaterializationProviderRef`.

That target is the **deterministic special case** of Zero's one generation engine: a 1:1
declarative→artifact map (no model call where a 1:1 mapping exists), so its output is
byte-identical for the same facts. It is not a separate, parallel engine — and it gets **no
"deterministic ⇒ trusted" exemption**. Every artifact it produces is born `Untrusted`, must
clear the **eval-gate** (type-check plus the target runtime's own validator, invoked through the
target's public surface) **and** the **policy gate**, and lives only in a gitignored build cache
by default — never under `.ever/`, never among the OpenGap files, never a fact (**Principle 1**,
**Principle 6**, **Principle 10**). For the full pipeline (cache, surgical regeneration,
`0 why <artifact>`, opt-in commit), see `docs/specs/037-generation-layer/`.

A tool implementation you already ship (the standard allows an optional `.py` / `.sh` / `.js`
sidecar beside a `tools/*.yaml`) is treated as **bring-your-own-code**: used as-is where a
target can consume it, never clobbered, never required. The generation path fills only the
missing artifact.

## Compliance: risk tiers, mapped (not re-implemented)

OpenGap declares a **risk tier** in its `compliance/` folder. The plugin **maps** that declared
tier onto Zero's **native risk-tier governance engine** (`docs/specs/039`) so the corresponding
posture applies — the permission-mode default, the gate disposition, and mandatory audit at the
higher tiers. The plugin **maps**; it does not re-implement governance and it defines no tier or
second gate.

Because Zero ships **risk tiers + SEC only**, the plugin honors the
generic risk-tier mechanism and recognizes **SEC**; any other named regulatory framework a repo
declares is reported `partial` with an honest remedy (the mechanism stays extensible — a
framework can ship as a separate `docs/specs/047`-style package). Full Segregation of Duties is
recognized advisory-only for now.

| OpenGap `risk_tier` | Mapped onto Zero | Posture (illustrative) |
|---|---|---|
| `low` | native low tier | permissive default, gate still applies |
| `standard` (normalizes the documented `medium` variant) | native standard tier | standard gate posture |
| `high` | native high tier | stricter gate + mandatory audit |
| `critical` | native critical tier | strictest gate + mandatory audit |

The exact tier-name normalization and the 1:1 mapping are pinned with feature 039; see
`docs/specs/045-opengap-recognition/` and `docs/specs/039-risk-tiers/`.

## Honest support levels — nothing silently dropped

The plugin reports an **honest support level** for every OpenGap convention and `agent.yaml`
field — a typed, attributable **fully / partially / not-yet supported** status surfaced through
the observability surface (and a per-boot `RecognitionReport`). It **never silently drops or
fakes** a convention or field that affects behavior.

- **Unmapped capabilities are `partial`, never dropped.** A hook event with no native
  equivalent (for example `agent_spawn`), or a regulatory framework other than SEC, surfaces as
  `partial` with a remedy — not a silent ignore.
- **`agent.yaml` unknowns are surfaced, not invented.** The standard's schema rejects unknown
  top-level keys (`additionalProperties: false`); the plugin honors what it understands, marks
  the rest advisory/`partial`, and never claims a field it cannot honor.
- **Cred-gated work is reported `pending`, never faked.** The deterministic recognition and
  materialization paths run with **no credentials and no network**; anything that genuinely
  needs a credential (a guest runtime's own validator toolchain, or the `standard-cli` mode) is
  cred-gated and reported pending.

## Boundaries (by design)

- **The seams are owned upstream.** Layout recognition, precedence, and dual/multi resolution
  are `docs/specs/036`; the generation engine, eval-gate, cache, and commit policy are
  `docs/specs/037`; the tier→posture table and the gate are `docs/specs/039`; the runtime seam
  is `docs/specs/035`. This plugin contributes *convention knowledge* and defines none of them.
- **Recognition does not execute.** Locating a hook, skill, workflow, or tool is read-only;
  execution is a separate, gated step behind the policy gate and sandbox.
- **No channels / schedules mapping.** The OpenGap standard defines neither; those concepts are
  left to the native path or another runtime plugin (`docs/specs/038-channels/`).
- **Cross-repo composition is scoped carefully.** `agent.yaml` `extends` / `dependencies` reach
  outside the single repository (a larger trust surface); their v1 handling is an open
  clarification in `docs/specs/045-opengap-recognition/`, not assumed in.
- **Never the default.** OpenGap support activates only when the plugin is selected; absent it,
  the native `.ever/` path is the default and unchanged (OSS-only defaults; additive, never
  remove).

## In short

`@ever-zero/plugin-opengap` is **open-standard support**: turn it on in `ever.yml` and Zero
recognizes a repository authored to the OpenGap open standard **as-is** — `agent.yaml`,
`SOUL.md`, instruction files, `skills/` (verbatim Agent-Skills), `memory/`, `knowledge/`,
`tools/`, sub-agents, hooks, workflows, and a declared risk tier — and runs it on Zero's
**native runtime with no file moved and no code required**. It is opt-in, swappable, built only
on the standard's public surface, and honest about exactly what it supports. The full
specification, the field-by-field support matrix, and the open clarifications live in
`docs/specs/045-opengap-recognition/`.
