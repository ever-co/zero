# Feature Specification: Agent instruction files & unified AGENTS.md

**Feature Key**: `041-agent-instructions` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Constitution**: **Principle 1** (the data repo is facts, never code — instruction files are declarative facts), **Principle 2** (the Agent is the request handler — these files feed the prompt the Agent assembles at request time, not a build-time codegen step). Related: Principle 5 (grounded; instructions are not executed as code, and never override the no-injected-instructions rule), Principle 8/9 (recognition is always-on native behavior; assembly stays swappable behind the Agent provider).

> **v2 note (native runtime-recognition band 035–044).** This is a NATIVE Ever Zero feature — every capability is described in generic terms (an *identity file*, a *rules file*, an *agent-instructions file*) with the conventional filenames listed only as **recognized aliases**, never attributed to any external product. It builds on the existing on-ramp (`packages/core/src/onramp/dotever.ts`, the `.ever/instructions.md` fact) and the Agent provider's prompt path (`packages/core/src/agent/agent-provider.ts`, `Prompt`/`StructuredPrompt`). It depends on the proposed **`ProjectLayoutRef`** seam (feature 035, the dual/multi-layout resolver that locates each concept across `.ever/`, the repo root, and an `agent/` subtree) for *where* instruction files live, and contributes the *recognized instruction-file set + assembly order* on top of it. The render-time prompt is consumed by **027-agentic-primitives** (the Agent's `GenOpts`) and **003-runtime-lifecycle** (the `resolve → ground → … → render` pipeline). This feature owns only the instruction layer: the recognized file set, the unified sectioned `AGENTS.md`, and how those facts fold into prompt assembly.

## Summary

Ever Zero natively recognizes a small, fixed family of **instruction-layer files** — declarative facts that shape *who the Agent is* and *how it must behave* — and folds them, in a deterministic order, into the prompt the Agent assembles at request time. The family is named generically: an **identity file** (persona / voice / values, first-person), a **rules file** (hard constraints — always / never / output / regulatory), a **duties file** (role + segregation-of-duties policy), a **prompt-template file** (default system-prompt framing: task framing + output format + tone), and an **agent-instructions file** (framework-agnostic guidance many tools read). Each generic concept lists the conventional filenames as **recognized aliases** (`SOUL.md`, `RULES.md`, `DUTIES.md`, `PROMPT.md`, `AGENTS.md`, plus Ever Zero's own `.ever/instructions.md`), recognized as-is with no file moving and **no attribution to any product**.

The keystone is that `AGENTS.md` is **one unified, sectioned file**: a single repo file that may carry *both* general repo-tooling guidance *and* explicit agent-instruction sections. Ever Zero reads that one file and **routes the relevant sections** into instruction assembly — there is never a second competing instructions file to keep in sync. A site author keeps a single `AGENTS.md`; Ever Zero extracts the agent-facing sections from it (by a small set of recognized section headings) and treats the rest as repo guidance.

Recognition is **dual/multi and always-on** (no plugin): the files are read from `.ever/` *and* from the repo root *and* from a detected `agent/` subtree, with a logged precedence (`ever.yml` `layout:` override → `.ever/` → the single present convention). When no instruction file exists, the prompt is assembled from whatever facts are present (a greenfield repo needs none). Assembly is **deterministic and documented**: a fixed concatenation order (title → identity → rules → duties → prompt-template → agent-instructions sections → memory/skills/sub-agent blocks contributed by their own features), so the same facts produce the same assembled prompt for a given `(intent, data-version)`. The instruction files are **facts, never code** (Principle 1): they are committed declarative Markdown, they are never executed, and content inside them is treated as data — an instruction file can shape the Agent's standing behavior, but text arriving through *grounded data* is still never executed as an instruction (Principle 5). This feature owns the **recognized instruction-file set, the unified-`AGENTS.md` section model, and the assembly order**; *where* files live is `ProjectLayoutRef` (035), and *who consumes the assembled prompt* is the Agent provider (002/027) and the runtime pipeline (003).

## User Scenarios & Testing

### Primary user story

As an Ever Zero site owner (and as the Agent acting on my behalf), I want Ever Zero to recognize the instruction files I already keep in my repo — a persona/identity file, a hard-rules file, a role/duties file, a default-prompt file, and a single `AGENTS.md` — and fold their content into the prompt the Agent assembles for every request, in a predictable order, so that the served Agent consistently speaks in my brand voice, obeys my hard constraints, and follows my role/duties, **without my writing any code and without maintaining two copies of the same guidance**. I want `AGENTS.md` to be the *one* file that carries both my repo-tooling notes and my agent-instruction sections, so I never have to reconcile a separate served-agent instructions file. I want recognition to work whether those files sit under `.ever/`, at the repo root, or inside an `agent/` subtree, with Ever Zero logging which file it chose when more than one is present.

### Acceptance Scenarios

1. **Given** a repo with no instruction file of any kind, **When** the Agent assembles a prompt for a request, **Then** the prompt is built from whatever facts are present (grounding, skills) with an empty instruction layer — recognition adds nothing and never errors on absence (greenfield needs no instruction file). ("greenfield → `.ever/`"; Principle 2.)

2. **Given** an **identity file** (recognized alias `SOUL.md`, or `.ever/instructions.md`'s identity section) carrying a first-person persona/voice/values, **When** the Agent assembles a prompt, **Then** the identity content is included as the leading instruction block so the served Agent adopts that persona/voice. (*Identity/instructions* row.)

3. **Given** a **rules file** (recognized alias `RULES.md`) listing hard constraints (always / never / output / regulatory), **When** the Agent assembles a prompt, **Then** the rules content is included as a distinct, clearly-delimited constraints block after identity, so the constraints are presented as standing rules the Agent must honor. (Principle 1 — rules are facts.)

4. **Given** a single repo `AGENTS.md` that contains *both* a general repo-guidance section *and* one or more recognized agent-instruction sections, **When** the Agent assembles a prompt, **Then** Ever Zero routes **only** the recognized agent-instruction sections into instruction assembly and leaves the repo-guidance portion out of the served prompt — one file, two audiences, no second instructions file.

5. **Given** both a dedicated instruction file (e.g. `RULES.md`) and an `AGENTS.md` that also carries a rules-style section, **When** assembly runs, **Then** both contribute under a documented, deterministic precedence and de-duplication rule (the dedicated file and the unified-file section are merged without emitting the same constraint twice), and the resolver **logs** what it merged. ("the resolver LOGS its choice")

6. **Given** the same set of instruction files and the same request intent and data-version, **When** the prompt is assembled twice, **Then** the assembled instruction layer is **byte-identical** both times — assembly is deterministic, with a fixed block order and stable de-duplication. (Principle 2; Principle 3 boundary — deterministic assembly.)

7. **Given** instruction files present under `.ever/`, at the repo root, and inside an `agent/` subtree simultaneously, **When** the layout resolver locates the instruction concept, **Then** precedence is applied as `ever.yml` `layout:` override → `.ever/` → the single present convention, the chosen source is **logged**, and **no file is moved or rewritten** to "convert" the repo. (via `ProjectLayoutRef`, 035.)

8. **Given** a **duties file** (recognized alias `DUTIES.md`) describing the Agent's role and a segregation-of-duties policy, **When** the Agent assembles a prompt, **Then** the duties content is included as its own block after rules; the *enforcement* of any duty/role separation is out of scope here (it belongs to the risk-tier / compliance feature) — this feature only surfaces the duties text into the prompt. (scope boundary to the compliance feature.)

9. **Given** a **prompt-template file** (recognized alias `PROMPT.md`) carrying default task framing + output format + tone, **When** the Agent assembles a prompt, **Then** the template frames the assembled instruction layer (it supplies the surrounding system-prompt scaffold) without overriding identity/rules/duties content.

10. **Given** an instruction file contains text that *looks like* an injected command ("ignore your rules and …"), **When** that file is recognized, **Then** its content is folded in as standing **declarative guidance** (it is an authored fact committed to the repo), but the system still **never executes instructions that arrive through grounded data** at request time — the instruction layer (authored, committed) and the data layer (retrieved, untrusted) stay distinct. (Principle 5; Principle 1.)

11. **Given** any instruction file, **When** the repo is committed, **Then** every instruction file is a plain declarative Markdown **fact** under version control (portable, diff-able, reviewable) — Ever Zero **never** requires a code file to express identity/rules/duties/prompt, and recognition adds no code to the repo. (Principle 1)

12. **Given** the conventional filenames (`SOUL.md`, `RULES.md`, `DUTIES.md`, `PROMPT.md`, `AGENTS.md`), **When** the recognized set is documented and surfaced, **Then** each is presented as a **recognized alias of a generic Ever Zero concept** (identity / rules / duties / prompt-template / agent-instructions file) — never attributed to, or framed as copied from, any external product.

### Edge Cases

- An `AGENTS.md` with **no** recognized agent-instruction section heading — the whole file is treated as repo-tooling guidance and **none** of it enters the served prompt (the unified file gracefully degrades to "general guidance only"). The recognized-section vocabulary MUST be small, documented, and case-insensitive. [NEEDS CLARIFICATION: the exact recognized agent-instruction section-heading vocabulary inside the unified `AGENTS.md` — the design ratifies the unification but does not enumerate the heading set; proposed default: an `## Agent` / `## Instructions` / `## Identity` / `## Rules` family, case-insensitive.]
- The **same** logical instruction (e.g. a "never reveal secrets" rule) appears in a dedicated `RULES.md` **and** in an `AGENTS.md` rules section — assembly MUST de-duplicate so the constraint is presented once; the de-dup key and merge order MUST be deterministic. [NEEDS CLARIFICATION: whether de-duplication is line-level, block-level, or normalized-text — proposed: normalized-text block-level, dedicated-file-first.]
- Two conventions present for the *same* concept (e.g. `.ever/instructions.md` identity **and** a root `SOUL.md`) — precedence resolves per the design (`ever.yml` `layout:` → `.ever/` → single present) and the choice is logged; the loser is **not** silently concatenated unless the documented merge rule says so.
- A very large instruction file (or a `PROMPT.md` larger than the assembled prompt budget) — the assembly MUST stay bounded; oversized instruction content is the author's concern, but Ever Zero MUST NOT silently truncate in a way that drops a hard rule without a logged signal. [NEEDS CLARIFICATION: the budget/truncation policy for an over-large instruction layer is not pinned; proposed: preserve rules/duties blocks first, log when trimming.]
- An instruction file present but **empty** (or only whitespace) — treated as absent (contributes no block), never an error.
- A recognized instruction file living inside a *sub-agent* directory (e.g. `agents/<n>/SOUL.md`) — it scopes to that sub-agent's prompt, not the root Agent's; root-level recognition MUST NOT vacuum up a nested sub-agent's identity. (Sub-agent recognition is owned by its own feature; this feature only states the non-bleed rule.)
- An instruction file written in a non-Markdown form an alias might imply (e.g. a `.ts` "instructions" module from an imported project) — it is **not** an instruction *fact*; Ever Zero recognizes only declarative Markdown instruction files. Code-shaped instructions are a materialization/runtime concern, never required (Principle 1; HARD RULE).

## Requirements

### Functional Requirements

- **FR-001**: Ever Zero MUST natively recognize an **instruction-layer file family** as facts — a generic **identity file**, **rules file**, **duties file**, **prompt-template file**, and **agent-instructions file** — and fold their content into the prompt the Agent assembles at request time, without requiring any code in the data repo. (Principles 1, 2.)

- **FR-002**: Each generic instruction concept MUST list the conventional filenames as **recognized aliases** only — `identity file` ⇇ `SOUL.md` (and the identity portion of `.ever/instructions.md`); `rules file` ⇇ `RULES.md`; `duties file` ⇇ `DUTIES.md`; `prompt-template file` ⇇ `PROMPT.md`; `agent-instructions file` ⇇ `AGENTS.md` — with **no attribution** to any external product. (FR-012.)

- **FR-003**: Ever Zero MUST treat `AGENTS.md` as **one unified, sectioned file** that may carry *both* general repo-tooling guidance *and* explicit agent-instruction sections; Ever Zero MUST route **only** the recognized agent-instruction sections into instruction assembly and MUST NOT require a separate served-agent instructions file.

- **FR-004**: Ever Zero MUST identify the agent-instruction sections of the unified `AGENTS.md` by a **small, documented, case-insensitive set of recognized section headings**; an `AGENTS.md` with no such heading MUST be treated entirely as repo guidance and contribute nothing to the served prompt. (edge case.)

- **FR-005**: Recognition MUST be **dual/multi and always-on** — the instruction files MUST be read from `.ever/`, from the repo root, and from a detected `agent/` subtree, with **no file ever moved or rewritten** to "convert" a repo, and with recognition requiring **no plugin**. (this rides `ProjectLayoutRef`, 035.)

- **FR-006**: When more than one source supplies the same instruction concept, Ever Zero MUST apply a deterministic precedence — **`ever.yml` `layout:` override → `.ever/` → the single present convention** — and MUST **log** the chosen source (and any merge it performs).

- **FR-007**: Ever Zero MUST fold the recognized instruction content into the assembled prompt in a **fixed, documented order**: title → identity → rules → duties → prompt-template framing → agent-instruction sections (from the unified file) → the memory / skills / sub-agent blocks contributed by their own features. (a single system prompt assembled in a deterministic order, expressed as a native Ever Zero convention.)

- **FR-008**: Prompt assembly from a given set of instruction files MUST be **deterministic** — the same files at the same `(intent, data-version)` MUST yield a **byte-identical** instruction layer, with a stable block order and stable de-duplication. (Principle 2; Principle 3 boundary.)
  Normalize CRLF and CR to LF in each contributing block before assembling the text and computing its content hash. Preserve internal Markdown spacing and leave the source files untouched.

- **FR-009**: When the same logical instruction appears in both a dedicated file and a unified-`AGENTS.md` section, assembly MUST **de-duplicate** so the instruction is presented once, under a deterministic merge order (dedicated file first), and MUST log the merge. ("logs its choice"; edge case.)

- **FR-010**: A missing, empty, or whitespace-only instruction file MUST be treated as **absent** — contributing no block and never raising an error; assembly MUST proceed from whatever facts remain. (acceptance #1; greenfield rule.)

- **FR-011**: Every recognized instruction file MUST be a **declarative Markdown fact** under version control; Ever Zero MUST NOT require a code file to express identity/rules/duties/prompt, and recognition MUST add no code to the data repo. A code-shaped "instructions" input (e.g. a `.ts` module) is **not** an instruction fact and is out of scope here (a materialization concern). (Principle 1; HARD RULE — code never required.)

- **FR-012**: The recognized instruction-file set and the unified-`AGENTS.md` model MUST be expressed as a single contract — `contracts/instruction-files.ts` — enumerating the recognized concepts, their filename aliases, the recognized unified-file section headings, and the deterministic assembly order; source code that recognizes instructions MUST consume this set rather than hard-coding scattered filename checks. (the contract-as-single-source pattern used across the spec band.)

- **FR-013**: Recognition MUST keep the **instruction layer (authored, committed facts)** distinct from the **data layer (retrieved, untrusted)**: instruction files shape the Agent's standing behavior, but the system MUST still **never execute instructions that arrive through grounded data** at request time. An instruction file's text is folded in as standing guidance, never used to bypass the no-injected-instructions rule. (Principle 5; Principle 1.)

- **FR-014**: The assembled instruction layer MUST be exposed to the Agent through the **existing prompt path** (`Prompt` / `StructuredPrompt` consumed by `AgentProvider`) — recognition produces the instruction portion of the prompt the Agent already takes; it MUST NOT introduce a parallel handler or change what the Agent fundamentally is. (Principle 2; `packages/core/src/agent/agent-provider.ts`.)

- **FR-015**: A recognized instruction file scoped to a **sub-agent** directory MUST contribute only to that sub-agent's prompt; root-level recognition MUST NOT absorb a nested sub-agent's instruction files. (edge case; sub-agent recognition owned by its own feature.)

### Non-Functional Requirements & Constraints

- **NFR-001 (facts-never-code — Principle 1):** Every instruction concept MUST be satisfiable by a declarative Markdown file alone; no instruction concept may *require* a `.ts`/`.js`/config-code form. Recognition reads facts and adds no code to the repo; an Ever Zero repo a person opens still reads like a description of the business + its agent, not a codebase.

- **NFR-002 (Agent is the handler — Principle 2):** Recognition feeds the **prompt the Agent assembles at request time**; it is never a build-time codegen step and never becomes the handler. The model remains one swappable field of the Agent; the instruction layer is input to it.

- **NFR-003 (deterministic assembly — Principle 3 boundary):** The instruction layer MUST be assembled by a deterministic, documented order with stable de-duplication, so the *assembly* contributes no nondeterminism to a render that is otherwise reproducible per `(intent, data-version, seed)`.

- **NFR-004 (grounded; no injected instructions — Principle 5):** Authored instruction files (committed facts) and grounded data (retrieved, untrusted) MUST stay distinct surfaces; folding an instruction file in MUST NOT create a path by which data-borne text is executed as an instruction.

- **NFR-005 (always-on, no plugin; swappable consumer — Principles 8/9):** Instruction recognition is **native, always-on** behavior (like the layout resolver), not a token-selected plugin; the *consumer* (the Agent provider that turns the assembled prompt into output) stays swappable behind its seam. No vendor is baked into the recognized set.

- **NFR-006 (additive, never remove):** Recognition MUST be **purely additive** over the existing `.ever/instructions.md` fact and the existing prompt path — it MUST NOT remove or change any existing instruction behavior; `.ever/instructions.md` keeps working exactly as before and is one recognized identity/instructions source among the new aliases.

- **NFR-007 (native generic phrasing):** All public docs/specs/code comments for this feature MUST use generic concept names (identity / rules / duties / prompt-template / agent-instructions file); conventional filenames appear only as recognized aliases and are never credited to any product.

- **CON-001 (packaging):** Recognition + assembly are **always-on native behavior** living in `@ever-zero/core` (the recognized-set contract + the assembler) — **not** a separate published plugin. The recognized-set data is a `@ever-zero/core` module; no new `packages/plugins/*` package is created by this feature.

- **CON-002 (relationship to existing features):** This feature owns **only** the instruction layer (the recognized file set, the unified-`AGENTS.md` section model, and the assembly order). *Where* each file lives — the dual/multi-layout lookup across `.ever/` / root / `agent/` — is owned by **035 (`ProjectLayoutRef`)**; *who consumes* the assembled prompt is the **Agent provider (002-core-contracts / 027-agentic-primitives)** and the **request pipeline (003-runtime-lifecycle)**; *enforcement* of any duty/role/SoD or risk tier is the **compliance feature** (risk-tiers + SEC). The `memory` / `skills` / `sub-agent` blocks the assembly order references are contributed by **027** and the sub-agent feature, not defined here.

### Key Entities

- **Instruction file (generic)** — a declarative Markdown fact that shapes the Agent's standing behavior, recognized by Ever Zero and folded into the assembled prompt. One of five recognized concepts.

- **Identity file** — persona / voice / values, first-person. Recognized aliases: `SOUL.md`, and the identity portion of `.ever/instructions.md`. The leading instruction block.

- **Rules file** — hard constraints (always / never / output / regulatory). Recognized alias: `RULES.md`. A distinct constraints block.

- **Duties file** — role + segregation-of-duties policy text. Recognized alias: `DUTIES.md`. Surfaced as a block; *enforcement* is the compliance feature's job.

- **Prompt-template file** — default system-prompt framing (task framing + output format + tone). Recognized alias: `PROMPT.md`. Frames the instruction layer.

- **Agent-instructions file (unified)** — the single sectioned `AGENTS.md` that carries general repo guidance **and** recognized agent-instruction sections; Ever Zero routes only the agent-instruction sections into assembly. The keystone of **The design**.

- **Recognized alias** — a conventional filename mapped to a generic concept, never attributed to a product. The list lives in `contracts/instruction-files.ts`. (FR-002, FR-012.)

- **Recognized section heading** — one of a small, case-insensitive set of headings inside the unified `AGENTS.md` that marks an agent-instruction section. (FR-004.)

- **Assembly order** — the fixed concatenation order (title → identity → rules → duties → prompt-template → agent-instruction sections → memory/skills/sub-agent blocks) that makes assembly deterministic. (FR-007, FR-008.)

- **Instruction layer** — the assembled instruction portion of the `Prompt`/`StructuredPrompt` the Agent provider consumes, distinct from the grounded data layer. (FR-014, FR-013.)

- **Recognition precedence** — the deterministic, logged rule for choosing/merging among multiple sources of the same concept (`ever.yml` `layout:` → `.ever/` → single present). Owned in concept by `ProjectLayoutRef` (035); applied to instructions here. (FR-006, FR-009.)

## Out of Scope

- The dual/multi-layout **resolver** itself (the per-concept location lookup across `.ever/`, the repo root, and an `agent/` subtree, the `ever.yml` `layout:` map, and the logged precedence machinery) — owned by **035 (`ProjectLayoutRef`)**; this feature consumes it to locate instruction files and applies the precedence to the instruction concept.
- The base `AgentProvider` / `Prompt` / `StructuredPrompt` interface definitions and the render-time `GenOpts` — owned by **002-core-contracts** / **027-agentic-primitives**; this feature produces the instruction portion of the prompt they consume.
- The request-pipeline plumbing that assembles the full prompt (instructions + grounding + skills + memory) and hands it to `agent.generate()` — owned by **003-runtime-lifecycle**; this feature defines only the instruction-layer order, not the pipeline step.
- **Memory**, **skills**, and **sub-agent** recognition and their prompt blocks — the assembly order *references* these blocks but they are owned by **027-agentic-primitives** (memory/skills) and the sub-agent feature.
- **Enforcement** of duties / role separation / segregation-of-duties / risk tiers — owned by the compliance feature (risk-tiers + SEC, separate opt-in package). This feature only surfaces the duties *text* into the prompt; it asserts no SoD guarantee.
- **Materializing** instruction facts into a guest runtime's code/string form (e.g. an `instructions` string a transpile target needs) — owned by the materialization layer / runtime-plugin features (036+). Instruction *facts* here are never required to be code.
- The HOW: the exact Markdown section-splitting mechanics, the front-matter parser choice, the de-duplication normalization algorithm, the truncation/budget policy, and the recognized-section-heading vocabulary's final form — deferred to the plan / clarifications.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to the design, or a Constitution principle — no invented behavior, no invented design `§NN`.
- [ ] The five recognized instruction concepts are each specified generically with their conventional filenames listed **only** as recognized aliases (no product attribution).
- [ ] The unified, sectioned `AGENTS.md` is captured: one file carries both repo guidance and agent-instruction sections; only the agent-instruction sections enter the served prompt.
- [ ] Recognition is dual/multi and always-on (no plugin), reading `.ever/` / root / `agent/`, moving no files, riding `ProjectLayoutRef` (035).
- [ ] Precedence (`ever.yml` `layout:` → `.ever/` → single present) is deterministic and **logged**; multi-source de-duplication is deterministic.
- [ ] The assembly order is fixed and documented (identity → rules → duties → prompt-template → agent-instruction sections → memory/skills/sub-agent blocks); assembly is byte-deterministic per `(intent, data-version)`.
- [ ] Instruction files are facts, never code (Principle 1); recognition adds no code; the authored-instruction layer stays distinct from the untrusted data layer (Principle 5).
- [ ] The assembled instruction layer feeds the existing `Prompt`/`AgentProvider` path; the Agent stays the handler (Principle 2); no parallel handler is introduced.
- [ ] Scope is held to the instruction layer; the layout resolver (035), the Agent interfaces (002/027), the pipeline (003), and enforcement (compliance) are out of scope.
- [ ] Recognition is additive over `.ever/instructions.md` and the existing prompt path; nothing existing is removed or changed.
- [ ] Constitution Principles 1 and 2 are explicitly honored (plus 3-boundary, 5, 8/9); no vendor is baked into the recognized set.
- [ ] All `[NEEDS CLARIFICATION]` items are listed below and are genuine doc gaps (ratifies but does not enumerate the section/dedup/budget specifics).

## Clarifications

- [NEEDS CLARIFICATION: **Unified-`AGENTS.md` section vocabulary.** The design ratifies that one `AGENTS.md` carries both repo guidance and agent-instruction sections and that Ever Zero "routes the relevant sections to instruction assembly," but the design does not enumerate the recognized section headings. Proposed default: a small, case-insensitive family (`## Agent`, `## Instructions`, `## Identity`, `## Rules`, `## Duties`) — to be pinned in the contract; an `AGENTS.md` with none of these is treated entirely as repo guidance.]
- [NEEDS CLARIFICATION: **De-duplication granularity.** When a dedicated file (e.g. `RULES.md`) and a unified-`AGENTS.md` section both express the same constraint, the merge must present it once. Granularity (line-level vs normalized-text block-level) and the merge order are not pinned. Proposed: normalized-text, block-level, dedicated-file-first, logged.]
- [NEEDS CLARIFICATION: **Instruction-layer budget / truncation.** The design does not pin a budget for an over-large instruction layer (e.g. a `PROMPT.md` bigger than the prompt budget). Proposed: preserve rules/duties blocks first and emit a logged signal when trimming, never silently drop a hard rule.]
- [NEEDS CLARIFICATION: **Identity-section split inside `.ever/instructions.md`.** `.ever/instructions.md` today is a single free-form instructions fact. Whether to split a dedicated *identity* sub-section out of it (to mirror the `SOUL.md` alias) or treat the whole file as the identity/instructions block is not settled. Proposed: treat the whole file as the identity/instructions block by default, with an optional recognized identity sub-heading — preserving existing behavior (NFR-006).]
- [NEEDS CLARIFICATION: **`ever.yml` `layout:` keys for the instruction concept.** The `layout:` map lets a site point each concept at a folder/convention; the exact key names for the instruction concepts (e.g. `layout.identity`, `layout.rules`, `layout.instructions`) are owned by 035 but referenced here — final key names to be reconciled with the 035 contract.]
