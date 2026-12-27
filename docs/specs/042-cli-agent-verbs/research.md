# Phase 0 Research — CLI agent verbs (`export`, `skills`, `adapters`/`providers`, `new`)

**Feature**: `042-cli-agent-verbs` · **Plan**: ./plan.md · **Spec**: ./spec.md

All decisions trace to the design (the runtime seams; the
generation / materialization layer; CLI phasing) ("add `0 export`/`0 skills list`/`0 adapters`(/`0 providers list`)/`0 new`"),
the existing `0` command surface (`005-cli-verbs`' `command-surface.ts`; the ops-verb idiom of
`034-cli-ops-verbs`' `ops-verbs.ts`), and the sibling seams these verbs delegate to:
`037-generation-layer` (`MaterializationProviderRef`, export-adapter targets, the honest
`FidelityMap`), `035-runtime-provider` (`AgentRuntimeRef`/`RuntimeProviderRef` + the kernel's
boot-time ProviderRef resolution), `036-agent-layout-recognition` (`ProjectLayoutRef` — where a
skill scaffold lands), and the agentic skills surface (`packages/core/src/agentic/skills.ts`,
`SkillPoint`, `@ever-zero/catalog`, `0 add`). Plus the 12-principle Constitution. Nothing here is
invented; genuine gaps are marked `[NEEDS CLARIFICATION]`. This is a **native** Ever Zero feature
described in generic terms — **no external product is named**.

---

## D1 — Four additive verb groups on the existing `0` surface; nothing existing changes

**Decision.** Add four verb groups to the `0` binary — `0 export <target>`, `0 skills
list`/`0 skills info <id>`, `0 adapters` / `0 providers list`, and `0 new <skill>` — exactly as
The design directs. They are **purely additive** to the catalog `005-cli-verbs` already
fixes (`COMMAND_SURFACE`) and the ops verbs `034-cli-ops-verbs` adds; no existing verb, flag, or
behavior is removed or changed. The live oclif `topicSeparator` is a SPACE, so the invocations
read `0 skills list`, `0 providers list`, etc., matching the shipped surface.

**Rationale.** "Improve additively, never remove" is a standing rule (constraints), and the design lists precisely these verbs. The `0` surface already carries the
deploy/teaching/automation families; these four close the agent-surface gap (materialize an
agent for an external target; inspect resolved skills; inspect resolved runtimes/providers;
scaffold a blank skill) without touching the rest. Satisfies FR-001, FR-005, FR-008, FR-011,
CON-002.

**Alternatives considered.** Fold everything into existing verbs (e.g. `0 add` for scaffolding,
`0 check` for listing) — rejected: `0 add` *installs* an existing skill from the catalog and
`0 check` is a diagnostics summary; overloading them would blur two distinct intents and hide the
author-facing surfaces the design calls for. A separate `0 agent` topic grouping all four — rejected:
the surface idiom is flat topic verbs (`0 skills …`, `0 providers …`), and `0 export`/`0 new`
read most naturally as top-level verbs alongside `0 build`/`0 init`.

---

## D2 — `0 export <target>` is a thin front-end to the materialization layer; it owns no codegen

**Decision.** `0 export <target>` **delegates** to the resolved `MaterializationProviderRef`
(`037-generation-layer`): it resolves the opaque export **target** id, runs the existing
generate → eval-gate → policy-gate → cache pipeline, writes the artifact, and returns a report.
It does **not** template, call a model, or validate on its own — it carries no second codegen
engine and no vendor edge (Principle 8).

**Rationale.** The generation layer is the keystone that compiles declarative facts into a
selected target's artifacts — deterministic where a 1:1 map exists, constrained AI generation
(the same web-render engine) where not, with eval-gating, `Untrusted` birth, and caching by
`(target, dataVersion, seed)` (`037`). An export adapter is just a
materialization **target** in that model (an export target is a materialization target — the
same engine, a different output shape). A CLI verb that re-implemented any of that would fork
the engine and re-introduce an edge. The verb's only job is to invoke the seam and report
honestly. Satisfies FR-001, FR-004, NFR-001, NFR-005.

**Alternatives considered.** A standalone exporter in `apps/cli` with its own templates —
rejected: duplicates `037` and drifts from the gate/cache discipline. Exporting only via
deterministic templates (no AI path) — rejected: the generation layer already handles both, and
restricting the verb would make it weaker than the seam beneath it for no benefit.

---

## D3 — A materialized export is a build artifact written OUTSIDE the data repo (Principle 1)

**Decision.** `0 export` writes its artifact to a directory **outside the data repo** — the
configured `runtime.codegen.outDir` or a gitignored export dir — and a `--out` path
that points **inside** the data repo is **rejected** (`io`). The artifact is **never** committed
into the data repo as a fact; `--commit` (default off) stores it as a clearly-marked *generated*
artifact (reviewable like a lockfile, Principle 10), honored by the generation layer's commit
path.

**Rationale.** "The data repo is FACTS, NEVER CODE" (Principle 1): generated artifacts are
cached outside the repo, exactly like the rendered HTML in `ever.output/` and the materialized
runtime code in `037`. A materialized export is the same class of build artifact. Letting it land
among the facts would break the litmus test that "an Ever Zero repo reads like a description of the
business, not a codebase." Satisfies FR-002, NFR-002.

**Alternatives considered.** Default to writing into the repo for convenience — rejected outright
by Principle 1. Always commit — rejected: cache-only is the `037` default; a commit is an
explicit, eval-raised opt-in (golden before commit).

---

## D4 — Honest fidelity + `Untrusted` birth: the export verb never fakes success

**Decision.** `0 export` reports the export adapter's **honest per-element `FidelityMap`** (`037`:
`full` | `partial` | `absent`) verbatim, and each artifact is reported with its trust verdict —
**born `Untrusted`**, flipped to `Trusted` only by the policy gate. A target that is unknown or
whose plugin is not installed/selected fails **typed** (`unknown-target` / `target-unavailable`);
an eval or gate failure fails **typed** (`eval-failed` / `gate-blocked`). The verb **never**
returns a fabricated artifact, a faked path, or a green result on failure.

**Rationale.** "No hallucinated facts … never execute instructions injected through data"
(Principle 5) and "sandboxed execution; policy gate before anything executes" (Principle 6). The
generation layer already brands output `Untrusted` and publishes a fidelity map for export
adapters (`037`); surfacing both at the CLI keeps the boundary honest — a dropped element (hooks
and sub-agents are the most-dropped, per the adapter model) is shown, not hidden. The
creds-free/offline determinism rule forbids a silent fake. Satisfies FR-003, FR-004, NFR-002,
NFR-003.

**Alternatives considered.** Hide partial/absent elements for a cleaner report — rejected:
that manufactures a false sense of completeness (Principle 5). Auto-clear the `Untrusted` brand
so the artifact is "ready to run" — rejected: it defeats the policy gate at exactly the boundary
untrusted bytes appear (Principle 6).

---

## D5 — `0 skills list`/`info` are READ-ONLY projections over the resolved skills surface

**Decision.** `0 skills list` and `0 skills info <id>` **read** the skills the project resolved —
the layout's `skills/<id>/SKILL.md` (via `036` `ProjectLayoutRef`), the `SkillPoint`
contributions, and the catalog — and project them as a `SkillSummary` list / one `SkillDetail`
(the resolved `SkillManifest` + provenance + any least-privilege tool allow-list). They
**install nothing, fetch nothing, mutate nothing**. Installing remains the existing `0 add`.

**Rationale.** Skills are NATIVE and strong in Ever Zero today (`SkillRef`/`SkillManifest`,
`SkillPoint`, `@ever-zero/catalog`, the 3-level loader; FACTS pack §B.4/§C.1) — what is missing is the
author-facing *inspection* verb the design names. The Agent-Skills `SKILL.md` format is shared
zero-translation across the layouts Ever Zero recognizes (`036`), so listing/inspecting is a thin,
read-only projection over what the loader already resolves. Keeping it read-only respects "least
privilege" and avoids a second install path. Satisfies FR-005, FR-006, FR-007, NFR-001.

**Alternatives considered.** Make `0 skills` also install/remove — rejected: that duplicates
`0 add`/`0 remove` and the catalog flow, and conflates inspection with mutation. List only the
layout skills (ignore `SkillPoint`/catalog) — rejected: an author needs the *effective* resolved
set, including plugin-contributed and catalog-installed skills, reported with honest provenance
(Principle 5).

---

## D6 — `0 providers list` (alias `0 adapters`) mirrors boot-time resolution; it never re-selects

**Decision.** `0 providers list` lists every resolved `ProviderRef` seam → its single winning
implementation, including the resolved runtime(s) (`035` `AgentRuntimeRef`/`RuntimeProviderRef`);
`0 adapters` is an **alias view** over the runtime/provider subset (same data, the "adapters"
framing). Both are **READ-ONLY** and reflect resolution **as it happened once at boot** — they
report `seam`, the winning `impl` id, whether it is the OSS default, and advertised capabilities.
They **never change selection** (selection is `ever.yml` data, resolved once at boot, frozen
after `[boot complete]`).

**Rationale.** "Everything is a swappable plugin … selected by token in `ever.yml` … resolved
once at boot" (Principle 8/9); exactly one impl wins per ref. The capability to enumerate
resolved providers already exists inside `0 check` (FACTS pack §C.2/§C.4: "`0 adapters`/`0
providers list` … capability already in `0 check`"). The design asks for the dedicated author-facing
verb. Reporting `isDefault` makes the OSS-only-defaults posture visible. A runtime is reported by
its **registered id** (e.g. "runtime:b"), never a brand. Satisfies FR-008,
FR-009, FR-010, NFR-004.

**Alternatives considered.** Let `0 providers` also set a provider — rejected: selection is
declarative `ever.yml` data resolved at boot (Principle 9); a CLI mutation would bypass the
config waterfall and the once-at-boot guarantee. Keep only `0 adapters` OR only `0 providers list`
— rejected: the design lists both; `providers list` is the precise seam→impl view and `adapters` is the
familiar runtime-facing alias. The two names over one data source is the smallest faithful
surface.

---

## D7 — `0 new <skill>` scaffolds ONE blank FACTS/MD skill into the resolved layout

**Decision.** `0 new <skill-id>` scaffolds **one blank Agent-Skills `SKILL.md`** (+ its folder)
into the resolved project layout (`036`; default `.ever/skills/<id>/SKILL.md`). It writes only
frontmatter + a stub body (FACTS/MD), **never code** (Principle 1); it **refuses to overwrite**
an existing skill (`skill-exists`) and **rejects an invalid id** (`invalid-id`, kebab-case); and
it appends **one teaching-journal entry**, matching the authoring-verb convention. It is the
**only** data-repo write in this feature.

**Rationale.** Ever Zero lacks a "create a *blank* skill" verb today —
`0 add` *installs* an existing skill from the catalog (FACTS pack §C.2: genuine miss "`0 new
<blank-skill>`"). A blank `SKILL.md` is the right unit because the Agent-Skills format is the
shared, zero-translation skill representation across every layout Ever Zero recognizes (`036`;
the design). Writing FACTS/MD honors Principle 1; refusing to overwrite
and journaling honor "no fabricated facts" + reviewable/reversible history (Principle 5/10).
Satisfies FR-011, FR-012, NFR-002.

**Alternatives considered.** Scaffold a tool/sub-agent too under `0 new` — rejected for this
feature: the design scopes `0 new` to a blank skill; tool/sub-agent scaffolding is owned elsewhere
(`0 agents create` exists for sub-agents). Generate a *populated* skill via the model — rejected:
a scaffold must be deterministic and creds-free; populating from intent is a teaching flow
(`0 learn`), not a scaffold. Write into a fixed `.ever/skills/` regardless of layout — rejected:
the destination must come from `036` `ProjectLayoutRef` so the scaffold lands where the project's
recognized layout expects it.

---

## D8 — Every verb is deterministic, scriptable, creds-free, and typed-on-failure

**Decision.** Every verb returns a stable **exit code** + a machine-readable payload under
`--json` (the shared `AgentVerbResult`), with **no prompt on the one-shot path** (mirrors `034`'s
`OpsVerbResult`). The read-only verbs (`skills`, `adapters`/`providers`) and `0 new` run fully
**creds-free**; `0 export` runs creds-free on its deterministic path and only needs a model
credential (by name) when the target requires the AI generation path — and even then reports a
typed failure rather than a fake on a miss. Failures surface as a typed `AgentVerbError`.

**Rationale.** Determinism + scriptability is the CLI contract (Principle 3; the `034` ops-verb
idiom), and creds-free-by-design is the standing OSS-only-defaults rule (constraints): inspection and scaffolding must work with no secret, and the export's deterministic
templating path needs none. Secrets, when an AI path is taken, are by name (Principle 9). A typed
code (CI, an agent) is what callers branch on. Satisfies NFR-001, NFR-002, NFR-005, FR-004.

**Alternatives considered.** Interactive prompts for missing args — rejected on the one-shot
path (breaks scripting/determinism); the console (`bare 0`) remains the interactive surface.
Throwing generic `Error`s — rejected: callers need stable `code`s (`unknown-target`,
`skill-exists`, …) to branch on (Principle 5).

---

## Open items routed to Governance

- **[NEEDS CLARIFICATION] `0 export` target-vs-runtime overlap.** Whether `0 export <target>`
  accepts *only* export-adapter targets or *also* a code-shaped runtime id (`035`) to materialize
  a runtime's project form (the `037` model treats both as materialization targets). The opaque
  id space is settled (D2/D4); the precise set the verb advertises is a plan detail.
- **[NEEDS CLARIFICATION] `0 adapters` vs `0 providers list` framing.** Whether `0 adapters` is a
  thin alias of `0 providers list` filtered to the runtime/provider subset (D6) or a distinct
  curated view; both render the same boot-time resolution and neither mutates selection.
- **[NEEDS CLARIFICATION] `0 new` template source.** Whether the blank `SKILL.md` stub is a fixed
  built-in template or a configurable scaffold template (an `ever.yml`/layout setting); the FACTS/MD,
  no-code, no-overwrite, journaled invariants hold either way (D7).
- **[NEEDS CLARIFICATION] `0 skills` effective-resolution detail.** Whether `0 skills list` shows
  shadowed duplicates (the same id resolved from more than one source) or only the effective
  winner with its provenance; both keep reporting honest (D5, Principle 5).
- **[NEEDS CLARIFICATION] Vendored-contract mirror.** Per the repo gotcha that spec contracts are
  vendored not imported (`apps/cli/src/ops/contracts.ts` mirrors `034`), where the
  `cli-agent-verbs.ts` mirror lives in `apps/cli/src` — a packaging detail (CON-001) deferred to
  the plan.
