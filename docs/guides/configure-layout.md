---
title: "Configure layout in ever.yml"
sidebar_position: 53
description: "How Ever Zero locates each concept on disk — the layout: map, its defaults, precedence, and how Ever Zero recognizes an existing repository tree as-is without moving files."
---

# Configure layout in ever.yml

An Ever Zero project is a repository of **facts**, not code. Before Ever Zero can ground a response or run an agent, it has to know **where each kind of fact lives** on disk: instructions, memory, skills, sub-agents, tools, hooks, and workflows. That mapping is the project **layout**.

This page explains the layout model: the conventions Ever Zero recognizes, the `layout:` map you can put in `ever.yml` to override any of them, the precedence rules when more than one convention is present, and the guarantee that Ever Zero reads an existing tree **as-is** — it never moves or rewrites your files to "convert" a repository.

:::note Status
The `layout:` map and the resolver behind it (the `ProjectLayoutRef` seam) are implemented in `@ever-zero/core` and `@ever-zero/kernel`. The owning specification is `docs/specs/036-agent-layout-recognition/`.
:::

## Concepts, not folders

Ever Zero thinks in **concepts** — identity/instructions, memory, skills, sub-agents, tools, hooks, workflows — and resolves each concept to a location. A *layout convention* is a particular set of default locations for those concepts. The same project can be described by different conventions; Ever Zero's job is to recognize the concepts wherever they sit, not to impose one folder shape.

The default convention is the **`.ever/` tree**: a single top-level `.ever/` directory holds the project's guidance, with `ever.yml` at the repository root.

```text
my-project/
  ever.yml                 # declarative selection + (optional) layout: map
  .ever/
    instructions.md        # identity / guidance
    memory/                # working memory notes
    skills/<id>/SKILL.md   # Agent-Skills
    agents/<name>.md       # sub-agents
    workflows/*.yml        # declarative workflows
    state.json             # machine-written outcomes (not memory)
    journal/               # human teaching log
    kit/  evals/  traffic/
  ...your content...        # any folder of facts Ever Zero grounds in
```

A greenfield project needs nothing more than content plus this `.ever/` tree; `ever.yml` itself becomes optional once a layout is detected (by the `ProjectLayoutRef` resolver).

## The `layout:` map

When your repository does not match the defaults — or you simply prefer different folder names — you describe the actual locations under a top-level `layout:` key in `ever.yml`. Every key is **optional** and falls back to a sane default, so you only specify what differs.

```yaml
# ever.yml  (the layout: map)
layout:
  instructions: .ever/instructions.md   # identity / guidance
  memory: .ever/memory/                 # working-memory notes
  skills: .ever/skills/                 # <id>/SKILL.md (Agent-Skills)
  agents: .ever/agents/                 # sub-agents
  tools: .ever/tools/                   # tool definitions
  hooks: .ever/hooks/                   # lifecycle hooks
  workflows: .ever/workflows/           # declarative workflows
```

A project that keeps its memory at the repository root instead of under `.ever/` only needs the one line it overrides:

```yaml
# ever.yml
layout:
  memory: memory/      # read working memory from ./memory instead of .ever/memory
```

`ever.yml` stays **declarative YAML** — the layout is described, never expressed as code (Principle 1; configuration is `ever.yml`, never an `ever.config.ts`). Like every other selection in `ever.yml`, the values are paths/conventions, and any secrets are referenced **by name only** (Principle 9). The layout map is **additive**: omit it entirely and you get the defaults below.

### Layout keys

The concepts the layout map addresses (all keys optional):

| Key | Concept | Default location | Notes |
|---|---|---|---|
| `instructions` | Identity / guidance assembled into the prompt | `.ever/instructions.md` | The native instructions file. |
| `memory` | Working-memory note space | `.ever/memory/` | Free-form CRUD notes; distinct from `state.json` and `journal/`. |
| `skills` | Agent-Skills | `.ever/skills/<id>/SKILL.md` | `SKILL.md` is the same Agent-Skills format Ever Zero uses natively. |
| `agents` | Sub-agents | `.ever/agents/<name>.md` | Least-privilege sub-agent definitions. |
| `tools` | Tool definitions | `.ever/tools/` | Declarative tool facts (no code required). |
| `hooks` | Lifecycle hooks | (kernel/console hook bus) | A folder of hook files may be bridged to the hook bus (**proposed**). |
| `workflows` | Declarative workflows | `.ever/workflows/*.yml` | Each step is declarative; small workflows may also be authored as Markdown. |

:::tip One instructions file, with sections
Ever Zero reads a **single** repository-level `AGENTS.md` that may carry both general repository-tooling guidance **and** served-agent instruction sections; Ever Zero routes the relevant sections into instruction assembly. Treat `AGENTS.md` as one sectioned file — you do not maintain two competing instruction files for these two audiences.
:::

## Defaults

When you provide no `layout:` map, Ever Zero uses these rules to choose locations:

1. **`.ever/` is the default** when no alternative convention is detected in the tree. A greenfield project resolves every concept under `.ever/`.
2. **Recognition is additive across known locations.** For several concepts Ever Zero reads more than one well-known place. For example, working memory is read from `.ever/memory/` **and** a root `memory/` folder — the memory tool already normalizes a leading `memory/` path prefix, so honoring a bare `memory/` folder is essentially free. The same dual-recognition applies to skills, instructions, tools, sub-agents, hooks, and workflows.
3. **No files are moved.** Recognizing an alternative location never copies, renames, or rewrites anything (see "Recognize an existing tree as-is" below).

These defaults exist so that the common cases — a fresh `.ever/` project, or a repository that simply keeps a few folders at the root — work with **zero** `layout:` configuration.

## Precedence

When a concept could be resolved from more than one place at once, Ever Zero applies a fixed precedence and **logs the choice it made** so the resolution is auditable:

1. **Explicit `ever.yml` `layout:` wins.** If you named a location for a concept, that is authoritative — full stop.
2. **Otherwise `.ever/` wins.** If no override is given and a `.ever/` location exists, it takes precedence over any other detected convention.
3. **Otherwise the single present convention is used.** If neither an override nor a `.ever/` location exists but exactly one other known convention is detected in the tree, Ever Zero uses it.

```text
resolve(concept):
  1. ever.yml layout: <concept>   -> use it          (explicit override)
  2. .ever/<concept>              -> use it           (native default)
  3. the one detected convention  -> use it           (recognize as-is)
  (the resolver LOGS which branch won, for every concept)
```

Because the resolver emits its decision per concept, you can confirm exactly where Ever Zero is reading each kind of fact from — useful when a repository mixes conventions or when you are migrating folder names incrementally.

## Recognize an existing tree as-is

A core property of the layout model: **Ever Zero recognizes your repository the way it already is.** Point Ever Zero at an existing tree and it detects the concepts in place — it does **not** restructure the repository, move files into `.ever/`, or rewrite anything to "convert" the project to a canonical shape.

- **No migration step.** Adoption is detection, not transformation. There is no `convert` that rearranges your folders.
- **Bring your own folders.** If your memory, skills, or instructions already live at conventional root locations, Ever Zero reads them there; override anything unusual with the `layout:` map.
- **Recognition can be simultaneous.** Ever Zero can recognize multiple convention layouts at the same time and read each concept from wherever it actually is, applying the precedence above — still without touching the files.

This keeps adoption low-risk and fully reversible: turning Ever Zero on (or off) changes nothing on disk. It is consistent with the project's facts-first stance — your repository remains a description of the work, and Ever Zero adapts to it rather than the other way around.

## Worked examples

**Greenfield (no `layout:` needed).** A new project with a `.ever/` tree and content folders resolves everything from `.ever/`; you may omit `ever.yml`'s `layout:` map entirely.

**Memory at the root.** A repository that keeps notes in `./memory` overrides one key:

```yaml
# ever.yml
layout:
  memory: memory/
```

**Custom skills location.** A repository that stores skills under `team-skills/` rather than `.ever/skills/`:

```yaml
# ever.yml
layout:
  skills: team-skills/    # each skill remains <id>/SKILL.md
```

In every case the `SKILL.md` (and other) file formats are unchanged — only their *location* is being described. Skills in particular are the Agent-Skills `SKILL.md` format Ever Zero reads natively, so pointing `layout.skills` at an existing folder is zero-translation.

## How this fits the rest of `ever.yml`

The `layout:` map sits alongside the other top-level selections in `ever.yml` (the provider/extension/secret-name selections the kernel consumes). Layout is resolved **once, at boot**, as part of bringing the project up — the same lifecycle stage at which providers are selected and resolved. The layout resolver is **always on**: it is part of locating the project, not an optional plugin you enable.

```yaml
# ever.yml — layout: is one section among the usual selections
layout:                 # where each concept lives (all keys optional)
  memory: memory/
providers:              # which plugin wins for each seam (exactly one each)
  # ...
extensions:             # accumulating extension points
  # ...
secrets:                # names only — never secret values (Principle 9)
  # ...
```

## Summary

- The **layout** is the map from Ever Zero's concepts (instructions, memory, skills, sub-agents, tools, hooks, workflows) to locations on disk.
- The **default** convention is the `.ever/` tree with `ever.yml` at the root; greenfield projects need no `layout:` configuration.
- The **`layout:` map** lets you override any concept's location; every key is optional with a sane default, and it is declarative YAML.
- **Precedence:** explicit `ever.yml` `layout:` → `.ever/` → the single detected convention; the resolver **logs** the branch it chose.
- Ever Zero **recognizes an existing tree as-is** — detection, never transformation. No files are moved, renamed, or rewritten to adopt Ever Zero.

For the design substance and the resolver contract, see the project-layout specification under `docs/specs/`.
