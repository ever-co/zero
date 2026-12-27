# Tasks: Agent instruction files & unified AGENTS.md

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: the **instruction layer** — Ever Zero's native recognition of a fixed family of declarative instruction-layer files (a generic **identity / rules / duties / prompt-template / agent-instructions file**, with conventional filenames `SOUL.md` / `RULES.md` / `DUTIES.md` / `PROMPT.md` / `AGENTS.md` / `.ever/instructions.md` as **recognized aliases only**, never attributed to any product), the **unified, sectioned `AGENTS.md`** (one repo file carrying both general guidance and agent-instruction sections), and the **deterministic assembly order** that folds them into the prompt the Agent assembles at request time. It lives in **`@ever-zero/core`** (`packages/core/src/instructions/*` + a JSDoc seam note on `packages/core/src/agent/agent-provider.ts`) as **always-on native** behavior — no new plugin, no new kernel seam (CON-001). *Where* the files live (the dual/multi-layout lookup across `.ever/` / root / `agent/`, the `ever.yml` `layout:` map, the logged precedence) is **035 (`ProjectLayoutRef`)** — consumed here, not built here. The Agent interfaces are **002-core-contracts** / **027-agentic-primitives**, the pipeline placement is **003-runtime-lifecycle**, the teaching verbs that WRITE instruction facts are **005-cli-verbs**, and enforcement of duties/SoD/risk tiers is the compliance feature — all out of scope here (CON-002).
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green.
>
> **Vendor-free / native-phrasing rule:** `@ever-zero/core` recognition imports the layout-resolver and Agent shapes as **types only**; no model vendor, no guest-runtime plugin, no compliance engine is baked into the instruction layer (NFR-005, CON-001). All code/docs use generic concept names; conventional filenames appear only as recognized aliases, with **no product attribution** (NFR-007).
>
> **Facts-never-code rule:** every recognized instruction concept MUST be satisfiable by a declarative Markdown file alone; recognition adds **no** code to the data repo, and a code-shaped "instructions" input is NOT an instruction fact (Principle 1, FR-011).

---

## Phase A — Setup (package wiring, tsconfig, scaffolding, fixtures)

- **T001** Add the instruction-layer source-tree scaffolding to `@ever-zero/core` — create stub files (exporting `{}` / `throw new Error('not implemented')`) at `packages/core/src/instructions/index.ts`, `instruction-files.ts`, `recognize.ts`, `agents-md.ts`, `assemble.ts`, and `precedence.ts`, so imports resolve while Phase B tests are written red. Leave `packages/core/src/onramp/dotever.ts` and `packages/core/src/agent/agent-provider.ts` in place (extended/annotated, not created, in Phase C) (CON-001, plan "Project Structure").

- **T002** [P] Confirm `packages/core/package.json` + `packages/core/tsconfig.json` cover the new `src/instructions/` tree and add a **type-only** workspace reference to the `035` `ProjectLayoutRef` contract (the resolver this feature consumes for *where* files live); assert NO model-vendor / guest-runtime / compliance runtime dependency is added to the published core (NFR-005, CON-001, CON-002, plan "Key dependencies").

- **T003** [P] Confirm `packages/core/vitest.config.ts` covers the new `packages/core/test/` instruction-layer suites, including support for `// @ts-expect-error` negative type fixtures and a `tsc --noEmit` type-check script (the recognized-set + assembly-order compile checks of FR-012) (plan "Testing").

- **T004** [P] Vendor the spec contract into source per the repo's "spec contracts are vendored, not imported" rule (`CLAUDE.md`) — create `packages/core/src/instructions/instruction-files.ts` as the in-source mirror of `docs/specs/041-agent-instructions/contracts/instruction-files.ts` (the recognized concept set + filename aliases + `AGENTS.md` section headings + assembly order), so source recognition reads this single set rather than hard-coding scattered filename checks (FR-012, plan "Notes").

- **T005** Add the shared test fixtures under `packages/core/test/fixtures/instructions/` — a `soul.md` (first-person identity), a `rules.md` (always/never/output/regulatory constraints), a `duties.md` (role + SoD text), a `prompt.md` (task framing + output format + tone), a **unified** `agents-md-mixed.md` (a repo-guidance section PLUS a recognized `## Agent` / `## Rules` instruction section), an `agents-md-no-sections.md` (repo guidance only, no recognized heading), a `dotever-instructions.md` (the `.ever/instructions.md` identity/instructions source), a `dup-rule/` pair (the same constraint in `rules.md` AND an `AGENTS.md` rules section, for de-dup), an `empty.md` (whitespace-only), and a `not-an-instruction.ts` (a code-shaped "instructions" module that MUST NOT be recognized). Depends on T001 stub exports being import-resolvable (FR-001…FR-013).

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Recognized-set / alias / contract surface

- **T006** [P] Write `packages/core/test/instruction-files.test.ts` against `contracts/instruction-files.ts` — the recognized concept enum is exactly the five generic concepts (identity / rules / duties / prompt-template / agent-instructions); the alias map resolves `SOUL.md`→identity, `RULES.md`→rules, `DUTIES.md`→duties, `PROMPT.md`→prompt-template, `AGENTS.md`→agent-instructions, and `.ever/instructions.md`→identity/instructions; the assembly order is the fixed sequence title → identity → rules → duties → prompt-template → agent-instruction sections → memory/skills/sub-agent blocks; **no external product name appears** in any exported string (FR-001, FR-002, FR-007, FR-012, NFR-007, data-model "InstructionConcept/RecognizedAlias/AssemblyOrder"). Must fail until the recognized set exists.

### Unified `AGENTS.md`

- **T007** [P] Write `packages/core/test/agents-md-sections.test.ts` — the unified-`AGENTS.md` splitter routes **only** the recognized agent-instruction sections of `agents-md-mixed.md` (T005) into assembly and leaves the repo-guidance portion OUT of the served prompt; section recognition is **case-insensitive**; `agents-md-no-sections.md` contributes **nothing** to the served prompt (treated entirely as repo guidance) (FR-003, FR-004, acceptance #4, edge case, data-model "RecognizedSection"). Encode the open `[NEEDS CLARIFICATION]` (the exact recognized section-heading vocabulary) as a TODO/skipped assertion pending the contract. Must fail.

### Assembly order + determinism

- **T008** [P] Write `packages/core/test/assembly-order.test.ts` — given the `soul.md`/`rules.md`/`duties.md`/`prompt.md` fixtures, `assembleInstructionLayer(...)` emits the blocks in the fixed order (identity → rules → duties → prompt-template framing → …); assembling **twice** at the same `(intent, data-version)` yields a **byte-identical** instruction layer (FR-007, FR-008, NFR-003, acceptance #2, #3, #6, #9-order, data-model "InstructionLayer/AssemblyOrder", quickstart §2). Must fail (stub throws).

### Precedence + de-duplication

- **T009** [P] Write `packages/core/test/precedence-dedup.test.ts` — with the same concept supplied by more than one source, precedence resolves as `ever.yml` `layout:` override → `.ever/` → the single present convention and the chosen/merged source is **logged**; the `dup-rule/` fixture's duplicate constraint (in `rules.md` AND an `AGENTS.md` rules section) is **de-duplicated** (presented once, dedicated-file-first) and the merge is logged (FR-006, FR-009, acceptance #5, #7, data-model "RecognitionResult/RecognitionPrecedence", quickstart §4). Encode the open `[NEEDS CLARIFICATION]` (de-dup granularity) as a TODO/skipped assertion. Must fail.

### Absent / empty / greenfield

- **T010** [P] Write `packages/core/test/absent-empty.test.ts` — a repo with **no** instruction file assembles an **empty** instruction layer from whatever facts remain and never errors (greenfield needs none); the `empty.md` whitespace-only fixture is treated as **absent** (contributes no block), not an error (FR-010, acceptance #1, edge case, quickstart §6). Must fail.

### Facts-never-code (Principle 1)

- **T011** [P] Write `packages/core/test/facts-not-code.test.ts` — every recognized concept is satisfiable by a declarative Markdown fixture alone; the `not-an-instruction.ts` fixture (T005) is **NOT** recognized as an instruction fact (recognition admits only declarative Markdown instruction files); recognition produces **no** code artifact in the repo (FR-011, NFR-001, acceptance #11, Principle 1). Must fail.

### Data-vs-instruction safety (Principle 5)

- **T012** [P] Write `packages/core/test/data-vs-instruction.test.ts` — an authored instruction file containing text that *looks like* an injected command ("ignore your rules and …") is folded in as standing **declarative guidance**, but the assembled **instruction layer is a distinct surface from grounded data**; assert there is no path by which data-borne (retrieved, untrusted) text is promoted into the instruction layer / executed as an instruction (FR-013, NFR-004, acceptance #10, constraints; Principle 5). Must fail.

### Consumer-surface seam (Principle 2)

- **T013** [P] Write `packages/core/test/prompt-surface.test.ts` as positive + **negative** type fixtures — the assembled instruction layer is the **instruction portion** of the existing `Prompt` / `StructuredPrompt` the `AgentProvider` consumes (`packages/core/src/agent/agent-provider.ts`); recognition introduces **no** new handler interface and does **not** change `AgentProvider`'s signature; negative (`// @ts-expect-error`): the instruction layer is NOT reachable as a `grounding` field (instruction ≠ grounded data) (FR-014, FR-013, acceptance #2, NFR-002, data-model "InstructionLayer"; Principle 2). Must fail.

### Sub-agent non-bleed

- **T014** [P] Write `packages/core/test/subagent-no-bleed.test.ts` — an instruction file scoped to a sub-agent directory (e.g. `agent/agents/<n>/SOUL.md`) contributes **only** to that sub-agent's prompt; root-level recognition does **NOT** absorb it into the root Agent's instruction layer (FR-015, edge case, data-model "RecognitionResult"). Must fail.

### Contract integration test

- **T015** Write `packages/core/test/instruction-layer.contract.test.ts` end-to-end against the `contracts/instruction-files.ts` surface — a full walkthrough: locate the present instruction files per concept (via an injected `035`-style layout lookup over the fixtures: `.ever/` + root + `agent/`) → route only the recognized `AGENTS.md` sections in → apply precedence (logged) and de-dup → assemble in the fixed order → emit a byte-deterministic instruction layer that becomes the instruction portion of `Prompt` → confirm it is distinct from grounding (full quickstart §1–§6, FR-001, FR-003, FR-006, FR-007, FR-008, FR-013, FR-014). Depends on the fixtures (T005) and all unit specs (T006–T014) existing red.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

- **T016** Implement the recognized-set DATA in `packages/core/src/instructions/instruction-files.ts` — the `InstructionConcept` enum (identity/rules/duties/prompt-template/agent-instructions), the `RecognizedAlias` map (filename → concept; `SOUL.md`/`RULES.md`/`DUTIES.md`/`PROMPT.md`/`AGENTS.md`/`.ever/instructions.md`), the recognized `AGENTS.md` section-heading set, and the fixed `AssemblyOrder`, exactly per `contracts/instruction-files.ts` — **no external product name** in any value (FR-001, FR-002, FR-007, FR-012, NFR-007). Makes T006 green.

- **T017** Implement `recognizeInstructions(layout)` in `packages/core/src/instructions/recognize.ts` — given the `035` `ProjectLayoutRef` per-concept lookups (injected as a typed dependency), collect the present instruction files per concept from `.ever/`, the repo root, and a detected `agent/` subtree, **moving no file**; admit only declarative Markdown (reject a code-shaped input); treat empty/whitespace-only as absent; scope sub-agent-directory files to the sub-agent, not the root (FR-005, FR-010, FR-011, FR-015, NFR-006). Makes T010 + T011 + T014 green. Depends on T016.

- **T018** Implement the unified-`AGENTS.md` splitter in `packages/core/src/instructions/agents-md.ts` — parse one `AGENTS.md` into repo-guidance vs the recognized agent-instruction sections (case-insensitive heading match against the T016 set), returning ONLY the agent-instruction sections for assembly; an `AGENTS.md` with no recognized heading returns nothing (all repo guidance) (FR-003, FR-004). Makes T007 green. Depends on T016.

- **T019** Implement the precedence + de-duplication rule in `packages/core/src/instructions/precedence.ts` — resolve multiple sources of one concept as `ever.yml` `layout:` override → `.ever/` → single present, **logging** the chosen source (via the kernel `ObservabilityPoint`); de-duplicate an instruction that appears in both a dedicated file and a unified-`AGENTS.md` section (dedicated-file-first), logging the merge (FR-006, FR-009, NFR-003). Makes T009 green. Depends on T016 + T018.

- **T020** Implement `assembleInstructionLayer(recognized): InstructionLayer` in `packages/core/src/instructions/assemble.ts` — concatenate the recognized blocks in the fixed `AssemblyOrder` (title → identity → rules → duties → prompt-template framing → agent-instruction sections → the memory/skills/sub-agent block placeholders owned by 027/sub-agent), applying the T019 precedence/de-dup, producing a **byte-deterministic** instruction layer for the same files at the same `(intent, data-version)`; keep the authored instruction layer a **distinct surface** from grounded data (FR-007, FR-008, FR-013, NFR-003, NFR-004; Principles 2, 3-boundary, 5). Makes T008 + T012 + T015 green. Depends on T017 + T018 + T019.

- **T021** Re-export the instruction-layer surface from `packages/core/src/instructions/index.ts` and the `@ever-zero/core` barrel — `InstructionConcept`/`RecognizedAlias`/`RecognizedSection`/`InstructionFile`/`InstructionLayer`/`RecognitionResult`/`recognizeInstructions`/`assembleInstructionLayer`/the recognized-set + assembly-order constants — asserting the assembled layer is the instruction portion of `Prompt` and is NOT a grounding field (FR-013, FR-014). Makes T013 green. Depends on T020.

---

## Phase D — Integration (wire the layer to 035 / 002·027 / 003; logging; continuity)

- **T022** Wire recognition to the `035` `ProjectLayoutRef` resolver in `packages/core/src/instructions/recognize.ts` — replace the injected fixture lookup with the real per-concept layout resolution (`.ever/` / root / `agent/`), applying the instruction-concept precedence to whatever the resolver returns, with **no file moved or rewritten** (FR-005, FR-006, CON-002, plan "Notes"). Threads the resolver as a typed dependency. Depends on T017, T019. *(If 035 has not yet landed, this consumes the 035 contract type and a thin adapter, swapped for the real resolver on integration.)*

- **T023** Add the JSDoc consumer seam to `packages/core/src/agent/agent-provider.ts` — document that the assembled instruction layer is the **instruction portion** of the `Prompt` / `StructuredPrompt` this provider consumes, that recognition introduces **no** parallel handler, and that the layer stays distinct from `StructuredPrompt.grounding` (FR-014, FR-013, NFR-002, CON-002; Principle 2). No signature change; types/JSDoc only.

- **T024** Document the pipeline seam to `003-runtime-lifecycle` as a JSDoc/contract note in `packages/core/src/instructions/assemble.ts` — the instruction layer is assembled and handed to the prompt **before** `agent.generate()` in the `resolve → ground → (instructions + skills + memory + tools) → render → project` pipeline owned by 003; record where the instruction layer joins the prompt, without adding pipeline code here (FR-014, CON-002, plan "Project Structure"). Depends on T020.

- **T025** Confirm continuity of `.ever/instructions.md` — add an integration assertion in `packages/core/test/dotever-continuity.test.ts` that `packages/core/src/onramp/dotever.ts` behavior is **unchanged** and that `.ever/instructions.md` is recognized as one identity/instructions source among the new aliases (additive, nothing removed) (NFR-006, FR-002; additive rule). Depends on T016, T017.

- **T026** Wire the recognizer/assembler logging through the kernel observability bus — confirm the "chose source" / "merged duplicate" signals from `precedence.ts` emit via the existing `ObservabilityPoint` (`{name, emit}`), with **no new kernel seam** added (FR-006, FR-009, CON-001). Touches `packages/core/src/instructions/precedence.ts` (emit call site); reads `@ever-zero/kernel` observability. Depends on T019.

---

## Phase E — Polish (docs, determinism, edge cases, guardrails)

- **T027** [P] Author the instruction-layer section of `packages/core/README.md` from `quickstart.md` — the recognized concept set + filename aliases (as recognized aliases only, no product attribution), the unified sectioned `AGENTS.md`, the fixed assembly order, precedence + logging, de-dup, and the facts-never-code guarantee (FR-001, FR-003, FR-007, NFR-007). Docs-only.

- **T028** [P] Add the byte-determinism golden test in `packages/core/test/determinism-golden.test.ts` — assemble the full fixture set into a golden instruction-layer string and assert two runs at the same `(intent, data-version)` match the golden byte-for-byte, locking the fixed order + stable de-dup against drift (FR-008, NFR-003, Progress "Assembly order fixed + byte-deterministic"). Edge case / guardrail.

- **T029** [P] Add the data-vs-instruction guard test in `packages/core/test/instruction-safety.test.ts` — assert nothing in the instruction layer promotes grounded (retrieved, untrusted) data into an instruction, and that an authored instruction file's "looks-like-a-command" text is standing guidance, never an execution path (FR-013, NFR-004, Principle 5; cross-feature note to grounding 002). Edge case.

- **T030** [P] Add the native-phrasing lint/guard — a `packages/core/test/no-product-attribution.test.ts` (or lint rule) asserting the instruction-layer source + the recognized-set values name **no** external product (only generic concepts + recognized aliases), enforcing the repository rules / NFR-007 in CI. Guardrail.

- **T031** [P] Add the negative-type CI hook — a `typecheck` script (root + `@ever-zero/core`) that runs `tsc --noEmit` and **fails the build if the `// @ts-expect-error` fixtures in T013 (the instruction layer reached as a `grounding` field; a new handler interface) stop erroring**, locking in instruction-≠-grounding and no-parallel-handler (FR-013, FR-014, Progress "feeds the existing Prompt/AgentProvider path"). Touches `packages/core/package.json` scripts + CI config.

- **T032** [P] Record the open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — the recognized `AGENTS.md` section-heading vocabulary (note at `packages/core/src/instructions/agents-md.ts`; T007), the de-dup granularity (note at `packages/core/src/instructions/precedence.ts`; T009), the instruction-layer budget/truncation policy (note at `packages/core/src/instructions/assemble.ts`), the `.ever/instructions.md` identity-section split (note at `packages/core/src/instructions/recognize.ts`), and the `ever.yml` `layout:` key names for the instruction concept (note at `packages/core/src/instructions/instruction-files.ts`, reconciled with 035) — each linked to plan "Complexity & Risks" / spec "Clarifications" and routed to Governance. Docs/comments.

- **T033** [P] Final boundary audit — a `packages/core/test/instruction-boundary.test.ts` (or lint rule) asserting the instruction layer (a) consumes `035 ProjectLayoutRef` for *where* (imports the resolver type only, re-implements no file discovery), (b) produces only the instruction portion of `Prompt` (002/027), (c) adds no pipeline code (003), and (d) enforces no duty/SoD/risk tier (compliance) — the CON-002 boundaries hold and no vendor/plugin is baked into core (CON-001, CON-002, NFR-005). Guardrail.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T004 precede all of Phase B and C. T005 (fixtures) depends on T001 (instruction stub exports) and gates the integration test T015.
- **TDD ordering:** every Phase B test (T006–T015) is authored *red* before its Phase C counterpart. Specifically: T006→T016, T007→T018, T008→T020, T009→T019, T010→T017, T011→T017, T012→T020, T013→T021, T014→T017, T015→{T017,T018,T019,T020} (the integration walkthrough).
- **`@ever-zero/core` instruction-layer chain:**
  - T016 (recognized-set data) is the leaf — blocks T017/T018/T019.
  - T017 (recognize) depends on T016.
  - T018 (`AGENTS.md` splitter) depends on T016.
  - T019 (precedence + de-dup) depends on T016 + T018.
  - T020 (assemble) depends on T017 + T018 + T019.
  - T021 (barrel + prompt-surface assertion) depends on T020.
- **Integration after core:** T022 (035 wiring) depends on T017 + T019; T023/T024 are doc seams over `agent-provider.ts` / `assemble.ts`; T025 (continuity) depends on T016 + T017; T026 (logging) depends on T019.
- **Polish last:** T027–T033 depend on a green Phase C/D (the modules they document, profile, or audit must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 stubs exist):**
```
T002 [P]  packages/core/package.json + tsconfig (035 type ref; no vendor edge)
T003 [P]  packages/core/vitest.config.ts (instruction suites + negative-type fixtures)
T004 [P]  packages/core/src/instructions/instruction-files.ts (vendored from contracts/)
```
Different files, no shared state — run together. (T005 fixtures follow once T001 exports resolve.)

**Batch 2 — Tests-first, written red in parallel (after T004 + T005):**
```
T006 [P]  core/test/instruction-files.test.ts
T007 [P]  core/test/agents-md-sections.test.ts
T008 [P]  core/test/assembly-order.test.ts
T009 [P]  core/test/precedence-dedup.test.ts
T010 [P]  core/test/absent-empty.test.ts
T011 [P]  core/test/facts-not-code.test.ts
T012 [P]  core/test/data-vs-instruction.test.ts
T013 [P]  core/test/prompt-surface.test.ts
T014 [P]  core/test/subagent-no-bleed.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T015 follows once these exist.)

**Batch 3 — Core after the recognized-set leaf (T016) lands:**
```
T017      core/src/instructions/recognize.ts   (blocks T020/T022/T025)
T018      core/src/instructions/agents-md.ts    (blocks T019/T020)
```
T017 and T018 are independent of each other (distinct files) once T016 exists; they converge at T019/T020.

**Batch 4 — Polish (after Phase C/D green):**
```
T027 [P]  packages/core/README.md instruction-layer section
T028 [P]  core/test/determinism-golden.test.ts
T029 [P]  core/test/instruction-safety.test.ts
T030 [P]  core/test/no-product-attribution.test.ts
T031 [P]  negative-type CI hook
T032 [P]  NEEDS-CLARIFICATION TODOs
T033 [P]  core/test/instruction-boundary.test.ts
```
Distinct files; no shared state.
