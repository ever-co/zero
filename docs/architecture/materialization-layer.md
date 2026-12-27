---
title: "The materialization layer"
sidebar_position: 51
description: "How Ever Zero compiles a declarative data repo into a runtime's required artifacts on demand — select, gather, generate, eval-gate, cache, materialize — behind MaterializationProviderRef."
---

# The materialization layer

An Ever Zero data repo holds **facts, never code** (Principle 1): declarative YAML and Markdown that
read like a description of the business, not a codebase. The **native Ever Zero runtime needs no
generated code at all** — it renders each response directly from those facts. But some optional,
opt-in runtimes and export targets are authored as code (a typed module, a tool file, a
framework-specific artifact). When you select such a target, Ever Zero has to turn the facts into
exactly the artifacts that target expects.

The **materialization layer** is the one engine that does this. It compiles the declarative data
repo into whatever a selected target requires — **including code** — on demand, reusing the same
discipline Ever Zero already uses to render web responses: route → ground → constrain → project, with a
two-layer cache and reviewable promotion.

This page describes the materialization pipeline and its seam, `MaterializationProviderRef`. The
authoritative specification is **`docs/specs/037-generation-layer/`**; cite it for the contracts and
acceptance criteria.

:::note Status
The `MaterializationProviderRef` seam and the pipeline below are **shipped**: the contract lives in
`@ever-zero/core` (`MaterializationProvider` + the artifact / manifest / eval-gate / provenance shapes),
the token `MaterializationProviderRef` in `@ever-zero/plugin`, the engine in `@ever-zero/runtime`
(`src/materialize/`), the resolve-once-at-boot selection in `@ever-zero/kernel` (`resolveMaterialize`),
and the `0 why <artifact>` provenance reader in the CLI. The framing rule holds: code is a build
artifact, never a fact, and never required — the engine is dormant unless a code-shaped runtime is
opted in.
:::

## Why a materialization layer

Three facts force the design:

- **Code is never required.** The default, OSS, creds-free path uses the native runtime, which
  consumes facts directly. Materialization only runs when you opt into a target that needs code.
- **Code is never a fact (Principle 1).** Anything the layer emits is a **build artifact** — like
  rendered HTML or a lockfile — cached outside the repo, and only *optionally* committed as a
  clearly marked generated file. It is never the source of truth.
- **One engine, not many.** Ever Zero already has an AI + grounding + constrained-decoding + cache +
  eval-gate pipeline for rendering web responses. Rather than build a second code generator, the
  materialization layer **reuses that same pipeline**, pointed at a different output shape.

The result: a single declarative repo can be *materialized* into a target's code form on demand,
and re-materialized automatically when the underlying facts change — exactly like pages plus cache
plus promotion. A user who brings their own code keeps it; Ever Zero generates only what is missing.

## The seam: `MaterializationProviderRef`

`MaterializationProviderRef` is a typed seam in the Ever Zero kernel, minted the same way as
every other provider token (`defineToken<T>(id)`), selected by token in `ever.yml`, resolved once
at boot, least-privilege. It follows the standing seam rules:

- **One implementation wins per environment.** Swap it; never fork the core (Principle 8).
- **Selected in `ever.yml`; secrets by name only** (Principle 9).
- **Additive.** It is a new seam on the kernel; nothing existing is removed or changed.

A **target** is anything that needs artifacts materialized from facts — an optional runtime plugin
or an export adapter. A target registers against the materialization layer and contributes a
**required-artifacts manifest**: the list of files it expects and, for each, how it should be
produced. The layer is the shared machinery; targets are the consumers.

```yaml
# ever.yml — selecting a target that uses materialization (illustrative)
runtime: "@ever-zero/plugin-runtime-<target>"   # opt-in; never a default — omit → native → no codegen
  codegen:
    outDir: ".ever-build"      # gitignored build cache, never under .ever/
materialize:
  commit: false          # cache-only by default
```

:::info OSS-only defaults
The native runtime is always the default and requires no generated code. Every code-shaped
target — and therefore the materialization layer itself — is **opt-in**, never a default. See the
standing OSS-only-defaults rule.
:::

## The pipeline

Materialization runs as a pipeline of six stages per target. It deliberately mirrors Ever Zero's web
request path (route → ground → constrain → project) plus its cache and promotion model, so the same
guarantees — grounding, determinism, the policy gate, reviewable commits — carry over.

```text
select target → gather facts → generate → eval-gate → cache → materialize / commit
```

| # | Stage | What happens | Grounding |
|---|---|---|---|
| 1 | **Select target** | The selected target declares its required-artifacts manifest | The architecture docs |
| 2 | **Gather facts** | Collect the declarative inputs the artifacts derive from | The architecture docs |
| 3 | **Generate** | Deterministic templating where a 1:1 map exists; constrained AI generation where it doesn't | The architecture docs; Principle 3 |
| 4 | **Eval-gate** | Typecheck + the target's own validator + optional golden eval; output is `Untrusted` until the policy gate clears it | The architecture docs; Principles 5, 6, 10 |
| 5 | **Cache** | Key on `(target, dataVersion, seed)`; the hot path never regenerates | The architecture docs; Principle 4 |
| 6 | **Materialize / commit** | Write where the target expects it; cache by default, optional reviewable commit; regenerate when facts change | The architecture docs; Principle 10 |

### 1. Select target

The selected target declares a **required-artifacts manifest** — the concrete set of files it
needs in order to run, and how each should be produced. Different targets want different shapes:
one runtime may want a typed agent module plus a folder of typed tool modules; another may want a
single framework-specific artifact. The layer treats the manifest as the contract for what stages
2–6 must produce.

### 2. Gather facts

The layer collects the declarative inputs each artifact derives from: `ever.yml` (and any
recognized manifest), the instruction/identity files, tool definitions, skills, and any other facts
the target's manifest references. This is a read over the **data repo of facts** — the same
grounded inputs the web-render path uses. Where the repo recognizes multiple layout conventions
simultaneously, the active `ProjectLayoutRef` (proposed) resolves *where* each concept lives; the
materialization layer consumes what it resolves.

### 3. Generate

Generation has two modes, chosen per artifact:

- **Deterministic templating** where a **1:1 map** exists between a fact and the artifact. For
  example, a model choice, instructions, or sandbox selection in `ever.yml` maps directly into the
  target's expected form. This is pure, reproducible, and needs no model call.
- **Constrained AI generation** where no 1:1 map exists — the engine generates into a typed,
  constrained shape, the same constrained-decode discipline Ever Zero uses to render web responses
  (Principle 3: probabilistic planning, deterministic output). The canonical hard case is a tool
  expressed as data (or **learned interactively in the `0` CLI chat**) that a code-shaped target
  needs as a typed module: e.g. a declarative `search` tool → a typed `search.ts`.

This is the keystone: **the same web-render engine generates code**, so there is no separate,
ungoverned code path. Deterministic templating is preferred wherever possible; AI generation is the
exception, reserved for the cases a template cannot cover.

:::tip The deterministic special case
Where a target's mapping is *entirely* 1:1, materialization degenerates into a **pure deterministic
renderer** (same facts in → same bytes out) — no inference at all. The richer cases mix
deterministic templating for the parts that map cleanly with constrained AI generation for the
parts that don't.
:::

### 4. Eval-gate

Nothing generated is trusted on faith. Each artifact passes an **eval gate** before it can be used
or committed:

- **Typecheck** the generated code.
- **Run the target's own validator** — a code-shaped target ships a validator/build step, and the
  layer runs it so the artifacts are checked by the very system that will consume them.
- **Optional golden eval** — a recorded expected-output check; **a golden eval is required before
  a commit**.

Until the gate clears, output carries Ever Zero's `Untrusted<T>` brand and **must pass the policy gate**
before anything executes (Principles 5 and 6: grounded, sandboxed, policy-gated; no execution of
unvetted output). This is what makes generated code safe to run and reviewable to land
(Principle 10).

### 5. Cache

The eval-passed artifacts are cached, keyed on **`(target, dataVersion, seed)`**:

- **`target`** — which target's manifest produced them.
- **`dataVersion`** — the version of the source facts (so a change in the repo invalidates the
  cache).
- **`seed`** — the generation seed, so a given `(intent, data-version, seed)` is reproducible
  (Principle 3).

On a cache hit the layer **never regenerates** — cache-first, inference is the exception
(Principle 4). This is the same two-layer-cache posture the runtime uses for rendered responses.

### 6. Materialize / optionally commit

Finally the layer **materializes** the artifacts — writes them where the target expects them:

- **Cache-only by default**: artifacts live in the build cache / the configurable
  generated-output folder (`runtime.codegen.outDir`), outside the source-of-truth
  facts.
- **Optional reviewable commit** (`commit: true`): the artifacts are committed as **clearly marked
  generated files** — reviewable like a lockfile, reversible, never the source of truth
  (Principle 10).
- **Regenerate when facts change.** Because the cache is keyed on `dataVersion`, editing the
  declarative facts invalidates the cache and the artifacts are re-materialized on next use —
  exactly like pages + cache + promotion.

```yaml
# ever.yml — materialization output controls (illustrative)
runtime: "<code-shaped-guest>"
  codegen:
    outDir: ".ever-build"        # where materialized artifacts are written; never under .ever/
materialize:
  commit: true                   # land artifacts as reviewable, marked generated files
secrets:
  model: MODEL_API_KEY           # any secret a target needs is referenced by NAME only (Principle 9)
```

## Invariants

The layer holds these invariants regardless of target:

- **Code is never required.** The native runtime needs none; generation only happens on an explicit
  opt-in (HARD RULE).
- **Principle 1 holds.** Generated code is a **build artifact**, not a fact. If committed, it is a
  clearly marked generated file, never the source of truth.
- **The user may bring code.** For an imported project that already contains real code, Ever Zero uses
  what is there and **generates only what is missing**.
- **Untrusted until gated.** Output is `Untrusted` and must clear the policy gate before execution
  (Principles 5, 6).
- **Reviewable and reversible.** Optional commits are golden-eval-gated, marked, and revertible
  (Principle 10).

## How targets use the layer

Targets register against `MaterializationProviderRef` with their required-artifacts manifest. Two
broad cases:

- **A 1:1-mappable target** uses the **deterministic** path: it is, in effect, a pure renderer
  (same facts in → same artifact bytes out). This is the deterministic special case of the general
  pipeline.
- **A target whose unit is a typed code module** uses the **AI path** for the parts that don't map
  1:1 — most commonly turning declarative or interactively learned tools into typed tool modules —
  while still using deterministic templating for the parts that do (model, instructions, sandbox
  selection, copying skills verbatim).

In all cases the unit being produced is the target's, the discipline (gather → generate →
eval-gate → cache → materialize) is the layer's, and the facts being compiled are the repo's. The
specific targets that ship as opt-in plugins, and how each maps its primitives, are documented in
their own plugin specs and READMEs; the materialization layer is the shared machinery underneath
them.

## Relationship to the other seams

The materialization layer is one of a small set of native seams that together let Ever Zero host
pluggable runtimes (see the architecture overview and spec `037`):

- **`AgentRuntimeRef` / `RuntimeProviderRef`** — the primary runtime seam (lifecycle, sessions,
  channels, schedules). A code-shaped runtime selected here is exactly the kind of target that
  drives materialization.
- **`ProjectLayoutRef`** — resolves *where* each concept lives across the recognized layout
  conventions; materialization consumes the facts it resolves.
- **`MaterializationProviderRef`** — this page: turns the gathered facts into a target's required
  artifacts, under the gather → generate → eval-gate → cache → materialize pipeline.

Each is **additive**, **opt-in where it concerns a non-native runtime**, and selected by token in
`ever.yml`, resolved once at boot, with secrets referenced by name. The native runtime — which
needs no materialization at all — remains the default.
