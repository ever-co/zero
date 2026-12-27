# Data Model: Agent layout & convention recognition (dual/multi)

**Spec**: ./spec.md · **Plan**: ./plan.md · **Contracts**: ./contracts/

> The entities, types, and config shapes this feature introduces. All are **proposed** — the
> only layout concept in the repos today is `KernelOptions.root`
> (`packages/kernel/src/config/select.ts`); `.ever/` is *declared* but never *scanned*
> (`packages/core/src/onramp/dotever.ts`). Names are indicative; the authoritative
> illustrative shapes are in `contracts/agent-layout-recognition.ts` and the runtime-validated
> override shape is in `contracts/agent-layout-recognition.schema.json`. Phrasing is generic
> and native throughout (no external product names; concrete external-convention mappings are
> feature 045).

## 1. Overview

Layout recognition resolves, for each *concept* (instructions, memory, skills, …), **which
folder(s)** on disk are the source of truth, across three recognized conventions, with `.ever/`
as the default and an `ever.yml` `layout:` map as the override. The model has four nouns:

| Entity | What it is | Lifetime |
|---|---|---|
| `Convention` | one of the recognized layout conventions (`ever` / `repo-root` / `filesystem`) | constant |
| `LayoutBinding` | one resolved binding: *which* convention won for *one* concept, *where*, *why* | per boot |
| `ProjectLayout` | the frozen, read-only per-concept view the whole boot consumes | process lifetime |
| `LayoutResolution` | the cached result of `detect(root)` (layout + config name + overrides) | process lifetime |

Two functions act over them: `LayoutResolver.detect(root)` (the always-on scan) and the
per-concept lookups `ProjectLayout.locate(concept)` (all bindings) and `resolve(concept)`
(the single authoritative binding). See `contracts/agent-layout-recognition.ts`.

DIAGRAM: repo root => LayoutResolver.detect(root) => ProjectLayout (frozen) => locate/resolve(concept) => primitive loaders

## 2. Enumerations

### 2.1 `Convention` — the three recognized layouts (generic)

| Value | Meaning (native, generic) | Fingerprint marker | Plugin-gated? |
|---|---|---|---|
| `ever` | the `.ever/` tree — Ever Zero's own namespace; the **default** | a `.ever/` dir OR a root config file | no (always on) |
| `repo-root` | instruction/skill/memory/… conventions laid out directly at the repo root | `agent.yaml` **and** `SOUL.md` at root (required pair) | no (always on) |
| `filesystem` | a self-contained filesystem agent layout under an `agent/` subtree | an `agent/` dir with an entry module | **yes** — only when an external runtime plugin is enabled |

`ever` and `repo-root` are recognized on the native runtime with no plugin. `filesystem` counts
only when a runtime plugin is enabled (FR — OSS-only default; a bare `agent/` is otherwise left
untouched and the resolver falls through to `.ever/`).

### 2.2 `Concept` — the closed set the resolver binds

| Concept | `.ever/` (default) | repo-root convention | filesystem (`agent/`) | `layout:` key? |
|---|---|---|---|---|
| `instructions` | `.ever/instructions.md` | `SOUL.md` (+`RULES.md`,`DUTIES.md`,`PROMPT.md`) | `agent/instructions.md` | yes |
| `memory` | `.ever/memory/` | `memory/` (+substructure) | (runtime state primitive) | yes |
| `skills` | `.ever/skills/<n>/SKILL.md` | `skills/<n>/SKILL.md` | `agent/skills/` | yes |
| `tools` | `ToolPoint`/YAML | `tools/<n>.yaml` (+impl) | `agent/tools/` | yes |
| `agents` | `.ever/agents/<n>.md` | `agents/<n>/` or `agents/<n>.md` | `agent/subagents/` | yes |
| `hooks` | kernel/console hook bus | `hooks/` (yaml+md) | `agent/hooks/` | yes |
| `workflows` | `.ever/workflows/*.yml` | `workflows/*.{yaml,md}` | (durable-exec primitive) | yes |
| `knowledge` | any content folder | `knowledge/` (+`index.yaml`) | (n/a) | yes |
| `channels` | (none — roadmap) | (n/a) | `agent/channels/` | yes |
| `schedules` | `ever.yml schedule:` | (n/a) | `agent/schedules/` | yes |

The first eight are the core `layout:` keys (FR — override surface). `channels`/`schedules` are
also bound for runtime interplay (v2) but are rarely overridden. Paths trace to the design per-concept matrix; `.ever/` paths trace to `dotever.ts`.

### 2.3 `LocationSource` — which precedence tier chose a binding

| Value | Meaning |
|---|---|
| `config` | an explicit `ever.yml` `layout:` entry chose it (precedence tier 1) |
| `dotever` | the `.ever/` location provided it (precedence tier 2) |
| `detected` | the single present non-`.ever/` convention provided it (precedence tier 3) |
| `default` | greenfield fallback to the `.ever/` default path (precedence tier 4) |

`source` is the audit field a reviewer reads to understand *why* a path won; it is emitted in
the decision record (§5) and shown by `0 why layout`.

## 3. Core entities

### 3.1 `LayoutBinding` — one resolved binding

| Field | Type | Notes |
|---|---|---|
| `concept` | `Concept` | the concept this binding is for |
| `root` | `string` | absolute repo root this binding is under (`=== KernelOptions.root`) |
| `convention` | `Convention` | which convention won for THIS concept |
| `paths` | `readonly string[]` | resolved fact-paths; **>1 = dual recognition** (e.g. `.ever/memory/` + `memory/`) |
| `source` | `LocationSource` | which precedence tier chose it (audit hook) |
| `reason` | `string` | human-readable why (raw material for logging + `0 why`) |

A `LayoutBinding` is the unit of dual recognition: memory yields one binding whose `paths` has
both `.ever/memory/` and `memory/`; the consuming loop reads each path. `reason` is a
free-form, stable explanation string (e.g. `".ever/ present wins; root memory/ merged (dual)"`).

### 3.2 `ProjectLayout` — the frozen per-concept view

| Member | Signature | Notes |
|---|---|---|
| `root` | `string` | `=== KernelOptions.root`; unchanged from today's single-path concept |
| `detected` | `readonly Convention[]` | every convention found on disk |
| `locate(concept)` | `(c: Concept) => readonly LayoutBinding[]` | ALL bindings (dual/multi); merging consumers use this |
| `resolve(concept)` | `(c: Concept) => LayoutBinding \| undefined` | single authoritative binding (precedence applied) |

`ProjectLayout.root` *is* `KernelOptions.root` — the seam adds a per-concept view **on top of**
the existing single-path concept; it does not redefine or replace it (additive; never-remove).
The object is frozen after boot.

### 3.3 `LayoutResolver` and `LayoutResolution`

| Entity | Field / method | Type | Notes |
|---|---|---|---|
| `LayoutResolver` | `detect(root)` | `(root: string) => Promise<DetectResult>` | pure over the filesystem: read-only, no writes, no network |
| `DetectResult` | `root` | `string` | the scanned root |
| | `detected` | `readonly Convention[]` | all conventions present, AS-IS |
| | `chosen` | `ProjectLayout` | precedence + override applied |
| `LayoutResolution` | `layout` | `ProjectLayout` | frozen; consumed by all later phases |
| | `configName` | `string \| undefined` | e.g. `'ever.yml'` (`ROOT_CONFIG_NAME`) or `undefined` (config optional) |
| | `overridden` | `readonly Concept[]` | concepts set by `ever.yml` `layout:` |

`configName` being `undefined` is the operational meaning of "`ever.yml` is optional when a
layout is detected": a greenfield or detected repo boots with no config file.

## 4. Config shapes — the `ever.yml` `layout:` map (proposed)

The override is one proposed addition to `ever.yml`: a `layout:` map keyed by concept. **All
keys optional, sane defaults** — omit it entirely (the common case) and detection drives
everything with `.ever/` as default. It is declarative YAML, so P1 holds (no `ever.config.ts`).

### 4.1 Value forms

| YAML value | Meaning | Normalizes to (`LayoutEntry.locations`) |
|---|---|---|
| `"memory/"` | a folder, repo-root-relative | `[{ convention: inferred, path: "memory/", source: override }]` |
| `ever` \| `repo-root` \| `filesystem` | a named convention → that concept's path | `[{ convention, path: <concept path>, source: override }]` |
| `{ from: repo-root, path: m/ }` | explicit convention + nonstandard path | `[{ convention: repo-root, path: "m/", source: override }]` |
| `[ .ever/, knowledge/ ]` | ordered list = additive **union** (only `skills`/`knowledge`) | two entries, ordered, `.ever/` first |
| *absent* | auto-detect (precedence §5) | resolved by detection |

Convention inference for a bare path uses the concept's known paths (table §2.2): a path under
`.ever/...` → `ever`; equal to the repo-root path → `repo-root`; under `agent/` → `filesystem`;
anything else → `ever` provenance with a free-form path (still honored — the override always
wins).

### 4.2 `LayoutEntry` / `Location` (normalized internal shape)

| Type | Field | Type | Notes |
|---|---|---|---|
| `LayoutEntry` | `concept` | `Concept` | one of the eight+ keys |
| | `locations` | `readonly Location[]` | 1 = exclusive; >1 = union |
| `Location` | `convention` | `Convention` | for logging + provenance |
| | `path` | `string` | repo-root-relative |
| | `source` | `'override' \| 'detected' \| 'default'` | mirrors `LocationSource` tiers |

Every YAML value is normalized to a `LayoutEntry` before precedence runs. See
`contracts/agent-layout-recognition.schema.json` for the runtime-validated `layout:` payload.

### 4.3 Example `layout:` blocks

```yaml
# (A) Greenfield — NO layout block. The common case: auto-detect, .ever/ default.
brand:
  voice: concise, candid
# (no `layout:`) -> everything auto-detects -> .ever/ defaults everywhere.
```

```yaml
# (B) Per-concept override — keep repo-root identity + skills, opt memory into .ever/.
layout:
  instructions: SOUL.md          # use the repo-root identity file as instructions
  skills:       repo-root        # keep root skills/ (Agent-Skills, zero-translation)
  memory:       .ever/memory/    # override a root memory/ -> resolution only, never moved
  knowledge:    [ .ever/, knowledge/ ]   # union: read both, .ever/ first
  # tools, agents, hooks, workflows: omitted -> detected defaults
```

## 5. The decision record (observability shape)

Every `resolve` decision emits exactly one structured event on the existing
`ObservabilityPoint` (`{name, emit}`), and the same record backs `0 why layout`.

### 5.1 `LayoutDecision`

| Field | Type | Notes |
|---|---|---|
| `concept` | `Concept` | the concept resolved |
| `chosen` | `'override' \| 'dotever' \| 'repo-root' \| 'filesystem' \| 'default-empty'` | the precedence outcome |
| `locations` | `readonly Location[]` | the winning location(s) (≥1) |
| `considered` | `readonly Location[]` | every candidate seen on disk |
| `warning` | `string \| undefined` | set on override-vs-disk mismatch or ambiguous-convention |

### 5.2 Emitted event

```ts
// PROPOSED — one event per concept, at resolve time, on the existing ObservabilityPoint.
obs.emit({
  name: 'ever.layout.binding',
  concept: 'memory',
  convention: 'ever',                    // which convention won
  path: '.ever/memory/',
  source: 'dotever',                     // config | dotever | detected | default
  alternatives: ['memory/'],             // dual/conflict candidates
  overridden: false,                     // true when source === 'config'
});
```

### 5.3 A worked resolution table (mixed repo: repo-root convention + a `.ever/memory/`)

| concept | convention | path | source | reason (logged) |
|---|---|---|---|---|
| instructions | repo-root | `SOUL.md` | detected | no `.ever/instructions.md`; root identity pair present |
| memory | ever | `.ever/memory/`, `memory/` | dotever | `.ever/` wins; root `memory/` merged (dual) |
| skills | ever | `.ever/skills/`, `skills/` | dotever | `SKILL.md` both sides; merged verbatim (union) |
| workflows | repo-root | `workflows/` | detected | no `.ever/workflows/`; root `workflows/` present |
| config | ever | `ever.yml` | dotever | `ROOT_CONFIG_NAME` found |

## 6. Precedence & dual/union semantics (summary table)

| Concept | When both `.ever/` and a foreign convention exist | Rationale |
|---|---|---|
| `memory` | **exclusive** (`.ever/` wins) | one CRUD note-space; two write-roots are ambiguous |
| `skills` | **union** (both read, `.ever/`-first) | a *set*; `SKILL.md` identical; ids dedupe |
| `knowledge` | **union** (both read, `.ever/`-first) | grounding reads *all* content folders already (P5) |
| `instructions` | **exclusive** (`.ever/` wins) | single canonical identity |
| `tools`, `agents`, `hooks`, `workflows` | **exclusive** (`.ever/` wins) | need one source of truth |

Precedence orders the candidate list for `resolve()`; it never truncates `locate()`. The total
order (per concept): explicit `ever.yml layout:` → `.ever/` → single present convention →
`.ever/` default path. Exclusive is the safe default; union is opt-in-by-nature only for the
two set-shaped, dedup-able, read-only-grounded concepts.

## 7. Posture (least-privilege capability shape)

| Capability | Value | Why |
|---|---|---|
| `filesystem.read` | `['<root>/**']` | read-only walk of the root to recognize markers |
| `filesystem.write` | `[]` | the resolver never writes, renames, or "converts" — no-file-moving enforced here |
| `network` | `[]` | recognition is a local, side-effect-free read |
| `secrets` | `[]` | layout reads *structure*, never credentials (P9) |

This is the strictest posture in the system, because `ProjectLayoutRef` is the one component
that reads the *entire* repo root on every boot (NFR — Principle 9).

## 8. Relationships & invariants

- `ProjectLayout.root === KernelOptions.root` — additive view on top of the existing single
  path; absence of a `layout:` block is a no-op for every existing repo.
- `locate(concept).length >= resolve(concept) ? 1 : 0` — `resolve` returns one of the bindings
  `locate` returns (precedence applied); `locate` is never truncated by precedence.
- `LayoutResolution.configName === undefined` ⟺ a detected/greenfield repo with no config file
  (the "code never required / config optional" invariant).
- A generated artifact a runtime later materializes (a `.ts` derived from a recognized
  `tools/<n>.yaml`) is a **build artifact, never a fact** — recognition reads facts; emission is
  the generation layer's job (P1). This model owns recognition only.
