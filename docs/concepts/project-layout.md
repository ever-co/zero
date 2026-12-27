---
title: "Project layout & convention recognition"
sidebar_position: 58
description: "How Ever Zero resolves a project's layout — recognizing the .ever/ default, repo-root files, and a plugin-gated filesystem agent/ subtree as-is, with a per-concept ever.yml layout: override — without ever moving a file."
---

# Project layout & convention recognition

Ever Zero resolves a project's **layout** — where each agent concept (instructions, memory, skills,
tools, sub-agents, hooks, workflows, knowledge, channels, schedules) lives — by **recognizing the
folder conventions a repository already uses, exactly as they sit on disk**. A fresh repository
works with zero configuration; an existing one is recognized wherever it keeps its files. Nothing
is ever moved, renamed, or "converted".

This page describes layout recognition in native, generic terms. The behavior is owned by an
always-on native seam — `ProjectLayoutRef` — specified under
`docs/specs/036-agent-layout-recognition/`. The companion page
[Agent layouts & recognition](./agent-layouts.md) frames the same seam from the author's angle;
this page is the concept reference for the resolver itself.

:::note Status: Implemented (spec 036)
`ProjectLayoutRef` is **shipped**. The token is minted in `@ever-zero/core`
(`@ever-zero/core:project-layout`), the read-only recognizer lives under
`packages/core/src/onramp/layout/`, and the kernel holds the frozen `ProjectLayout` it resolves
at boot. The per-concept resolution, the `ever.yml` `layout:` override, and the logged decision
record are all live. Spec 036 is **Implemented** in `docs/specs/README.md`.
:::

## The one-line mental model

> Given a repo `root`, Ever Zero reads it **once at boot**, recognizes the conventions present **as-is
> with no file moving**, and resolves a per-concept source of truth — `.ever/` by default, a
> `ever.yml` `layout:` map to override — logging every choice on the observability point.

```
repo on disk ──▶ detect(root) ──▶ frozen ProjectLayout ──▶ logged decision per concept
```

The resolver is **always on** and there is exactly **one** of it. What varies per project is the
`ProjectLayout` it produces; the resolver itself is never swapped or selected through a
`ever.yml providers:` entry.

## The three recognized conventions

A convention is a *folder shape* the resolver knows how to recognize. Three are recognized, each
detected by its own on-disk signal:

| Convention | Signal on disk | Plugin-gated? |
|---|---|---|
| `ever` | the `.ever/` directory exists | **No** — the default, always recognized |
| `repo-root` | the `agent.yaml` + `SOUL.md` identity pair, **or** any repo-root concept folder (`memory/`, `skills/`, `knowledge/`, …) | **No** |
| `filesystem` | an `agent/` subtree exists **and** a runtime plugin is enabled | **Yes** — opt-in only |

`.ever/` is the namespace Ever Zero owns and the default everywhere. `repo-root` recognizes
instruction/skill/memory/… conventions laid out at the repository root. The `filesystem` `agent/`
subtree implies an executing guest runtime, so it is **plugin-gated** — with no runtime plugin
enabled, a bare `agent/` is left untouched and the resolver falls through to `.ever/`. Recognizing
`.ever/` never needs a plugin; recognizing `agent/` always does. This keeps the OSS-only default
posture: the two credential-free conventions are never gated; only the runtime-implying one is.

There is **no** global "this repo is convention X" flag. Recognition is **per concept** — a repo
can keep `instructions` at the root in `SOUL.md` while keeping `memory` under `.ever/memory/`.

## The `.ever/` default — zero config

A brand-new repository needs no `ever.yml`. Create a `.ever/` tree and Ever Zero recognizes it:

```
memory       -> .ever/memory/         [chosen: dotever]
skills       -> .ever/skills/         [chosen: dotever]
instructions -> .ever/instructions.md [chosen: dotever]
tools        -> (none)                [chosen: default-empty]
```

No `ever.yml` is written, parsed, or required — `configName` resolves to `undefined` and the
`.ever/` defaults apply. The only reasons to add an `ever.yml` are to enable a runtime or to
override layout precedence; both are optional.

## Dual & multi recognition

When a concept is present under more than one convention, recognition surfaces **all** of them:

- **Exclusive concepts** (`instructions`, `memory`, `tools`, `agents`, `hooks`, `workflows`,
  `channels`, `schedules`) resolve to a single binding via precedence — but `locate(concept)`
  still lists every present path so the disagreement is visible. The `memory` concept is the
  canonical *dual* case: `.ever/memory/` wins (it is Ever Zero's own namespace), yet the root `memory/`
  is still listed and read — one binding, two paths.
- **Union concepts** (`skills`, `knowledge` **only**) read **every** present location into one
  binding, `.ever/`-first, with identical ids deduped. Both folders contribute; neither is
  dropped.

```
memory  -> .ever/memory/, memory/        [chosen: dotever]  (dual: both read)
skills  -> .ever/skills/, skills/         [chosen: union]    (.ever/ first, ids dedupe)
```

`resolve(concept)` returns the single authoritative binding; `locate(concept)` returns the full
audit view of every on-disk candidate.

## Precedence + logging

Each concept is resolved independently with a fixed precedence:

> `ever.yml layout:` (config) **>** `.ever/` (dotever) **>** the single present non-`.ever/`
> convention (detected) **>** the `.ever/` default path (default).

With three or more conventions present, the "single present" tier is unreachable — `.ever/` wins
absent an override. Every decision is recorded: the chosen tier, the considered candidates, and an
optional warning. Recognition happens at boot (before the observability point is live), so the
decisions ride on the resolved layout and are emitted on the **existing** `ObservabilityPoint` —
there is no separate layout telemetry channel. The frozen `ProjectLayout` also exposes each
binding's `reason`, so the boot log and any downstream explanation come from **one source**.

## The `ever.yml` `layout:` map — override without moving files

The `layout:` map pins a concept's source of truth. Every key is **optional**; an absent map is a
pure no-op and unset keys auto-detect.

```yaml
# ever.yml
layout:
  instructions: SOUL.md                 # keep the repo-root identity file
  memory:       .ever/memory/           # prefer .ever/ over a root memory/ (resolution only)
  knowledge:    [ .ever/, knowledge/ ]  # union: read both, .ever/ first
  # skills, tools, agents, hooks, workflows, channels, schedules: omitted -> detected defaults
```

An override changes **resolution, never files**. Pinning `memory: .ever/memory/` makes that path
authoritative even when a root `memory/` also exists — and the root folder is left untouched on
disk. If you pin a concept to a path that is **not** present, the override still wins (you asked
for it), but the resolver records an honest warning so the disagreement is visible rather than
silent:

```
memory -> .ever/memory/ [chosen: override]  WARN override target not found on disk
```

The kernel never opens `ever.yml`; the host parses the `layout:` block and threads the parsed
overrides into the resolver as tier-1 `config` precedence.

## Recognition is read-only

Recognition is a local, **read-only** filesystem scan. It needs no model key, no network, and no
secrets. It never moves, renames, deletes, or rewrites a file — the recognizer is handed a
read-only reader and reads file bodies **as data only** (it executes nothing). Running the
resolver against a repository leaves the working tree byte-identical:

```bash
git status --porcelain  # empty after a boot — recognition never writes
```

## Consuming the layout from code

Downstream code never hardcodes folders — it asks the layout. Merging consumers call
`locate(concept)` and read every path; single-source consumers call `resolve(concept)`.

```ts
// A consumer reads paths from the layout, never hardcodes them.
import { ProjectLayoutRef } from '@ever-zero/core';

const layout = ctx.get(ProjectLayoutRef);          // resolved once at boot, frozen

// Dual/union recognition, free: read .ever/memory/ AND memory/ if both present.
for (const b of layout.locate('memory'))
  for (const p of b.paths) await readMemoryFrom(p);

// Single source of truth: .ever/instructions.md OR the repo-root SOUL.md.
const instr = layout.resolve('instructions');
if (instr) await loadInstructions(instr.paths);

// Why did a concept resolve the way it did? (the same reason the boot log records)
console.log(layout.resolve('memory')?.reason);
```

## See also

- [Agent layouts & recognition](./agent-layouts.md) — the author-facing walkthrough.
- `docs/specs/036-agent-layout-recognition/` — the spec, data model, research, and the
  authoritative illustrative contract `contracts/agent-layout-recognition.ts`.
- `docs/specs/036-agent-layout-recognition/quickstart.md` — a creds-free, end-to-end walkthrough.
