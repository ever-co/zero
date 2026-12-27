---
title: Generation & materialization
sidebar_position: 52
description: "How Zero compiles a code-free repo of facts into a runtime's required artifacts on demand — deterministically or with constrained AI — eval-gated, cached, and optionally committable, with code never required."
---

# Generation & materialization

An Ever Zero data repo holds **facts, not code** (Principle 1): declarative YAML and Markdown that
read like a description of the business, not a codebase. The built-in Zero runtime needs
nothing more — it renders each web response, and runs each agent turn, directly from those
facts. But some opt-in runtime providers are **code-shaped**: they expect source files (an
agent module, typed tool modules, channel modules) at specific paths. The
**generation/materialization layer** is the one native engine that bridges that gap: it
**compiles facts into the artifacts a selected runtime requires — including code — on
demand**, without ever requiring you to write or commit code yourself.

The load-bearing promise is simple:

CALLOUT[key] Code is never required, but is generatable on demand :: The code-free path is
always the default. The engine lies dormant unless you opt a code-shaped runtime in by token
in `ever.yml`. When you do, it generates exactly what that runtime needs from your facts —
eval-gated, cached, and optionally committed — and regenerates only when the source facts
change. A generated file is a build artifact, never a fact, and never the source of truth.

This page describes the layer in native terms. The full feature contract lives in the spec
dir `docs/specs/037-generation-layer/` (the `MaterializationProviderRef` seam, the six-step
pipeline, the four invariants).

## The same engine that renders the web, pointed at code

Zero already has a disciplined pipeline for turning facts into safe, deterministic,
cache-first output: the web render flow **route → ground → constrain → project**, with a
two-layer cache and reviewable promotion. Materialization is **that same machinery pointed at
code instead of HTML** — it grounds facts with provenance, constrains a typed output, brands
the result untrusted, caches it by data-version, and promotes auditable results. It is built
on machinery Zero already ships rather than a parallel one.

DIAGRAM: Facts (YAML/MD) => Generate (deterministic | AI) => Eval-gate => Cache => Materialize / optionally commit

Because it reuses the render engine, materialization inherits the render engine's guarantees:
probabilistic *planning* but deterministic *output* (Principle 3), cache-first with inference
as the exception (Principle 4), and grounded-with-provenance / never-execute-injected-
instructions (Principle 5).

## The pipeline (six steps, per artifact)

The engine runs the same ordered pipeline for every artifact a target requires:

| Step | What happens |
|---|---|
| 1. Select target | The selected runtime declares its **required-artifacts manifest** — which files it needs, at which paths, and the default strategy for each. The manifest is the target's, not Zero's. |
| 2. Gather facts | The relevant facts are located by the layout resolver and grounded with provenance — the **same** grounding the web render uses. There is no second fact store. |
| 3. Generate | Deterministic templating where a 1:1 map exists; constrained AI generation where it does not; Agent-Skills files copied verbatim (see below). |
| 4. Eval-gate | Type-check (always) + the runtime's own validator (always) + an optional golden eval (before commit). The artifact is born untrusted and stays so until it clears this gate **and** the policy gate. |
| 5. Cache | The gated bytes are cached on key `(target, dataVersion, seed)`. A hit returns the stored, already-gated bytes and skips generate and eval-gate. |
| 6. Materialize / commit | The artifact is written to a gitignored build cache (default), or — with `commit: true` — additionally into the tree as a clearly-marked generated artifact. |

**Regenerate-on-change** closes the loop: when a source fact changes, the affected
artifact's data-version changes, its one cache entry misses, and the pipeline re-runs for
**that artifact only** — exactly like pages + cache + promotion.

## Two generation strategies (the keystone idea)

The generate step splits two ways, and getting that split right is what makes this the
keystone of runtime plurality.

CALLOUT[info] Deterministic where a map exists; AI where it does not :: Many facts map 1:1 to
their artifact form — a model id, an instructions block, an MCP server list, a sandbox
choice, an agent scaffold. Those are produced by **deterministic templating with no model
call**, so the same facts yield byte-identical output. Where no 1:1 map exists — a
declarative tool definition in YAML, or a tool **learned interactively in the `0` CLI chat** —
the engine uses **constrained AI generation through the same render engine** to produce the
typed module the runtime requires, pinned reproducible by `(target, dataVersion, seed)`.

A third case is not really generation at all:

- **`copy` — Agent-Skills, verbatim.** Skills in the Agent-Skills `SKILL.md` format are
  copied **byte-for-byte, zero-translation** — never generated, never AI-processed, never
  schema-transformed. The format is identical across the recognized runtimes, so this is the
  single largest free interop win.

| Strategy | When | Model call? | Determinism |
|---|---|---|---|
| `copy` | Agent-Skills `SKILL.md` | no | byte-for-byte identical |
| `deterministic` | a 1:1 fact→form map exists (model id, instructions, sandbox, scaffold) | no | byte-for-byte by construction |
| `ai` | no 1:1 map (a YAML/learned tool → a typed module) | yes | pinned by `(target, dataVersion, seed)` + eval-gated |

A pure-deterministic **export target** (one that emits a single framework artifact by a 1:1
map) is the **deterministic special case** of this one engine — its manifest simply carries
no `ai` entry. It is *not* a separate subsystem, and it gets **no** "trusted because
deterministic" shortcut: it clears the same gates as everything else.

## Eval-gated, then policy-gated — never trusted on faith

Every produced artifact — deterministic, AI, or copied — is born **untrusted** and is inert
until it clears two distinct, ordered checks. The eval-gate runs cheapest-first and fails
fast:

1. **Type-check (always).**
2. **The selected runtime's own validator (always)** — invoked through that runtime's
   **public surface only** (its CLI / build command), never by reimplementing or importing
   its internals.
3. **An optional golden eval (required before `commit: true`).**

A passing eval-gate does **not** by itself make an artifact runnable. The candidate must
*additionally* pass the **policy gate** — the same gate that governs web rendering. Only the
conjunction of an eval pass **and** a policy pass clears the untrusted brand so the artifact
may run, cache, or commit. Both the deterministic and AI paths clear the identical two gates;
there is no per-strategy exemption. The trust model, the sandbox, and secrets-by-name are
described in [Agent security & trust](./agent-security-and-trust.md).

On any gate failure the engine **never** silently materializes the failing artifact. It takes
exactly one of, in fixed preference order:

1. a **bounded** AI retry that feeds the validator's verbatim diagnostics back as grounding;
2. a fall back to a deterministic skeleton **that itself re-enters the gate**;
3. a **hard error** so the runtime does not come up.

Every outcome — including each retry verdict — is logged, so the correction trail is
reviewable.

## Cached by data-version, regenerated per artifact

The materialization cache reuses Zero's existing two-layer cache machinery and is keyed on
**`(target, dataVersion, seed)`**:

- **`target`** keeps materializations of the same facts to different runtimes in independent
  namespaces — switching the selected runtime never serves a stale cross-target artifact.
- **`dataVersion`** is a **content hash of the gathered fact subset for that one artifact —
  not a git SHA.** Two commits that leave an artifact's inputs untouched (a reordered YAML
  key, a reflowed comment) produce the same `dataVersion`, so the artifact stays a cache hit
  with no model call.
- **`seed`** pins the AI path reproducible.

Because the key, the data-version, and regeneration are all **per-artifact**, editing one
fact invalidates only the artifacts it feeds. Generate once per data-version, serve forever;
the hot path never regenerates on a hit. This is the same loop as pages + cache + promotion —
no new subsystem.

## Where artifacts live: cache by default, commit by opt-in

| Mode | Default? | Where it goes | Reviewability |
|---|---|---|---|
| Cache-only (`commit: false`) | yes | a gitignored, configurable build cache (an `ever.output/`-class dir, **never** `.ever/`); the runtime is pointed there | internal build artifact |
| Commit (`commit: true`) | opt-in | additionally written **into the tree** as a clearly-marked generated artifact | reviewable in a PR like a lockfile |

A committed generated artifact carries a `@generated` header banner, a `linguist-generated`
marker, and a machine-checkable `dataVersion`/`seed` line for drift detection, and a golden
eval is required before that commit lands. Crucially, it is **never the source of truth**: the
facts are canonical, the committed file is a regenerable snapshot. A hand-edit to a committed
generated file is **overwritten** by the next data-version-triggered regeneration — the
banner says so. A file with **no** generated marker is treated as user-authored and is
off-limits to the engine.

### Configuring it in `ever.yml`

Cache/commit/regenerate behavior is driven by a **declarative** `ever.yml` block (all keys
optional with sane defaults, secrets **by name** — never an `ever.config.ts`). Illustrative
shape:

```yaml
runtime: <code-shaped-guest>   # opt-in; default is the native, code-free runtime
  codegen:
    outDir: .ever-build        # gitignored build-cache dir (configurable; never under .ever/)
materialize:
  commit: false                # opt-in; writes marked generated artifacts into the tree
  seed: 7                      # part of the cache key — pins the AI path reproducible
  eval:
    golden: on-commit          # L1 typecheck + L2 runtime-validate are always-on
```

When `commit` is enabled, the committed artifacts also appear under your version control,
clearly marked, so a compliance or engineering reviewer reads them like any other generated,
checked-in file.

## You can bring your own code

The engine is additive, not authoritative. If you import a real project whose author
hand-wrote some of the artifacts a target needs, Zero **uses those files as-is and generates
only the missing ones** — there is no "Zero overwrites your code" mode. The data repo of
facts remains the default and the canonical layer; hand-authored code, when present, is
respected.

## Provenance: ask what produced an artifact

Every materialized artifact carries a **provenance record** — the target it was produced for,
the strategy (`copy` / `deterministic` / `ai`), the exact source facts it was gathered from,
the `seed` and `dataVersion`, the model if the AI path was used, the per-layer gate verdict,
and whether it is untrusted or trusted. The record is stored alongside the cache entry and to
`.ever/state.json`, and is surfaced by `0 why <artifact>`. Nothing about a
generated artifact is a black box: what produced it, from which facts, and with which gate
result is always answerable.

## The four invariants

Everything above is bounded by four invariants that hold the constitution line:

CALLOUT[key] The four invariants :: **(1) Code is never required** — the native runtime needs
none; the engine runs only when a code-shaped guest is opted in. **(2) Facts-never-code holds
(Principle 1)** — a generated artifact is a build artifact downstream of the facts, never a
fact, and lives outside the fact tree. **(3) The user may bring code** — imported
hand-authored artifacts are used as-is; the engine fills only the gaps. **(4) A
pure-deterministic export target is the deterministic special case** of this one engine, not a
separate subsystem — and it is still fully gated.

## How it relates to other features

The generation layer deliberately **owns** the seam, the per-target required-artifacts
manifest contract, the six-step lifecycle, the deterministic-vs-AI decision, the
cache/commit/regenerate policy, and the provenance record. It deliberately **consumes, never
re-implements**:

- the **policy gate** and **sandbox** — see [Agent security & trust](./agent-security-and-trust.md);
- the **runtime engine** the artifacts feed (the agent runtime that boots/attaches/runs);
- the **layout resolver** that locates facts across the recognized convention layouts
  (`docs/specs/036-agent-layout-recognition/`);
- the **grounding** and **cache** machinery shared with the web render;
- each runtime's **own validator command**, invoked through its public surface only;
- the **risk-tier strictness** that can make a golden eval mandatory — consumed as an input
  from the compliance feature (`docs/specs/039-risk-tiers/`).

## Summary

Materialization is the keystone of runtime plurality: one native engine, the same one that
renders the web, that compiles a code-free repo of facts into a selected runtime's required
artifacts on demand — deterministically where a 1:1 map exists, with constrained AI where it
does not, copying Agent-Skills verbatim. Every artifact is eval-gated and policy-gated before
use, cached by `(target, dataVersion, seed)` so it is generated at most once per data-version,
and written to a gitignored build cache by default or committed as a clearly-marked,
reviewable artifact by opt-in. Through it all, **code is never required, a generated artifact
is never a fact, and the facts remain the source of truth.**
