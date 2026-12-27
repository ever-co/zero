---
title: "Ever Zero as a Web & Agent Framework"
sidebar_position: 50
description: "Ever Zero renders the web and runs autonomous agents natively from one code-free data repo of facts — both on the same runtime, the same grounding, and the same safety discipline."
---

# Ever Zero as a Web & Agent Framework

Ever Zero is **both** a web framework and an agent framework. The same Agent that renders a web
response on demand also defines and runs autonomous agents — both **native** on Ever Zero's own
runtime, both driven from one **code-free** data repo of facts. There is no second system to
learn and no second source of truth: a project is content, a declarative `ever.yml`, and a
`.ever/` guidance folder, and from those facts Ever Zero serves pages to people *and* runs agents
for work.

This page explains that dual nature in native terms. It assumes the request-path concepts
covered elsewhere in this section (the Agent, the data repo, grounding, the render pipeline,
plugins and the kernel) and focuses on how the agent half follows from the same design.

## One repo, two surfaces

The unit Ever Zero operates on is a **repo of facts**, not a codebase (Constitution
[Principle 1](./the-constitution.md)). The same facts power two surfaces:

| Surface | Trigger | Output | Audience |
|---|---|---|---|
| **Web** | an inbound HTTP request | a rendered response (HTML for people; Markdown/JSON/MCP for agents) | humans and crawling agents |
| **Agent** | a turn — a message, a schedule, or an event | grounded work: answers, tool calls, sub-agent delegation | the caller and the systems the agent acts on |

Both surfaces are served by the **Agent** as the request handler
([Principle 2](./the-constitution.md)), grounded in the repo
([Principle 5](./the-constitution.md)), constrained into a typed result
([Principle 3](./the-constitution.md)), and answered cache-first
([Principle 4](./the-constitution.md)). "One source, every audience"
([Principle 7](./the-constitution.md)) is what makes a single repo enough for both: the web
projection and the agent projection are two readings of the same validated plan, not two
codebases.

> **Code is never required.** A finished Ever Zero project is content + `ever.yml` + `.ever/` — zero
> lines of application code, for the web surface *and* the agent surface. This is a hard rule,
> not a default you can only reach in simple cases.

## The agent half, in native terms

An autonomous agent in Ever Zero is **declared by facts**, not authored as a program. The same
files that shape how the site sounds and what it knows shape how an agent behaves.

### Identity and instructions

An agent's identity, voice, hard rules, and duties come from **instruction files** that Ever Zero
recognizes natively. The default location is `.ever/instructions.md`; Ever Zero also recognizes a
set of conventional instruction files at the repo root — for example a first-person identity
file, a hard-constraints file, a duties/role file, and a single sectioned `AGENTS.md` whose
relevant sections are routed into instruction assembly. Ever Zero assembles these into the system
guidance for a turn deterministically. Authors edit them directly, or change them through the
teaching verbs (`0 always`, `0 never`, `0 prefer`, `0 tone`, `0 goal`, …), which write facts
and guidance into the repo — never code.

> The native instruction model and the recognized files are specified in
> `docs/specs/041-agent-instructions/`.

### Skills

Skills are reusable, model-readable capability modules in the **Agent-Skills `SKILL.md`**
format, recognized verbatim. They live at `.ever/skills/<name>/SKILL.md`, contribute through
the skill extension point, and are installed at runtime (`0 add`) and listed with
`0 skills list` (`docs/specs/042-cli-agent-verbs/`). Because Ever Zero uses the
same `SKILL.md` standard that other agent toolchains use, a skill is portable with
zero translation.

### Tools

Tools are typed actions the agent may call. Ever Zero accepts **declarative tool definitions**
(YAML, or tools *learned* in the `0` console) and runs them through a gated tool host. Where a
runtime needs an executable tool, the generation layer materializes a typed implementation
from the declarative definition (see below) — the fact stays declarative; the executable form
is a build artifact.

### Memory

Agent memory is a note space the agent reads at the start of a turn and updates as it works.
Ever Zero's native location is `.ever/memory/`; recognition is **dual-path**, so a root `memory/`
folder is read as well (the memory tool already normalizes a leading `memory/` prefix, so this
is nearly free). Conventional memory documents (a working-state index, persistent context, an
append-only decision log, dated journals) are supported as ordinary note paths with no schema
work required. Memory is kept distinct from machine-written run state and from the human
teaching journal.

### Sub-agents

An agent can delegate to **sub-agents** declared as facts (`.ever/agents/<name>.md`, with the
same frontmatter convention), each given a least-privilege tool set and its own context.
`0 agents` manages them. Delegation is part of the declarative definition, not orchestration
code you maintain.

### Hooks, workflows, schedules

- **Hooks** ride the kernel and console lifecycle bus; declarative `hooks/*.md`-style files
  are bridged onto that bus (proposed; recognized as a layout convention).
- **Workflows** are deterministic step sequences. Ever Zero's native form is
  `.ever/workflows/*.yml` (each step a `0` command), authored with `0 workflow`; `.md`/`.yaml`
  step files are recognized as well.
- **Schedules** record a recurring turn in `ever.yml` (`0 schedule`). Durable, hosted
  execution of schedules and channels is an operating concern layered on top.

### Channels (inbound messaging)

Ever Zero projects *outward* natively today (REST, MCP, an `llms.txt`-style agent feed). Native
**inbound** messaging — an agent reachable over chat platforms and webhooks — is introduced as
a `ChannelProviderRef` seam (`docs/specs/038-channels/`). An opt-in runtime provider that already ships channels can bridge inbound messages onto
that seam.

## Recognized layouts (no file moving)

A project does not have to adopt Ever Zero's folder names to be understood. Ever Zero recognizes
**multiple convention layouts simultaneously, as-is, with no files moved or rewritten**:

- the **`.ever/` layout** (Ever Zero's own tree) — the default when nothing else is present;
- a **repo-root instruction-file layout** (identity/rules/duties/`AGENTS.md`, `skills/`,
  `knowledge/`, `memory/`, `hooks/`, `workflows/`, sub-agent folders);
- an **`agent/` tree** used by some external runtimes.

Resolution is owned by a native project-layout seam (`ProjectLayoutRef`). Precedence
when more than one is present:

1. an explicit `layout:` map in `ever.yml` wins;
2. otherwise the `.ever/` layout wins;
3. otherwise the single present convention is used.

The resolver **logs the choice it made**, and a greenfield project with no config defaults to
`.ever/`. The layout map and recognition rules are specified in
`docs/specs/036-agent-layout-recognition/`.

```yaml
# ever.yml — recognition is automatic; override only if you want to.
# All keys optional; sane defaults; no files are ever moved to "convert" a repo.
layout:
  instructions: .ever/instructions.md
  skills: skills/            # accept a root skills/ folder as-is
  memory: memory/            # dual-recognized with .ever/memory/
```

## The runtime is swappable; the native runtime is the default

The **execution engine behind the Agent is a swappable plugin** — Constitution
[Principle 8](./the-constitution.md) names "the agent framework" itself as a swappable
interface, alongside the Git host, model vendor, render kit, protocols, data sources, and
deploy target. Only three things are fixed substrate (Vite, the Nitro/h3 server layer, and the
plugin kernel); everything else, including the runtime, sits behind a typed seam and is
selected by token in `ever.yml`.

Ever Zero has a rich **runtime seam** (`AgentRuntimeRef`/`RuntimeProviderRef`, per
`docs/specs/035-runtime-provider/`) that covers an agent's full lifecycle — boot, attach, run,
sessions, channels, schedules. The request-path provider (`generate`/`stream`) is the
*request-path facet* of that seam, not the whole of it. One runtime implementation wins per
environment, resolved **once at boot**, with secrets referenced by name
([Principle 9](./the-constitution.md)) and a least-privilege capability manifest.

| | Native runtime | Opt-in runtime provider |
|---|---|---|
| Status | **default**, always available, fully OSS | opt-in plugin, never a default |
| Code in the repo | none required | none required (materialized on demand) |
| Selection | implicit | `ever.yml` token |

Opt-in runtime providers are ordinary plugins behind the same seam. They are always opt-in:
the native, OSS, code-free path is the default, in keeping with Ever Zero's OSS-only-defaults rule.

## When a runtime needs code: the generation layer

Some runtimes are authored as code (e.g. a typed module, or a directory of typed tools). Ever Zero
never asks the data repo to hold that code. Instead, a **generation/materialization layer**
compiles the declarative facts into whatever a selected runtime needs — *including code* — on
demand, reusing the exact discipline Ever Zero already uses to render the web.

The pipeline mirrors `route → ground → constrain → project`, plus cache and promotion:

1. **Select the target** → it declares the artifacts it requires.
2. **Gather facts** from the repo (`ever.yml`, instructions, tools, skills).
3. **Generate** — deterministic templating where a 1:1 mapping exists; **constrained AI
   generation** (the same render engine) where it does not (for example, a tool defined in
   YAML or learned in the `0` console becoming a typed implementation).
4. **Eval-gate** — type-check plus the target runtime's own validation, and a golden eval
   before anything is committed.
5. **Cache** — keyed on `(target, dataVersion, seed)`; the hot path never regenerates.
6. **Materialize / optionally commit** — written where the runtime expects it (a build cache
   by default; with `commit: true`, a clearly marked, reviewable generated artifact, like a
   lockfile), and **regenerated when the source facts change**.

Invariants:

- **Code is never required** — the native runtime needs none; generation happens only when an
  opt-in runtime that needs code is selected.
- **Facts, never code holds** ([Principle 1](./the-constitution.md)) — generated code is a
  build artifact, exactly like rendered HTML, never a fact and never the source of truth.
- **You may bring your own code** — if a project already contains an authored implementation,
  Ever Zero uses it and generates only what is missing.
- **Untrusted until gated** ([Principle 6](./the-constitution.md)) — generated output is
  `Untrusted` until the policy gate clears it; nothing executes before the gate passes.

The generation layer is specified in `docs/specs/037-generation-layer/`; its safety treatment
is covered by *Agent security & trust* in this section.

```yaml
# ever.yml — optional codegen settings (cache-only by default)
runtime:
  codegen:
    commit: false            # cache outside the repo by default; true = reviewable artifact
    outDir: .ever-build      # gitignored build cache, outside .ever/ (configurable)
```

## Same safety on both surfaces

Every guarantee Ever Zero makes for web rendering applies to the agent surface and to every runtime,
built-in or opt-in:

- model output is **untrusted by default** and inert until the **policy gate** clears it;
  Ever Zero **never uses iframes** for isolation;
- tool and shell work runs in a **sandbox** with no ambient secrets (the sandbox host is a
  `ever.yml` choice; the default is an in-process VM);
- **secrets are referenced by name** and injected only at the boundary that needs them, never
  inlined into a prompt or stored in the repo ([Principle 9](./the-constitution.md));
- a project can declare a **risk tier** that raises the strictness of the permission mode and
  policy gate, with compliance frameworks added as opt-in packages on top of the risk-tier
  engine (the risk-tier engine is native; an SEC compliance package is the first framework —
  see `docs/specs/039-risk-tiers/` and `docs/specs/047-compliance-sec/`);
- self-improvement — promoted renders, learned skills, materialized artifacts — lands as
  **reviewable, reversible, eval-gated** commits ([Principle 10](./the-constitution.md)).

Safety is a property of the **host**, not of any individual runtime.

## Why this is one framework, not two

The web framework and the agent framework share the same spine end to end:

| Concern | Web surface | Agent surface |
|---|---|---|
| Source of truth | repo of facts | the same repo of facts |
| Handler | the Agent | the same Agent |
| Grounding | facts + provenance | the same grounding |
| Constraint | constrained decode into a render kit | constrained decode into a typed result |
| Cheap-path-first | cache + render tiers | cache + the same tiers |
| Safety | untrusted → policy gate → sandbox | the same gate and sandbox |
| Bringing code | never required | never required (generated on demand) |
| Runtime | swappable; native default | swappable; native default |

Because the runtime is just one swappable implementation behind a seam, even an opt-in
external runtime is "just a plugin." The model is the application; the **runtime** is
everything around it — routing, grounding, cache tiers, projection, web rendering, and now the
agent lifecycle — and that is what Ever Zero owns natively, for both audiences, from one code-free
repo.

## Where to go next

- Conceptual neighbors in this section: the Agent and the request lifecycle, the data repo,
  grounding, plugins and the kernel, and *Agent security & trust*.
- Native specifications referenced above (by path): `docs/specs/035-runtime-provider/`,
  `036-agent-layout-recognition/`, `037-generation-layer/`, `038-channels/`,
  `039-risk-tiers/`, `041-agent-instructions/`, `042-cli-agent-verbs/`,
  `047-compliance-sec/`.
