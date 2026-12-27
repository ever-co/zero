---
title: Agent-Surface Verbs
sidebar_position: 5
description: The 0 export / skills / providers / new verbs — thin author-facing front doors over machinery the framework already owns (materialization, the skills registry, boot-time resolution, the layout resolver).
---

# Agent-Surface Verbs

Four **additive** verbs put a first-class command in front of machinery the framework already owns. Each is a **thin affordance** — it owns only parsing, honest reporting, the blank-`SKILL.md` scaffold, and pure delegation. None of them is a new engine, a second registry, or a second resolution path (spec 042; CON-001, NFR-001).

:::info Native, generic, opaque
These are native Ever Zero capabilities described in generic terms — an **external target**, an **export adapter**, a **runtime/provider**, a **skill**. Targets and runtimes are **opaque ids** (`export:a`, `runtime:b`). Which external targets exist, and what each one materializes, are owned by the per-target plugin packages; this page never names one.
:::

## The four verbs

| Command | What it does |
| --- | --- |
| `0 export <target>` | **Front door to the generation/materialization layer** (spec 037): materialize the project's agent for a named external target and report what was produced. |
| `0 skills <list \| info <id>>` | **Read-only** inspection of the skills the project resolves across its layout, plugin contributions, and the catalog. |
| `0 providers list` (alias `0 adapters`) | **Read-only** mirror of boot-time resolution: every resolved seam → its winning impl, plus the active runtime. |
| `0 new <skill>` | Scaffold **one** blank skill (`SKILL.md`) into the resolved layout — facts/markdown only, never code. |

## `0 export <target>` — materialize for an external target

`0 export` is the author-facing front door to the generation/materialization layer (spec 037). It resolves the opaque `target` against the resolved provider, drives the materialize pipeline (generation → eval gate → policy gate → cache), and **projects** the honest result. It owns **no** generation, templating, transpile, or AI logic of its own.

```bash
0 export export:a                 # materialize for an opaque target into the build cache
0 export export:a --out ./build   # choose the output dir (must be OUTSIDE the data repo)
0 export export:a --commit        # commit the artifact as a marked generated artifact
0 export export:a --json          # the machine-readable ExportReport
```

What the report tells you, all sourced **solely** from the materialization layer:

- **where** each artifact was written — by default a gitignored build-cache dir (`.ever-build`-class), **never** under `.ever/`. An `--out` inside the data repo is rejected typed `io`: a materialized artifact is a build artifact, never a data-repo fact (Constitution Principle 1).
- **how** each artifact was produced — `deterministic`, `ai`, or `copy`. The split is the layer's, surfaced verbatim.
- **fidelity** — an honest per-element map; a dropped element is reported `absent`, never silently omitted (Principle 5).
- **the gate verdict** — each artifact is born `Untrusted` and reported with its verdict. The verb **never** executes an artifact or marks it trusted (Principle 6).

Failures are typed, never green-on-failure: an unknown or unavailable target is `unknown-target` / `target-unavailable` (the available targets are listed); a blocked gate is `gate-blocked`; a dormant materialization seam is `provider-unresolved`.

:::note Secrets by name
Any target credential `0 export` needs is referenced **by name** and resolved through the secrets boundary. A raw secret value is never read from `ever.yml`, never echoed into the report, and never inlined into a scaffold (Principle 9).
:::

## `0 skills list` / `0 skills info <id>` — inspect the skill surface

`0 skills` is read-only. `list` shows every skill the project resolves across its layout, plugin contributions, and the catalog, **deduped with honest provenance** (each row carries its `source` and origin path). `info <id>` shows one skill's manifest, provenance, and allowed tools.

```bash
0 skills list            # every resolved skill, with provenance
0 skills info triage     # one skill's manifest + provenance + allowed tools
0 skills list --json     # machine-readable
```

An unknown id is a typed `unknown-skill`. The verb writes nothing.

## `0 providers list` / `0 adapters` — what the kernel resolved

`0 providers list` mirrors boot-time resolution **read-only**: every resolved seam → its single winning impl id (with `isDefault`), plus the active runtime. It resolves nothing differently from a real boot and mutates nothing.

```bash
0 providers list         # every resolved seam → winning impl (incl. the runtime)
0 adapters               # the same data, framed as the adapters view (alias)
0 providers list --json  # machine-readable ResolvedRegistry
```

A seam **selected** in `ever.yml` but not bound or resolvable is reported **selected-but-unresolved** — named, with a reason — never invented or omitted (Principle 5). `0 adapters` is a static alias of `0 providers list`.

## `0 new <skill>` — scaffold a blank skill

`0 new` scaffolds **one** blank skill into the resolved layout (default `.ever/skills/<id>/SKILL.md`). It writes a facts/markdown skeleton only — frontmatter plus a TODO body — **never** code (Principle 1). This is distinct from `0 add`, which **installs** an existing skill from the catalog.

```bash
0 new triage
0 new triage --title "Triage" --description "routes incoming reports"
```

It validates the kebab-case id (`invalid-id` otherwise), **refuses to overwrite** an existing skill (`skill-exists`, never clobbering the author's bytes), and appends one teaching-journal entry like the other authoring verbs. A refused scaffold writes nothing — the operation is reversible by inaction.

## One source of truth for both audiences

Every verb returns a typed result: exit `0` on success, a non-zero exit plus a typed error code on failure. The human view and the `--json` envelope project the **same** facts (NFR-006), and a failure is never reported as success (Principle 5).

## The native default stays code-free

`skills`, `providers`, and `new` never enter the generation engine and never require repo code — they read the layout, registry, and catalog only. **Only** `0 export` reaches the materialization layer, and only for an explicitly named target. A repo with no code-shaped guest keeps that seam dormant, and `0 export` reports it honestly rather than fabricating an artifact.

## Open items (routed to Governance)

A handful of clarifications are tracked against this surface; each is recorded as a `TODO` at the relevant call site and linked to the spec [research log](../specs/042-cli-agent-verbs/research.md#open-items-routed-to-governance):

- **CL-1** — whether `0 export` supports a dry-run / multi-target invocation (`export.ts`).
- **CL-2** — how an unavailable L2 validator is surfaced in the export report (`export.ts`).
- **CL-3** — duplicate-skill precedence: show shadowed duplicates or only the effective winner (`agent-verbs.ts` `listSkills`).
- **CL-4** — greenfield provider listing: how default winners are annotated with no `ever.yml` (`providers.ts`).
- **CL-5** — skill-id validation / frontmatter reconciliation for the scaffold (`agent-verbs.ts` `scaffoldBlankSkill`).
- **CL-6** — whether `0 adapters` is a strict alias or also lists export targets (`providers.ts`).
- **CL-7** — the precise machine-output envelope shape at the projection sites.

## Learn more

- [The `0` Command Surface](./command-surface.md) — the flat reference for every verb.
- [Part XIX · The CLI in Depth](../design/19-cli-in-depth.md) — the design reasoning behind the two-register CLI.
