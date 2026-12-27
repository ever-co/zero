---
title: "Agent layouts & recognition"
sidebar_position: 53
description: "How Ever Zero recognizes multiple agent layouts and folder conventions as-is — the .ever/ default, dual/multi recognition, and the optional ever.yml layout: override — without ever moving a file."
---

# Agent layouts & recognition

Ever Zero does not make you reorganize a repository to match it. It **recognizes the conventions
you already use, exactly as they sit on disk, and never moves or rewrites a single file**. A
fresh repository works with no configuration at all; an existing one is recognized wherever it
keeps its instructions, memory, skills, tools, sub-agents, hooks, and workflows.

This page describes layout recognition in native, generic terms. The behavior is owned by a
new always-on seam — `ProjectLayoutRef` — specified under
`docs/specs/036-agent-layout-recognition/`.

:::note Status: Implemented (spec 036)
`ProjectLayoutRef` is **shipped** and scans the repo root read-only at boot. The token is minted
in `@ever-zero/core` (`@ever-zero/core:project-layout`), the recognizer lives under
`packages/core/src/onramp/layout/`, and the kernel holds the frozen `ProjectLayout` it produces.
The `ever.yml` `layout:` map and the per-concept resolution described below are all live and
tracked in `docs/specs/036-agent-layout-recognition/`. Everything here is additive: it changes
no existing `.ever/` behavior.
:::

## What gets recognized

Ever Zero resolves a repository **per concept** — instructions, memory, skills, knowledge, tools,
sub-agents, hooks, and workflows are each located independently. Recognition spans three
families of convention, simultaneously:

| Convention | What it is | Recognized |
|---|---|---|
| **`.ever/` tree** | Ever Zero's own namespace — `.ever/{instructions.md, memory/, skills/, agents/, workflows/, state.json, journal/, evals/, kit/, traffic/}` plus a root config file | always on (the default) |
| **Repo-root conventions** | instruction, skill, memory, knowledge, sub-agent, hook, and workflow conventions laid out directly at the repository root | always on |
| **Filesystem agent layout** | a self-contained agent authored as a directory of files under an agent subtree | only when an opt-in runtime provider that runs that layout is enabled |

The first two are recognized on the built-in runtime with **no plugin**. The third — a
self-contained agent directory authored for an external runtime — counts only when the
corresponding opt-in runtime provider is enabled, keeping the default path fully open-source: a
bare agent subtree is otherwise left untouched and resolution falls through to `.ever/`.

Because each concept resolves on its own, a single repository may keep different concepts under
different conventions, and each is found at its own location.

## `.ever/` is the default

When nothing else is present — a greenfield repository with no `ever.yml` `layout:` map and no
recognized non-`.ever/` convention — Ever Zero assumes the **`.ever/` tree**:

```
.ever/
  instructions.md      # the agent's identity and guidance
  memory/              # durable recall
  skills/<name>/SKILL.md
  agents/<name>.md     # sub-agents
  workflows/*.yml
  state.json
  journal/
  evals/
  kit/
  traffic/
ever.yml               # optional — declarative config
```

A brand-new repository therefore needs **no `ever.yml`** to be recognized. More generally,
**`ever.yml` is optional when any layout is detected** — a repository with a recognizable
convention (including the greenfield `.ever/` default) resolves without one; an `ever.yml`
`layout:` map, when present, only refines the result.

## Recognition is dual/multi

Where the same concept exists under more than one recognized root, Ever Zero reads **both** and
combines them deterministically — without moving a file to "merge" them. The clearest example
is memory: durable recall is read from `.ever/memory/` **and** a repo-root `memory/`. (The
memory tool already normalizes a leading `memory/` prefix, so this dual reading is nearly
free.) The same applies to skills, instructions, knowledge, tools, sub-agents, hooks, and
workflows.

When two recognized roots hold the same concept, the combine rule depends on the concept's
shape:

| Concept | Two roots present | Why |
|---|---|---|
| `skills`, `knowledge` | **union** — both read, `.ever/` first | a *set*; skill files are identical (Agent-Skills `SKILL.md`), ids dedupe; grounding already reads every content folder |
| `instructions`, `memory`, `tools`, `agents`, `hooks`, `workflows` | **exclusive** — `.ever/` wins | each needs a single source of truth; two write-roots would be ambiguous |

Exclusive is the safe default; union is reserved for the two set-shaped, deduplicable,
read-only-grounded concepts. (The exact same-name collision rule per concept is being pinned in
`docs/specs/036-agent-layout-recognition/research.md`.)

## Precedence, and it's logged

When more than one convention is present, the choice for each concept is **fixed and logged**,
never a silent guess. The order, per concept, is:

1. an explicit **`ever.yml` `layout:`** entry wins; else
2. the **`.ever/`** location wins; else
3. the **single present** convention is used.

The resolver records and logs which source it chose for each concept and which it shadowed, so
an operator can always answer "why did Ever Zero read instructions from *here*?" without guessing.
With three or more conventions present at once, the rule is unchanged: the "single present" tier
is only reached when exactly one convention exists, so absent a `layout:` entry, `.ever/` wins.

## Configuring the layout: `ever.yml` `layout:`

The active layout is configurable through a `layout:` map in `ever.yml`. Its keys
are concepts; its values select a folder or a named convention. **Every key is optional with a
sane default**, so the map is purely additive — omit it entirely (the common case) and
detection drives everything with `.ever/` as the default.

```yaml
# (A) Greenfield — no layout block. Auto-detect, .ever/ default everywhere.
brand:
  voice: concise, candid
# (no `layout:`)
```

```yaml
# (B) Per-concept override. Each key is independent; omitted keys auto-detect.
layout:
  instructions: SOUL.md              # use a repo-root identity file as instructions
  skills:       repo-root            # keep root skills/ (Agent-Skills, zero translation)
  memory:       .ever/memory/        # resolution only — the root memory/ is never moved
  knowledge:    [ .ever/, knowledge/ ]   # union: read both, .ever/ first
  # tools, agents, hooks, workflows: omitted -> detected defaults
```

Values may be a bare folder (repo-root-relative), a named convention (so the concept resolves
to that convention's standard path), an explicit `{ from: <convention>, path: <folder> }` pair
for a non-standard location, or — for the two union-shaped concepts (`skills`, `knowledge`) — an
ordered list that reads several roots. The `layout:` block is declarative YAML and carries **no
secrets**; it is read as part of the declarative selection the host passes to the kernel (the
kernel never opens `ever.yml` itself), keeping configuration token-driven (Constitution
Principle 9).

## Instruction files at the repository root

Ever Zero recognizes generic root-level instruction conventions — an identity/persona file, a rules
file, a duties file, a prompt-assembly file — alongside a single sectioned `AGENTS.md`, and
assembles them into the agent's instruction set in a **deterministic, documented order** so the
same repository yields the same assembled instructions every run.

A single `AGENTS.md` serves **both roles**: general repository-tooling guidance *and*
served-agent instruction sections. Ever Zero routes the relevant agent-instruction sections of that
one file into instruction assembly — there is no need to duplicate guidance into a second file.

## Recognition is read-only and inert

Resolving a layout is a **read-only, side-effect-free** pass over the repository. It discovers
and normalizes paths and assembles file *content as data*; it never executes an instruction,
script, hook, or skill purely by recognizing it (Constitution Principle 5). Resolution does not
follow a link out of the repository in a way that would read untrusted external content as
instructions, and it never moves, renames, deletes, or rewrites a file to "convert" a
repository — the output is an in-memory resolved layout only, and the repository on disk is
untouched (Principle 1).

Executing a recognized hook, skill, or tool is a separate, gated step — see *Agent security &
trust* for the untrusted-by-default policy gate.

## How it fits the runtime

Layout resolution is a **single always-on seam**, not a selectable one-of-many provider. It is
resolved **once at boot** into a normalized, frozen value that the rest of the runtime consults
*instead of* hard-coding `.ever/` paths. The recognized concepts line up with Ever Zero's existing
primitive model, so a recognized layout feeds the **same** downstream consumers — instruction
assembly, the skills loader, the memory store, the sub-agent registry, and the workflow/hook
surfaces. Recognition supplies *locations*; those consumers are unchanged.

What recognition deliberately does **not** do:

- It does not **run or materialize** any agent on any runtime. Which runtime executes a
  recognized agent is the runtime-provider seam (`docs/specs/035-runtime-provider/`); compiling
  facts into a runtime's required artifacts is the generation/materialization layer
  (`docs/specs/037-generation-layer/`).
- It does not **generate code**. Locating an optional tool or code file is not the same as
  requiring one — the code-free, declarative path remains the default (Principle 1; code is
  never required).
- It does not **re-implement** the consumers it feeds; it supplies their locations only.

## Summary

- Ever Zero recognizes **multiple layouts at once, as-is**, and **never moves a file**.
- **`.ever/` is the default**; `ever.yml` is optional when a layout is detected.
- Recognition is **dual/multi** — set-shaped concepts union, the rest are exclusive with
  `.ever/` winning.
- Precedence is **`ever.yml` `layout:` → `.ever/` → single present**, and the choice is
  **logged**.
- The optional `ever.yml` `layout:` map overrides per concept, with **every key optional**.
- Recognition is **read-only and inert** (Principles 1 and 5) and feeds existing consumers
  through one always-on seam (Principle 8).
