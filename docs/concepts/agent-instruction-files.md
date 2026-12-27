---
title: Instruction files & AGENTS.md
sidebar_position: 54
description: "The instruction-layer files Ever Zero recognizes natively — identity, rules, duties, prompt-template, and the unified sectioned AGENTS.md — and the deterministic order they fold into the Agent's prompt."
---

# Instruction files & AGENTS.md

An Ever Zero repo is a description of a business **and** of the agent that speaks for it — written as
facts, not code. Part of that description is the **instruction layer**: a small, fixed family of
declarative Markdown files that shape *who the Agent is* and *how it must behave*. Ever Zero recognizes
these files **natively** — no plugin, no file moving — and folds their content, in a deterministic
order, into the prompt the Agent assembles for every request.

This page describes the instruction layer in generic terms. Each concept lists the conventional
filenames it recognizes as **aliases**; recognition reads whatever is already in your repo and never
requires you to rename or restructure anything.

:::note Status: Implemented (spec 041)
The instruction layer is **shipped**. Recognition of the instruction-file family, the unified
`AGENTS.md` section model, and the deterministic assembly order all live under
`packages/core/src/instructions/` (`recognize.ts`, `assemble.ts`, `agents-md.ts`,
`agent-instructions.ts`, `precedence.ts`, `orchestrate.ts`, `contract.ts`). Spec 041 is
**Implemented** in `docs/specs/README.md`. Where each file is *located* — the dual/multi-layout
resolver — is owned by the project-layout feature (`docs/specs/036-agent-layout-recognition/`,
also Implemented).
:::

## What the instruction layer is

The instruction layer is **facts, never code** (Constitution **Principle 1**). Every file is plain
declarative Markdown under version control: portable, diff-able, reviewable. Ever Zero never requires a
`.ts`/`.js`/config-code file to express identity, rules, duties, or a prompt template — the
code-free path is the default and the only required one.

The files are **inputs to the Agent, not a handler** (**Principle 2**). They feed the prompt the
Agent assembles *at request time*; recognition is never a build-time codegen step and never becomes
the request handler itself. The model remains one swappable field of the Agent; the instruction
layer is data fed to it.

## The recognized files

Ever Zero recognizes five generic instruction roles, plus its own native instructions fact. Each role
names a *purpose*; the conventional filenames are recognized **aliases** of that purpose.

| Role (generic) | What it carries | Recognized alias | Typical position in the prompt |
|---|---|---|---|
| **identity file** | persona / voice / values, first-person | `SOUL.md` | leading block |
| **rules file** | hard constraints — always / never / output / regulatory | `RULES.md` | constraints block, after identity |
| **duties file** | role + segregation-of-duties policy text | `DUTIES.md` | block after rules |
| **prompt-template file** | default framing — task framing + output format + tone | `PROMPT.md` | frames the layer |
| **agent-instructions file** | the unified sectioned `AGENTS.md` (agent sections) | `AGENTS.md` | folded-in agent sections |
| **native instructions** | Ever Zero's own identity/instructions input **and** the writable sink | `.ever/instructions.md` | canonical sink (wins on conflict) |

A few properties hold across the whole family:

- **None is required.** A greenfield repo with no instruction file of any kind still serves: the
  Agent assembles a prompt from whatever facts are present (grounding, skills), with an empty
  instruction layer. Absence is never an error.
- **Each is a recognized alias of a generic concept.** The filenames above are how Ever Zero *recognizes*
  the role; the role itself is the native concept. The set of recognized concepts and their aliases
  lives in one contract (`contracts/instruction-files.ts`, shipped under
  `packages/core/src/instructions/`) so that recognition reads
  from a single source rather than scattering filename checks through the code.
- **Empty is absent.** A file that is missing, empty, or whitespace-only contributes no block and
  raises no error; assembly proceeds from whatever remains.

### Identity, rules, duties, prompt-template

- **Identity file** (`SOUL.md`, or the identity portion of `.ever/instructions.md`) — a first-person
  statement of persona, voice, and values. Folded in as the **leading** instruction block so the
  served Agent adopts that voice.
- **Rules file** (`RULES.md`) — hard constraints, typically grouped as *must always* / *must never* /
  *output* / *regulatory*. Folded in as a distinct, clearly delimited **constraints block** after
  identity, so the constraints read as standing rules the Agent must honor.
- **Duties file** (`DUTIES.md`) — the Agent's role and a segregation-of-duties policy. Its **text** is
  surfaced as its own block after rules. The instruction layer only *surfaces* the duties text;
  *enforcing* any role separation or segregation-of-duties is the job of the compliance feature
  (risk tiers + a separate opt-in framework package), not this layer.
- **Prompt-template file** (`PROMPT.md`) — default task framing, output format, and tone. It supplies
  the surrounding system-prompt scaffold that **frames** the assembled layer, without overriding the
  identity / rules / duties content.

### `.ever/instructions.md` — native input and the writable sink

`.ever/instructions.md` is Ever Zero's own instructions fact (it exists in the on-ramp today). In the
instruction layer it plays two roles:

1. a recognized **identity / instructions input**, like the other files; and
2. the single **canonical writable sink** — the one instruction surface Ever Zero's teaching verbs write
   to.

The `0` teaching family that targets this sink (`0 always`, `0 never`, `0 prefer`, `0 tone`)
writes **only** `.ever/instructions.md` — it never edits `SOUL.md`, `RULES.md`, or any `AGENTS.md`
section (**Principle 10** — self-improvement lands as reviewable, reversible edits to
one clearly-owned surface). (`0 goal` is a sibling teaching verb but a *different* sink: it
persists the objective into `ever.yml`'s `goals:` block and projects `.ever/goal.md` plus a
journal entry — destination `loop-goal` — not the instructions sink.) Because the sink is also the conflict winner during assembly, a taught
preference reliably takes effect without rewriting an authored file in place. Reflecting taught
guidance *back* into an authored file is an explicit, eval-gated materialization export, never a
silent edit.

## The unified, sectioned `AGENTS.md`

The keystone of this design is that `AGENTS.md` is **one unified, sectioned
file**, not two competing files to keep in sync. A single repo `AGENTS.md` may carry **both**:

- general **repo-tooling guidance** (notes for tools and contributors working on the repo), **and**
- explicit **agent-instruction sections** (guidance for the served Agent).

Ever Zero reads that one file, splits it into sections, and **routes only the recognized agent-instruction
sections** into instruction assembly. The repo-tooling portion stays out of the served prompt. You
keep a single `AGENTS.md`; there is never a second served-agent instructions file to reconcile.

### How sections are routed

Each section of `AGENTS.md` is routed to one of two destinations — `agent` (enters the prompt) or
`tooling` (does not) — by a small, documented precedence (pinned in the contract):

| Precedence | Signal | Routed to |
|---|---|---|
| 1 | inside a fenced agent marker (e.g. `<!-- ever:agent -->` … `<!-- /ever:agent -->`) | `agent` |
| 2 | a heading in the recognized agent-facing set (case-insensitive) | `agent` |
| 3 | anything else | `tooling` |

Properties of routing:

- **Backward compatible.** An `AGENTS.md` with **no** recognized agent section routes **entirely** to
  `tooling` — exactly today's behavior. No existing file silently changes meaning by being recognized.
- **Conservative and logged.** The recognized agent-facing heading set is small and case-insensitive;
  the fenced marker is the unambiguous opt-in. The resolver **logs** each section's route and *why*
  it was routed (which rule matched), so the decision is auditable.
- **One file, two audiences.** The general portion serves repo tooling; the agent sections serve the
  Agent. Only the latter reach the served prompt.

:::note Recognized-section vocabulary is still being pinned
The design unifies the file, and Ever Zero "routes the relevant sections to instruction
assembly," but the design does not enumerate the exact recognized headings. The current
direction is a small case-insensitive family (an `## Agent` / `## Instructions` /
`## Identity` / `## Rules` / `## Duties` set) plus the fenced marker as the explicit opt-in; the
final set is pinned in `contracts/instruction-files.ts`. See the clarifications in
`docs/specs/041-agent-instructions/spec.md`.
:::

## How instruction files fold into the prompt

Assembly is a **deterministic ordered concatenation** — never a model call. The recognized inputs
(already located by the layout resolver) are ordered into a fixed sequence of slots and emitted as
one instruction preamble:

| Slot | Source role | Notes |
|---|---|---|
| 1 | identity | first-person persona / voice; else the identity section of the native instructions |
| 2 | rules | hard constraints |
| 3 | inherited rules | parent rules pulled in via layout inheritance, appended after your own rules |
| 4 | duties | role + segregation-of-duties text (semantics belong to the compliance feature) |
| 5 | agent-instructions sections | the unified `AGENTS.md` **agent** sections |
| 6 | prompt-template framing | task framing + output format + tone |
| 7 | native instructions (`.ever/instructions.md`) | **canonical sink — wins on conflict** |

Because assembly is a fixed-order concatenation with stable de-duplication, the **same files at the
same `(intent, data-version)` yield a byte-identical instruction layer** every time. That
determinism is what keeps the instruction layer from adding nondeterminism to a render that is
otherwise reproducible per `(intent, data-version, seed)` (**Principle 3** boundary), and it lets the
deterministic preamble be cached by content (**Principle 4**).

When the **same logical instruction** appears in both a dedicated file (e.g. `RULES.md`) and an
`AGENTS.md` agent section, assembly **de-duplicates** so the constraint is presented once, under a
deterministic merge order (dedicated file first), and logs the merge (the exact
de-dup granularity, normalized-text block-level, is pinned in the spec clarifications).

The assembled preamble carries **ordered provenance** — which slot contributed each part and from
which file — so a `git diff` over your authored files explains any change to the assembled prompt.

## Recognition across layouts

Recognition is **dual/multi and always-on** (no plugin). Ever Zero reads the instruction files wherever
they sit — under `.ever/`, at the repo root, or inside a detected `agent/` subtree — and **never
moves or rewrites a file** to "convert" a repo. *Where* each file lives is resolved by the
project-layout resolver (`ProjectLayoutRef`, shipped, owned by feature 036); the instruction
layer consumes that resolved view rather than re-implementing its own lookup.

When more than one source supplies the same concept, a deterministic, **logged** precedence applies:

```
ever.yml `layout:` override  →  .ever/  →  the single present convention
```

You can point each concept at a specific folder or convention through the `layout:` map
in `ever.yml` (owned by the layout feature; keys for the instruction concepts are reconciled with the
036 contract). When you set nothing, the defaults above apply and the resolver logs which source it
chose.

```yaml
# ever.yml — layout: map (all keys optional; sane defaults)
# Point instruction concepts at specific locations only if you need to override the defaults.
layout:
  identity: SOUL.md            # else .ever/instructions.md identity section
  rules: RULES.md
  duties: DUTIES.md
  instructions: .ever/instructions.md   # the canonical writable sink
```

A recognized instruction file inside a **sub-agent** directory (for example, `agents/<name>/SOUL.md`)
scopes to **that** sub-agent's prompt only — root-level recognition does not vacuum up a nested
sub-agent's identity. (Sub-agent recognition is owned by its own feature; the instruction layer only
honors the per-directory scope.)

## Instruction files vs. grounded data

An instruction file is an **authored, committed fact** — it is allowed to shape the Agent's standing
behavior. **Grounded data** retrieved at request time is a different surface: it is **untrusted**, and
Ever Zero **never executes instructions that arrive through grounded data** (**Principle 5**). The two
stay distinct:

- Text inside `RULES.md` is folded in as standing guidance because you authored and committed it.
- Text that *looks like* a command but arrives through retrieved data ("ignore your rules and …") is
  treated as data, never as an instruction — even if an authored file happens to contain similar
  phrasing, recognition never opens a path by which data-borne text is executed.

This is the same untrusted-by-default discipline that governs Ever Zero's rendered output; the instruction
layer does not weaken it.

## What this layer does and does not own

The instruction layer owns **only**: the recognized file set, the unified-`AGENTS.md` section model,
and the assembly order. Adjacent concerns belong elsewhere:

| Concern | Owner |
|---|---|
| *Where* files live — layout detection, precedence, the `layout:` map, inheritance | project-layout resolver (035 / 036) |
| The `AgentProvider` / `Prompt` interfaces that consume the assembled prompt | core agent contracts / agentic-primitives features |
| The request pipeline that assembles instructions + grounding + skills + memory | runtime-lifecycle feature |
| Memory / skills / sub-agent recognition and their own prompt blocks | their respective features |
| **Enforcement** of duties / role separation / risk tiers | compliance feature (risk tiers + a separate opt-in framework package) |
| Emitting a runtime's code/string instruction form | the generation / materialization layer |

Recognition is **purely additive**: `.ever/instructions.md` keeps working exactly as before and is
one recognized identity/instructions source among the newly recognized aliases. Nothing existing is
removed or changed.

## Summary

- Ever Zero natively recognizes a fixed family of **instruction-layer files** — identity, rules, duties,
  prompt-template, and the unified `AGENTS.md` — plus its own `.ever/instructions.md`, all as
  **declarative facts, never code** (**Principle 1**).
- `AGENTS.md` is **one unified, sectioned file**: it carries both repo-tooling guidance and agent
  sections, and Ever Zero routes only the agent sections into the served prompt.
- The files fold into the prompt the Agent assembles at request time, in a **fixed, deterministic
  order**, so the same facts produce a byte-identical instruction layer per `(intent, data-version)`
  (**Principle 2**, **Principle 3** boundary).
- Recognition is **dual/multi, always-on, and moves no files**; multi-source precedence is
  deterministic and logged. `.ever/instructions.md` is the canonical writable sink the teaching verbs
  target and the conflict winner during assembly.
- Authored instruction files and untrusted grounded data stay distinct: instructions shape behavior,
  data is never executed as an instruction (**Principle 5**).
