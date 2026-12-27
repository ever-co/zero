---
title: "Author tools"
sidebar_position: 52
description: "Author a tool once as a declarative fact (YAML) — Ever Zero runs it natively from the fact, and materializes it into a code-shaped runtime's typed form on demand, eval-gated and cached, with code never required."
---

# Author tools

A **tool** is a function the Agent can call during a request — search a knowledge base, look
up an order, fetch a record. In Ever Zero you author a tool the same way you author everything else:
as a **declarative fact**. You describe *what the tool is* — its name, what it does, and the
shape of its input and output — and Ever Zero does the rest. The native runtime runs that tool
straight from the fact, with **no code in your data repo**. If you later opt in to a runtime
whose authored unit is code, Ever Zero **materializes** the tool into that runtime's typed form on
demand — generated, eval-gated, and cached — and you still never write or commit that code
yourself.

This page describes tool authoring in native, generic terms. It draws on three seams,
each specified under `docs/specs/`: the generation/materialization layer
(`037-generation-layer/`), the runtime-provider seam (`035-runtime-provider/`), and the
author-facing CLI verbs (`042-cli-agent-verbs/`).

## The one idea: a tool is a fact, not a file of code

Ever Zero's first principle is that the data repo stores **facts, never code** (Constitution
**Principle 1**): "an Ever Zero repo a person opens MUST read like a description of the business, not
a codebase." A tool fact obeys that rule. It is a small declarative description — a *contract* —
that a non-programmer can read and a reviewer can diff. The implementation is not your concern
as an author:

- on the **native runtime**, the Agent invokes the tool from the fact directly; there is no
  generated `.ts` and no build step (see [Running a tool natively](#running-a-tool-natively));
- on a **code-shaped runtime** (one whose tools are typed modules), Ever Zero generates the typed
  module from the fact on demand and runs the runtime against it (see
  [Materializing to a runtime's typed form](#materializing-to-a-runtimes-typed-form)).

Either way, the fact is the **single source of truth**. You edit the fact; Ever Zero reconciles
everything downstream. This is the same discipline Ever Zero already uses to render web responses
from facts — pointed at tools.

:::note Code is never required
There is no mode in which a plain Ever Zero project must contain a hand-written tool implementation.
The code-free, creds-free path is the default; generating a typed module happens **only** when
you opt in to a code-shaped runtime, and even then the generated module lives outside your fact
tree (`docs/specs/037-generation-layer/`, FR-023/FR-024).
:::

## Declare a tool in YAML

A tool fact is a YAML file describing the tool's **name**, a human **description**, and its
**input** and **output** shapes. Place it where your project keeps tools — under the `.ever/`
tree, or a repo-root `tools/` folder; Ever Zero recognizes both as-is (see
[Where tool facts live](#where-tool-facts-live)).

```yaml
# tools/search.yaml — a FACT: the tool's contract, not its implementation.
name: search
description: Search the support knowledge base for an answer.
input:
  query: { type: string, description: the user question }
  limit: { type: number, description: max results to return }
output:
  hits:
    type: array
    items: { type: string }
```

The shape maps onto Ever Zero's native tool contract. Internally a tool is a `ToolDef` —
`{ name, description?, inputSchema, execute?, source }` (`@ever-zero/core`,
`packages/core/src/agentic/tools.ts`) — where `inputSchema` is described against a
**validator-agnostic** schema layer (the `StandardSchema` interface: Zod, Valibot, and ArkType
each satisfy it structurally, and the core imports no specific validator). Your declarative
`input`/`output` is the fact-level expression of that typed contract; you write the *what*, not
the schema library.

A few properties follow from the contract and are worth knowing as an author:

- **Tool results are data, never a new prompt.** A value a tool returns flows **into** the
  Agent's structured `Output` (constrained decoding is preserved); it is never re-interpreted
  as instructions. Ever Zero never executes instructions injected through tool-returned data
  (**Principle 5**; `tools.ts` semantics).
- **Every call clears the policy gate first.** A tool call is gated **before** it executes
  (**Principle 6**); recognizing or declaring a tool never runs it. See
  [Agent security & trust](../concepts/agent-security-and-trust.md) for the untrusted-by-default
  model.
- **A tool with no behavior is a stop signal.** In the underlying contract, a tool without an
  `execute` is a deliberate terminator for the Agent's bounded loop rather than a callable —
  a detail the runtime handles; you express intent at the fact level.

### Teaching a tool interactively

You do not have to hand-write the YAML. The `0` CLI's teaching surface can capture a tool from
a conversation: the `0 learn` verb (part of the existing teaching family —
`fact`/`correct`/`forget`/`prefer`/`always`/`never`/`tone`/`learn`) lets you describe a
capability in plain language, and Ever Zero records it as a declarative fact. A tool learned this way
is identical in kind to one you typed by hand — a fact in the repo, runnable natively, and
materializable to a code-shaped runtime exactly like any other (this learned-tool path is the
motivating case for the generation layer's AI branch — `docs/specs/037-generation-layer/`).

## Running a tool natively

On the **native runtime** — the default, fully-OSS, code-free path — a tool fact is consumed
directly. The Agent renders each request (**Principle 2**), and during its bounded tool loop it
sees the tool by name, validates the call against the declared input shape, clears the policy
gate, and invokes it; the result flows back into the structured output. **No `.ts` is generated
and nothing is compiled** — the generation layer stays dormant on the native path
(`docs/specs/037-generation-layer/`, acceptance scenario 1).

```yaml
# ever.yml — native runtime (the default). Tools are read from facts; no codegen.
brand:
  voice: concise, candid
# (no `runtime:` target → the materialization engine never runs)
```

```bash
0 dev          # the native runtime renders end-to-end; tool facts are live
0 check        # lists resolved providers; no runtime selected → the native runtime
```

This is the whole baseline: a finished native project is content + `ever.yml` + `.ever/`
guidance — *Count Lines Of Code → 0* — and its tools are part of that code-free description.

### How a plugin-authored tool differs from a tool fact

There are two distinct things, and keeping them apart avoids confusion:

| | **Tool fact** (this page) | **Plugin-contributed tool** |
|---|---|---|
| Lives in | the **data repo**, as declarative YAML | a **plugin package**, as code |
| Authored by | the project author (often a non-programmer) | a plugin developer |
| Mechanism | a fact the runtime reads / materializes | a `ToolContribution` added at the `ToolPoint` extension point (`ever.tool`) via `defineTool(...)` from `@ever-zero/plugin` |
| Accumulation | per-project facts | **contributions accumulate** — many plugins can each add tools, and all of them run (tools are contributions, not a winner-take-all provider) |

Both end up as `ToolDef`s the Agent can call, but only the **fact** form keeps the data repo
code-free. Plugin-contributed tools are how reusable, shared tool *implementations* ship outside
any one repo (`packages/plugins/...`); a project author rarely needs to write one. This page is
about the fact form — the code-free way to give your Agent a capability.

## Materializing to a runtime's typed form

Some runtimes you can opt in to have an authored unit that **is code** — for instance a runtime
whose tools are typed modules on disk. Ever Zero still **never requires you to write that code**.
Instead, the runtime plugin declares a **required-artifacts manifest**, and Ever Zero's
**generation / materialization layer** (the `MaterializationProviderRef` seam,
`docs/specs/037-generation-layer/`) produces the typed module **from your tool fact**, on
demand — reusing the same AI + grounding + constrained-decoding + cache + eval-gate discipline
that renders web responses.

You opt in with one token in `ever.yml`; the engine activates only because a code-shaped target
was selected:

```yaml
# ever.yml — opt in to a code-shaped runtime target. (Generic token 'a'; no real product.)
runtime: a

materialize:
  commit: false   # DEFAULT: cache-only — generated code never enters git
  seed: 7         # pin for reproducible generation (part of the cache key)
```

### Deterministic where possible, generated where not

The crux of materialization is the **per-artifact strategy** — and a tool fact is the textbook
example of the split (`docs/specs/037-generation-layer/`, FR-007/FR-008):

| Part of the tool | Strategy | Why |
|---|---|---|
| The **signature** — name, typed input/output derived 1:1 from the fact's declared shapes | `deterministic` | a 1:1 fact→form map exists, so it is produced by **templating with no model call** — the same facts yield byte-identical output (**Principle 3**) |
| The **body** — the implementation a declarative fact does not spell out | `ai` | no 1:1 template exists, so Ever Zero uses **constrained AI generation through the existing agent seam** (the same web-render engine), pinned reproducible by `(target, dataVersion, seed)` |
| A portable **skill** in the Agent-Skills `SKILL.md` format (when a slot needs one) | `copy` | the format is identical across recognized runtimes — **copied byte-for-byte, zero translation**, never generated |

So a `tools/search.yaml` becomes a typed `search` module whose *signature* is transcribed
deterministically and whose *body* is generated and then proven correct by the eval-gate. The
console trace makes the dispatch explicit:

```text
[gen] target=a artifacts=…
[gen] tools/search (module)   -> ai (agent seam .generate)            seed=7
[gen]   ground=tools/search.yaml(schema)+instructions  constrain=typed-tool  Output=Untrusted
[gen] eval-gate: typecheck ok · runtime-validate ok                   status=Trusted
[gen] cache put (a, dataVersion d41…, seed 7)
[gen] -> wrote module to the gitignored build cache
```

### Gated, cached, regenerated on change

Three invariants govern what materialization produces, and they hold the constitution line
(`docs/specs/037-generation-layer/`):

- **Born untrusted, gated before use.** Every generated module is branded `Untrusted<T>` and
  cannot run, be cached as good, or be committed until it clears the **eval-gate** (type-check
  always; the runtime's own validator always, invoked through its public surface; an optional
  golden eval before a commit) **and** the policy gate (**Principle 6**). There is no
  "trusted because deterministic" shortcut — even the deterministic signature is gated.
- **Generate once per data-version; serve forever.** The cache is keyed on
  `(target, dataVersion, seed)`, where `dataVersion` is a content hash of the gathered facts
  (not a git SHA). A cache hit skips both generate and eval-gate, so the hot path never
  regenerates (**Principle 4**). A cosmetic edit (a reflowed comment, a reordered key) does not
  change `dataVersion`, so it does not regenerate.
- **Edit one fact, regenerate one artifact.** Change `tools/search.yaml` and only that tool's
  `dataVersion` moves; its single cache entry misses and re-runs the pipeline, while every other
  artifact — the agent entry, the other tools, every copied skill — stays a cache hit.

By default the generated module lives in a **gitignored build cache** (a configurable
`ever.output/`-class folder), never under `.ever/`. The generated code is a **build artifact,
never a fact** — so **Principle 1** holds even when a runtime needs code. Opting in to
`commit: true` additionally writes the module into the tree as a **clearly-marked generated
artifact** (a `@ever-generated` banner, a `linguist-generated` marker, and a `dataVersion`/`seed`
drift line), reviewable in a PR like a lockfile — but never the source of truth: a hand-edit is
overwritten by the next regeneration, and a golden eval is required before such a commit lands
(**Principle 10**).

### Bring your own tool module — it is never overwritten

If you import an existing project that already ships a hand-written module for a tool slot, Ever Zero
uses **yours** and generates nothing for that slot. The manifest is a **gap list, not a clobber
list**: generated files carry a provenance banner, and a file *without* one is treated as
user-authored and is off-limits to the engine
(`docs/specs/037-generation-layer/`, FR-025). You can mix declarative tool facts and a few
hand-authored modules in the same project; Ever Zero fills only the gaps.

## Where tool facts live

Tool authoring does not force a folder on you. Ever Zero recognizes **multiple layouts at once,
as-is, and never moves a file** — its own `.ever/` tree and common repo-root conventions
(including a root `tools/` folder), via the `ProjectLayoutRef` seam
(`docs/specs/036-agent-layout-recognition/`). The `.ever/` location is the default when nothing
else is detected; a `layout:` map in `ever.yml` can point the `tools` concept at a specific
folder. See [Agent layouts & recognition](../concepts/agent-layouts.md) for the full model.

Whichever convention your project uses, selecting (or switching) a runtime never rewrites your
tool files — recognition supplies *locations*, and the fact stays put.

## Inspecting and scaffolding

A small set of author-facing CLI verbs (`docs/specs/042-cli-agent-verbs/`) make the
tool/agent surface easier to work with from the command line. They are thin affordances over
machinery the framework already owns — none of them is a new engine, and the native code-free
path is undisturbed:

```bash
0 export <target>   # materialize the agent (incl. tool modules) for a named target
                    #            via the generation layer; reports each artifact + its strategy
0 providers list    # (alias: 0 adapters) print the resolved runtime/providers a
                    #            deployment would use — read-only, the resolution 0 check computes
0 why <artifact>    # explain a materialized artifact: target, strategy, source facts, gate verdict
```

`0 export` is purely the front door to the materialization layer — it owns no generation logic,
treats produced modules as inert `Untrusted` build output, honors the cache-only-by-default
write policy, and fails loudly (never silently substituting a target) for an unrecognized
target. `0 why <artifact>` reads the provenance record for a generated module — which target and
strategy produced it, from exactly which facts, at which `seed`/`dataVersion`, and which gate
layers passed.

## Putting it together

| You did… | Native runtime | Code-shaped runtime (opted in) |
|---|---|---|
| Wrote `tools/search.yaml` (a fact) | run directly from the fact; no codegen | the **signature** is templated 1:1; the **body** is AI-generated, both eval-gated |
| Edited the fact | the Agent reads the new contract | only that tool regenerates; everything else stays a cache hit |
| Wanted code in the repo | not applicable — none is produced | optional `commit: true` writes a marked, reviewable artifact (never the source of truth) |
| Brought a hand-written module | use it as-is | use it as-is; Ever Zero generates only the missing slots |

The constant across both columns is the **fact**. You author a tool once, declaratively; the
native runtime runs it with zero code in your repo, and a code-shaped runtime gets a typed
module materialized from that same fact on demand — generated, gated, cached, and regenerated
only when the fact changes. Code is never required, never the source of truth, and never lives
in your fact tree.
