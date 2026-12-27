---
title: "Recognizing OpenGap agents"
sidebar_position: 80
description: "The opt-in @ever-zero/plugin-opengap integration — recognize and run agents authored to the external OpenGap open standard as-is, behind Ever Zero's existing native seams: detection, instructions, skills (verbatim), memory, tools, the agent.yaml bridge, the compliance tier map, and honest support levels."
---

# Recognizing OpenGap agents

Ever Zero can **recognize and run agents authored to the external OpenGap open standard as-is** — no file
moved, no code required — through the opt-in plugin **`@ever-zero/plugin-opengap`**. Ever Zero *integrates* the
standard via its public, git-native conventions (under the standard's own license), the same way
`@ever-zero/deploy-vercel` integrates a deploy target. It is the named **integration** exception to Ever Zero's
native-phrasing rule: the OpenGap standard is named here and in this one plugin, and nowhere in the
native framework.

> **Ever Zero never copies, forks, vendors, or derives from the OpenGap reference runtime/CLI.** It
> *supports* the standard the way an editor supports a file format. The plugin's source imports only
> `@ever-zero/*`, `yaml`, and `node:*` — a CI guard (`pnpm --filter @ever-zero/plugin-opengap lint`) fails the
> build if any native package names the standard or if the plugin ever imports the reference runtime.

This page is the task-oriented integration guide. Its reference companions are the feature
specification `docs/specs/045-opengap-recognition/` (requirements, acceptance scenarios, edge cases,
and the illustrative contract in `contracts/opengap-recognition.ts`) and the plugin's own
`packages/plugins/plugin-opengap/README.md`.

## Opt-in: off by default

OpenGap support is **off by default** — Ever Zero's native `.ever/` path stays the default and a project
that does not select the plugin sees **zero** behavior change. You enable recognition with **one**
line in `ever.yml`:

```yaml
# ever.yml
extensions:
  - opengap # or plugin-opengap / @ever-zero/plugin-opengap — `0 add opengap` installs it
```

The plugin's `apply` predicate gates entirely on this selection. With it absent, nothing is
recognized and no public API changes; selecting it only **adds** the OpenGap convention on top of the
native conventions (additive — nothing is removed or renamed).

## What Ever Zero recognizes (as-is)

When enabled and pointed at an OpenGap repo, the plugin recognizes the standard's conventions **at
their own locations** and binds each onto the existing native consumer — read-only, deterministic, and
byte-identical (a recognized repo is never moved, renamed, rewritten, or deleted):

| OpenGap convention | Recognized as | Strategy |
|---|---|---|
| `agent.yaml` **+** `SOUL.md` | the detection fingerprint (**both** required) | detect |
| `SOUL.md` / `RULES.md` / `DUTIES.md` / `PROMPT.md` / `AGENTS.md` | the native instruction set (041), assembled in the standard's canonical order | recognize |
| `skills/<name>/SKILL.md` | a skill, **copied byte-for-byte** (the `copy` strategy / `skill-copy` artifact) | copy (verbatim) |
| `memory/` (+ substructure) | a source for the existing memory store — **no** schema change | recognize |
| `knowledge/`, `tools/<name>.yaml`, `agents/<name>/`, `hooks/`, `workflows/` | facts bridged onto the existing surfaces | recognize |
| `compliance/` (`risk_tier`) | mapped onto the native risk-tier engine (039) | map |

**The detection fingerprint requires both files.** A lone `agent.yaml` (or lone `SOUL.md`) is reported
as an *incomplete* OpenGap repo — honestly logged, never half-recognized and never a hard error.

### Skills are copied, never generated

`skills/<name>/SKILL.md` uses the **`copy`** strategy: the file is byte-identical to its source on both
recognition and materialization. The plugin never upgrades a copied skill to an AI-generated artifact
— this is the standard's "code never required" philosophy meeting Ever Zero's verbatim-skill rule.

### `memory/` adds no schema

`memory/` (and its `MEMORY.md` / `context.md` / `key-decisions.md` / `memory.yaml` / `daily-log/`
substructure) is recognized as a source for the **existing** memory store. The plugin introduces no
new memory type or schema.

## Code is never required

Recognition produces **no** generated code. On the **native** run path — the default, where no
code-shaped guest runtime is selected — the 037 generation engine is **never entered** and **zero**
artifacts are produced. The agent runs on Ever Zero's native runtime, reading the OpenGap files where they
sit.

Generation happens **only** for an opted-in, code-shaped guest target. In that case the plugin's
deterministic `MaterializationProviderRef` target produces a 1:1 declarative→artifact map
(`tools/<name>.yaml` → a typed tool module) with **no model call**, byte-identical for the same facts.
That output is born **Untrusted** and stays untrusted until the existing policy gate clears it; it is
cached, gitignored, and never written under `.ever/` or over the OpenGap files. A `tools/*.yaml`
sidecar (`.py`/`.sh`/`.js`) is **bring-your-own-code**: used as-is, never clobbered, never required.

## The `agent.yaml` bridge (selection)

`agent.yaml` is read as **declarative facts** (parsed + shape-validated) and **never** transcribed to
an `ever.yml` on disk. The host folds the recognized `model` / `runtime` fields into its
`DeclarativeSelection`; **secrets are referenced by name only**, never inlined or echoed. The kernel
never opens `agent.yaml` — the plugin exposes pure recognizer functions the host calls behind the
opt-in selection.

## The compliance tier map

`compliance/` `risk_tier` (`low | standard | high | critical`) is normalized (the documented `medium`
variant maps to `standard`) and mapped onto Ever Zero's native risk-tier engine (039). The plugin **defines
no tier, framework, or gate** — it maps a tier. SEC is the only honored built-in compliance framework;
every other named framework is reported **`partial`** with a remedy, never silently honored.

## Honest support levels

The plugin never fakes a capability. Its recognition report carries an honest support record: every
**honored** item is one it actually recognizes; every **`partial`** item carries a reason and a
remedy; every **unsupported** subject (e.g. cross-repo `extends`/`dependencies`, which would reach
outside the repo) is **reported**, not silently dropped. You can answer *"did Ever Zero recognize my
OpenGap repo, and which conventions did it honor?"* from the report and from the observability events
the plugin emits on Ever Zero's existing `ObservabilityPoint` (no new telemetry channel is minted).

Several policies are still open `[NEEDS CLARIFICATION]` items, tracked at their decision sites and
routed to Governance (see `spec.md` "Clarifications" and `plan.md` "Complexity & Risks"): the
partial-signal sub-states, the supported standard version(s) and forward-compat policy, the
`extends`/`dependencies` v1 scope, the exhaustive `agent.yaml` field support matrix, the
`ever.yml`-vs-`agent.yaml` precedence, the exact 039 1:1 tier map, and per-guest sidecar handling.

## See also

- `packages/plugins/plugin-opengap/README.md` — the plugin's public surface and develop commands.
- `docs/specs/045-opengap-recognition/` — the full specification, research, and contracts.
- `docs/extending/writing-a-runtime-provider.md` — the native (generic) runtime-provider seam guide.
