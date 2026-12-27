# Implementation Plan: Agent instruction files & unified AGENTS.md

**Spec**: ./spec.md · **Repo**: ever

> Scope: the **instruction layer** — Ever Zero's native recognition of a fixed family of declarative
> instruction-layer files (a generic **identity / rules / duties / prompt-template /
> agent-instructions file**, with conventional filenames as recognized aliases only), the
> **unified, sectioned `AGENTS.md`** (one repo file carrying both general guidance and
> agent-instruction sections), and the **deterministic assembly order**
> that folds them into the prompt the Agent assembles at request time. *Where* the files live
> (the dual/multi-layout lookup across `.ever/` / root / `agent/`, the `ever.yml` `layout:` map,
> the logged precedence) is **035 (`ProjectLayoutRef`)** — consumed here, not built here. *Who
> consumes* the assembled prompt is the Agent provider (**002**/**027**) and the request pipeline
> (**003**). *Enforcement* of duties/SoD/risk tiers is the compliance feature. Everything traces
> to the design (recognition; the *Identity/instructions* row; positioning), the design, and Constitution Principles **1** and **2**
> (plus the 3-boundary, 5, 8/9). Nothing is invented; no design `§NN` is cited.

## Technical Context

| Concern | Choice | WHY (Constitution) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)**, pure ESM | Constitution Principle 12: single complete TS runtime. Matches the existing `@ever-zero/core` (`packages/core`) substrate; Python/Rust deferred and MUST NOT fork the contract. |
| Where it lives | **`@ever-zero/core`** — a recognized-set contract module + an assembler; **always-on native, no plugin** | recognition is dual/multi and always-on (like the layout resolver), not a token-selected plugin. CON-001. The on-ramp (`core/src/onramp/dotever.ts`) and the prompt path (`core/src/agent/agent-provider.ts`) already live in `@ever-zero/core`. |
| Recognized file family | A generic **identity / rules / duties / prompt-template / agent-instructions** concept set, with conventional filenames (`SOUL.md`, `RULES.md`, `DUTIES.md`, `PROMPT.md`, `AGENTS.md`, `.ever/instructions.md`) as **recognized aliases only** | The design (*Identity/instructions* row: `.ever/instructions.md` + `SOUL.md` recognized; `SOUL.md`+`RULES.md` identity/rules). The repository rules core rule: generic phrasing, no product attribution. FR-001, FR-002, NFR-007. |
| Unified `AGENTS.md` | **One sectioned file**; Ever Zero routes only the recognized agent-instruction sections into assembly; the rest stays repo guidance | The design (verbatim): "ONE sectioned file serves repo-tooling AND served-agent instructions; Ever Zero routes the relevant sections to instruction assembly." FR-003, FR-004. |
| Section recognition | A **small, documented, case-insensitive** set of recognized section headings inside `AGENTS.md`; none present ⇒ whole file is repo guidance | The design ratifies the unification but not the heading set — a `[NEEDS CLARIFICATION]`. Proposed default `## Agent`/`## Instructions`/`## Identity`/`## Rules`/`## Duties`. FR-004. |
| Where files are *located* | **`ProjectLayoutRef`** (035) — the dual/multi-layout resolver locates each concept across `.ever/`, the repo root, and an `agent/` subtree | The design + the proposed seams list. This feature **consumes** the resolver's per-concept lookup; it does not re-implement file discovery. CON-002. (Today only `KernelOptions.root` exists — `core/src/onramp/dotever.ts` plans `.ever/` but does not scan.) |
| Precedence & logging | **`ever.yml` `layout:` override → `.ever/` → single present**, the chosen source **logged**; multi-source merges logged | The design ("the resolver LOGS its choice"); the design. Applied to the instruction concept here. FR-006, FR-009. |
| Assembly order | A **fixed, documented** concatenation: title → identity → rules → duties → prompt-template framing → agent-instruction sections → memory/skills/sub-agent blocks | a single system prompt is assembled in a deterministic order (identity → rules → duties → agent-instructions → memory → …), expressed here as a **native Ever Zero convention** over the recognized concepts. FR-007. |
| Determinism | **Byte-identical** instruction layer for the same files at the same `(intent, data-version)`; stable order + stable de-dup | Principle 2 (Agent is the handler, assembly is input to it); Principle 3 boundary (assembly adds no nondeterminism). FR-008, NFR-003. |
| De-duplication | **Deterministic** merge when a dedicated file and a unified-`AGENTS.md` section overlap (dedicated-file-first), logged | The design (log the merge); granularity is a `[NEEDS CLARIFICATION]` (proposed normalized-text block-level). FR-009. |
| Consumer surface | The assembled instruction layer is the **instruction portion of `Prompt`/`StructuredPrompt`** the existing `AgentProvider` consumes | Principle 2; `core/src/agent/agent-provider.ts` (`Prompt = string | StructuredPrompt`; `StructuredPrompt { intent; grounding? }`). This feature adds the instruction layer to that shape; it introduces **no** parallel handler. FR-014. |
| Facts vs code | Every instruction concept is satisfiable by a **declarative Markdown file alone**; a code-shaped "instructions" input is NOT an instruction fact (out of scope) | Constitution Principle 1; the HARD RULE (code never required). Recognition adds no code to the repo. FR-011, NFR-001. |
| Data vs instruction safety | Authored instruction files (committed facts) stay distinct from **grounded data** (retrieved, untrusted); data-borne text is still never executed as an instruction | Constitution Principle 5; the design (binding constraints). FR-013, NFR-004. |
| Front-matter / parsing | A **YAML + Markdown** reader (already in the stack via `ever.yml` + `SKILL.md` front-matter) to split sections / read any front-matter | reuse the existing stack parser; no new heavy dependency. (HOW deferred — plan Phase 0.) |
| Testing | **Vitest** — contract tests over the recognized-set + alias map + section model, golden-fixture tests over assembled-prompt order + determinism + de-dup + precedence-logging | Vite-native runner, consistent with the monorepo (every suite is vitest; `CLAUDE.md`). Creds-free, offline, no model key. |
| Additivity | Recognition is **purely additive** over `.ever/instructions.md` and the existing prompt path; nothing existing changes | The repository rules standing rule "additive, never remove"; NFR-006. `.ever/instructions.md` stays a recognized source. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace, this package) — owns the on-ramp (`onramp/dotever.ts`, the `.ever/instructions.md` fact) and the Agent seam (`agent/agent-provider.ts`, `Prompt`/`StructuredPrompt`) the assembled instruction layer feeds. The recognized-set contract + assembler land here.
- **`ProjectLayoutRef`** (feature **035**, `@ever-zero/core`) — the dual/multi-layout resolver that locates each instruction concept across `.ever/` / repo root / `agent/` and owns the `ever.yml` `layout:` map + logged precedence. Consumed as the *where*; this feature supplies the *what* (the recognized set) and the *order*.
- A **YAML + Markdown front-matter / section parser** — to split the unified `AGENTS.md` into recognized sections and read any front-matter. YAML is already in the stack (`ever.yml`); the same `SKILL.md` front-matter reader family applies. No new heavy dependency.
- `@ever-zero/kernel` (workspace) — the lifecycle/observability bus the resolver/assembler log through (`ObservabilityPoint` `{name, emit}`); recognition emits its "chose/merged source" signal here. (No new seam.)

This feature deliberately does **not** depend on: any model vendor (the Agent is a swappable provider; the instruction layer is input), the materialization layer (instruction facts are never required to be code), the compliance engine (it surfaces duties *text*, it enforces nothing), or any guest runtime plugin (recognition is native, always-on).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | Every instruction concept (identity/rules/duties/prompt-template/agent-instructions) is a declarative Markdown **fact**; recognition adds no code to the repo; a code-shaped "instructions" input is explicitly NOT an instruction fact (out of scope). FR-001, FR-011, NFR-001. |
| 2 | Agent is the request handler | **PASS** | Recognition feeds the **prompt the Agent assembles at request time** (the instruction portion of `Prompt`/`StructuredPrompt`); it is never a build-time codegen step and introduces no parallel handler. FR-014, NFR-002. |
| 3 | Probabilistic planning, deterministic output | **PASS (boundary)** | This feature owns **prompt assembly**, not generation. Its contribution is byte-deterministic (fixed order + stable de-dup), so it adds no nondeterminism to a render reproducible per `(intent, data-version, seed)`. The model's decode is out of scope (007/027). FR-008, NFR-003. |
| 4 | Cache-first; inference is the exception | **NA (supportive)** | A pure-assembly concern with no model call. A deterministic instruction layer is part of the prompt the cache key already covers (intent/data-version); recognition makes that input stable, supporting cache reuse. No cache behavior is defined here (003/012). |
| 5 | No hallucinated facts — grounded | **PASS** | The authored-instruction layer (committed facts) is kept **distinct** from the grounded data layer (retrieved, untrusted); folding an instruction file in MUST NOT create a path by which data-borne text is executed as an instruction. FR-013, NFR-004. |
| 6 | Sandboxed execution — no iframes, ever | **NA** | Recognition reads and concatenates Markdown facts; nothing is executed, no sandbox/iframe is involved. Any later execution (a skill's script) clears the gate in its own feature (027/016), not here. |
| 7 | One source, every audience | **PASS (boundary)** | The unified `AGENTS.md` is literally *one source, two audiences*: the same file serves repo-tooling guidance and the served-agent instruction sections — the principle applied to the instruction layer. The bi-modal projection of the *output* stays a projection concern. FR-003. |
| 8 | Everything swappable except the fixed substrate | **PASS (boundary)** | Recognition is **always-on native** behavior (like the layout resolver), not itself a swappable plugin (CON-001); the *consumer* — the Agent provider that turns the assembled prompt into output — stays swappable behind its seam. No vendor is baked into the recognized set. NFR-005. |
| 9 | Plugins install at runtime, never build-wired | **NA (supportive)** | No plugin is added; recognition needs none. The recognized set is `@ever-zero/core` data; nothing is build-wired or runtime-installed for this feature. Skills/tools that DO install at runtime are 027's concern. NFR-005. |
| 10 | Self-improvement = reviewable, reversible commits | **PASS (boundary)** | Instruction files are plain committed Markdown — every change is a reviewable, reversible diff (`git diff`/`git blame`). This feature defines no self-improvement loop; it keeps the instruction layer fully version-controlled and portable. FR-011. |
| 11 | Stable, crawlable URLs | **NA** | A routing/projection concern. The instruction layer shapes the prompt behind the stable URL; nothing here changes addressability. |
| 12 | TypeScript first; one spec across languages | **PASS** | The recognized-set contract + assembler ship in the single TS runtime (`@ever-zero/core`); later runtimes follow the same contract and MUST NOT fork it. The recognized set is one spec across languages. NFR-001. |

**Violations / gates:** none. Principles 3, 7, 8, 10 are marked **PASS (boundary)** because this feature touches them only at the assembly boundary (deterministic assembly / one-source-two-audiences / always-on-native-vs-swappable-consumer / committed-reviewable facts), not as their owning feature. Principles 4, 6, 9, 11 are **NA / NA (supportive)** — pure-assembly, no execution, no plugin, no routing. No principle is in conflict; the open items (section vocabulary, de-dup granularity, instruction budget, identity-section split, `layout:` keys) are clarifications, not violations — see Complexity & Risks.

## Project Structure

Real paths this feature creates/touches in the `ever` monorepo. The recognized-set contract and the assembler live in **`@ever-zero/core`** (always-on native, CON-001); they consume the **035 `ProjectLayoutRef`** resolver for *where* files live and feed the existing **`AgentProvider`** prompt path. No new `packages/plugins/*` package and no new kernel seam are created.

```
packages/
  core/                                    # @ever-zero/core — the on-ramp + the Agent seam (this feature extends both, additively)
    src/
      onramp/
        dotever.ts                         # EXISTING — the `.ever/{instructions.md,…}` fact layout. UNCHANGED behavior;
                                           #   `.ever/instructions.md` becomes one recognized identity/instructions source (NFR-006)
        contract.ts                        # EXISTING — the on-ramp contract; referenced (instruction files are facts of the repo)
      instructions/                        # NEW — the instruction layer (recognition + assembly), always-on native (CON-001)
        instruction-files.ts               #   the recognized-set DATA: concepts (identity/rules/duties/prompt-template/agent-instructions),
                                           #   their filename ALIASES, the recognized AGENTS.md section headings, the ASSEMBLY ORDER
                                           #   (mirrors contracts/instruction-files.ts; the single source of truth, FR-012)
        recognize.ts                       #   recognizeInstructions(layout): given the 035 ProjectLayoutRef lookups, collect the present
                                           #   instruction files per concept (dual/multi: .ever/ + root + agent/), no file moving (FR-005)
        agents-md.ts                       #   the UNIFIED AGENTS.md splitter: route recognized agent-instruction SECTIONS into assembly,
                                           #   leave repo-guidance out of the served prompt (FR-003, FR-004)
        assemble.ts                        #   assembleInstructionLayer(recognized): deterministic fixed-order concatenation +
                                           #   stable de-duplication (dedicated-file-first) + precedence application; emits the layer (FR-007, FR-008, FR-009)
        precedence.ts                      #   the logged precedence/merge rule for multiple sources of one concept
                                           #   (ever.yml layout: → .ever/ → single present); logs the chosen/merged source (FR-006)
        index.ts                           #   barrel re-export (also re-exported from the @ever-zero/core barrel)
      agent/
        agent-provider.ts                  # EXISTING — Prompt / StructuredPrompt / AgentProvider. The assembled instruction layer is the
                                           #   instruction portion of the Prompt this consumes; JSDoc seam note added (no signature change, FR-014)
      grounding/
        grounding-provider.ts              # EXISTING — referenced ONLY to assert the instruction layer ≠ the grounded data layer (FR-013)
    test/
      instruction-files.test.ts            # the recognized-set + alias map + section-heading + assembly-order contract (FR-001/2/7/12)
      agents-md-sections.test.ts # unified AGENTS.md: only recognized sections routed in; no-section ⇒ all repo guidance (FR-003/4)
      assembly-order.test.ts               # fixed order + byte-determinism for the same files at the same (intent, data-version) (FR-007/8)
      precedence-dedup.test.ts             # ever.yml layout: → .ever/ → single present, logged; multi-source de-dup deterministic (FR-006/9)
      absent-empty.test.ts                 # missing/empty/whitespace ⇒ absent, never an error; greenfield needs no file (FR-010, accept #1)
      facts-not-code.test.ts               # every concept satisfiable by Markdown alone; a .ts "instructions" input is NOT an instruction fact (FR-011, Principle 1)
      data-vs-instruction.test.ts          # authored instruction layer ≠ grounded data; data-borne text never executed as instruction (FR-013, Principle 5)
      subagent-no-bleed.test.ts            # a sub-agent-scoped instruction file does not enter the root prompt (FR-015)

  kernel/                                  # @ever-zero/kernel — UNCHANGED; the ObservabilityPoint the recognizer logs its choice/merge through
                                           #   (no new seam; recognition emits via the existing observability bus)
  plugin/                                  # @ever-zero/plugin — UNCHANGED (no new extension point; recognition is native, not a contribution)

apps/
  cli/                                     # ever-zero-cli — UNCHANGED by this feature; the teaching verbs (0 always/never/prefer/tone) that
    src/                                   #   WRITE instruction facts stay 005-cli-verbs. (Recognition READS what they wrote — additive.)

# An Ever Zero site's data repo (facts) — what a site author commits; recognized as-is, no file moved:
<site>/
  AGENTS.md # the UNIFIED file — general repo guidance AND recognized agent-instruction sections
  SOUL.md   RULES.md   DUTIES.md   PROMPT.md   #   conventional root aliases — recognized generically (identity/rules/duties/prompt-template)
  .ever/
    instructions.md                        #   EXISTING identity/instructions fact — one recognized source among the aliases (NFR-006)
  agent/                                   #   (if present) an agent/ subtree — instruction files here are also recognized (dual/multi, FR-005)
    instructions.md  …

docs/specs/041-agent-instructions/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    instruction-files.ts                   # the recognized concept set + filename aliases + AGENTS.md section headings + assembly order (FR-012)
    instruction-files.schema.json          # the recognized-set + assembly-order shape as JSON Schema (validatable data, not code)
```

Notes:
- The recognized set + assembler belong in **`@ever-zero/core`** as **always-on native** behavior (CON-001) — not a published plugin and not a new kernel seam. The instruction layer is *data + a deterministic transform*, consumed by the Agent provider that already exists.
- **`contracts/instruction-files.ts`** is the single source of truth for the recognized concepts, their filename aliases, the recognized unified-`AGENTS.md` section headings, and the assembly order; `src/instructions/instruction-files.ts` mirrors it (vendored, per the repo's "spec contracts are vendored, not imported" rule in `CLAUDE.md`). Source recognition reads this set rather than hard-coding scattered filename checks (FR-012).
- *Where* each file lives is **035 (`ProjectLayoutRef`)**; `recognize.ts` calls the resolver's per-concept lookup and applies the instruction-concept precedence. This plan draws that split explicitly so recognition stays additive and does not duplicate layout discovery.
- `.ever/instructions.md` keeps working **exactly** as today — it is simply one recognized identity/instructions source among the new aliases (NFR-006). No existing behavior is removed.
- All conventional filenames appear in code/docs **only as recognized aliases** of generic concepts; no external product is named (NFR-007).

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded + Principles 1/2):

1. **The recognized concept set** — adopt five generic instruction concepts (identity / rules / duties / prompt-template / agent-instructions) with conventional filenames as recognized aliases only. Decision: generic concepts, no product attribution; `.ever/instructions.md` is a recognized identity/instructions source.
2. **The unified `AGENTS.md` model** — one sectioned file; route only the recognized agent-instruction sections into assembly; the rest is repo guidance. Decide the section-recognition approach (heading-based, case-insensitive) and the no-section degrade-to-repo-guidance rule.
3. **Recognized section-heading vocabulary** — the small, documented set of headings that mark an agent-instruction section inside `AGENTS.md`. `[NEEDS CLARIFICATION]`: the design ratifies the design but does not enumerate headings — propose a default family and pin it in the contract.
4. **Assembly order** — adopt a fixed, documented order (title → identity → rules → duties → prompt-template → agent-instruction sections → memory/skills/sub-agent blocks), reimplemented natively (no code copied from any loader). Decide where the memory/skills/sub-agent blocks (owned by 027/sub-agent) slot in.
5. **Precedence & de-duplication** — apply the **design** precedence (`ever.yml` `layout:` → `.ever/` → single present) to the instruction concept and log it; decide the de-dup granularity. `[NEEDS CLARIFICATION]`: line-level vs normalized-text block-level — propose normalized-text block-level, dedicated-file-first.
6. **Determinism boundary** — confirm assembly is byte-deterministic for the same files at the same `(intent, data-version)` and that this adds no nondeterminism to the render. (Principle 2; Principle 3 boundary.)
7. **Data-vs-instruction safety** — confirm the authored instruction layer is kept distinct from grounded data and that folding instructions in opens no injected-instruction path. (Principle 5.)
8. **Seam to 035 / 002 / 027 / 003** — confirm recognition *consumes* `ProjectLayoutRef` (035) for *where*, produces the instruction portion of `Prompt`/`StructuredPrompt` (002/027), and slots into the pipeline (003) without owning any of them; confirm enforcement of duties/SoD is the compliance feature.
9. **Budget / truncation** — `[NEEDS CLARIFICATION]`: the policy for an over-large instruction layer is unpinned — propose preserving rules/duties first and logging on trim, never silently dropping a hard rule.

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design / principle. Genuine gaps marked `[NEEDS CLARIFICATION]`.

## Phase 1 — Design

- **`data-model.md`** — the entities as TS-ish interfaces: `InstructionConcept` (the five generic concepts), `RecognizedAlias` (filename → concept), `RecognizedSection` (the `AGENTS.md` agent-instruction section model), `InstructionFile` (a located declarative fact: concept + source path + raw Markdown), `AssemblyOrder` (the fixed block order), `InstructionLayer` (the assembled output that becomes the instruction portion of the prompt), and `RecognitionResult` (per-concept sources + the logged precedence/merge decisions) — plus validation rules (Markdown-only, absent-on-empty, deterministic order, dedicated-file-first de-dup, instruction-≠-data, no file moving).
- **`contracts/`**:
  - `instruction-files.ts` — the authoritative TS contract: the recognized concept enum, the filename-alias map, the recognized `AGENTS.md` section-heading set, the deterministic assembly order, and the `assembleInstructionLayer(recognized): InstructionLayer` shape (no vendor edge). Opens with a `/** … */` header citing Feature, Constitution Principles 1/2, and a `LOAD-BEARING INVARIANT:` line (one unified `AGENTS.md`; recognition reads facts, never code; assembly is deterministic). Marked "Illustrative TypeScript, not an implementation."
  - `instruction-files.schema.json` — JSON Schema for the recognized-set + alias map + section headings + assembly order as **validatable data**, with `"$id": "https://zero.ever.co/schemas/041/instruction-files.schema.json"`, descriptions citing FR-xxx, and a closing `"$comment"` tying to Principles 1/2.
- **`quickstart.md`** — how a developer/site-owner exercises the feature once built: commit a `SOUL.md` + `RULES.md` + a single sectioned `AGENTS.md`; run a render; observe only the recognized `AGENTS.md` sections enter the served prompt; observe the fixed assembly order; add `.ever/instructions.md` and watch precedence apply + log; add a duplicate rule across `RULES.md` and the `AGENTS.md` rules section and watch de-dup; confirm an empty file is treated as absent; confirm a `.ts` "instructions" module is NOT recognized as an instruction fact. Real `ever.yml` `layout:` snippet (creds-free).

## Complexity & Risks

- **Unified-`AGENTS.md` section parsing.** Splitting one file into "repo guidance" vs "agent-instruction sections" must be robust to arbitrary author Markdown. Risk: a brittle splitter that mis-routes a section. Mitigation: a small, documented, case-insensitive heading set (pinned in the contract); an `AGENTS.md` with no recognized heading degrades cleanly to "all repo guidance" (FR-004, edge case). The exact vocabulary is a `[NEEDS CLARIFICATION]`.
- **De-duplication across a dedicated file and a unified-file section.** Presenting the same constraint twice would bloat the prompt and could conflict. Risk: a non-deterministic or surprising merge. Mitigation: deterministic dedicated-file-first merge, logged; granularity (`[NEEDS CLARIFICATION]`: normalized-text block-level proposed). (FR-009.)
- **Determinism of assembly.** Multiple sources + de-dup must still yield a byte-identical layer. Mitigation: a fixed block order, a stable de-dup key, and a golden-fixture test asserting byte-identity across two runs at the same `(intent, data-version)` (FR-008, NFR-003).
- **Boundary with `ProjectLayoutRef` (035).** Recognition must *consume* the resolver, not re-implement file discovery, or the two will drift. Mitigation: `recognize.ts` calls the 035 per-concept lookup; this plan names the boundary (CON-002) and the contract imports interface *types* only. If 035 is not yet landed, recognition is developed against the resolver's contract with a thin local fixture, swapped for the real resolver on integration.
- **Data-vs-instruction safety.** Folding authored instruction text in must not become a vector for executing data-borne instructions. Mitigation: keep the authored instruction layer a separate prompt surface from grounded data; a `data-vs-instruction.test.ts` asserts data-borne text is never promoted to an instruction (FR-013, Principle 5).
- **Instruction-layer budget.** An over-large `PROMPT.md`/instruction set could blow the prompt budget. `[NEEDS CLARIFICATION]`: no budget policy is pinned — proposed: preserve rules/duties blocks first and log on trim, never silently drop a hard rule. (edge case.)
- **`.ever/instructions.md` continuity.** Recognition must not change the existing single-instructions-file behavior. Mitigation: treat the whole `.ever/instructions.md` as the identity/instructions block by default (NFR-006); the optional identity sub-heading split is a `[NEEDS CLARIFICATION]` that preserves existing behavior when unset.
- **Native phrasing discipline.** The conventional filenames are well-known external conventions; the risk is implying derivation. Mitigation: every alias is documented as a recognized alias of a generic concept, with no product named (NFR-007); reviewed against the litmus test ("Ever Zero recognizes these files natively," never "Ever Zero copies X").

## Progress

- [ ] Spec drafted — FR/NFR/CON traced to the design, and Constitution Principles 1/2 (no invented `§NN`)
- [ ] Phase 0 research complete (`research.md`) — 9 decisions with rationale + alternatives; genuine gaps marked `[NEEDS CLARIFICATION]`
- [ ] Constitution Check passed (Principles 1 & 2 PASS; 3/7/8/10 PASS-boundary; 4/6/9/11 NA; no violation)
- [ ] Phase 1 design complete (`data-model.md`, `contracts/instruction-files.ts`, `contracts/instruction-files.schema.json`, `quickstart.md`)
- [ ] Recognized set + alias map + unified-`AGENTS.md` section model defined in `contracts/instruction-files.ts` (one source of truth, FR-012)
- [ ] Unified `AGENTS.md` proven: only recognized agent-instruction sections routed into assembly; no-section ⇒ all repo guidance (FR-003/4)
- [ ] Assembly order fixed + byte-deterministic for the same files at the same `(intent, data-version)` (FR-007/8)
- [ ] Precedence (`ever.yml` `layout:` → `.ever/` → single present) applied + logged; multi-source de-dup deterministic (FR-006/9)
- [ ] Recognition rides `ProjectLayoutRef` (035) for *where*; feeds the existing `Prompt`/`AgentProvider` path (002/027); no parallel handler (FR-005/14)
- [ ] Facts-never-code held: every concept satisfiable by Markdown alone; recognition adds no code; a `.ts` "instructions" input is not a fact (FR-011, Principle 1)
- [ ] Authored instruction layer kept distinct from grounded data; data-borne text never executed as instruction (FR-013, Principle 5)
- [ ] Additive over `.ever/instructions.md` + the existing prompt path; nothing existing removed (NFR-006)
- [ ] Native generic phrasing throughout; conventional filenames are recognized aliases only, no product attribution (NFR-007)
- [ ] `[NEEDS CLARIFICATION]` items (section vocabulary, de-dup granularity, instruction budget, identity-section split, `layout:` keys) recorded + routed
