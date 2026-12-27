# Tasks: Agent layout & convention recognition (dual/multi)

**Plan**: ./plan.md · **Spec**: ./spec.md · **Contracts**: ./contracts/

> Scope: a **new always-on native seam `ProjectLayoutRef`** that recognizes multiple agent
> layouts/conventions **as-is, with no file moving** — the `.ever/` tree, a generic filesystem
> agent layout, and repo-root instruction/skill/memory/knowledge/sub-agent/hook/workflow
> conventions — resolving **per concept** into an in-memory `ResolvedLayout`. `.ever/` is the
> greenfield default; the active layout is configurable via a root `ever.yml` `layout:` map
> (every key optional); precedence is `ever.yml layout: → .ever/ → single present`, **logged**.
> It lives in `packages/core/src/onramp/layout/*` (+ `core/src/tokens.ts`) for the seam contract
> and recognizer, and `packages/kernel/src/{config/select.ts,lifecycle/*,context.ts}` for boot-
> time resolution; `packages/runtime` and `apps/cli` get **read-side-only** additive touches.
> **Out of scope** (their own features): running/materializing any external runtime, the
> `AgentRuntimeRef` lifecycle seam, code generation, the policy gate that runs recognized
> artifacts, and the concrete consumers (skills loader, memory store, sub-agent registry,
> instruction assembly, workflow/hook surfaces) — this seam *feeds* them with locations (CON-002).
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in
> parallel with its siblings (different files, no shared state); every task names the concrete
> file path it touches. Order is dependency-aware: Setup → Tests-first (TDD, written to fail) →
> Core → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing /
> not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes
> them green.
>
> **Vendor-free / native rule:** `@ever-zero/core` and `@ever-zero/kernel` recognize layouts in **generic
> terms** — no external product/framework is named, no vendor runtime is imported, and the seam
> bakes in no external-framework assumption (Principle 8, NFR-002, CON-002). Recognition is
> **read-only**: no task may write, move, rename, or delete a repo file at recognition time
> (Principle 1, FR-002, FR-013).

---

## Phase A — Setup (package wiring, tokens, scaffolding)

- **T001** Mint the `ProjectLayoutRef` token in `packages/core/src/tokens.ts` — `export const ProjectLayoutRef = defineToken<ProjectLayoutResolver>('@ever-zero/core:project-layout')` (namespaced like the existing core seam-socket tokens), with a `/** … */` header noting it is an **always-on native seam** (resolved once at boot, no `ever.yml providers:` entry) (FR-011, NFR-002, CON-001).

- **T002** [P] Add the empty source-tree scaffolding for the recognizer — stub files exporting `{}` / `throw new Error('not implemented')` at `packages/core/src/onramp/layout/index.ts`, `layout/project-layout.ts`, `layout/concepts.ts`, `layout/conventions.ts`, `layout/precedence.ts`, `layout/merge.ts`, `layout/recognize.ts`, so imports resolve while tests are written red (plan "Project Structure").

- **T003** [P] Extend the `@ever-zero/core` barrel `packages/core/src/index.ts` to re-export the `onramp/layout/` surface (`ProjectLayoutResolver`, `ResolvedLayout`, `ResolvedConcept`, `ConceptSource`, `LayoutConcept`, `LayoutConvention`, `PrecedenceDecision`) once the stubs exist, so `@ever-zero/kernel`/`@ever-zero/runtime` can import the types (plan "Key dependencies").

- **T004** [P] Add the kernel scaffolding — a stub `packages/kernel/src/lifecycle/layout-resolve.ts` (exporting a no-op `resolveProjectLayout(...)`) and a placeholder `resolvedLayout` field on the kernel context type in `packages/kernel/src/context.ts`, so the boot wiring and its tests compile and fail (plan "Project Structure").

- **T005** [P] Vendor the contracts into the spec dir — create `docs/specs/036-agent-layout-recognition/contracts/project-layout.ts` (illustrative `ProjectLayoutRef`/`ProjectLayoutResolver`/`ResolvedLayout`/`LayoutConcept`/`LayoutConvention`/`PrecedenceDecision` + the dual/multi merge contract, doc-block header with `LOAD-BEARING INVARIANT: recognition is read-only and never moves a file`) and `contracts/layout-config.schema.json` (the `ever.yml` `layout:` map: optional concept keys → folder/convention) (plan "Phase 1 — Design"; repo gotcha: contracts are vendored, kept in sync).

- **T006** Add the shared fixture repos under `packages/core/test/fixtures/layout/` — `greenfield-dotever/` (a `.ever/` tree, no `ever.yml`), `agent-layout/` (a filesystem agent layout: an agent dir of files, no `.ever/`), `root-conventions/` (`SOUL.md`/`RULES.md`/`DUTIES.md`/`PROMPT.md`/sectioned `AGENTS.md` + root `skills/`/`memory/`/`knowledge/`/`agents/`/`hooks/`/`workflows/`), `dual-dotever-and-root/` (both `.ever/memory/` and root `memory/`, plus a same-named `SKILL.md` under `.ever/skills/` and root `skills/`), `layout-override/` (an `ever.yml` `layout:` map pointing some concepts elsewhere), `partial-layout/` (a `layout:` map setting only `skills:`+`memory:`), and `absent-layout-target/` (a `layout:` entry naming a missing folder). Depends on T002 stub exports being import-resolvable.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Seam contract + token

- **T007** [P] Write `packages/core/test/layout/project-layout-contract.test.ts` — positive + negative type fixtures against `contracts/project-layout.ts`: `ProjectLayoutResolver.resolve(repoRoot, selectionLayout?)` returns a `ResolvedLayout` whose per-concept `ResolvedConcept` carries `concept`/`sources`/`chosen`/`shadowed`/`mergeOrder`; negative (`// @ts-expect-error`): a `ResolvedLayout` is NOT a flat path map and `ConceptSource` MUST carry its `convention`. Must fail until the contract types exist. (FR-004, FR-011, FR-014.)

### Default / greenfield (FR-003, FR-015)

- **T008** [P] Write `packages/core/test/layout/default-dotever.test.ts` — against the `greenfield-dotever/` fixture (no `ever.yml`), resolution defaults to the **`.ever/` tree** (`instructions`→`.ever/instructions.md`, `memory`→`.ever/memory/`, `skills`→`.ever/skills/`, `agents`→`.ever/agents/`, `workflows`→`.ever/workflows/`, plus `state.json`/`journal/`/`evals/`/`kit/`/`traffic/`) and the repo resolves **without an `ever.yml`** (FR-003, FR-015, acceptance #1). Must fail (stub throws).

### Convention recognition, as-is (FR-001, FR-002, FR-004)

- **T009** [P] Write `packages/core/test/layout/agent-layout.test.ts` — against the `agent-layout/` fixture (a filesystem agent layout, no `.ever/`), each concept (instructions/tools/skills/channels-via-hooks/sub-agents/…) is located at its convention within the agent root, `ResolvedConcept.sources[].convention` records the agent-layout source, and **nothing is moved** (FR-001, FR-004, acceptance #2). Must fail.

- **T010** [P] Write `packages/core/test/layout/root-conventions.test.ts` — against the `root-conventions/` fixture, the root-level identity/rules/duties/prompt files and root `skills/`/`memory/`/`knowledge/`/`agents/`/`hooks/`/`workflows/` are recognized as the per-concept sources, with nothing relocated (FR-001, FR-004, acceptance #3). Must fail.

- **T011** [P] Write `packages/core/test/layout/non-destructive.test.ts` — hash the fixture directory tree before and after `resolve(...)` for every fixture; the hashes MUST be **identical** (no file moved/renamed/deleted/rewritten); `resolve` performs **no** filesystem writes (FR-002, acceptance #10; Principle 1). Must fail.

### Dual / multi recognition (FR-005)

- **T012** [P] Write `packages/core/test/layout/dual-memory.test.ts` — against `dual-dotever-and-root/`, the `memory` concept is recognized from **both** `.ever/memory/` and root `memory/` (dual), `ResolvedConcept.sources` lists both, and the merge order is deterministic; assert the `memory/`-prefix normalization makes the two line up (FR-005, acceptance #4). Must fail.

- **T013** [P] Write `packages/core/test/layout/dual-merge-collision.test.ts` — against `dual-dotever-and-root/`, a **same-named** `SKILL.md` under `.ever/skills/` and root `skills/` resolves deterministically (the proposed default: higher-precedence root shadows same-name, distinct names union), and the decision is recorded in `chosen`/`shadowed` (FR-005, FR-007, spec edge case). Encode the open `[NEEDS CLARIFICATION]` (union vs shadow per concept) as a TODO/skipped assertion pending `research.md`. Must fail.

### Precedence + logging (FR-007, FR-008, NFR-007)

- **T014** [P] Write `packages/core/test/layout/precedence-ever-yml-wins.test.ts` — against `layout-override/` (both `.ever/` and another convention present **and** an `ever.yml` `layout:` entry for a concept), the explicit `layout:` entry **wins** for that concept and the resolver records/logs the `ever.yml`-over-others choice (FR-007, acceptance #5, NFR-007). Must fail.

- **T015** [P] Write `packages/core/test/layout/precedence-dotever-wins.test.ts` — against a dual-present repo with **no** `layout:` entry for a concept, **`.ever/` wins** and the `.ever/`-over-other choice is logged (FR-007, acceptance #6). Must fail.

- **T016** [P] Write `packages/core/test/layout/precedence-single-present.test.ts` — against `root-conventions/` (exactly one non-`.ever/` convention, no `layout:` map), the single present convention is used for all concepts and the detected convention is logged; also assert that with **≥3** conventions present the "single present" tier is NOT reached (`.ever/` wins absent a `layout:` entry) (FR-008, acceptance #7, spec edge case). Must fail.

### `ever.yml` `layout:` map — optional keys, additive (FR-006, FR-012)

- **T017** [P] Write `packages/core/test/layout/layout-map-partial.test.ts` — against `partial-layout/` (a `layout:` map setting only `skills:`+`memory:`), the set keys override those concepts and **every unset key falls back to the default precedence** (`.ever/` → single present), proving each key is optional and the map additive (FR-006, acceptance #8). Must fail.

- **T018** [P] Write `packages/core/test/layout/layout-map-schema.test.ts` — validate fixture `ever.yml` `layout:` blocks against `contracts/layout-config.schema.json`: a map with optional concept keys passes; an unknown/secret-bearing key is rejected per the schema's `additionalProperties` policy (FR-006, NFR-005; Principle 9). Must fail.

- **T019** [P] Write `packages/core/test/layout/layout-map-absent-target.test.ts` — against `absent-layout-target/` (a `layout:` entry naming a missing folder), the resolver reports the missing target honestly (a typed warning) rather than silently behaving as if unset (spec edge case). Encode the open `[NEEDS CLARIFICATION]` (warn-and-fall-through vs block-boot) as a TODO/skipped assertion. Must fail.

### Sectioned `AGENTS.md` (FR-009) + assembly order (FR-010)

- **T020** [P] Write `packages/core/test/layout/agents-md-sectioned.test.ts` — against `root-conventions/`, a single `AGENTS.md` carrying both repo-tooling and served-agent instruction sections is recognized so the **agent-instruction sections** are surfaced for instruction assembly **without** requiring a second duplicate file (FR-009, acceptance #9). Must fail.

- **T021** [P] Write `packages/core/test/layout/assembly-order.test.ts` — the recognized root identity/rules/duties/prompt files + the sectioned `AGENTS.md` + `.ever/instructions.md` are surfaced in a **deterministic, documented order** across conventions; the same fixture yields the same order every run (FR-010, NFR-003). Encode the open `[NEEDS CLARIFICATION]` (cross-convention order) as a TODO/skipped assertion pending `research.md`. Must fail.

### Read-as-data, never execute (FR-013, NFR-004; Principle 5)

- **T022** [P] Write `packages/core/test/layout/read-as-data.test.ts` — recognition reads instruction/skill/hook bodies as **data** (their content is available to assemble) and **executes nothing** by recognizing it; a fixture hook/script body is NOT run during `resolve` (FR-013, NFR-004; Principle 5). Must fail.

- **T023** [P] Write `packages/core/test/layout/symlink-out-of-repo.test.ts` — a layout file that is a symlink or points outside the repo root does NOT cause untrusted external content to be read into instruction assembly (the resolver applies the pinned symlink/out-of-repo policy) (NFR-004, spec edge case; Principle 5). Encode the policy decision as a TODO/skipped assertion pending `research.md`. Must fail.

### Determinism + portability (NFR-003, NFR-006)

- **T024** [P] Write `packages/core/test/layout/determinism.test.ts` — `resolve(...)` over the same fixture + same `ever.yml` yields byte-identical `ResolvedLayout` (same per-concept sources, merge order, precedence decisions) across repeated calls (NFR-003). Must fail.

- **T025** [P] Write `packages/core/test/layout/path-portability.test.ts` — path logic uses no hardcoded `/` and does not depend on case-folding differences for the canonical recognized filenames (run the recognizer over fixtures with mixed separators/casing) (NFR-006). Encode the open `[NEEDS CLARIFICATION]` (canonical filename list + case policy) as a TODO/skipped assertion pending `research.md`. Must fail.

### Kernel boot integration (FR-011, FR-012)

- **T026** [P] Write `packages/kernel/test/layout-resolve.test.ts` — the kernel resolves `ProjectLayoutRef` **once** during boot (a `layout:resolve` lifecycle phase) and attaches `resolvedLayout: ResolvedLayout` to the kernel context; it is **always on** (no `ever.yml providers:` entry selects it) and adds no model call (FR-011, acceptance #12). Must fail.

- **T027** [P] Write `packages/kernel/test/select-layout-intake.test.ts` — the host-parsed `ever.yml` `layout:` block flows in via the `DeclarativeSelection` (the kernel does NOT open `ever.yml`), and the resolver consumes it (FR-012, acceptance #13, NFR-005; Principle 9). Must fail.

### Contract integration walkthrough

- **T028** Write `packages/core/test/layout/recognize-walkthrough.test.ts` end-to-end against the `contracts/project-layout.ts` surface — for each fixture: detect conventions → resolve per concept → apply dual/multi merge → apply precedence (`ever.yml → .ever/ → single present`) → emit the logged decision → return `ResolvedLayout`, with **no file moved** (full quickstart §1–§6; FR-001, FR-002, FR-004, FR-005, FR-007). Depends on the fixtures (T006) and all unit specs (T007–T027) existing red.

---

## Phase C — Core implementation (the real recognizer per data-model/contracts)

- **T029** Implement the concept + convention model in `packages/core/src/onramp/layout/concepts.ts` and `layout/conventions.ts` — `LayoutConcept` (`instructions`/`memory`/`skills`/`knowledge`/`tools`/`agents`/`hooks`/`workflows`/`agentRoot`) and `LayoutConvention` (the `.ever/` tree, the filesystem agent layout, the repo-root conventions) with each convention's per-concept path rules; **reuse** `packages/core/src/onramp/dotever.ts` as the `.ever/` convention rather than redefining it (FR-001, FR-004; additive). Makes T009 + T010 green (with the recognizer).

- **T030** Implement the read-only recognizer in `packages/core/src/onramp/layout/recognize.ts` — walk the repo (read-only existence/stat/read via cross-platform `node:path`/`node:fs`), detect which conventions are present, and gather per-concept candidate `ConceptSource`s; **NEVER** write/move/rename/delete; read file content as **data** only and execute nothing; apply the symlink/out-of-repo policy (FR-001, FR-002, FR-004, FR-013, NFR-004, NFR-006; Principles 1, 5). Makes T011 + T022 + T023 + T025 green. Depends on T029.

- **T031** Implement the dual/multi merge in `packages/core/src/onramp/layout/merge.ts` — combine multiple recognized roots per concept into a deterministic `mergeOrder` with the pinned same-name collision rule (proposed: higher-precedence root shadows same-name, distinct names union), recording `chosen`/`shadowed` (FR-005, NFR-003). Makes T012 + T013 green. Depends on T029, T030.

- **T032** Implement precedence in `packages/core/src/onramp/layout/precedence.ts` — for each concept decide `ever.yml layout: → .ever/ → single present`, producing a `PrecedenceDecision` (chosen source + shadowed sources) and the "≥3 conventions ⇒ `.ever/` wins absent a `layout:` entry" rule (FR-007, FR-008). Makes T014 + T015 + T016 green. Depends on T030, T031.

- **T033** Implement the greenfield default + `ever.yml`-optional behavior in `packages/core/src/onramp/layout/recognize.ts` + `precedence.ts` — when no `layout:` map and no non-`.ever/` convention are present, default every concept to the `.ever/` tree and resolve **without** an `ever.yml` (FR-003, FR-015). Makes T008 green. Depends on T032.

- **T034** Implement the `ever.yml` `layout:` intake shape in `packages/core/src/onramp/contract.ts` — extend the declarative-selection contract with an optional `layout:` map (concept keys → folder/convention; every key optional; no secrets) and the type the precedence tier reads (FR-006, FR-012, NFR-005; Principle 9). Makes T017 + T018 green. Depends on T029.

- **T035** Implement sectioned-`AGENTS.md` recognition + the cross-convention assembly order in `packages/core/src/onramp/layout/conventions.ts` (+ `recognize.ts`) — recognize a single `AGENTS.md` as serving both repo-tooling and served-agent instruction sections, surface the agent-instruction sections for assembly without a duplicate file, and emit the recognized instruction sources in the deterministic documented order (FR-009, FR-010). Makes T020 + T021 + T024 green. Depends on T029, T030.

- **T036** Implement the `ProjectLayoutResolver` + `ResolvedLayout` assembly in `packages/core/src/onramp/layout/project-layout.ts` — `resolve(repoRoot, selectionLayout?): ResolvedLayout` that runs recognize → merge → precedence → assembly-order and returns the per-concept `ResolvedConcept[]` (with `sources`/`chosen`/`shadowed`/`mergeOrder`), runtime-agnostic and additive (names no external framework) (FR-004, FR-011, FR-014, NFR-003). Makes T007 + T028 green. Depends on T029–T035.

- **T037** Re-export the full layout surface from `packages/core/src/onramp/layout/index.ts` and the core barrel `packages/core/src/index.ts`, and confirm `ProjectLayoutRef` is exported from `packages/core/src/tokens.ts` (FR-011, FR-014). Depends on T036.

---

## Phase D — Integration (wire the seam into boot + read-side consumers; draw the boundaries)

- **T038** Wire the boot-time resolution in `packages/kernel/src/lifecycle/layout-resolve.ts` + register a `layout:resolve` phase in `packages/kernel/src/lifecycle/phases.ts` — invoke the `ProjectLayoutResolver` **once** (always-on, no `providers:` entry), before any consumer reads a path, and attach `resolvedLayout: ResolvedLayout` to the kernel context (`packages/kernel/src/context.ts`) (FR-011). Makes T026 green. Depends on T036.

- **T039** Wire the `ever.yml` `layout:` intake in `packages/kernel/src/config/select.ts` — read the host-parsed `layout:` block from the `DeclarativeSelection` and pass it to the resolver; the kernel still never opens `ever.yml` itself (FR-012, NFR-005). Makes T027 green. Depends on T034, T038.

- **T040** Parse the `ever.yml` `layout:` map host-side in `apps/cli/src/config/load-config.ts` — read the `layout:` block from `ever.yml` and include it in the `DeclarativeSelection` the CLI passes to the kernel (the kernel never parses `ever.yml`) (FR-012; Principle 9). Depends on T034.

- **T041** Emit the precedence/merge decision as a structured record via the existing `ObservabilityPoint` emit in `packages/core/src/onramp/layout/precedence.ts` (and surface it on `ResolvedLayout`) — detection + per-concept `chosen` + `shadowed`, so an operator can answer "why did Ever Zero read instructions from here?" (NFR-007). Depends on T032, T036.

- **T042** Switch read-side consumers to `ResolvedLayout` (additive, no behavior change) in `packages/runtime/src/providers.ts` — where memory/skills/instructions/sub-agent locations are sourced, read them from `resolvedLayout` instead of hard-coding `.ever/` strings; keep `KernelOptions.root` working and every existing `.ever/` repo behaving identically (FR-016, CON-002; "improve additively, never remove"). Depends on T038.

- **T043** Document the consumer boundaries as JSDoc/contract notes in `packages/core/src/onramp/layout/project-layout.ts` — `ResolvedLayout` supplies *locations* to the skills loader, memory store/tool, sub-agent registry, instruction assembly, and the workflow/hook surfaces (their own features); this seam re-implements none of them, names no external runtime, and generates no code (CON-002). No runtime wiring; types/JSDoc only. Depends on T036.

---

## Phase E — Polish (docs, edge cases, guardrails)

- **T044** [P] Author the recognition docs — a `docs/concepts/project-layout.md` page (YAML frontmatter; the three recognized convention families, `.ever/` default, dual/multi, precedence + logging, the `ever.yml` `layout:` map) and a layout section in `packages/core/README.md`, from `quickstart.md` (FR-001, FR-003, FR-006, FR-007). Docs-only. Generic phrasing — name no external framework.

- **T045** [P] Add the optional-key / additive-fallback assertion in `packages/core/test/layout/layout-map-additive.test.ts` — an `ever.yml` with **no** `layout:` map behaves exactly as today (default precedence), and adding a single concept key changes only that concept (FR-006, NFR-002; additive). Edge case.

- **T046** [P] Add the no-external-framework / vendor-free guard in `packages/core/test/layout/native-phrasing.test.ts` (or a lint rule) — assert the `onramp/layout/*` surface imports no model vendor / external agent framework and the public symbols/JSDoc name no external product (the seam is generic and native) (NFR-002, CON-002; Principle 8). Guardrail.

- **T047** [P] Add the additive-not-removal guard in `packages/kernel/test/root-still-works.test.ts` — `KernelOptions.root` and the existing `.ever/`-path behavior are unchanged by introducing `ResolvedLayout` (no public API removed/broken) (CON-002; "improve additively, never remove"). Edge case.

- **T048** [P] Record the open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — same-name collision rule (`packages/core/src/onramp/layout/merge.ts`; T013), absent-`layout:`-target behavior (`packages/core/src/onramp/contract.ts` + `layout/recognize.ts`; T019), canonical filename list + case policy (`packages/core/src/onramp/layout/conventions.ts`; T025), cross-convention assembly order (`packages/core/src/onramp/layout/conventions.ts`; T021), symlink/out-of-repo policy (`packages/core/src/onramp/layout/recognize.ts`; T023), and the log/event surface (`packages/core/src/onramp/layout/precedence.ts`; NFR-007) — each linked to plan "Complexity & Risks" / spec "Clarifications" and routed to Governance. Docs/comments.

- **T049** [P] Add the negative-type CI hook — a `typecheck` script (`packages/core/package.json`) that runs `tsc --noEmit` and **fails the build if the `// @ts-expect-error` fixtures in T007 (flat-map / missing-`convention`) stop erroring**, locking in the `ResolvedLayout` shape (FR-014, NFR-008). Touches `packages/core/package.json` scripts + CI config.

- **T050** [P] Final read-only audit — confirm (test or lint) that the `onramp/layout/*` recognizer uses **no** filesystem write/move/rename/delete API at recognition time and that the before/after directory-hash invariant (T011) is part of the suite, so recognition can never "convert" a repo (FR-002, FR-013; Principle 1). Guardrail.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T005 precede all of Phase B and C. T006 (fixtures) depends on T002 (layout stub exports) and gates the walkthrough T028.
- **TDD ordering:** every Phase B test (T007–T028) is authored *red* before its Phase C counterpart. Specifically: T007→T036, T008→T033, T009/T010→T029, T011/T022/T023/T025→T030, T012/T013→T031, T014/T015/T016→T032, T017/T018→T034, T019→{T034,T030}, T020/T021/T024→T035, T026→T038, T027→T039, T028→{T036} (the walkthrough).
- **`@ever-zero/core` shape chain:**
  - T029 (concepts + conventions) is the leaf; reuses `dotever.ts`.
  - T030 (recognizer) depends on T029.
  - T031 (merge) depends on T029, T030.
  - T032 (precedence) depends on T030, T031.
  - T033 (greenfield default) depends on T032.
  - T034 (`layout:` intake shape) depends on T029.
  - T035 (sectioned `AGENTS.md` + assembly order) depends on T029, T030.
  - T036 (`ProjectLayoutResolver`/`ResolvedLayout`) depends on T029–T035.
  - T037 (barrel re-export) depends on T036.
- **Kernel after core:** T038 (boot resolution) depends on T036; T039 (`layout:` intake) depends on T034, T038.
- **CLI/runtime after core+kernel:** T040 (CLI parse) depends on T034; T041 (observability emit) depends on T032, T036; T042 (runtime read-side) depends on T038; T043 (boundary JSDoc) depends on T036.
- **Polish last:** T044–T050 depend on a green Phase C/D (the modules they document, assert, or audit must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 token exists):**
```
T002 [P]  packages/core/src/onramp/layout/* stubs
T003 [P]  packages/core/src/index.ts barrel re-export
T004 [P]  packages/kernel/src/{lifecycle/layout-resolve.ts,context.ts} stubs
T005 [P]  docs/specs/036-agent-layout-recognition/contracts/* (vendored)
```
Different files, no shared state — run together.

**Batch 2 — Tests-first, written red in parallel (after T006 fixtures):**
```
T007 [P]  core/test/layout/project-layout-contract.test.ts
T008 [P]  core/test/layout/default-dotever.test.ts
T009 [P]  core/test/layout/agent-layout.test.ts
T010 [P]  core/test/layout/root-conventions.test.ts
T011 [P]  core/test/layout/non-destructive.test.ts
T012 [P]  core/test/layout/dual-memory.test.ts
T013 [P]  core/test/layout/dual-merge-collision.test.ts
T014 [P]  core/test/layout/precedence-ever-yml-wins.test.ts
T015 [P]  core/test/layout/precedence-dotever-wins.test.ts
T016 [P]  core/test/layout/precedence-single-present.test.ts
T017 [P]  core/test/layout/layout-map-partial.test.ts
T018 [P]  core/test/layout/layout-map-schema.test.ts
T019 [P]  core/test/layout/layout-map-absent-target.test.ts
T020 [P]  core/test/layout/agents-md-sectioned.test.ts
T021 [P]  core/test/layout/assembly-order.test.ts
T022 [P]  core/test/layout/read-as-data.test.ts
T023 [P]  core/test/layout/symlink-out-of-repo.test.ts
T024 [P]  core/test/layout/determinism.test.ts
T025 [P]  core/test/layout/path-portability.test.ts
T026 [P]  kernel/test/layout-resolve.test.ts
T027 [P]  kernel/test/select-layout-intake.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T028 follows once these exist.)

**Batch 3 — Independent core leaves (after T006 fixtures, before merge/precedence wire them):**
```
T029      core/src/onramp/layout/{concepts,conventions}.ts   (blocks T030/T031/T034/T035)
T034 [P]  core/src/onramp/contract.ts  (the `layout:` intake shape — independent of the recognizer leaves)
```

**Batch 4 — Integration in parallel (after T036/T038):**
```
T040 [P]  apps/cli/src/config/load-config.ts        (depends on T034)
T041 [P]  core/src/onramp/layout/precedence.ts emit (depends on T032/T036)
T042 [P]  packages/runtime/src/providers.ts read-side (depends on T038)
T043 [P]  core/src/onramp/layout/project-layout.ts JSDoc boundaries (depends on T036)
```

**Batch 5 — Polish (after Phase C/D green):**
```
T044 [P]  docs/concepts/project-layout.md + core README
T045 [P]  core/test/layout/layout-map-additive.test.ts
T046 [P]  core/test/layout/native-phrasing.test.ts
T047 [P]  kernel/test/root-still-works.test.ts
T048 [P]  NEEDS-CLARIFICATION TODOs
T049 [P]  negative-type CI hook
T050 [P]  read-only audit
```
