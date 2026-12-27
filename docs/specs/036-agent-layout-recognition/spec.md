# Feature Specification: Agent layout & convention recognition (dual/multi)

**Feature Key**: `036-agent-layout-recognition` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Constitution**: Principle 1 (data repo is facts, never code), Principle 8 (everything swappable except the fixed substrate). Also touches Principle 5 (no instructions executed through data), Principle 9 (config-by-token, secrets by name), Principle 12 (one spec across languages).

## Summary

Ever Zero recognizes **multiple agent layouts and folder conventions at once, exactly as they sit on disk, and never moves or rewrites a single file**. Three families of convention are recognized natively and simultaneously: (1) the **`.ever/` tree** (`.ever/{instructions.md, memory/, skills/, agents/, workflows/, state.json, journal/, evals/, kit/, traffic/}` + root `ever.yml`); (2) a **generic filesystem agent layout** (an agent authored as a directory of files — identity, instructions, tools, skills, channels, hooks, sandbox, schedules, sub-agents — under a configurable agent root); and (3) **repo-root instruction / skill / memory / knowledge / sub-agent / hook / workflow conventions** (root-level instruction files such as `SOUL.md` / `RULES.md` / `DUTIES.md` / `PROMPT.md` / a sectioned `AGENTS.md`, plus root `skills/`, `memory/`, `knowledge/`, `agents/`, `hooks/`, `workflows/`). This recognition rides a **new always-on native seam, `ProjectLayoutRef`**, that resolves *per concept* — "where does this repo keep instructions / memory / skills / tools / sub-agents / hooks / workflows?" — and returns a normalized `ResolvedLayout` the rest of the runtime consults instead of hard-coding `.ever/` paths.

When no other convention is present (greenfield), **`.ever/` is the default**, so a fresh repo needs no `ever.yml` to be recognized. When more than one convention is present, precedence is fixed and **logged**: an explicit `ever.yml` `layout:` map wins, else `.ever/` wins, else the single present convention is used. Recognition is **dual/multi** by design — for example the Agent's durable recall is read from `.ever/memory/` *and* a root `memory/` (the memory tool already strips a leading `memory/` prefix, so this is nearly free), and the same dual reading applies to skills, instructions, tools, sub-agents, hooks, and workflows. The active layout is **configurable** through a proposed `ever.yml` `layout:` map whose keys are concepts and whose values are folders/conventions; **every key is optional with a sane default**, so the map is purely additive. This feature owns the `ProjectLayoutRef` seam, the `ResolvedLayout` shape, the per-concept lookup + dual/multi merge rules, the precedence + logging rule, and the `ever.yml` `layout:` schema; it deliberately does **not** name, run, or materialize any specific external runtime (that is the integration-plugin specs and the materialization spec), and it never converts a repo by moving files.

## User Scenarios & Testing

### Primary user story

As an Ever Zero site/agent owner who already has a repository — possibly authored to a different filesystem agent convention, possibly with root-level `SOUL.md` / `RULES.md` / `skills/` / `memory/`, possibly a pristine `.ever/` repo, possibly a mix — I want Ever Zero to **recognize what is already there as-is**, with no migration step and no files moved, so that the render/agent runtime finds my instructions, memory, skills, tools, sub-agents, hooks, and workflows wherever I keep them. When I add nothing, I want `.ever/` to be assumed so a brand-new repo "just works". When I keep two conventions side by side, I want a predictable, logged precedence rather than silent guessing. And when I want to point a concept at a non-standard folder, I want to declare that in `ever.yml` under a `layout:` map of optional keys — never by reorganizing my repo to match Ever Zero.

### Acceptance Scenarios

1. **Given** a greenfield repo with neither an `ever.yml` `layout:` map nor any recognized non-`.ever/` convention, **When** the runtime resolves the project layout, **Then** the **`.ever/` tree is assumed by default** (`.ever/instructions.md`, `.ever/memory/`, `.ever/skills/`, `.ever/agents/`, `.ever/workflows/`, …) and the repo is recognized with no `ever.yml` required. ("`.ever/` is the DEFAULT".)

2. **Given** a repo authored as a generic filesystem agent layout (an agent directory of files: instructions, tools, skills, channels, hooks, sandbox, schedules, sub-agents) and **no** `.ever/` tree, **When** the layout is resolved, **Then** each concept is located at its convention within that agent root **without any file being moved or rewritten**, and `ResolvedLayout` records the agent-layout source for each concept. (Principle 1.)

3. **Given** a repo with **root-level** instruction/skill/memory/knowledge/sub-agent/hook/workflow conventions (e.g. `SOUL.md`, `RULES.md`, a sectioned `AGENTS.md`, `skills/`, `memory/`, `knowledge/`, `agents/`, `hooks/`, `workflows/`), **When** the layout is resolved, **Then** those root locations are recognized natively as the per-concept sources and assembled for instruction/grounding without relocating them. (sectioned `AGENTS.md`.)

4. **Given** a repo that has **both** a `.ever/memory/` and a root `memory/`, **When** memory is read, **Then** recall is read from **both** locations (dual recognition; the memory tool already normalizes a leading `memory/` prefix) and the merge is deterministic and order-defined — no file is moved to "merge" them. ("Recognition is dual/multi"; the `normalizeMemoryPath` fact.)

5. **Given** a repo where **both** `.ever/` and another recognized convention are present **and** `ever.yml` carries a `layout:` map for a concept, **When** the layout is resolved, **Then** the explicit `ever.yml` `layout:` entry **wins** for that concept, and the resolver **logs** that it chose the `ever.yml` source over the others. (precedence)

6. **Given** the same dual-present repo but **no** `ever.yml` `layout:` entry for a concept, **When** the layout is resolved, **Then** **`.ever/` wins** for that concept and the resolver **logs** the `.ever/`-over-other choice. (precedence)

7. **Given** a repo with exactly **one** recognized convention present and no `ever.yml` `layout:` map, **When** the layout is resolved, **Then** that **single present convention** is used for every concept and the resolver **logs** which convention it detected. (precedence "single present (logged)".)

8. **Given** an `ever.yml` `layout:` map that sets only some concept keys (e.g. only `skills:` and `memory:`), **When** the layout is resolved, **Then** the set keys override those concepts and **every unset key falls back to the default precedence** (`.ever/` → single present), proving each key is optional and the map is additive. ("all keys optional, sane defaults")

9. **Given** a repo whose root `AGENTS.md` carries **both** general repo-tooling guidance and served-agent instruction sections, **When** instructions are assembled, **Then** the relevant agent-instruction sections of that **one** `AGENTS.md` are routed into instruction assembly **without duplicating it into a second file** (one sectioned `AGENTS.md` serves both roles).

10. **Given** any recognized layout, **When** the layout is resolved, **Then** **no file is ever moved, renamed, deleted, or rewritten** to "convert" the repo — resolution is read-only over the filesystem and produces only an in-memory `ResolvedLayout`. ("No files are ever moved or rewritten"; Principle 1.)

11. **Given** a resolved layout that locates instruction/skill/knowledge files, **When** those files are read and assembled, **Then** their content is treated as **data** (facts/instructions to assemble), and instructions discovered through layout files are **never executed as commands by the act of recognition** — recognition reads, it does not run. (Principle 5.)

12. **Given** the `ProjectLayoutRef` seam, **When** the kernel boots, **Then** layout resolution is **always on** (not a selectable plugin) and resolved **once at boot** into `ResolvedLayout`, which downstream consumers read instead of hard-coding `.ever/` paths; the resolution itself adds no vendor dependency and no model call. (no plugin"; Principle 8.)

13. **Given** an `ever.yml` `layout:` map, **When** the host parses `ever.yml`, **Then** the `layout:` block is read as part of the declarative selection the host passes to the kernel (the kernel does not open `ever.yml` itself), keeping config declarative and the seam token-driven. (the `DeclarativeSelection` fact; Principle 9.)

### Edge Cases

- **A concept resolves to two locations that disagree (e.g. a `SKILL.md` of the same name under both `.ever/skills/` and root `skills/`).** Dual recognition must define a deterministic merge/precedence per concept (union vs first-wins) so the same repo always resolves identically; the result is logged. [NEEDS CLARIFICATION: whether same-named entries under two recognized roots union (both visible) or the higher-precedence root shadows the lower, per concept — the design states dual recognition and the precedence order but does not pin the same-name collision rule for every concept.]
- **An `ever.yml` `layout:` entry points at a folder that does not exist.** The resolver must report the missing target honestly (a typed warning) rather than silently falling back as if unset, so a typo is visible. [NEEDS CLARIFICATION: whether an explicit-but-absent `layout:` target is an error that blocks boot or a logged warning that falls through to the next precedence tier — not pinned in the decisions.]
- **No recognized convention at all (no `.ever/`, no agent layout, no root conventions) and no `ever.yml`.** The greenfield default is `.ever/`; the resolver should report that it assumed the `.ever/` default over an empty repo rather than failing. (AS-1.)
- **Three or more conventions present simultaneously** (`.ever/` + an agent layout + root conventions). Precedence (`ever.yml` `layout:` → `.ever/` → single present) is defined for one-or-two; the resolver must still produce a deterministic, logged choice when three are present (the "single present" tier is only reached when exactly one exists; with several, `.ever/` wins absent a `layout:` entry).
- **A recognized convention uses a different on-disk spelling/casing for an instruction file** (e.g. uppercase instruction filenames on a case-sensitive vs case-insensitive filesystem). Recognition must be filesystem-portable (Windows is a first-class dev OS) and not depend on case-folding behavior differing across platforms. [NEEDS CLARIFICATION: the exact set of recognized root instruction filenames and their case-sensitivity policy — the families are named generically but the canonical filename list per concept is to be pinned in `research.md`.]
- **The same physical folder is referenced by two concept keys** in `ever.yml` `layout:` (e.g. `skills:` and `tools:` both point at one dir). The resolver must not double-claim or infinite-loop; each concept resolves independently. (additive map; AS-8.)
- **A layout file is itself a symlink or sits outside the repo root.** Resolution is read-only but must not follow a link out of the repo in a way that reads untrusted external content as instructions. (Principle 5; least-privilege.)

## Requirements

### Functional Requirements

- **FR-001**: Ever Zero MUST recognize **multiple agent layouts/conventions simultaneously and as-is**, covering at least three families: the `.ever/` tree; a generic filesystem agent layout (an agent authored as a directory of files); and repo-root instruction/skill/memory/knowledge/sub-agent/hook/workflow conventions. Recognition MUST NOT require the repo to adopt a single canonical layout. (Principle 1.)

- **FR-002**: Recognition MUST be **non-destructive**: resolving the layout MUST NOT move, rename, delete, or rewrite any file to "convert" the repo. The output MUST be an in-memory `ResolvedLayout` only; the on-disk repo is untouched. ("No files are ever moved or rewritten"; Principle 1.)

- **FR-003**: When no `ever.yml` `layout:` map and no non-`.ever/` convention are present (greenfield), the layout MUST default to the **`.ever/` tree** (`.ever/instructions.md`, `.ever/memory/`, `.ever/skills/`, `.ever/agents/`, `.ever/workflows/`, `.ever/state.json`, `.ever/journal/`, `.ever/evals/`, `.ever/kit/`, `.ever/traffic/`), so a fresh repo is recognized without an `ever.yml`. ("`.ever/` is the DEFAULT".)

- **FR-004**: Recognition MUST resolve **per concept** — instructions, memory, skills, knowledge, tools, sub-agents, hooks, workflows (and the agent identity/instruction set) are each located independently — so a repo may keep different concepts under different conventions and each is found at its own location. (per-primitive model.)

- **FR-005**: Recognition MUST be **dual/multi** per concept: where the same concept exists under more than one recognized root (e.g. `.ever/memory/` AND root `memory/`; `.ever/skills/` AND root `skills/`), both MUST be recognized and combined deterministically, with no file moved to merge them. ("Recognition is dual/multi"; the memory-prefix normalization fact.)

- **FR-006**: The active layout MUST be **configurable** via a root `ever.yml` **`layout:` map** whose keys are concepts (e.g. `instructions`, `memory`, `skills`, `knowledge`, `tools`, `agents`, `hooks`, `workflows`, `agentRoot`) and whose values select a folder/convention. **Every key MUST be optional with a sane default**, so the `layout:` map is purely additive and absent keys fall back to the default precedence. ("Configurable in root `ever.yml`")

- **FR-007**: Precedence MUST be fixed and **logged**: for each concept, an explicit `ever.yml` `layout:` entry **wins**; else the **`.ever/`** location wins; else the **single present** convention is used. The resolver MUST log which source it chose for each concept (and which it shadowed).

- **FR-008**: When exactly **one** recognized convention is present (and no `ever.yml` `layout:` map), that single convention MUST be used for all concepts, and the resolver MUST log which convention it detected. ("single present (logged)".)

- **FR-009**: Recognition MUST treat a **single sectioned `AGENTS.md`** as serving both repo-tooling guidance and served-agent instruction sections; the relevant agent-instruction sections MUST be routed into instruction assembly without requiring a second, duplicate instruction file.

- **FR-010**: The recognized root instruction/identity/rules conventions (a soul/identity file, a rules file, a duties file, a prompt-assembly file, and the sectioned `AGENTS.md`) MUST be assembled into the instruction set in a **deterministic, documented order** so the same repo yields the same assembled instructions across runs. (Principle 3 spirit — deterministic resolution.)

- **FR-011**: Layout resolution MUST be exposed as a **new always-on native seam `ProjectLayoutRef`** (not a selectable provider plugin), resolved **once at boot** into a `ResolvedLayout` value that downstream runtime consumers read **instead of hard-coding `.ever/` paths**. (no plugin"; Principle 8.)

- **FR-012**: The `ever.yml` `layout:` block MUST be consumed as part of the **declarative selection the host passes to the kernel** (the kernel does not open `ever.yml` itself); the seam reads the parsed selection, keeping configuration declarative and token-driven. (the `DeclarativeSelection` / `ROOT_CONFIG_NAME` facts; Principle 9.)

- **FR-013**: Resolution MUST be **read-only and side-effect-free over the filesystem** at recognition time: it discovers and normalizes paths, and assembles file *content as data*; it MUST NOT execute any instruction, script, or hook discovered through a layout file purely by recognizing it. (Principle 5)

- **FR-014**: `ResolvedLayout` MUST be **runtime-agnostic and additive**: it describes *where each concept lives* in generic terms (folder/file roles), without naming or assuming any specific external framework, and without changing existing `.ever/` behavior for repos that already use it. (Principle 8; "additive, never remove".)

- **FR-015**: The resolver MUST make `ever.yml` **optional when a layout is detected** — a repo with a recognizable convention (including the greenfield `.ever/` default) MUST resolve without an `ever.yml`, while an `ever.yml` `layout:` map, when present, refines the result. ("makes `ever.yml` optional when a layout is detected".)

- **FR-016**: The set of recognized concepts MUST align with Ever Zero's existing primitive model (instructions, memory, skills, tools, sub-agents, hooks, workflows, knowledge/grounding folders) so a recognized layout feeds the **same** downstream consumers (instruction assembly, the skills loader, the memory store, the sub-agent registry, the workflow/hook surfaces) — recognition supplies *locations*, the consumers are unchanged. (CON-002.)

### Non-Functional Requirements & Constraints

- **NFR-001 (facts, never code — Principle 1):** Everything `ProjectLayoutRef` recognizes is **declarative facts/instructions on disk** (YAML/Markdown/skill files). Recognition MUST NOT require code in the data repo and MUST NOT treat any recognized location as a place that *must* contain code; locating an optional code/tool file is not the same as requiring it. (Principle 1; the HARD RULE "code never required".)

- **NFR-002 (everything swappable except the substrate — Principle 8):** `ProjectLayoutRef` is a new native seam minted additively on the kernel; it is **always on** (the one layout resolver, not a swap-one-of-many provider), and it MUST NOT bake in any vendor or external-framework assumption. Downstream consumers depend on the `ResolvedLayout` shape, not on `.ever/` string paths. (Principle 8.)

- **NFR-003 (deterministic resolution):** Given the same on-disk repo and the same `ever.yml`, resolution MUST be deterministic: the same per-concept sources, the same dual/multi merge order, and the same logged precedence decisions every time. (Principle 3 spirit)

- **NFR-004 (no instructions executed through data — Principle 5):** Recognition MUST read files as data only; an instruction/hook/skill body discovered through layout recognition MUST NOT be executed by the act of recognizing it, and a link/symlink MUST NOT cause untrusted external content to be read as instructions. Execution remains gated elsewhere (the policy gate). (Principle 5.)

- **NFR-005 (declarative, secrets by name — Principle 9):** The `layout:` configuration MUST be declarative YAML in `ever.yml`; it MUST NOT carry secrets, and it is consumed via the declarative selection the host passes to the kernel. (Principle 9; the `DeclarativeSelection` fact.)

- **NFR-006 (filesystem portability):** Recognition MUST be cross-platform (Windows is a first-class dev OS): no hardcoded `/` separators in path logic, no dependence on case-folding differences between filesystems for the canonical recognized filenames. (repo gotcha "Windows is the primary dev environment".)

- **NFR-007 (observability of the choice):** The precedence decision and the dual/multi merge MUST be **observable** — the resolver emits a structured record of what it detected, what it chose per concept, and what it shadowed — so an operator can answer "why did Ever Zero read instructions from here?" without guessing. ("the resolver LOGS its choice".)

- **NFR-008 (TypeScript-first, one spec — Principle 12):** The `ProjectLayoutRef` contract and `ResolvedLayout` shape ship in the single TypeScript runtime; any later language runtime MUST follow the same contract and MUST NOT fork it. (Principle 12.)

- **CON-001 (packaging):** `ProjectLayoutRef`, `ResolvedLayout`, and the per-concept lookup/merge rules are **native to the core/kernel substrate** (always-on, no plugin); the `ever.yml` `layout:` schema lives with this feature's contracts. There is **no new plugin package** — this is an additive core seam, not an opt-in integration.

- **CON-002 (relationship to existing features):** This feature owns *layout recognition* only. It supplies **locations** (`ResolvedLayout`) to existing consumers and does not re-implement them: the skills loader, the memory store/tool, the sub-agent registry, instruction assembly, and the workflow/hook surfaces are owned by their respective features and are *fed* by this seam. It does **not** run or materialize any agent on any runtime (the runtime seam and the opt-in guest-runtime integration plugins are their own specs), and it does **not** generate code (the materialization/generation layer is a separate spec). It is additive to the kernel's existing `root`/config handling and changes no existing `.ever/` behavior. ("improve additively, never remove".)

### Key Entities

- **ProjectLayoutRef** — the new always-on native seam (a token + resolver) that, at boot, inspects the repo and the parsed `ever.yml` selection and produces a `ResolvedLayout`. Not a swappable one-of-many provider; the single layout resolver.

- **ResolvedLayout** — the normalized, in-memory result of recognition: for each concept (instructions, memory, skills, knowledge, tools, sub-agents, hooks, workflows, agent root/identity), the resolved location(s), the convention each came from, the precedence decision, and the dual/multi merge order. The value downstream consumers read instead of hard-coding `.ever/` paths.

- **LayoutConcept** — one recognizable concept (e.g. `instructions`, `memory`, `skills`, `knowledge`, `tools`, `agents`, `hooks`, `workflows`, `agentRoot`). Each resolves independently.

- **LayoutConvention** — one recognized family of conventions: the `.ever/` tree, the generic filesystem agent layout, and the repo-root conventions. A concept may be present under more than one convention (dual/multi).

- **Layout map (`ever.yml` `layout:`)** — the optional declarative map of `LayoutConcept → folder/convention`; every key optional, sane defaults, additive. The explicit-override tier of precedence.

- **Precedence decision** — the per-concept choice `ever.yml layout: → .ever/ → single present`, recorded and logged (chosen source + shadowed sources). (NFR-007.)

- **Sectioned `AGENTS.md`** — a single root `AGENTS.md` carrying both repo-tooling guidance and served-agent instruction sections; recognition routes the agent-instruction sections into instruction assembly without a duplicate file.

- **Recognized root instruction conventions** — the generic root-level identity/rules/duties/prompt instruction files (a soul/identity file, a rules file, a duties file, a prompt-assembly file) plus the sectioned `AGENTS.md`, assembled in a deterministic order.

## Out of Scope

- **Running or materializing any agent on any runtime.** Recognizing a layout is not running it; the native runtime, and the opt-in guest-runtime integration plugins that *run* a recognized agent behind the runtime seam, are their own specs, and the **generation/materialization layer** that compiles facts into a runtime's required artifacts (including code) is a separate spec. This feature stops at producing `ResolvedLayout`.
- **The runtime seam `AgentRuntimeRef` / `RuntimeProviderRef`** (lifecycle: boot/attach/run, sessions, channels, schedules) — its own spec. This feature only resolves *where the facts live*, not *which runtime runs them*.
- **The concrete consumers fed by the layout** — the skills loader and skills catalog, the memory store/tool, the sub-agent registry, instruction assembly, and the workflow/hook execution surfaces — are owned by their existing features (the agentic-primitives and console/CLI features); this feature supplies their *locations* only.
- **The policy-before-execution gate.** Recognition reads files as data; *executing* a recognized hook/skill/tool is gated by the policy gate (its own feature). This feature never executes a recognized artifact.
- **Migration / import that rewrites a repo into the `.ever/` layout.** This feature explicitly does the opposite — it recognizes layouts as-is without moving files. Source-based migration is a separate feature.
- **The `0` CLI verbs surface** (e.g. a verb that prints the resolved layout) — owned by the CLI features; this feature only guarantees `ResolvedLayout` is available and observable.
- **The HOW** — the exact filesystem-walk mechanics, the canonical recognized-filename list per concept, the same-name collision merge rule, and the structured-log/event format — deferred to `plan.md` / `research.md` and the contracts.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to the design, or a Constitution principle — no invented behavior, no invented section numbers.
- [ ] All three convention families are specified: the `.ever/` tree, a generic filesystem agent layout, and repo-root instruction/skill/memory/knowledge/sub-agent/hook/workflow conventions.
- [ ] `.ever/` is stated as the **default** when nothing else is present (greenfield), and `ever.yml` is optional when a layout is detected.
- [ ] Recognition is **dual/multi** and **non-destructive** — multiple roots per concept are combined, and **no file is ever moved or rewritten** (Principle 1).
- [ ] Precedence is exactly `ever.yml layout: → .ever/ → single present`, and the choice is **logged/observable** (NFR-007).
- [ ] The `ever.yml` `layout:` map is required, with **every key optional** and sane defaults (additive).
- [ ] A single **sectioned `AGENTS.md`** serves both repo-tooling and served-agent instruction roles.
- [ ] `ProjectLayoutRef` is an **always-on native seam** (not a selectable plugin), resolved once at boot into `ResolvedLayout`; downstream consumers read the shape, not `.ever/` strings (Principle 8).
- [ ] Recognition reads files **as data**; nothing is executed by the act of recognizing it (Principle 5).
- [ ] Scope is held to recognition: no runtime is named/run/materialized, no code is generated, and consumers are *fed*, not re-implemented (CON-002).
- [ ] Phrasing is generic and native throughout — no external product/framework is named (that belongs to the integration-plugin specs).
- [ ] Constitution Principles 1 and 8 are explicitly honored (plus 3-spirit/5/9/12); no vendor or external-framework assumption is baked into the seam.
- [ ] All `[NEEDS CLARIFICATION]` items are genuine gaps in the design and are listed below.

## Clarifications

- [NEEDS CLARIFICATION: **Same-name collision rule under dual/multi.** When the same-named entry exists under two recognized roots for one concept (e.g. a `SKILL.md` of the same name in `.ever/skills/` and root `skills/`), do they **union** (both visible) or does the higher-precedence root **shadow** the lower? The design states dual recognition and the precedence order but does not pin the per-concept collision rule. Proposed default: higher-precedence root shadows same-name entries; distinct names union — to be confirmed per concept in `research.md`.]
- [NEEDS CLARIFICATION: **Explicit-but-absent `layout:` target.** If an `ever.yml` `layout:` entry names a folder that does not exist, is that a boot-blocking error or a logged warning that falls through to the next precedence tier? Not pinned. Proposed default: a typed warning that does NOT silently behave as if unset (so a typo is visible), falling through only if configured to.]
- [NEEDS CLARIFICATION: **Canonical recognized-filename list per concept.** The root instruction/identity/rules/duties/prompt families and the `AGENTS.md` section names are described generically; the exact canonical filenames recognized for each concept (and their case-sensitivity policy across Windows/Linux) must be enumerated. To be pinned in `research.md` / the contracts.]
- [NEEDS CLARIFICATION: **Assembly order across conventions.** When instruction sources come from multiple conventions at once (e.g. root identity/rules files AND a sectioned `AGENTS.md` AND `.ever/instructions.md`), the deterministic assembly order (FR-010) across *different* conventions — not just within one — must be fixed. Proposed: precedence-source order, then a documented within-source order; to be confirmed.]
- [NEEDS CLARIFICATION: **Structured-log vs event surface for the precedence decision.** NFR-007 requires the choice be observable; whether this is a log line, a structured observability event, or both (and whether it is queryable by a future `0` verb) is a surface decision routed to the observability/CLI features.]
