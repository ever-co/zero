# Implementation Plan: Agent layout & convention recognition (dual/multi)

**Spec**: ./spec.md · **Repo**: ever

> Scope: a **new always-on native seam `ProjectLayoutRef`** that recognizes multiple agent
> layouts/conventions **as-is, with no file moving** — the `.ever/` tree, a generic filesystem
> agent layout, and repo-root instruction/skill/memory/knowledge/sub-agent/hook/workflow
> conventions — resolving **per concept** into an in-memory `ResolvedLayout` the rest of the
> runtime reads instead of hard-coding `.ever/` paths. `.ever/` is the default (greenfield);
> the active layout is configurable via a root `ever.yml` `layout:` map (all keys optional);
> precedence is `ever.yml layout: → .ever/ → single present`, **logged**. **Out of scope:**
> running/materializing any specific external runtime, the `AgentRuntimeRef` lifecycle seam,
> code generation (the materialization layer), the policy gate that runs recognized artifacts,
> and the concrete consumers (skills loader, memory store, sub-agent registry, instruction
> assembly, workflow/hook surfaces) — this seam *feeds* them with locations only (CON-002).
> Everything traces to the design and
> Constitution Principles 1 & 8; nothing is invented and no external framework is named.

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24, pnpm 9, Turborepo** | Repo standard (root `tsconfig.base.json`, pure ESM, explicit `.js` import specifiers). Constitution Principle 12: single complete TS runtime; later languages follow the same contract. NFR-008. |
| Seam shape | **A new always-on native seam `ProjectLayoutRef`** minted on the kernel substrate — one resolver, not a swap-one-of-many provider | `ProjectLayoutRef` is "always-on, no plugin." The design (native `ProjectLayoutRef`). Today only `KernelOptions.root` exists; this is its additive successor. FR-011, NFR-002, CON-001. |
| Where it lives | **`@ever-zero/core`** (the `ProjectLayoutRef` token + `ResolvedLayout`/`LayoutConcept`/`LayoutConvention` types + the per-concept lookup/merge rules) and **`@ever-zero/kernel`** (resolve it once during the boot lifecycle, expose `ResolvedLayout` on the kernel context) | the seam is substrate-level. `@ever-zero/core` already owns `onramp/{contract,dotever}.ts` (the planned `.ever/` layout description) and seam tokens; `@ever-zero/kernel` owns the lifecycle/config waterfall and `KernelOptions.root`. FR-011, FR-012, CON-001. |
| Config intake | **`ever.yml` `layout:` map read by the host into the declarative selection, passed to the kernel** (the kernel never opens `ever.yml`) | The kernel reads only a `DeclarativeSelection`; the host/CLI parses `ever.yml` (`ACCEPTED_CONFIG_NAMES`, `ROOT_CONFIG_NAME = "ever.yml"`). The `layout:` block rides that same selection, additively. FR-012, NFR-005; Principle 9. |
| Default layout | **`.ever/` tree is the greenfield default**; `ever.yml` optional when a layout is detected | The design "`.ever/` is the DEFAULT"; FR-003, FR-015. Mirrors the planned `dotever.ts` `.ever/{instructions.md,state.json,kit/,journal/,evals/,memory/,skills/}` description (not yet scanned today). |
| Recognition mode | **Dual/multi, per concept, non-destructive** — multiple recognized roots per concept are combined deterministically; **no file is moved or rewritten** | The design "Recognition is dual/multi … No files are ever moved." The memory tool already strips a leading `memory/` prefix (`normalizeMemoryPath`), so `.ever/memory/` + root `memory/` dual reading is nearly free. FR-001, FR-002, FR-005; Principle 1. |
| Precedence | **`ever.yml layout:` → `.ever/` → single present**, decided per concept and **logged** | The design. The "single present" tier is reached only when exactly one convention exists; with several, `.ever/` wins absent a `layout:` entry. FR-007, FR-008, NFR-007. |
| Recognized concepts | **instructions, memory, skills, knowledge, tools, sub-agents (`agents`), hooks, workflows, agent root/identity** | Aligns with Ever Zero's existing primitive model so a recognized layout feeds the *same* downstream consumers; recognition supplies locations only. FR-004, FR-016. |
| Instruction assembly | **One sectioned `AGENTS.md`** routed (relevant sections) into instruction assembly + the recognized root identity/rules/duties/prompt files, assembled in a deterministic order | The design (unify `AGENTS.md` — one sectioned file serves repo-tooling AND served-agent instructions). FR-009, FR-010. The *assembly* consumer is owned elsewhere; this seam supplies sources + order. |
| Output shape | **An in-memory `ResolvedLayout`** (per-concept location(s) + source convention + precedence decision + merge order) — runtime-agnostic, additive, names no external framework | The design; FR-014, NFR-002. Downstream reads the shape, not `.ever/` strings. |
| Read-only invariant | **Resolution is side-effect-free over the filesystem**; content is read as **data**; nothing recognized is executed by recognizing it | Principle 5. FR-013, NFR-004. Symlinks/out-of-repo targets must not read untrusted external content as instructions. |
| Observability | **A structured record of detection + per-concept choice + shadowed sources** | The design "the resolver LOGS its choice." Reuses the existing `ObservabilityPoint` emit pattern. NFR-007. |
| Portability | **Cross-platform path logic** (Windows is a first-class dev OS) — no hardcoded `/`, no case-folding dependence for canonical filenames | Repo gotcha "Windows is the primary dev environment." NFR-006. |
| Testing | **Vitest** — fixture repos under `test/fixtures/` (greenfield `.ever/`, an agent-layout repo, a root-conventions repo, a dual `.ever/`+root repo, a `layout:`-override repo, a partial-`layout:` repo, an absent-`layout:`-target repo) asserting per-concept resolution, dual/multi merge, precedence + logging, and the non-destructive read-only invariant (a before/after dir hash) | Vitest is the monorepo standard; deterministic, creds-free, no model/network. FR-002/FR-005/FR-007 are all fixture-provable. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace) — mints the `ProjectLayoutRef` token (`defineToken<T>`), and owns `ResolvedLayout`/`LayoutConcept`/`LayoutConvention` and the per-concept lookup/merge rules; extends the existing `onramp/{contract,dotever}.ts` `.ever/` description into a recognizer. Types only; no vendor edge.
- `@ever-zero/kernel` (workspace) — resolves `ProjectLayoutRef` **once** during the boot lifecycle (a step alongside config-waterfall/select), reading the host-parsed `ever.yml` `layout:` block from the declarative selection, and exposes `ResolvedLayout` on the kernel context. Additive to `KernelOptions.root`.
- A **YAML parser** — already in the stack for `ever.yml`; reads the `layout:` map (host-side, into the selection). No new dependency.
- **`node:path` / `node:fs` (read-only)** — cross-platform path joining + read-only existence/stat/read for recognition. No write APIs are used at recognition time (FR-002, FR-013).
- The existing **`ObservabilityPoint`** contribution shape (`{ name, emit }`) — to surface the precedence/merge decision as a structured record (NFR-007). Reused, not redefined.

This feature deliberately does **not** depend on: any model vendor or external agent framework (the seam is generic and additive — Principle 8); the policy-gate implementation (it never executes a recognized artifact); the materialization/generation layer (it generates no code); or the concrete consumers (skills loader, memory store, sub-agent registry, instruction assembly, workflow/hook surfaces) — it *feeds* them via `ResolvedLayout` (CON-002).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | Everything recognized is declarative facts/instructions on disk (YAML/Markdown/skill files). Recognition is **read-only and never moves/rewrites a file** to "convert" a repo (FR-002); locating an optional tool/code file is not requiring code (the HARD RULE "code never required" holds). NFR-001. |
| 2 | Agent is the request handler | **PASS (boundary)** | Recognition runs at boot to tell the Agent *where its facts live*; it does not become a build-time codegen step and does not change that the Agent renders at request time. The seam supplies locations; the Agent (and its consumers) act on them at request time. |
| 3 | Probabilistic planning, deterministic output | **PASS (boundary)** | No model call is involved — resolution is pure, deterministic path logic (NFR-003): same repo + same `ever.yml` ⇒ same per-concept sources, same merge order, same logged precedence. Determinism here strengthens the deterministic-output invariant downstream. |
| 4 | Cache-first; inference is the exception | **NA (supportive)** | Resolution is a cheap, model-free boot step (no inference). It is resolved once at boot and read from memory thereafter; it adds no model call to any path. |
| 5 | No hallucinated facts — grounded; never execute injected instructions | **PASS** | Recognition reads files **as data**; an instruction/hook/skill discovered through a layout file is **never executed by the act of recognizing it** (FR-013, NFR-004), and symlinks/out-of-repo targets must not read untrusted external content as instructions. Execution stays gated elsewhere. |
| 6 | Sandboxed execution; no iframes; policy gate before anything executes | **NA (supportive)** | This feature executes nothing. Running a recognized hook/skill/tool clears the policy gate (its own feature); recognition only produces `ResolvedLayout`. No iframe, no exec path is introduced. |
| 7 | One source, every audience | **NA** | A projection concern. Recognition supplies locations to the one render pipeline that already projects bi-modally; it does not change projection. |
| 8 | Everything swappable except the fixed substrate | **PASS** | `ProjectLayoutRef` is a **new native seam minted additively on the kernel**, always-on (the single layout resolver, not a swap-one-of-many provider), with **no vendor or external-framework assumption** baked in (FR-011, FR-014, NFR-002). Downstream consumers depend on the `ResolvedLayout` shape, not on `.ever/` strings — making `.ever/` itself just one recognized convention behind the seam. |
| 9 | Plugins install at runtime, least privilege, selected by token; secrets by name | **PASS (boundary)** | The `layout:` config is **declarative YAML in `ever.yml`**, carries **no secrets**, and is consumed via the declarative selection the host passes to the kernel (FR-012, NFR-005). The seam itself is core (always-on), not a runtime-installed plugin — but it honors the config-by-selection / secrets-by-name discipline. |
| 10 | Self-improvement = reviewable, reversible commits | **NA (supportive)** | Recognition writes nothing to the repo, so there is nothing to commit/revert here. By **not** moving files it keeps the repo's own history clean for the consumers that do commit (memory/journal). |
| 11 | Stable, crawlable URLs | **NA** | A routing/projection concern; unaffected. The same stable URL space is served regardless of which convention a repo uses. |
| 12 | TypeScript first; one spec across languages | **PASS** | The `ProjectLayoutRef` contract + `ResolvedLayout` shape ship in the single TS runtime; later language runtimes follow the same contract and MUST NOT fork it. NFR-008. |

**Violations / gates:** none. Every row is PASS or a supportive/boundary NA. The two principles in focus — **Principle 1** (read-only, never moves files, never requires code) and **Principle 8** (an additive always-on native seam with no vendor assumption, behind which `.ever/` is just one convention) — are the load-bearing PASSes. The open items in the spec's Clarifications (same-name collision rule, absent-`layout:`-target behavior, canonical filename list, cross-convention assembly order, log/event surface) are **design clarifications, not constitutional conflicts** — see Complexity & Risks.

## Project Structure

Real paths this feature creates/touches in the `ever` monorepo. The seam contract and recognizer live in `@ever-zero/core`; the boot-time resolution and kernel-context exposure live in `@ever-zero/kernel`. **No new plugin package** — this is an additive core/kernel seam (CON-001). The `packages/runtime`, `packages/plugin`, and `apps/cli` touches are minimal and additive (read `ResolvedLayout` instead of hard-coding `.ever/`).

```
packages/
  core/                                    # @ever-zero/core — the seam contract + recognizer (substrate-level)
    src/
      onramp/
        contract.ts                        #   EXISTING — the ever.yml/declarative-selection contract; ADD the `layout:` block shape
        dotever.ts                         #   EXISTING — the `.ever/` tree description; REUSE as the `.ever/` convention recognizer
        layout/                            #   NEW — the ProjectLayoutRef seam + recognizer (always-on, no plugin)
          project-layout.ts                #     ProjectLayoutRef token + ProjectLayoutResolver interface + ResolvedLayout
          concepts.ts                      #     LayoutConcept enum/union (instructions/memory/skills/knowledge/tools/agents/hooks/workflows/agentRoot)
          conventions.ts                   #     LayoutConvention: the `.ever/` tree, the filesystem agent layout, the root conventions
          precedence.ts                    #     the `ever.yml layout: → .ever/ → single present` rule + the per-concept decision record
          merge.ts                         #     the dual/multi per-concept combine (deterministic order; collision rule)
          recognize.ts                     #     the read-only filesystem recognizer (existence/stat/read; NEVER writes/moves)
          index.ts                         #     barrel re-export (also re-exported from the core barrel)
      tokens.ts                            #   EXISTING — mint ProjectLayoutRef = defineToken<ProjectLayoutResolver>('@ever-zero/core:project-layout')

  kernel/                                  # @ever-zero/kernel — resolve the seam once at boot, expose on context
    src/
      config/
        select.ts                          #   EXISTING — DeclarativeSelection intake; ADD reading the parsed `layout:` block from selection
      lifecycle/
        phases.ts                          #   EXISTING — ADD a layout:resolve step (alongside config/select, before consumers read it)
        layout-resolve.ts                  #   NEW — invoke the ProjectLayoutResolver once; attach ResolvedLayout to the kernel context
      context.ts                           #   EXISTING (kernel context) — expose `resolvedLayout: ResolvedLayout`
      options.ts                           #   EXISTING — KernelOptions.root stays; ResolvedLayout is its additive successor (not a removal)

  runtime/                                 # @ever-zero/runtime — read ResolvedLayout instead of hard-coding `.ever/` (additive)
    src/
      providers.ts                         #   EXISTING — where memory/skills/instructions locations are sourced; read from ResolvedLayout
      # (no behavior change to route→ground→constrain→project; only the source of paths)

  plugin/                                  # @ever-zero/plugin — no new point; recognition is a core seam, not a contribution
    src/
      points.ts                            #   EXISTING — UNTOUCHED by this feature (layout is not a contribution point)

apps/
  cli/                                     # ever-zero-cli — the host that parses ever.yml `layout:` into the selection (additive)
    src/
      config/
        load-config.ts                     #   EXISTING ever.yml loader — parse the `layout:` map into the DeclarativeSelection it passes to the kernel
      # (a `0` verb that prints ResolvedLayout is OUT OF SCOPE — owned by the CLI verbs features)

docs/specs/036-agent-layout-recognition/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    project-layout.ts                      # ILLUSTRATIVE: ProjectLayoutRef token, ProjectLayoutResolver, ResolvedLayout,
                                           #   LayoutConcept, LayoutConvention, PrecedenceDecision, the dual/multi merge contract
    layout-config.schema.json              # JSON Schema for the ever.yml `layout:` map (optional concept keys → folder/convention)

# An Ever Zero repo's data (facts) — the THREE recognized convention families (NONE are moved):
<repo>/ever.yml                            #   optional `layout:` map (all keys optional) — the explicit-override precedence tier
<repo>/.ever/                              #   convention (1): the default tree
  instructions.md  memory/  skills/  agents/  workflows/  state.json  journal/  evals/  kit/  traffic/
<repo>/<agentRoot>/                        #   convention (2): a generic filesystem agent layout (directory of files), recognized as-is
  instructions.md  tools/  skills/  channels/  hooks/  sandbox/  schedules/  subagents/
<repo>/SOUL.md  RULES.md  DUTIES.md  PROMPT.md  AGENTS.md   # convention (3): repo-root instruction conventions (AGENTS.md sectioned)
<repo>/skills/  memory/  knowledge/  agents/  hooks/  workflows/   # convention (3): repo-root concept folders (dual w/ .ever/)
```

Notes:
- `ProjectLayoutRef` is minted with the existing `defineToken<T>` machinery in `@ever-zero/core/src/tokens.ts` (id namespaced `@ever-zero/core:project-layout`, matching the existing core seam-socket token ids). It is **always-on**: the kernel resolves the one resolver at boot — there is no `ever.yml providers:` entry to select it (it is not a swap-one-of-many provider), satisfying the design / Principle 8.
- The kernel intake reuses the existing `DeclarativeSelection` path (the host parses `ever.yml`; the kernel never opens it). The `layout:` block is read from that selection in `config/select.ts`; the resolution step lands in `lifecycle/phases.ts` as a new `layout:resolve` phase before any consumer reads a path (FR-012).
- The `.ever/` recognizer **reuses** the existing `onramp/dotever.ts` description rather than redefining it — `.ever/` becomes "convention (1)" behind the seam, preserving every existing `.ever/` behavior (additive, never remove).
- The dual/multi memory case is **nearly free** because the memory tool already strips a leading `memory/` prefix (`normalizeMemoryPath`); recognition adds root `memory/` as a second source for the `memory` concept and the existing normalization makes the two paths line up.
- `@ever-zero/runtime` and `apps/cli` touches are **read-side only**: consumers read locations from `ResolvedLayout` instead of hard-coding `.ever/`. No request-pipeline behavior changes; no existing `.ever/` repo behaves differently.
- The contracts (`project-layout.ts`, `layout-config.schema.json`) are **illustrative**; when the seam lands, the authoritative TS lives in `packages/core/src/onramp/layout/*` and the vendored contract copy is kept in sync (repo gotcha: spec contracts are vendored, not imported).

## Phase 0 — Research → `research.md`

Decisions to lock before design (all grounded in this spec; none invented):

1. **The seam shape** — `ProjectLayoutRef` as an always-on native seam (one resolver, not a swap-one-of-many provider) minted on `@ever-zero/core` and resolved by `@ever-zero/kernel` at boot. Decision: native core seam, additive successor to `KernelOptions.root`. Alternatives: a selectable provider plugin (rejected — says "always-on, no plugin"); leaving `.ever/` hard-coded (rejected — does not satisfy dual/multi recognition).
2. **The concept set** — instructions, memory, skills, knowledge, tools, sub-agents (`agents`), hooks, workflows, agent root/identity. Decision: align with Ever Zero's existing primitive model so recognition feeds the existing consumers. Alternatives considered: a flat path map (rejected — loses per-concept precedence/merge).
3. **The convention families** — (1) the `.ever/` tree, (2) a generic filesystem agent layout, (3) repo-root instruction/concept conventions. Decision: recognize all three simultaneously, as-is. Alternatives: "one layout XOR another, never both" (rejected — supersedes that earlier framing with "recognize all, `.ever/` default, configurable").
4. **Default + `ever.yml`-optional** — `.ever/` is the greenfield default; `ever.yml` optional when a layout is detected. Decision per the design / FR-003 / FR-015.
5. **Precedence + logging** — `ever.yml layout: → .ever/ → single present`, decided per concept, logged. Decision. Pin the multi-present (≥3 conventions) behavior: "single present" tier only when exactly one exists; else `.ever/` wins absent a `layout:` entry.
6. **Dual/multi merge + collision rule** — combine multiple roots per concept deterministically; pin the same-name collision rule (proposed: higher-precedence root shadows same-name entries, distinct names union) — the spec's first `[NEEDS CLARIFICATION]`.
7. **Non-destructive read-only invariant** — recognition never moves/rewrites a file and reads content as data only; nothing recognized is executed by recognizing it (Principles 1, 5). Pin the symlink / out-of-repo-target policy (the spec's last edge case).
8. **The `layout:` schema** — concept keys, all optional, values = folder/convention; absent-key fallback to default precedence; the absent-target behavior (the spec's second `[NEEDS CLARIFICATION]`).
9. **Canonical recognized filenames per concept** — enumerate the root instruction/identity/rules/duties/prompt filenames and the `AGENTS.md` section convention, with a cross-platform case-sensitivity policy (the spec's third `[NEEDS CLARIFICATION]`; NFR-006).
10. **Assembly order across conventions** — the deterministic order when instruction sources come from several conventions at once (the spec's fourth `[NEEDS CLARIFICATION]`; FR-010).
11. **Observability surface** — structured record of detection + per-concept choice + shadowed sources via the existing `ObservabilityPoint` emit (NFR-007); whether also a future `0` verb (the spec's fifth `[NEEDS CLARIFICATION]`, routed to the CLI features).

Each entry written **Decision / Rationale / Alternatives considered**, citing the design. Genuine gaps marked `[NEEDS CLARIFICATION]`.

## Phase 1 — Design

- **`data-model.md`** — the entities as TS-ish interfaces: `ResolvedLayout` (per-concept `ResolvedConcept[]`), `ResolvedConcept` (`concept`, `sources: ConceptSource[]`, `chosen`, `shadowed`, `mergeOrder`), `ConceptSource` (`convention`, `root`, `path(s)`), `LayoutConcept`, `LayoutConvention`, `PrecedenceDecision`, the `ever.yml` `layout:` map type, and the `ProjectLayoutResolver` interface — plus the rules table (default = `.ever/`; precedence = `ever.yml → .ever/ → single present`; dual/multi merge; read-only/never-move; data-not-exec; deterministic).
- **`contracts/`**:
  - `project-layout.ts` — the authoritative illustrative TS: the `ProjectLayoutRef` token, `ProjectLayoutResolver` (`resolve(repoRoot, selectionLayout?): ResolvedLayout`), `ResolvedLayout`/`ResolvedConcept`/`ConceptSource`, `LayoutConcept`/`LayoutConvention`, `PrecedenceDecision`, and the dual/multi merge contract — opening with the doc-block header (Feature, refs, Constitution, `LOAD-BEARING INVARIANT:` = recognition is read-only and never moves a file). Marked "Illustrative TypeScript, not an implementation."
  - `layout-config.schema.json` — JSON Schema for the `ever.yml` `layout:` map: optional concept keys (`instructions`/`memory`/`skills`/`knowledge`/`tools`/`agents`/`hooks`/`workflows`/`agentRoot`) → folder/convention; `additionalProperties` policy; descriptions citing FR-006/FR-007; a closing `$comment` tying to Principles 1, 8, 9.
- **`quickstart.md`** — how a dev exercises the feature once built, creds-free: (1) a greenfield repo resolves to `.ever/` with no `ever.yml`; (2) a root-conventions repo (`SOUL.md`/`RULES.md`/`skills/`/`memory/`) resolves per concept with nothing moved; (3) a dual `.ever/` + root `memory/` repo reads memory from both; (4) add an `ever.yml` `layout:` map for one concept and watch it win + log; (5) confirm a before/after directory hash is identical (nothing moved); (6) read `ResolvedLayout` and the structured precedence log.

## Complexity & Risks

- **Same-name collision under dual/multi.** [NEEDS CLARIFICATION] When two recognized roots hold a same-named entry for one concept, union-vs-shadow must be pinned per concept. Mitigation: the proposed default (higher-precedence root shadows same-name; distinct names union) is fixed in `research.md`/`merge.ts` and fixture-tested so the same repo always resolves identically. (spec edge case.)
- **Explicit-but-absent `layout:` target.** [NEEDS CLARIFICATION] A `layout:` entry pointing at a missing folder must be visible (a typo should not silently fall through as if unset). Mitigation: emit a typed warning and (proposed) do not silently behave as unset; whether it blocks boot is routed to Governance. (spec edge case.)
- **Canonical filename list + case-sensitivity.** [NEEDS CLARIFICATION] The recognized root instruction filenames and `AGENTS.md` section names are generic; the exact list and a cross-platform case policy must be enumerated (Windows is a first-class dev OS). Mitigation: enumerate in `research.md`/`conventions.ts`; NFR-006 fixtures run on case-sensitive and case-insensitive paths.
- **Cross-convention assembly order.** [NEEDS CLARIFICATION] When instruction sources span several conventions at once (root identity/rules + sectioned `AGENTS.md` + `.ever/instructions.md`), the deterministic order across conventions (not just within one) must be fixed (FR-010). Mitigation: precedence-source order, then a documented within-source order; pinned in `research.md` and asserted.
- **Reading untrusted content through links.** Recognition is read-only but a symlink/out-of-repo target could read external content as instructions. Mitigation: recognition reads as **data** and does not execute; the symlink/out-of-repo policy is pinned (Principle 5, NFR-004) so external content is not pulled into instruction assembly unexpectedly.
- **Additive-not-removal of `KernelOptions.root`.** Introducing `ResolvedLayout` must not break callers of `KernelOptions.root` or existing `.ever/`-path consumers. Mitigation: `ResolvedLayout` is the additive successor; `root` stays; `.ever/` becomes "convention (1)" behind the seam, and runtime/CLI touches are read-side only (improve additively, never remove).
- **Observability surface scope.** [NEEDS CLARIFICATION] Whether the precedence decision is a log line, a structured event, or both (and queryable by a future `0` verb) is a surface decision. Mitigation: emit via the existing `ObservabilityPoint` now (NFR-007); the verb is routed to the CLI features (out of scope here).
- **Cross-feature ownership.** This seam supplies locations; the consumers (skills loader, memory store, sub-agent registry, instruction assembly, workflow/hook surfaces) and the runtimes/materialization are other features. Mitigation: CON-002 names each boundary; contracts import core interface *types* only and name no external framework.

## Progress

- [ ] Spec drafted; all FR/NFR/CON traced to the design, or a Constitution principle (no invented section numbers, no external product named)
- [ ] Phase 0 research complete (`research.md`) — 11 decisions recorded with rationale + alternatives; the five `[NEEDS CLARIFICATION]` items pinned with proposed defaults
- [ ] Constitution Check passed (Principles 1 & 8 the load-bearing PASSes; 3-spirit/5/9/12 honored; no vendor/external-framework assumption baked in)
- [ ] Phase 1 design complete (`data-model.md`, `contracts/project-layout.ts`, `contracts/layout-config.schema.json`, `quickstart.md`)
- [ ] `ProjectLayoutRef` minted as an always-on native seam (no `ever.yml providers:` entry; resolved once at boot) — `core/src/onramp/layout/*` + `core/src/tokens.ts`
- [ ] All three convention families recognized as-is (the `.ever/` tree, a filesystem agent layout, repo-root conventions) — `conventions.ts` + `recognize.ts`
- [ ] `.ever/` proven as the greenfield default; `ever.yml` optional when a layout is detected (FR-003, FR-015)
- [ ] Dual/multi per-concept recognition proven (`.ever/memory/` + root `memory/`, etc.) with a deterministic merge — `merge.ts`
- [ ] Precedence `ever.yml layout: → .ever/ → single present` proven and **logged** per concept — `precedence.ts` + an `ObservabilityPoint` emit
- [ ] `ever.yml` `layout:` map honored with every key optional + additive fallback — `core/src/onramp/contract.ts` + `kernel/src/config/select.ts`
- [ ] Non-destructive read-only invariant proven (before/after directory hash identical; nothing moved/rewritten) — fixture test
- [ ] Recognition reads content as data only; nothing recognized is executed by recognizing it (Principle 5) — `recognize.ts` guard
- [ ] Additive: `KernelOptions.root` and every existing `.ever/` consumer behave unchanged; runtime/CLI touches are read-side only
- [ ] Plan reviewed
