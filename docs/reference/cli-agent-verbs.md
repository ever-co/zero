---
title: "CLI: agent verbs"
sidebar_position: 52
description: "Reference for the agent-surface 0 verbs: export, skills list/info, providers list (adapters alias), and new."
---

# CLI: agent verbs

The `0` CLI already drives an Ever Zero project end to end — authoring, teaching, building,
deploying, and inspecting. This page is the reference for a small, additive group of
**agent-surface verbs** that expose machinery the framework already owns: materializing the
agent for an external target, listing and inspecting the skills a project recognizes, listing
the providers/runtimes a deployment would actually use, and scaffolding a blank skill to start
authoring one.

These verbs are specified in `docs/specs/042-cli-agent-verbs/` (spec 042). They are **purely
additive**: nothing existing is renamed or removed, and each verb is a thin affordance over a
capability the framework already has — the generation/materialization layer
(`docs/specs/037-generation-layer/`), the skills registry/catalog and the Agent-Skills
`SKILL.md` format, the kernel's boot-time provider/runtime resolution (what `0 check` already
computes), and the layout resolver (`docs/specs/036-agent-layout-recognition/`).

## The verbs at a glance

| Verb | What it does | Side effect | Reaches the generation layer |
|---|---|---|---|
| `0 export <target>` | Materialize the agent for a named external target | Writes a build artifact **outside** the data repo | Yes — front door to spec 037 |
| `0 skills list` | List the skills the project recognizes | Read-only | No |
| `0 skills info <id>` | Show one recognized skill's metadata | Read-only | No |
| `0 providers list` | List the resolved provider/runtime winner per seam | Read-only | No |
| `0 adapters` | Alias view of `0 providers list` (runtime/provider subset) | Read-only | No |
| `0 new <skill>` | Scaffold a blank `SKILL.md` skill | Writes one declarative `SKILL.md` | No |

Two design rules cut across all of them (spec 042 FR-011, FR-012, FR-014):

- **Additive only.** The verbs are registered alongside every existing `0` verb (the teaching
  family, `dev`/`build`/`deploy`/`promote`/`rollback`, `check`/`plugins`/`add`/`agents`/`why`/
  `validate`, …). No existing verb changes, and the `0 adapters` alias shadows nothing.
- **Consume, never re-implement.** Each verb resolves through the framework's existing
  machinery; it adds no second skills store, no parallel resolution path, and no separate
  generation engine.

Every verb is usable by an agent driving the CLI, not only a human at a terminal: each prints
a human view and, with `--json`, a machine-readable projection of the **same** underlying facts
(spec 042 FR-015, FR-016). On the one-shot path the verbs do not prompt — they return a stable
exit code and (under `--json`) a typed payload, so they are scriptable in CI.

:::note Native phrasing
In the CLI surface, its output, and this page, an external **target** is described generically
as an "export target" or "external target" and is named by an **opaque id** (for example
`export:a`). The CLI never names a specific external framework or product; concrete target
names live only inside the dedicated export-adapter plugin packages and their own docs
(spec 042 NFR-007).
:::

---

## `0 export <target>`

Materialize (export) the project's agent for a named **external target** — a framework
artifact — by invoking the **generation/materialization layer** (spec 037). The verb is a thin
front door: it parses arguments, calls the materialization driver, and reports the result
honestly. It contains **no** generation, templating, transpile, or AI logic of its own
(spec 042 FR-001, NFR-001).

Exporting is **opt-in** and only ever reaches the (already opt-in) materialization engine for a
target the author explicitly names. The default native, code-free path needs none of this
(spec 042 FR-014, NFR-008).

### Behaviour

When you run `0 export <target>`, the verb (spec 042 FR-002, FR-003):

1. Resolves the target's **own** required-artifacts manifest (the target declares what it
   needs).
2. Runs spec 037's existing six-step pipeline (gather facts -> generate -> eval-gate -> policy
   gate -> cache -> materialize/optionally commit).
3. Reports each produced artifact with its **path** and its **generation strategy** — one of
   `deterministic` (a 1:1 template map existed), `ai` (constrained AI generation), or `copy`
   (copied verbatim, e.g. an Agent-Skills `SKILL.md`).
4. Reports each artifact as **inert, `Untrusted` build output** that has cleared (or failed)
   spec 037's eval-gate plus the policy gate. The verb never executes an artifact, never marks
   one `Trusted` itself, and never presents a failing artifact as a success — clearing the
   `Untrusted` brand stays the policy gate's job.

### Where artifacts are written

The verb honors spec 037's write policy (spec 042 FR-003):

- **Default:** the gitignored build cache (the configurable `ever.output/`-class output dir,
  e.g. an export dir under `runtime.codegen.outDir`) — **never** the `.ever/` fact tree. The
  report states where artifacts were written.
- **Commit opt-in** (mirroring `materialize.commit`): writes the artifacts as
  **clearly-marked generated artifacts**, reviewable like a lockfile — never the source of
  truth (Principle 1, Principle 10).

An `--out` path that points **inside** the data repo is rejected with a typed `io` error: a
build artifact is never a fact (Principle 1).

### Usage

```bash
# List the export targets the resolved provider advertises (opaque ids — no product names)
0 export --help

# Export to an opaque target, cache-only (the OSS-default path), machine-readable report
0 export export:a --seed 7 --json

# Commit the result as a clearly-marked generated artifact (raises the eval bar: golden before commit)
0 export export:a --commit
```

The illustrative flags (spec 042 data-model; the exact flag names are pinned in the plan):

| Flag | Default | Meaning |
|---|---|---|
| `<target>` (arg) | — | Opaque target id (e.g. `export:a`); an unrecognized id is a typed `unknown-target` error |
| `--out` | `runtime.codegen.outDir` / gitignored export dir | Output dir; a path inside the data repo is rejected (`io`) |
| `--commit` | `false` | Write a marked generated artifact instead of cache-only |
| `--seed` | — | Part of the cache key `(target, dataVersion, seed)` |
| `--json` | `false` | Emit the structured `ExportReport` |

### The report

`--json` emits an `ExportReport` that **points at where bytes were written and how trustworthy
they are** — it does not carry the bytes themselves:

```jsonc
{
  "target": "export:a",
  "outDir": "ever.export/",                 // OUTSIDE the data repo (Principle 1)
  "artifacts": [
    { "path": "agent.txt", "kind": "framework-prompt", "status": "Untrusted", "fromCache": false }
  ],
  "fidelity": { "instructions": "full", "skills": "full", "hooks": "absent" },  // honest, verbatim
  "gated": true,                            // eval gate AND policy gate cleared
  "committed": false                        // cache-only default
}
```

The `fidelity` map is reported **verbatim** from the target's honest per-element map: a dropped
or partial element (e.g. `hooks: "absent"`) is surfaced, never hidden (spec 042 FR-003,
Principle 5). `fromCache` is reported honestly — the hot path returns cached bytes (Principle 4).

### Failure modes (typed)

`0 export` fails with a clear, actionable, typed error and a meaningful exit status; it never
silently substitutes a different target, fabricates an artifact, or falls back to a non-OSS
default (spec 042 FR-004, Principle 5):

| Code | When |
|---|---|
| `unknown-target` | The named target has no registered materialization implementation |
| `target-unavailable` | The target is known but cannot be materialized in this environment |
| `eval-failed` | Generated artifacts did not pass spec 037's eval-gate |
| `gate-blocked` | The policy gate refused the output |
| `io` | An `--out` path inside the data repo (or similar I/O constraint) |

:::note Open questions (spec 042 Clarifications)
Whether `0 export` offers a `--dry-run`/plan-only mode (print the required-artifacts manifest
and the would-be strategy per artifact without generating), whether it accepts multiple targets
in one invocation, and the exact surfaced status/exit code when spec 037's runtime-validator
toolchain is unavailable on the host, are marked **proposed** and deferred to the plan.
:::

---

## `0 skills list`

Enumerate the skills the project recognizes **across its resolved layout**, printing each
skill's id/name and a short description sourced from the existing skills registry/catalog,
deduplicated across the recognized locations. The command is **read-only** — it writes nothing
(spec 042 FR-005). Installing a skill stays the existing `0 add`; this verb only lists.

```bash
0 skills list           # id · title · source (layout | point | catalog) · origin
0 skills list --json
```

Each listed skill carries honest provenance — a `source` of `layout` (a recognized
`skills/<id>/SKILL.md`, located by the layout resolver of spec 036), `point` (a `SkillPoint`
contribution), or `catalog` (a catalog-installed skill via `0 add`) — plus the resolved
`origin` path (spec 042 FR-006, Principle 5):

```jsonc
// 0 skills list --json
[
  {
    "id": "triage",
    "title": "Triage",
    "description": "Triage an incoming report.",
    "source": "layout",
    "origin": ".ever/skills/triage/SKILL.md"
  }
]
```

:::note Proposed: shadowed duplicates
How the listing displays the **same skill id recognized under two layout locations** (report
both with their source, or the winning one with a shadow note) is **proposed** — to be aligned
with the layout resolver's precedence and logging (spec 036). See spec 042 Clarifications.
:::

## `0 skills info <id>`

Print one recognized skill's metadata — id/name/description plus the location it resolved from —
read from the registry. For an **unknown id** it reports a typed `unknown-skill` (not-found)
error rather than fabricating metadata (spec 042 FR-006).

```bash
0 skills info triage
0 skills info does-not-exist; echo "exit=$?"   # non-zero; code "unknown-skill" under --json
```

The detail view references the resolved Agent-Skills `SkillManifest` (it is referenced, not
redefined here) and, when declared, the skill's least-privilege `allowed-tools` allow-list,
surfaced for review (spec 042 FR-007, Principle 9).

---

## `0 providers list` (alias `0 adapters`)

Print, per seam, the **resolved winner** a deployment would use — exactly as the kernel
resolves providers and the runtime at boot, surfacing the **same resolution** `0 check` already
computes. It is **read-only** and resolves nothing differently from a real boot (spec 042
FR-007). The selection itself is `ever.yml` data resolved once at boot; this verb only lists it,
it never re-selects.

The seams reported include the Git host, the agent/runtime, the render kit, the cache, the
deploy target, and the data source, plus the active runtime.

```bash
0 providers list           # every resolved seam -> winning impl (incl. the resolved runtime)
0 providers list --json    # machine-readable ResolvedRegistry
0 adapters                 # the runtime/provider subset — the familiar "adapters" view (same data)
```

```jsonc
// 0 providers list --json
{
  "providers": [
    { "seam": "@ever-zero/core:agent-provider", "impl": "provider:ai-sdk", "isDefault": true },
    { "seam": "ever.deploy", "impl": "deploy:node", "isDefault": true }
  ]
  // no "runtime" key ⇒ the NATIVE runtime (the default); an opaque id appears only when a guest runtime is selected
}
```

Each resolved provider reports its `seam` (the `ProviderRef` token id — exactly one impl wins
per ref), the winning `impl`'s **registered id** (e.g. `provider:ai-sdk`, or `runtime:b` for a
selected guest runtime — never a product/brand name), whether it `isDefault` (the built-in OSS
default for that seam), and any advertised `capabilities`. The resolved `runtime` is the seam
of spec 035 (`AgentRuntimeRef`/`RuntimeProviderRef`); when absent, the native runtime is the
default (spec 042 FR-007, Principle 8).

### Honest reporting

A seam whose provider is **selected in `ever.yml` but whose plugin is not installed/resolvable**
is reported **honestly** as selected-but-unresolved — named, with an actionable reason — rather
than shown as resolved or silently omitted. The listing never invents a winner (spec 042
FR-008, Principle 5, Principle 9).

`0 adapters` renders the **same** boot-time data as `0 providers list`, filtered to the
runtime/provider subset (the alias view).

:::note Proposed: greenfield and the two senses of "adapter"
Two points are **proposed** (spec 042 Clarifications): how the listing presents a project run
**before any `ever.yml` exists** (print default winners with a "default (no selection)"
annotation vs. report "no project configured yet"); and whether `0 adapters` is a strict alias
of `0 providers list` (resolved seam winners only) or also lists the available **export
targets** `0 export` can target — and how the help text disambiguates the two senses without
naming any external product.
:::

---

## `0 new <skill>`

Scaffold a **blank** skill in the **Agent-Skills `SKILL.md` format** at the project's recognized
skills location (the destination resolved by spec 036's layout resolver, default
`.ever/skills/<id>/SKILL.md`). It writes **only** that skill skeleton — a declarative
`SKILL.md`, **never code, never a tool implementation, nothing under a code path** (spec 042
FR-009, Principle 1). This is the only data-repo write among the agent verbs.

```bash
0 new release-notes --title "Release notes" --description "Draft release notes from merged changes."
```

The scaffolded stub is a fact file for the author to fill in:

```markdown
<!-- .ever/skills/release-notes/SKILL.md  (scaffolded by `0 new`) -->
---
name: Release notes
description: Draft release notes from merged changes.
# allowed-tools: []        # optional least-privilege tool allow-list (Principle 9)
---

# Release notes

TODO: describe when the agent should use this skill, and the steps it follows.
```

The illustrative options (spec 042 data-model):

| Option | Default | Meaning |
|---|---|---|
| `<skill>` (arg) | — | Kebab-case skill id (`^[a-z][a-z0-9-]*$`, ≤64 chars); an invalid id is a typed `invalid-id` error |
| `--title` | title-cased id | The `SKILL.md` frontmatter `name` |
| `--description` | a TODO placeholder | Never a fabricated description — the author fills it in |

### Safety

- **Never overwrites** an existing skill of the same name: it reports a typed `skill-exists`
  error so an authored skill cannot be clobbered by accident (spec 042 FR-010, Principle 10).
- **Rejects an invalid id** (`invalid-id`) — no silent normalization-into-success.
- The scaffold is reviewable and reversible like the other authoring verbs (it appends one
  teaching-journal entry; the change is visible in Git).

```bash
0 new release-notes; echo "exit=$?"   # non-zero; code "skill-exists" — never silently overwritten
0 new "Bad Id";      echo "exit=$?"   # non-zero; code "invalid-id" — ids are kebab-case
```

:::note Proposed
The exact skill-id validation/normalization rule (spaces / path separators / reserved chars ->
error vs. auto-normalize) and the conventional `SKILL.md` frontmatter the scaffold writes are
**proposed** — to be matched against the existing skill-id conventions (spec 042 Clarifications).
:::

---

## Outcomes and exit status

Every verb produces a stable, machine-readable outcome — a typed result and a meaningful exit
status — so success is never conflated with failure and the verbs are scriptable in CI
(spec 042 FR-016). Failures surface as a typed error with a stable `code` drawn from:

`unknown-target` · `target-unavailable` · `eval-failed` · `gate-blocked` · `unknown-skill` ·
`skill-exists` · `invalid-id` · `layout-unresolved` · `io`

The read-only verbs (`0 skills list`/`info`, `0 providers list`/`0 adapters`) and `0 new` run
**creds-free**. `0 export` is creds-free on its deterministic path and references any model
credential **by name** through the existing secrets boundary when the AI generation path is
taken — never read from `ever.yml`, never echoed in output, never inlined into a scaffolded
skill or a reported artifact (spec 042 FR-013, NFR-005, Principle 9).

A short scripted run, all creds-free on the default path:

```bash
set -e
0 providers list --json   > providers.json     # read-only, creds-free
0 skills list --json      > skills.json         # read-only, creds-free
0 new demo-skill                                # scaffold, creds-free (FACTS/MD)
0 export export:a --json  > export.json          # delegates to spec 037; deterministic path is creds-free
```

## What these verbs do not do

By design, these verbs **consume** the following and do not re-implement them (spec 042
CON-002, NFR-001):

- **The materialization pipeline** — the seam, the required-artifacts manifest, the six-step
  lifecycle, the deterministic-vs-AI split, the eval-gate, and the cache/commit/regenerate
  policy. Owned by spec 037; `0 export` is only its author-facing front door.
- **The skills registry/catalog and the `SKILL.md` format** — the `SkillRef`/`SkillManifest`
  model, the 3-level loader, and the catalog/`0 add` install path. `0 skills *` reads them and
  `0 new` scaffolds into the recognized location; neither redefines the format.
- **Provider/runtime resolution** — the kernel's boot-time resolution and the runtime seam of
  spec 035, and what `0 check` computes. `0 providers list` surfaces the resolved result.
- **The layout resolver** — `ProjectLayoutRef` (spec 036): dual/multi-layout recognition,
  precedence, and logging. The skills/scaffold verbs consume the resolved skills location.
- **The policy gate and the sandbox** — `0 export` reflects their verdict; it never bypasses,
  simulates, or re-implements them.

The hosted-console equivalents of these verbs and any agent-driven invocation policy through a
hosted surface are out of scope for spec 042 (the bi-modal machine-readable mode of the verbs
themselves is in scope). Which external targets exist, and what each materializes, are owned by
the per-target plugin features, not by these verbs.

## See also

- Spec 042 — `docs/specs/042-cli-agent-verbs/` (the source spec for these verbs).
- The generation/materialization layer — `docs/specs/037-generation-layer/` (what `0 export`
  drives).
- Agent layout recognition — `docs/specs/036-agent-layout-recognition/` (how skills locations
  and the layout resolve).
- The runtime provider seam — `docs/specs/035-runtime-provider/` (what `0 providers list`
  surfaces as the active runtime).
