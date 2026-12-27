---
title: Project layout resolution
sidebar_position: 52
description: "How Ever Zero recognizes a repository's layout as-is via the always-on ProjectLayoutRef seam — per-concept lookup, fixed logged precedence, and the optional ever.yml layout: map."
---

Ever Zero reads a repository **exactly as it sits on disk and never moves or rewrites a file to
"convert" it.** Whether a repo is a pristine `.ever/` tree, uses repo-root instruction and
skill conventions, or mixes both, Ever Zero finds your instructions, memory, skills, tools,
sub-agents, hooks, and workflows wherever you actually keep them. This recognition rides a
single always-on native seam, **`ProjectLayoutRef`**, which resolves the layout **once at
boot** into a frozen `ProjectLayout` value that the rest of the runtime consults instead of
hard-coding `.ever/` paths.

This page describes how that seam recognizes a layout, how it picks one source when several
are present (precedence), and how the optional `ever.yml` `layout:` map lets you point a
concept at a non-standard folder. The authoritative source is the feature spec under
`docs/specs/036-agent-layout-recognition/` (`spec.md`, `data-model.md`, and
`contracts/agent-layout-recognition.ts`).

:::note Status: Implemented (spec 036)
`ProjectLayoutRef` is **shipped**. The always-on native resolver scans the repo root read-only
at boot into a frozen `ProjectLayout` value. The token is minted in `@ever-zero/core`
(`@ever-zero/core:project-layout`), the recognizer lives under `packages/core/src/onramp/layout/`,
and the kernel holds the `resolvedLayout` that later phases consult. Spec 036 is marked
**Implemented** in `docs/specs/README.md`. The remaining detail on this page describes that
shipped seam.
:::

## What `ProjectLayoutRef` is

`ProjectLayoutRef` is a **new always-on native seam** — a token plus a single resolver — that,
at boot, inspects the repository root and the parsed `ever.yml` selection and produces a
**`ProjectLayout`**: a normalized, read-only, per-concept view of where everything lives.

It differs from the other seams in one important way. Most Ever Zero seams (the Git host, the model
vendor, the render kit, the deploy target) are **winner-take-all providers** — exactly one
implementation wins per environment, selected by token in `ever.yml`. `ProjectLayoutRef` is
**not** one of those. There is exactly **one** resolver and **no plugin behind it**; it is
always on. What varies per project is the `ProjectLayout` the one resolver produces, not which
resolver runs. This keeps it faithful to Principle 8 (everything is swappable except the fixed
substrate) while making layout recognition part of the substrate's boot path rather than an
opt-in choice.

Resolution is **read-only and side-effect-free over the filesystem**. The resolver walks the
root to recognize markers and assembles file *content as data* — it never writes, renames, or
deletes a file, never reaches the network, and never reads a secret. It is the one component
that reads the entire repo root on every boot, so it declares the strictest least-privilege
posture in the system (Principle 9):

| Capability | Value | Why |
|---|---|---|
| `filesystem.read` | `['<root>/**']` | read-only walk of the root to recognize markers |
| `filesystem.write` | `[]` | the resolver never writes, renames, or "converts" — no file is ever moved |
| `network` | `[]` | recognition is a local, side-effect-free read |
| `secrets` | `[]` | layout reads *structure*, never credentials |

Recognition reads files as **data**, never as commands. An instruction, hook, or skill body
discovered through layout recognition is **not executed by the act of recognizing it** (Principle
5); execution remains gated by the policy gate elsewhere. A symlink must not cause untrusted
external content to be read as instructions.

## The three recognized conventions

Three families of convention are recognized natively and **simultaneously**:

| Convention | What it is | Fingerprint marker | Plugin-gated? |
|---|---|---|---|
| `ever` | the `.ever/` tree — Ever Zero's own namespace; the **default** | a `.ever/` dir OR a root config file | no (always on) |
| `repo-root` | instruction / skill / memory / knowledge / sub-agent / hook / workflow conventions laid out directly at the repository root | a root identity-file pair (an identity file plus a manifest) | no (always on) |
| `filesystem` | a self-contained filesystem agent layout under an `agent/` subtree | an `agent/` dir with an entry module | **yes** — only when an external runtime plugin is enabled |

The `ever` and `repo-root` conventions are recognized on the native runtime with **no plugin**.
The `filesystem` convention (an agent authored as a directory of code-bearing files under an
`agent/` subtree) counts **only when an external runtime plugin is enabled** — this preserves
the OSS-only-default rule: a bare `agent/` subtree is otherwise left untouched and the resolver
falls through to `.ever/`. Naming and running any specific external runtime belong to the
runtime seam and the opt-in integration-plugin specs, not here.

The `.ever/` tree is the default greenfield shape:

```
.ever/
  instructions.md     # identity / instructions
  memory/             # the Agent's durable recall
  skills/             # <name>/SKILL.md (Agent-Skills, used verbatim)
  agents/             # <name>.md sub-agents
  workflows/          # *.yml step DAGs
  state.json          # machine outcomes
  journal/            # human teaching
  evals/              # golden cases
  kit/                # the typed render kit
  traffic/            # request/usage facts
ever.yml              # declarative selection (optional when a layout is detected)
```

## Per-concept resolution

Recognition resolves **per concept** — instructions, memory, skills, knowledge, tools,
sub-agents, hooks, and workflows are each located **independently**. A repo may keep different
concepts under different conventions, and each is found at its own location. The closed set the
resolver binds, and where each concept lives under each convention:

| Concept | `.ever/` (default) | repo-root convention | filesystem (`agent/`) |
|---|---|---|---|
| `instructions` | `.ever/instructions.md` | a root identity file (+ rules / duties / prompt files) | `agent/instructions.md` |
| `memory` | `.ever/memory/` | `memory/` (+ substructure) | (runtime state primitive) |
| `skills` | `.ever/skills/<n>/SKILL.md` | `skills/<n>/SKILL.md` | `agent/skills/` |
| `tools` | a tool extension point / YAML | `tools/<n>.yaml` (+ optional impl) | `agent/tools/` |
| `agents` | `.ever/agents/<n>.md` | `agents/<n>/` or `agents/<n>.md` | `agent/subagents/` |
| `hooks` | the kernel/console hook bus | `hooks/` (yaml + md) | `agent/hooks/` |
| `workflows` | `.ever/workflows/*.yml` | `workflows/*.{yaml,md}` | (durable-exec primitive) |
| `knowledge` | any content folder | `knowledge/` (+ `index.yaml`) | (n/a) |

The first eight are the core `ever.yml` `layout:` keys (see below). Two more concepts —
`channels` and `schedules` — are also bound for runtime interplay but are rarely overridden.

Skills deserve a callout: a `SKILL.md` is the same Agent-Skills format wherever it sits, so a
recognized `skills/` folder feeds the **same** skills loader **verbatim, with zero translation**.
Recognition supplies *locations only*; the consumers it feeds — instruction assembly, the skills
loader, the memory store/tool, the sub-agent registry, and the workflow/hook surfaces — are
unchanged and owned by their own features.

### The `ProjectLayout` value

The frozen value downstream consumers read instead of hard-coding `.ever/` strings:

```ts
// Illustrative TypeScript, not an implementation. See
// docs/specs/036-agent-layout-recognition/contracts/agent-layout-recognition.ts
interface ProjectLayout {
  readonly root: string;                      // === the kernel's existing `root`
  readonly detected: readonly Convention[];   // every convention found on disk
  /** ALL bindings for a concept (>1 = dual/multi). Merging consumers use this. */
  locate(concept: Concept): readonly LayoutBinding[];
  /** The single authoritative binding (precedence applied). */
  resolve(concept: Concept): LayoutBinding | undefined;
}

interface LayoutBinding {
  readonly concept: Concept;
  readonly root: string;
  readonly convention: Convention;            // which convention won for THIS concept
  readonly paths: readonly string[];          // resolved fact-paths; >1 = dual recognition
  readonly source: LocationSource;            // which precedence tier chose it
  readonly reason: string;                    // human-readable why (backs logs + `0 why`)
}
```

`ProjectLayout.root` **is** the kernel's existing `root` — the seam adds a per-concept view *on
top of* today's single-path concept; it does not redefine or replace it (additive, never
remove). The object is **frozen after boot**, so the hot path never re-scans the filesystem.

Two lookups act over it: `locate(concept)` returns **all** bindings (used by consumers that
merge dual/multi sources), while `resolve(concept)` returns the **single authoritative** binding
after precedence is applied. Precedence orders the candidate list for `resolve()`; it never
truncates what `locate()` returns.

## Precedence

When more than one convention is present, the source for each concept is chosen by a **fixed,
logged** precedence. For each concept, the order is:

1. **An explicit `ever.yml` `layout:` entry wins** (precedence tier `config`).
2. **Else `.ever/` wins** (tier `dotever`).
3. **Else the single present convention is used** (tier `detected`).
4. **Else the greenfield `.ever/` default path** (tier `default`).

This means a **greenfield repo needs no `ever.yml`** — with neither a `layout:` map nor any
non-`.ever/` convention present, the `.ever/` tree is assumed by default and the repo is
recognized as-is. More broadly, **`ever.yml` is optional when a layout is detected**: a repo
with any recognizable convention (including the greenfield `.ever/` default) resolves without a
`ever.yml`, and a `layout:` map only *refines* the result when present.

The "single present" tier (3) is only reached when **exactly one** convention exists. When
**two or more** are present and no `layout:` entry applies, `.ever/` wins (tier 2). For example,
with `.ever/`, a repo-root convention, and an `agent/` subtree all present, `.ever/` is chosen
for any concept lacking an explicit override.

Every choice is **logged and observable** (`NFR-007`). The resolver emits a structured record —
what it detected, what it chose per concept, and what it shadowed — so an operator can answer
"why did Ever Zero read instructions from *here*?" without guessing. That decision record is emitted
on the existing observability point, so the boot trace comes from **one source** (Principle 7).
The event, one per concept at resolve time:

```ts
// One event per concept, at resolve time, on the existing observability point.
obs.emit({
  name: 'ever.layout.binding',
  concept: 'memory',
  convention: 'ever',            // which convention won
  path: '.ever/memory/',
  source: 'dotever',             // config | dotever | detected | default
  alternatives: ['memory/'],     // dual / conflict candidate paths
  overridden: false,             // true when source === 'config'
});
```

## Dual / multi recognition

Recognition is **dual/multi by design**: where the same concept exists under more than one
recognized root, both are recognized and combined **deterministically, with no file moved to
merge them**. The canonical example is memory — recall is read from `.ever/memory/` **and** a
root `memory/`. (This is nearly free: the memory tool already normalizes a leading `memory/`
path prefix, so accepting a root `memory/` requires almost no new machinery.) The same dual
reading applies to skills, instructions, tools, sub-agents, hooks, and workflows.

When the same concept is present under two roots, whether they **union** (both visible) or the
higher-precedence root **shadows** the lower depends on the *shape* of the concept:

| Concept | When both `.ever/` and another convention exist | Rationale |
|---|---|---|
| `skills` | **union** (both read, `.ever/`-first) | a *set*; `SKILL.md` is identical; ids dedupe |
| `knowledge` | **union** (both read, `.ever/`-first) | grounding already reads *all* content folders |
| `memory` | **exclusive** (`.ever/` wins) | one CRUD note-space; two write-roots are ambiguous |
| `instructions` | **exclusive** (`.ever/` wins) | a single canonical identity |
| `tools`, `agents`, `hooks`, `workflows` | **exclusive** (`.ever/` wins) | each needs one source of truth |

Exclusive is the safe default; **union is reserved for the two set-shaped, dedup-able,
read-only-grounded concepts** (skills and knowledge). Resolution is **deterministic**: given the
same repo and the same `ever.yml`, the same per-concept sources, the same merge order, and the
same logged decisions every time.

A single root `AGENTS.md` may carry **both** general repo-tooling guidance **and** served-agent
instruction sections. Recognition treats it as one **sectioned** file: the relevant
agent-instruction sections are routed into instruction assembly **without duplicating them into
a second file**. The recognized root instruction conventions (an identity file, a rules file, a
duties file, a prompt-assembly file, and the sectioned `AGENTS.md`) are assembled in a
**deterministic, documented order** so the same repo yields the same instructions across runs.

## The `ever.yml` `layout:` map

The active layout is configurable through an **optional** `ever.yml` `layout:` map whose **keys
are concepts** and whose **values select a folder or convention**. **Every key is optional with
a sane default**, so the map is purely additive — omit it entirely (the common case) and
detection drives everything with `.ever/` as default. It is declarative YAML, so Principle 1
holds (no `ever.config.ts`). The `layout:` block is consumed as part of the **declarative
selection the host passes to the kernel** — the host parses `ever.yml`, exactly as it parses
`providers` and `extensions`; the kernel never opens `ever.yml` itself.

Accepted value forms for each concept key:

| YAML value | Meaning |
|---|---|
| `"memory/"` | a folder, repo-root-relative |
| `ever` \| `repo-root` \| `filesystem` | a named convention → that concept's path |
| `{ from: repo-root, path: m/ }` | explicit convention + non-standard path |
| `[ .ever/, knowledge/ ]` | an ordered list = additive **union** (only `skills` / `knowledge`) |
| *absent* | auto-detect (precedence applies) |

A bare path infers its convention from the concept's known paths: a path under `.ever/...` is
`ever`; one equal to the repo-root path is `repo-root`; one under `agent/` is `filesystem`;
anything else is honored as a free-form path (the explicit override always wins).

Greenfield — the common case is **no `layout:` block at all**:

```yaml
# Auto-detect everything; .ever/ is the default. No layout: block needed.
brand:
  voice: concise, candid
```

Per-concept override — keep repo-root identity and skills, opt memory into `.ever/`, union
knowledge across both:

```yaml
layout:
  instructions: SOUL.md                  # use the repo-root identity file as instructions
  skills:       repo-root                # keep root skills/ (Agent-Skills, zero-translation)
  memory:       .ever/memory/            # prefer .ever/memory/ — resolution only, never moved
  knowledge:    [ .ever/, knowledge/ ]   # union: read both, .ever/ first
  # tools, agents, hooks, workflows: omitted -> detected defaults
```

Set keys override those concepts; **every unset key falls back to the default precedence**
(`.ever/` → single present), which is what makes the map additive. Pointing a concept at a
folder is **resolution only** — the named folder is read where it sits and is **never moved** to
match Ever Zero.

## A worked example

A mixed repo: repo-root instruction conventions, *plus* a `.ever/memory/`, *plus* a root
`memory/` and a root `skills/`. How the resolver binds each concept:

| Concept | Convention | Path(s) | Source | Reason (logged) |
|---|---|---|---|---|
| `instructions` | `repo-root` | the root identity file | `detected` | no `.ever/instructions.md`; root identity pair present |
| `memory` | `ever` | `.ever/memory/`, `memory/` | `dotever` | `.ever/` wins; root `memory/` merged (dual) |
| `skills` | `ever` | `.ever/skills/`, `skills/` | `dotever` | `SKILL.md` both sides; merged verbatim (union) |
| `workflows` | `repo-root` | `workflows/` | `detected` | no `.ever/workflows/`; root `workflows/` present |
| *(config)* | `ever` | `ever.yml` | `dotever` | root config file found |

`instructions` resolves to the repo-root identity file (no `.ever/instructions.md` exists, so
tier 3 applies). `memory` is **exclusive** so `.ever/memory/` wins, but the root `memory/` is
still surfaced via `locate()` and merged by the memory consumer. `skills` is **union** so both
`SKILL.md` sets are read, `.ever/`-first, ids deduped. Throughout, **no file is moved, renamed,
deleted, or rewritten** — the only output is the in-memory `ProjectLayout`.

## Where this sits in the boot path

Layout resolution runs **once, early, before provider and runtime selection** — the resolved
`ProjectLayout` is what later phases consume. It is cached as a `LayoutResolution` for the
process lifetime; its `configName` is `'ever.yml'` when a root config file was found and
`undefined` for a detected or greenfield repo with no config file — the operational meaning of
"`ever.yml` is optional when a layout is detected."

`ProjectLayout` is **runtime-agnostic and additive**. It describes *where each concept lives* in
generic terms, without naming or assuming any specific external framework, and without changing
existing `.ever/` behavior for repos that already use it. Recognizing a layout is **not** running
it: the runtime seam (lifecycle, sessions, channels, schedules) and the opt-in guest-runtime
integration plugins that *run* a recognized agent are their own specs, and the
generation/materialization layer that compiles facts into a runtime's required artifacts
(including code) is a separate spec. A `.ts` file a runtime later materializes from a recognized
`tools/<n>.yaml` is a **build artifact, never a fact** (Principle 1) — recognition reads facts;
emission is the generation layer's job. This seam stops at producing `ProjectLayout`.

## See also

- **`docs/specs/036-agent-layout-recognition/`** — the owning feature: `spec.md` (FR-001..FR-016,
  NFR-001..NFR-008, CON-001/CON-002), `data-model.md` (the full entity model), and
  `contracts/agent-layout-recognition.ts` / `.schema.json` (the illustrative seam + the
  runtime-validated `layout:` payload).
