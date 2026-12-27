# Quickstart — CLI agent verbs (`export`, `skills`, `adapters`/`providers`, `new`)

**Feature**: `042-cli-agent-verbs` · **Plan**: ./plan.md

How a developer exercises the four agent verbs the `0` binary adds:
**list** the skills and runtimes/providers a project resolved, **scaffold** a blank skill, and
**export** the agent for an external target via the generation layer — all **creds-free** against
a local data repo. Everything here maps to an acceptance scenario in `./spec.md`. These verbs are
additive to the `0` surface and carry **no vendor edge**: `0 export` delegates to the resolved
materialization provider (`037`); `0 skills`/`0 adapters`/`0 providers` only LIST what the kernel
already resolved; `0 new` writes one FACTS/MD skill into the resolved layout (`036`). An external
**target** is named by an OPAQUE id here (e.g. `export:a`) — never a product name.

---

## 0. Prerequisites

- Node ≥ 24, pnpm.
- An Ever Zero data repo you can run locally (`ever.yml` + content) — e.g. a code-free jobs site.
- **No credential required.** Inspection (`skills`/`adapters`/`providers`) and scaffolding
  (`new`) are creds-free; `0 export` runs creds-free on its deterministic path. With no
  `AI_GATEWAY_API_KEY`, the offline provider answers deterministically (creds-free by design).

A minimal data repo:

```yaml
# ever.yml — declarative selection only; secrets are NAMES, never values (Principle 9)
providers:
  agent: "@ever-zero/provider-ai-sdk"      # the default agent provider (OSS default)
extensions: []
# (no `runtime:` block ⇒ the NATIVE runtime is the default; no codegen — Principle 1)
```

---

## 1. List the runtimes/providers the project resolved (`0 providers list` / `0 adapters`)

Both verbs mirror **boot-time** resolution (resolved once at boot, Principle 8/9). They are
**read-only** — they never change selection.

```bash
0 providers list           # every resolved seam → winning impl (incl. the resolved runtime)
0 providers list --json    # machine-readable ResolvedRegistry
0 adapters                 # the runtime/provider subset — the familiar "adapters" view (same data)
```

`0 providers list --json` returns the `ResolvedRegistry` (each `seam` → its winning `impl` id,
`isDefault`, advertised `capabilities`; plus the resolved `runtime`, or none ⇒ the native default):

```jsonc
{
  "providers": [
    { "seam": "@ever-zero/core:agent-provider", "impl": "provider:ai-sdk", "isDefault": true },
    { "seam": "ever.deploy", "impl": "deploy:node", "isDefault": true }
  ]
  // no "runtime" key ⇒ the NATIVE runtime (the default) — an opaque id appears only when a guest is selected
}
```

**Verify it reflects boot-time selection, never re-selects (FR-008, Principle 8/9).**

```bash
0 providers list --json | grep -q '"isDefault": true'   # the OSS default is visible
# (the verb has no flag that SETS a provider — selection is ever.yml data, resolved once at boot)
```

**Verify native phrasing (FR-009).** A resolved impl is reported by its
**registered id** (e.g. `provider:ai-sdk`, or `runtime:b` for a selected guest), never a brand.

---

## 2. List & inspect the resolved skills (`0 skills list` / `0 skills info`)

Read-only projections over the **effective resolved** skills — the layout's `skills/<id>/SKILL.md`
(`036`), `SkillPoint` contributions, and catalog-installed skills.

```bash
0 skills list                 # id · title · source (layout|point|catalog) · origin
0 skills list --json
0 skills info triage          # one skill's resolved manifest + provenance + allowed tools
```

```jsonc
// 0 skills list --json
[
  { "id": "triage", "title": "Triage", "description": "Triage an incoming report.",
    "source": "layout", "origin": ".ever/skills/triage/SKILL.md" }
]
```

**Verify it is read-only (FR-005, NFR-001).** Listing/inspecting installs, fetches, and mutates
**nothing** — installing an existing skill stays the existing `0 add`.

**Verify honest provenance (FR-006, Principle 5).** `source` reports where each skill actually
resolved from; an unknown id fails typed:

```bash
0 skills info does-not-exist; echo "exit=$?"   # non-zero; code "unknown-skill" under --json (never a fake)
```

---

## 3. Scaffold a blank skill (`0 new <skill>`) — FACTS/MD, never code

`0 new` writes **one** blank Agent-Skills `SKILL.md` into the **resolved layout** (`036`; default
`.ever/skills/<id>/SKILL.md`). It is the only data-repo write here — and it writes FACTS/MD, never
code (Principle 1).

```bash
0 new release-notes --title "Release notes" --description "Draft release notes from merged changes."
```

It creates a stub the author fills in:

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

**Verify it refuses to clobber & rejects a bad id (FR-012, Principle 5).**

```bash
0 new release-notes; echo "exit=$?"   # non-zero; code "skill-exists" — never silently overwritten
0 new "Bad Id";      echo "exit=$?"   # non-zero; code "invalid-id" — ids are kebab-case
```

**Verify it scaffolded into the resolved layout + journaled it (FR-011, FR-012, Principle 10).**

```bash
0 skills list --json | grep -q '"id": "release-notes"'   # the new blank skill is now resolved
# one teaching-journal entry was appended — the scaffold is reviewable/reversible in Git
```

**Verify the payload shape (contract).** The written stub matches `blankSkillManifest` in
`cli-agent-verbs.schema.json` — FACTS/MD only, kebab-case id, optional by-name tool allow-list.

---

## 4. Export the agent for an external target (`0 export <target>`)

`0 export` **delegates** to the resolved materialization provider (`037`): it resolves the opaque
target, runs the generate → eval-gate → policy-gate → cache pipeline, and writes a **build
artifact OUTSIDE the data repo** (the native runtime needs none of this — export is opt-in).

Discover the targets the resolved provider advertises (no product names — opaque ids):

```bash
0 export --help            # lists the available export targets the provider advertises (e.g. export:a)
```

Export to an opaque target, cache-only (the OSS-default path), with a machine-readable report:

```bash
0 export export:a --seed 7 --json
```

```jsonc
// ExportReport — points at WHERE bytes were written + HOW trustworthy they are (it carries no bytes)
{
  "target": "export:a",
  "outDir": "ever.export/",                 // OUTSIDE the data repo (Principle 1)
  "artifacts": [
    { "path": "agent.txt", "kind": "framework-prompt", "status": "Untrusted", "fromCache": false }
  ],
  "fidelity": { "instructions": "full", "skills": "full", "hooks": "absent" },  // honest, verbatim (P5)
  "gated": true,                            // eval gate AND policy gate cleared (P6)
  "committed": false                        // cache-only default (037)
}
```

**Verify the artifact lands OUTSIDE the data repo (FR-002, Principle 1).** An `--out` path inside
the data repo is rejected:

```bash
0 export export:a --out .ever/; echo "exit=$?"   # non-zero; code "io" — a build artifact is never a fact
```

**Verify honest fidelity + Untrusted birth (FR-003, FR-004, Principle 5/6).** A dropped element
(e.g. `hooks: "absent"`) is **reported**, not hidden; each artifact is born `Untrusted` until the
policy gate clears it — `0 export` reports the verdict, it never runs the artifact.

```ts
// contract: cli-agent-verbs.ts — ExportedArtifact.status is "Untrusted" until the policy gate clears it
// (clear the gate before doing anything with the materialized artifact — Principle 6)
```

**Verify an unknown/unavailable target fails typed (FR-001, Principle 5).**

```bash
0 export export:does-not-exist; echo "exit=$?"   # non-zero; code "unknown-target" — never a fabricated artifact
```

**Optionally commit as a marked generated artifact (FR-002, Principle 10).** `--commit` stores it
reviewable-like-a-lockfile and raises the eval bar (golden before commit):

```bash
0 export export:a --commit       # a clearly-marked GENERATED artifact (reviewable, reversible)
```

---

## 5. It all scripts deterministically & creds-free (NFR-001, NFR-002)

Every verb returns a stable exit code + a `--json` payload, with no prompt on the one-shot path —
and steps 1–3 (and the deterministic export path) need **no secret**.

```bash
set -e
0 providers list --json   > providers.json     # read-only, creds-free
0 skills list --json      > skills.json         # read-only, creds-free
0 new demo-skill                                # scaffold, creds-free (FACTS/MD)
0 export export:a --json  > export.json          # delegates to 037; deterministic path is creds-free
```

---

## Done — what you have proven

- `0 providers list` / `0 adapters` **mirror boot-time resolution** (seam → winning impl,
  `isDefault`, resolved runtime) and **never re-select** — reported by registered id, no product
  name (§1; FR-008, FR-009, FR-010, P8/P9).
- `0 skills list` / `0 skills info` are **read-only** projections over the effective resolved
  skills, with honest provenance; installing stays `0 add` (§2; FR-005, FR-006, FR-007, P5).
- `0 new <skill>` scaffolds **one blank FACTS/MD `SKILL.md`** into the resolved layout, refuses to
  overwrite, rejects a bad id, and journals the change (§3; FR-011, FR-012, P1/P5/P10).
- `0 export <target>` **delegates** to the materialization layer, writes a build artifact
  **OUTSIDE the data repo**, reports an **honest fidelity map**, and births artifacts `Untrusted`
  until the policy gate clears them — a typed failure on a miss, never a fake (§4; FR-001..FR-004,
  P1/P5/P6/P10).
- Every verb is **deterministic, scriptable, and creds-free** on its default path (§5; NFR-001,
  NFR-002, P9).

These collectively satisfy the spec's Review & Acceptance Checklist for `042-cli-agent-verbs`.
