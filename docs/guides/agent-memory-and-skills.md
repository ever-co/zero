---
title: "Memory & skills"
sidebar_position: 55
description: "How an Ever Zero agent recalls across runs (.ever/memory plus recognized memory conventions), loads portable Agent-Skills SKILL.md procedures, and delegates to least-privilege sub-agents — all as declarative facts, never code."
---

# Memory & skills

An agent on Ever Zero is a **description of behavior**, authored as facts. Three of those facts give
the agent depth: **memory** (what it recalls across runs), **skills** (reusable procedures it
loads on demand), and **sub-agents** (delegated helpers with their own identity and a
least-privilege tool set). All three are declarative — Markdown and YAML under version control —
and all three are recognized natively, with no plugin and no code in the data repo (Constitution
**Principle 1**; the code-free path is the default and the only required one).

This page describes those three primitives in generic terms, what exists in the framework today,
and how recognition extends them across the layouts Ever Zero reads as-is.

:::note What is marked proposed
Memory and skills are **strong native capabilities today**: a filesystem-backed memory store
rooted at `.ever/memory/`, and the Agent-Skills three-level loader with a skill manifest, a skill
extension point, and `0 add` from the catalog. Sub-agents (`.ever/agents/<name>.md`) with
least-privilege tool sets also exist today. Items marked **proposed** below — dual/multi
recognition of root-level `memory/` and `skills/`, and the recognized memory sub-structure — may
still change. They are specified under `docs/specs/036-agent-layout-recognition/`,
`docs/specs/041-agent-instructions/`, and `docs/specs/042-cli-agent-verbs/`.
:::

## The three primitives at a glance

| Primitive | What it is | Authored as | Default location |
|---|---|---|---|
| **Memory** | the Agent's durable recall across runs | a model-driven CRUD note space (free-form files) | `.ever/memory/` |
| **Skills** | reusable, model-readable procedures loaded on demand | Agent-Skills `SKILL.md` (Markdown + YAML frontmatter) | `.ever/skills/<id>/SKILL.md` |
| **Sub-agents** | delegated helpers, own identity + least-privilege tools | Markdown with frontmatter | `.ever/agents/<name>.md` |

Each is **optional, gated, and bounded**. Every memory read/write and every skill execution clears
the policy gate before it happens (**Principle 6**), and none of the three is ever required for a
project to serve.

---

## Memory — durable recall across runs

Ever Zero's memory is the **Agent's render-time recall**: a place the Agent writes scratch and notes so
it does not have to re-derive context on the next run. It is implemented today as a model-driven
CRUD interface over files (the open Memory-tool shape), backed by an `unstorage` driver so the same
memory persists regardless of which runtime is active. The default backend is the filesystem driver
rooted at **`.ever/memory/`** (`packages/plugins/provider-ai-sdk/src/memory-tool.ts`,
`MEMORY_ROOT = ".ever/memory/"`).

### Memory is recall, not grounding

Memory is deliberately scoped and kept distinct from three neighbours:

| Surface | Written by | Role |
|---|---|---|
| `.ever/memory/` | the Agent at render/run time | durable scratch and recall across runs |
| grounding (the data repo) | you, as authored facts | the facts a response is grounded in — **separate contract** |
| `.ever/state.json` | the machine | promotion outcomes, render-tier history |
| `.ever/journal/` | human teaching commands | replayable history of teaching prompts |

The line that matters most: **memory is not grounding**. A note the Agent writes to memory is
recall — it is **never** a grounded fact, and Ever Zero never executes instructions that arrive through
memory contents (**Principle 5**). This is the same untrusted-by-default discipline that governs
rendered output and tool results.

### Memory is safe by construction

- **Every operation clears the policy gate.** Read, write, update, delete, and list each pass the
  gate first; on deny the operation **degrades** to a no-op (read returns nothing, list returns
  empty) rather than crashing.
- **Paths are traversal-safe.** Model-driven paths are normalized against a virtual per-site root —
  a leading `memory/` prefix is stripped and `.`/`..` segments are collapsed — so an untrusted path
  like `../../etc` can never escape the memory scope. (This normalization is the reason dual
  recognition of a root-level `memory/`, below, is nearly free.)
- **Storage failure degrades, never hard-fails.** A driver error makes recall best-effort (read/list
  return empty, write is a no-op); memory is never a hard dependency of a render.

### Recognized memory conventions (recognition is dual/multi — proposed)

Memory is **versioned with the repo** like the rest of `.ever/`. Beyond the default `.ever/memory/`,
Ever Zero's layout recognition reads durable recall from a **repo-root `memory/`** as well, and combines
the two deterministically — *without moving a file to merge them* (**proposed**; owned by
`ProjectLayoutRef`, specified in `docs/specs/036-agent-layout-recognition/`). Because the memory
tool already normalizes a leading `memory/` prefix, accepting a bare root `memory/` is nearly free.

Memory is one of the **exclusive** concepts under dual/multi recognition: when both
`.ever/memory/` and a root `memory/` are present, a single source of truth is chosen by a fixed,
**logged** precedence rather than silently interleaving two write-roots:

```
ever.yml `layout:` override  →  .ever/memory/  →  the single present convention
```

You can point memory at a specific folder through the `ever.yml` `layout:` map; every
key is optional with a sane default, so omit it (the common case) and the precedence above applies:

```yaml
# ever.yml — layout: map. memory: is resolution only; the root memory/ is never moved.
layout:
  memory: .ever/memory/      # or a repo-root convention, e.g. memory/
```

### A recognized memory sub-structure (proposed, convention-only)

`.ever/memory/` is a **free-form note space with no prescribed internal layout** today — any path
is valid. On top of that, Ever Zero recognizes a small set of conventional memory note paths so that
agents authored to a common convention "just work" with **zero schema work** (**proposed** — these
are conventional paths the memory tool already accepts, not new required files):

| Conventional path | Purpose |
|---|---|
| `memory/MEMORY.md` | a short at-start index / working-state summary |
| `memory/context.md` | persistent project context and user preferences loaded each run |
| `memory/key-decisions.md` | an append-only decision log (decision / why / trade-off / status) |
| `memory/daily-log/<date>.md` | per-session journals (load the latest; rotate over time) |

These are **conventions, not requirements**: a project may use none of them, all of them, or its own
note paths. Adopting them adds no schema and changes no behavior — they are just recognized note
locations under the same gated, traversal-safe store.

### Edit durable guidance from the CLI

```bash
0 memory "Always use British spelling."   # write an edit to .ever/instructions.md directly
```

`0 memory <edit>` is the explicit escape hatch that writes the durable guidance file
(`.ever/instructions.md`) directly, bypassing the default *teach, the model edits* path; it takes the
edit text as a required argument (bare `0 memory` with no argument errors). It writes DATA, never code.
The durable recall itself lives as files under `.ever/memory/` — inspect those with your normal editor
or Git.

---

## Skills — portable procedures, loaded on demand

A **skill** is a reusable, model-readable procedure in the **Agent-Skills `SKILL.md`** format: a
folder containing a `SKILL.md` with YAML frontmatter (a required `name` and `description`) plus a
Markdown body of instructions, optionally bundling scripts, references, and templates the body links
to. This is the open Agent-Skills standard — the **same format** used across other agent tools — so
an Ever Zero skill is **not** an Ever Zero-only artifact and is recognized **verbatim, with zero translation**.

```
.ever/skills/
  triage/
    SKILL.md          ← frontmatter (name + description) + instruction body
    references/
      routing.md      ← linked reference; loaded on demand, never all at once
```

```markdown
<!-- .ever/skills/triage/SKILL.md -->
---
name: triage
description: Classify an incoming support request, then route it.
# allowed-tools: [search]   # optional least-privilege tool allow-list (Principle 9)
---

# Triage

1. Read the request and identify the customer's intent.
2. Search the knowledge base for a grounded answer.
3. If it is a refund request, hand off to a human checker.
```

### Three-level progressive disclosure

Skills follow Agent-Skills' **three-level progressive disclosure**, which is what keeps render
prompts small even with many installed skills (`packages/core/src/agentic/skills.ts`):

1. **Discovery (level 1).** Only the skill's `name: description` line enters the prompt by default.
   Manifests are validated against the open Agent-Skills frontmatter format (name pattern
   `^[a-z0-9-]{1,64}$`; description ≤ 1024 chars); an invalid manifest is filtered out and never
   shown to the model.
2. **Activation (level 2).** A request that needs a skill loads its full body lazily.
3. **Execution (level 3).** Running a skill's bundled script is a privileged action that **clears
   the policy gate first** (**Principle 6**). The model can run a script without ever loading it
   into context.

### Skills and the facts/code split

A skill's *recipe* — its `SKILL.md` plus any linked references — is a **fact** committed under
`.ever/skills/`. Any code a skill bakes is **cached outside the repo, never committed** (**Principle
1**). So skills give an agent procedures without putting executable code into the data repo.

### A skill may scope its own tools

A skill may declare a least-privilege tool allow-list in its frontmatter. Combined with the host
tool gate, that means a skill can only use the tools it explicitly allows (**Principle 9**) — a
denied tool degrades (its result is omitted) rather than crashing the run.

### Recognition is dual/multi (proposed) — skills union

Skills are **set-shaped**, so under dual/multi recognition they behave differently from memory: when
both `.ever/skills/` and a repo-root `skills/` are present, Ever Zero reads **both** and takes their
**union** (`.ever/` first), deduplicating by skill id — because `SKILL.md` files are identical across
roots and a set merges cleanly (**proposed**; `docs/specs/036-agent-layout-recognition/`). No file is
moved to merge them. You can pin the resolution with the optional `ever.yml` `layout:` map:

```yaml
# ever.yml — layout: map. skills is a set → it may union an ordered list of roots.
layout:
  skills: [ .ever/, skills/ ]   # read both, .ever/ first; ids dedupe. Or a single root.
```

### Author and inspect skills from the CLI

```bash
0 add <skill>            # install a skill from the catalog (exists today)
0 skills list            # list the skills this project resolved
0 new triage --title "Triage" --description "Classify and route a request."  # scaffold a blank SKILL.md
```

Today a skill manifest, the skill extension point, the three-level loader, and `0 add` from the
catalog already exist. The read-only `0 skills list` projection and the `0 new` blank-skill scaffold
are part of the `0` surface (`docs/specs/042-cli-agent-verbs/`).

---

## Sub-agents — delegated, least-privilege helpers

A **sub-agent** is a delegated helper with its **own** identity and a least-privilege tool set. You
author it as Markdown with frontmatter under `.ever/agents/<name>.md`; it assembles its instructions
from **its own** directory, not the root agent's, and runs with only the tools it declares.

```markdown
<!-- .ever/agents/researcher.md -->
---
name: researcher
description: Gather and summarize background facts for the support agent.
tools: [search]          # least-privilege: only the tools this sub-agent needs (Principle 9)
context: separate        # its own session/context (vs. shared)
---

You research background facts. Cite every source. Do not answer the customer directly.
```

Key properties:

- **Own identity, own scope.** A recognized instruction file inside a sub-agent directory (for
  example `agents/<name>/SOUL.md` under a recognized root) scopes to **that** sub-agent's prompt
  only — root-level recognition never vacuums up a nested sub-agent's identity.
- **Least privilege.** The `tools:` frontmatter is an allow-list; the sub-agent cannot reach beyond
  it. This is the sub-agent expression of **Principle 9**.
- **Separate or shared context.** A sub-agent may run with its own session/context (`separate`) or
  share the parent's (`shared`), declared in frontmatter.
- **Recognized across layouts (proposed).** Sub-agents are an **exclusive** concept under dual/multi
  recognition — a single source of truth wins by the same logged precedence as memory (`ever.yml`
  `layout:` → `.ever/` → single present), and no file is moved.

```bash
0 agents          # manage sub-agents (least-privilege tool sets; separate or shared context)
```

Sub-agents (`.ever/agents/<name>.md`) with least-privilege tool sets exist **today**; their
recognition under non-`.ever/` layouts is **proposed** and owned by the layout-recognition feature.

---

## How these fit the request path

At run time the swappable **agent provider** is the request handler (**Principle 2**). Memory,
skills, and sub-agents are inputs it may reach for around the resolved model:

1. Ever Zero **assembles** the recognized instruction files into one ordered preamble (deterministic — no
   model call).
2. It **grounds** the request in your facts so claims trace to a source (**Principle 5**) — note
   that grounding is a *separate* contract from memory.
3. The agent **plans and produces** output, optionally **loading skills** on demand, **recalling
   from memory**, and **delegating to a sub-agent** — each access **gated** and the whole loop
   **bounded** by a step budget.
4. The result is **cached**; inference is the exception, not the default path (**Principle 4**).

You never edit the request path; you edit facts. The model vendor and the agent framework are
plugins behind a typed seam (**Principle 8**), so swapping them does not change how memory, skills,
or sub-agents are authored.

## Across runtimes (when you opt in)

On the **native runtime** (the default), these primitives run **directly from facts** — skills are
read verbatim, memory is the gated file store, sub-agents delegate in-process. No code is generated.

If you later opt in to a **code-shaped guest runtime** (an alternative execution engine selected by a
`runtime:` token in `ever.yml`), the **generation/materialization layer** (
`docs/specs/037-generation-layer/`) compiles the *same facts* into whatever that runtime needs. Two
properties make this clean for the primitives on this page:

- **Skills copy verbatim.** Because the Agent-Skills `SKILL.md` format is shared, skills are carried
  across **with zero translation** — a free win, no codegen needed.
- **Memory and sub-agents map to the runtime's own constructs**, materialized only on demand. Any
  generated artifact is **eval-gated**, born `Untrusted` until the policy gate clears it, cached
  outside the repo, optionally committed as a clearly-marked reviewable artifact, regenerated when
  its source facts change, and **never the source of truth and never required** (**Principle 1**).

The code-free, creds-free path remains the default; you author only facts, and the engine — not you —
writes any code a guest runtime requires.

## Verify

Recognition, assembly, and recall are deterministic, and the offline provider answers creds-free, so
the whole surface is REAL-testable without a model credential:

```bash
0 dev                 # boots; the native runtime wins the runtime seam
# drive a turn over the served surface — it loads skills, recalls memory, may delegate:
curl -s http://127.0.0.1:3000/ -H 'content-type: application/json' \
  -d '{"prompt":"A customer asks for a refund after 20 days."}'
0 memory "..."        # write a durable-guidance edit to .ever/instructions.md
pnpm test             # exercises recognition → assembly → run (offline, creds-free)
```

## Recap

| You author (facts) | You never write |
|---|---|
| `.ever/memory/` notes (the Agent writes these at run time) | a memory backend or recall engine |
| `.ever/skills/<id>/SKILL.md` (Agent-Skills, portable) | skill execution code |
| `.ever/agents/<name>.md` (sub-agents, least-privilege) | orchestration code |
| `ever.yml` `layout:` overrides (optional; resolution only) | code to "convert" a repo's layout |

- **Memory** is the Agent's durable **recall**, rooted at `.ever/memory/`, gated and traversal-safe,
  and **never grounding** (**Principle 5**). Recognition of a root `memory/` and a conventional
  sub-structure is **proposed**, dual/multi, and moves no files.
- **Skills** are portable **Agent-Skills `SKILL.md`** procedures with three-level progressive
  disclosure; the recipe is a fact, any baked code is cached outside the repo (**Principle 1**), and
  dual-root recognition **unions** by id (**proposed**).
- **Sub-agents** are delegated helpers with their **own** identity and **least-privilege** tools
  (**Principle 9**), `separate` or `shared` context, recognized as an exclusive concept (**proposed**).
- All three are **optional, gated, and bounded**, fed to a swappable agent provider at request time,
  and run **code-free by default** — with skills carried **verbatim** into any opt-in guest runtime.
