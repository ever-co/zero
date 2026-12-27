# Feature Specification: CLI agent verbs (`export`, `skills`, `providers`, `new`)

**Feature Key**: `042-cli-agent-verbs` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Constitution**: Principle 8 (everything is a swappable plugin except the fixed substrate — the verbs surface the resolved providers/runtimes), Principle 12 (TypeScript first; one spec across languages; Ever Zero does not take on agent-orchestration scope it cannot ground — the verbs are thin author-facing affordances, not a new engine).

## Summary

Ever Zero already drives a deployment and a data repo through the **`0` CLI** — a broad verb surface for authoring, teaching, building, deploying, and inspecting an Ever Zero project. What is missing is a small set of **author-facing verbs for the agent surface** that the runtime/materialization/skills machinery already makes possible but that has no first-class command: a way to **export** (materialize) an agent for an external framework target, to **list and inspect skills** the project recognizes, to **list the resolved runtimes/providers** a deployment would use, and to **scaffold a blank skill** to start authoring one.

This feature specifies four additive verbs on the existing `0` command surface (`apps/cli`):

- **`0 export <target>`** — materialize/export the project's agent for a named external target (a framework artifact) **through the generation/materialization layer** (`MaterializationProviderRef`, feature 037), with honest reporting of which artifacts were produced, where, and whether each was deterministic, AI-generated, or copied verbatim. It is the author-facing front door to one already-specified pipeline; it owns no generation logic of its own.
- **`0 skills list`** and **`0 skills info <id>`** — enumerate the skills the project recognizes (across the resolved layout) and show one skill's metadata, sourced from the existing skills registry/catalog; read-only.
- **`0 providers list`** (alias **`0 adapters`**) — print the **resolved** providers/runtimes a deployment would use for each seam (the winner per `ProviderRef`, the active runtime), surfacing the capability the existing `0 check` already computes; read-only.
- **`0 new <skill>`** — scaffold a **blank** skill in the Agent-Skills `SKILL.md` format at the project's recognized skills location, so an author can start filling one in; it writes only a skill skeleton, never code.

The feature is **purely additive**: it adds verbs to the command surface and small read/scaffold operations behind them; it removes or changes no existing verb, and every verb is a thin affordance over a capability the framework already owns — the materialization pipeline (037), the skills registry/catalog (existing), the provider/runtime resolution the kernel performs at boot and `0 check` reports (existing/035), and the `SKILL.md` skill format (existing). No new server-side seam is introduced. The verbs MUST honor the OSS-only-defaults posture: the native, code-free path stays the default, and `0 export` only ever runs the already-opt-in materialization engine for a target the user explicitly names.

## User Scenarios & Testing

### Primary user story

As an author working an Ever Zero project from the command line, I want a handful of agent-surface verbs that match how I already think about my project — "**export** my agent for that other framework," "what **skills** do I have and what does this one do," "which **providers/runtimes** will actually run when I deploy," and "**scaffold** me a blank skill to start from" — so that I can discover, inspect, scaffold, and materialize the agent surface **without hand-running the underlying engine, hand-reading the registry, or guessing which plugin wins a seam**, and so that every one of these verbs reports **honestly** (the real resolved provider, the real produced artifacts, the real skill metadata) and never fabricates a result, runs anything un-gated, or writes code into my fact repo.

### Acceptance Scenarios

1. **Given** a project with a code-shaped guest/export target selectable in `ever.yml`, **When** `0 export <target>` is run for that named target, **Then** the verb invokes the **materialization layer** (`MaterializationProviderRef`, 037) for that target — it asks the target's own required-artifacts manifest what to produce, runs the existing six-step pipeline, and reports each produced artifact with its path and its generation strategy (`deterministic` / `ai` / `copy`) — and the verb itself contains **no** generation, templating, or AI logic (it is a front door to 037).

2. **Given** `0 export <target>` produces artifacts, **When** the run completes under the default policy, **Then** the artifacts are written to the **gitignored build cache** (the configurable `ever.output/`-class output dir), **not** into the `.ever/` fact tree, and the verb reports the build-cache location; passing the commit opt-in (mirroring `materialize.commit`) writes them as **clearly-marked generated artifacts** reviewable like a lockfile — never as the source of truth (Principle 1, Principle 10; 037 FR-017/FR-019).

3. **Given** any artifact the export produces, **When** the verb surfaces it, **Then** it is reported as **inert, `Untrusted` build output** that has passed (or failed) the eval-gate + policy gate of 037 — the verb never executes a produced artifact, never marks it trusted itself, and never presents a failing artifact as a success (Principle 5, Principle 6; 037 FR-004/FR-010).

4. **Given** `0 export <target>` is asked for a target that is **not recognized** (no registered materialization implementation / unknown name), **When** the verb resolves the target, **Then** it fails with a **clear, actionable, typed error** that names the requested target and lists (or points to) the targets that are available — it does **not** silently pick a different target, fabricate an artifact, or fall back to a commercial dependency (Principle 5; honest seams).

5. **Given** a project with skills recognized across its resolved layout, **When** `0 skills list` is run, **Then** it prints each recognized skill's id/name and a short description sourced from the existing skills registry/catalog, deduplicated across the recognized layout locations, and the command is **read-only** (it reads the registry; it writes nothing) (skills row; Principle 7 — one source).

6. **Given** a recognized skill id, **When** `0 skills info <id>` is run, **Then** it prints that skill's metadata (id/name/description and where it was resolved from) from the registry; for an **unknown** id it reports a typed not-found error and does **not** fabricate skill metadata (Principle 5).

7. **Given** a project (any layout), **When** `0 providers list` (or its alias `0 adapters`) is run, **Then** it prints, per seam, the **resolved winner** a deployment would use — the Git host, the agent/runtime, the render kit, the cache, the deploy target, the data source, and the active runtime — exactly as the kernel would resolve them at boot, surfacing the same resolution `0 check` already computes; it is **read-only** and resolves nothing differently from a real boot (Principle 8).

8. **Given** a seam whose provider is selected in `ever.yml` but whose **plugin is not installed/resolvable**, **When** `0 providers list` runs, **Then** that seam is reported **honestly** as selected-but-unresolved (named, with the actionable reason) rather than shown as resolved or silently omitted — the listing never invents a winner (Principle 5, Principle 9).

9. **Given** a project with a recognized skills location, **When** `0 new <skill>` is run, **Then** it scaffolds a **blank** skill in the **Agent-Skills `SKILL.md` format** at that location (a new `<skill>/SKILL.md` with the conventional frontmatter and empty body to fill in) and writes **only** that skill skeleton — no code, no tool implementation, nothing under a code path (Principle 1; skills row — `SKILL.md` is the identical format across recognized runtimes).

10. **Given** `0 new <skill>` targets a name that **already exists** as a skill, **When** the verb runs, **Then** it does **not** overwrite the existing skill — it reports a typed already-exists error (or requires an explicit overwrite affordance) so an author cannot clobber an authored skill by accident (Principle 10 — reversible/safe; additive).

11. **Given** the project is the default **native, code-free** project with **no** code-shaped guest selected, **When** `0 skills list`, `0 skills info`, `0 providers list`, and `0 new <skill>` are run, **Then** they all work without entering the materialization engine and without requiring any code in the repo (only `0 export <target>` ever reaches 037, and only for an explicitly named target) — the code-free default path is never disturbed (Principle 1; OSS-only defaults).

12. **Given** any of the four verbs is run, **When** it needs a credential (e.g. a target whose materialization references a secret by name), **Then** the credential is referenced **by name** and resolved through the existing secrets boundary — never read from `ever.yml`, never echoed, never inlined into a scaffolded skill or a reported artifact (Principle 9).

13. **Given** the agent-facing output mode (the bi-modal contract), **When** any of these verbs runs in a machine-readable mode, **Then** its result is available as structured output (the same facts a human sees, projected for an agent) so the verbs are usable by an agent driving the CLI, not only a human at a terminal (Principle 7).

14. **Given** the existing command surface, **When** the new verbs are registered, **Then** every pre-existing `0` verb (the teaching family, `dev`/`build`/`deploy`/`promote`/`rollback`, `check`/`plugins`/`add`/`agents`/`why`/`validate`, …) keeps its exact behavior and help text — the four verbs (and the `0 adapters` alias) are **added**, nothing is renamed or removed (additive).

### Edge Cases

- A target name is **valid for an export adapter but the project has no facts** from which to derive the target's required artifacts (e.g. a tool slot with no `tools/*.yaml` and nothing learned). The verb surfaces 037's outcome honestly (honest stub vs. hard error — owned by 037), never a fabricated artifact. [NEEDS CLARIFICATION: whether `0 export` exposes a `--dry-run`/plan-only mode that prints the target's required-artifacts manifest and the would-be strategy per artifact **without** generating, mirroring the way `0 build`/the materialization pipeline can be inspected.]
- `0 export <target>` is run where the **runtime's own validator toolchain** (037's L2 layer) is not installed on the host. The verb reflects 037's honest-seam behavior (fail-closed-and-report vs. typecheck-only-pending) rather than deciding it itself. [NEEDS CLARIFICATION: the exact surfaced status string/exit code for a partially-gated export when the L2 validator is unavailable — to align with 037's pinned behavior.]
- `0 skills list` finds the **same skill id under two recognized layout locations** (e.g. a `.ever/skills/` and a recognized root `skills/`). [NEEDS CLARIFICATION: precedence and how the listing shows a shadowed duplicate — report both with their source, or the winning one with a shadow note — consistent with the layout resolver's precedence (036) and logging.]
- `0 providers list` is run **before** any `ever.yml` exists (greenfield) — the layout/selection resolver yields all-defaults. [NEEDS CLARIFICATION: whether the listing prints the default winners (native runtime, OSS defaults) with a "default (no selection)" annotation, or reports that no project is configured yet.]
- `0 new <skill>` is given a name that is **not a valid skill id** (spaces, path separators, reserved characters). [NEEDS CLARIFICATION: the id validation/normalization rule for a scaffolded skill name and the error vs. auto-normalize behavior — to match the existing skill-id conventions.]
- `0 export <target>` is asked for **two targets at once** (or repeated). [NEEDS CLARIFICATION: whether the verb accepts multiple targets in one invocation (each materialized into its own per-target cache namespace, 037 §5.1.1) or one target per run.]
- The word "adapter" carries **two senses** that overlap: an author may run `0 adapters` expecting the **export-target sense** (a target `0 export` can materialize for), while `0 providers list` reports the **resolved-seam-winner sense** (which plugin wins each seam). [NEEDS CLARIFICATION: whether `0 adapters` is a strict alias of `0 providers list` (resolved seams) or also lists the available **export targets** (`0 export` can target), and how the help text disambiguates the two senses in generic terms without naming any external product.]

## Requirements

### Functional Requirements

- **FR-001**: The CLI MUST add a verb **`0 export <target>`** to the existing command surface that materializes/exports the project's agent for the **named external target** by invoking the **materialization layer** (`MaterializationProviderRef`, feature 037) for that target; the verb MUST NOT contain its own generation, templating, transpile, or AI logic — it is a thin front door to 037.

- **FR-002**: `0 export <target>` MUST drive 037's existing pipeline — resolve the target's **own** required-artifacts manifest, run the six-step pipeline, and report each produced artifact with its **path** and **generation strategy** (`deterministic` / `ai` / `copy`) — and MUST present each artifact as **inert `Untrusted` build output** that has cleared (or failed) 037's eval-gate + policy gate; it MUST never execute a produced artifact or mark it trusted itself (037 FR-002/FR-004/FR-010; Principle 6).

- **FR-003**: `0 export <target>` MUST honor 037's write policy: the **default** is the gitignored `ever.output/`-class build cache (never `.ever/`), and a commit opt-in (mirroring `materialize.commit`) writes a **clearly-marked generated artifact** reviewable like a lockfile, never the source of truth; the verb MUST report **where** artifacts were written (037 FR-017/FR-019; Principle 1, Principle 10).

- **FR-004**: `0 export <target>` MUST fail with a **clear, actionable, typed error** for an **unrecognized target** (no registered materialization implementation / unknown name) — naming the requested target and surfacing the available targets — and MUST NOT silently substitute a different target, fabricate an artifact, or fall back to any non-OSS default (Principle 5; honest seams; OSS-only defaults).

- **FR-005**: The CLI MUST add **`0 skills list`** that enumerates the skills the project recognizes **across its resolved layout**, printing each skill's id/name and short description from the **existing skills registry/catalog**, deduplicated across recognized locations; the command MUST be **read-only** (it writes nothing) (skills row; Principle 7).

- **FR-006**: The CLI MUST add **`0 skills info <id>`** that prints one recognized skill's metadata (id/name/description and the location it was resolved from) from the registry, and MUST report a typed **not-found** error for an unknown id rather than fabricating metadata (Principle 5).

- **FR-007**: The CLI MUST add **`0 providers list`** (with an alias **`0 adapters`**) that prints, per seam, the **resolved winner** a deployment would use (the Git host, the agent/runtime, the render kit, the cache, the deploy target, the data source, and the active runtime), surfacing the **same resolution** the kernel performs at boot and that `0 check` already computes; it MUST be **read-only** and resolve nothing differently from a real boot (Principle 8).

- **FR-008**: `0 providers list` MUST report a seam whose provider is **selected in `ever.yml` but whose plugin is not installed/resolvable** as **selected-but-unresolved** (named, with an actionable reason), rather than showing it resolved or silently omitting it; the listing MUST NOT invent a winner (Principle 5, Principle 9).

- **FR-009**: The CLI MUST add **`0 new <skill>`** that scaffolds a **blank** skill in the **Agent-Skills `SKILL.md` format** (a new `<skill>/SKILL.md` with the conventional frontmatter and an empty body) at the project's **recognized skills location**, and MUST write **only** that skill skeleton — no code, no tool implementation, nothing under a code path (Principle 1; skills row).

- **FR-010**: `0 new <skill>` MUST NOT overwrite an existing skill of the same name: it MUST report a typed **already-exists** error (or require an explicit overwrite affordance) so an authored skill cannot be clobbered by accident (Principle 10; additive).

- **FR-011**: All four verbs MUST be **additive** to the command surface — registered alongside the existing verbs with help text — and MUST NOT rename, remove, or change the behavior of any existing verb; the `0 adapters` alias MUST NOT collide with or shadow any existing verb (additive).

- **FR-012**: The verbs MUST resolve skills, providers/runtimes, and the export target's facts through the **existing** machinery — the skills registry/catalog, the kernel's provider/runtime resolution (and `0 check`'s computation), the layout resolver (`ProjectLayoutRef`, 036), and 037's pipeline — and MUST NOT introduce a second skills store, a second resolution path, or a parallel generation engine (Principle 7; additive — consume, never re-implement).

- **FR-013**: Any credential a verb needs (e.g. a target whose materialization references a secret) MUST be referenced **by name** and resolved through the existing secrets boundary; a raw secret value MUST NEVER be read from `ever.yml`, echoed in output, or inlined into a scaffolded skill or a reported artifact (Principle 9).

- **FR-014**: The native, code-free default path MUST be undisturbed: `0 skills list`, `0 skills info`, `0 providers list`/`0 adapters`, and `0 new <skill>` MUST work **without** entering the materialization engine and **without** requiring any code in the repo; **only** `0 export <target>` reaches 037, and **only** for an explicitly named target (Principle 1; OSS-only defaults).

- **FR-015**: Each verb MUST be usable by an **agent driving the CLI**, not only a human — its result MUST be available in a **machine-readable mode** that projects the same facts a human sees (the bi-modal contract), so the agent surface verbs are consumable as one source for both audiences (Principle 7).

- **FR-016**: Each verb MUST produce a **stable, machine-readable outcome** (a typed result and a meaningful exit status) — success vs. a typed failure kind (unrecognized-target, skill-not-found, skill-exists, provider-unresolved, gate-refused) — so the verbs are scriptable in CI and never conflate a failure with a success (Principle 5; Principle 12 — one typed spec).

### Non-Functional Requirements & Constraints

- **NFR-001 (Thin affordance, not a new engine — Principle 12)**: The verbs MUST stay **thin author-facing affordances** over capabilities the framework already owns; they MUST NOT take on agent-orchestration scope, MUST NOT re-implement the materialization pipeline, the skills registry, or provider resolution, and MUST NOT grow a planning/execution loop of their own — Ever Zero does not take on orchestration scope it cannot ground.

- **NFR-002 (Resolved-truth honesty — Principle 5)**: `0 providers list` MUST report the **actually-resolved** providers/runtimes (the real boot resolution), `0 skills *` MUST report the **actual** registry contents, and `0 export` MUST report the **actual** produced artifacts and gate verdicts — none of the verbs may fabricate a winner, a skill, an artifact, or a success, and a missing/unresolved item MUST be surfaced honestly.

- **NFR-003 (Inert, gated output — Principle 6)**: `0 export`'s produced artifacts MUST be treated as **inert `Untrusted` build output**; the verb MUST never execute them, never bypass or simulate 037's eval-gate/policy gate, and never present a failing artifact as cleared-to-run — clearing-to-run stays 037's job.

- **NFR-004 (Facts-never-code / code-never-required — Principle 1)**: `0 new` MUST write only a declarative `SKILL.md` skeleton (never code); `0 export`'s generated code MUST land in the gitignored build cache by default, never `.ever/`; and the verbs MUST never require the data repo to contain code — the code-free default is preserved.

- **NFR-005 (Least privilege; secrets by name — Principle 9)**: Each verb MUST operate under least privilege and reference any secret **by name** through the existing secrets boundary; no verb may embed a default third-party endpoint, read a raw secret from `ever.yml`, or serialize a resolved secret into output or a scaffolded file.

- **NFR-006 (One source, every audience — Principle 7)**: Every verb's human output and its machine-readable output MUST be projections of the **same** underlying facts (the resolved providers, the registry skills, the produced artifacts); the verbs MUST NOT maintain a separate machine representation that can drift from what a human sees.

- **NFR-007 (Native phrasing)**: All verb names, help text, output labels, and docs MUST describe these as **native Ever Zero capabilities in generic terms** — "external target," "export adapter," "runtime/provider," "skill" — and MUST NOT name any external framework/product in the core CLI surface or its docs (external framework names appear only inside the dedicated export-adapter plugin packages/docs, per the integration-plugin exception).

- **NFR-008 (OSS-only defaults — §9 constraints)**: The verbs MUST preserve OSS-only defaults: the native, code-free path is the default; `0 export` only runs the already-opt-in materialization engine for an explicitly named target; no verb makes a commercial target, gateway, or hosted backend a default or a hard dependency.

- **CON-001 (Packaging)**: The verbs ship **additively inside the existing `ever-zero-cli` app** (`apps/cli`): new entries in the command surface (`apps/cli/src/command-surface.ts`), new command modules under `apps/cli/src/commands/` (`export.ts`, `skills.ts`, `providers.ts`, `new.ts`), and the thin operations they call under `apps/cli/src/ops/` — reusing the kernel bridge, the skills registry/catalog, the layout resolver, the secrets provider, and the materialization driver. No new package is created; `ever-zero-cli` stays an app, not a plugin. The illustrative command-surface addition is sketched in `contracts/ops-verbs.ts`.

- **CON-002 (Relationship to existing features)**: This feature **consumes, never redefines**: the **materialization layer** (`MaterializationProviderRef`, 037) which `0 export` is a front door to; the **skills registry/catalog and the `SKILL.md` format** (existing `@ever-zero/core` agentic skills + `@ever-zero/catalog`) which `0 skills *`/`0 new` read and scaffold; the **provider/runtime resolution** the kernel performs and `0 check` reports (existing/035 `AgentRuntimeRef`); the **layout resolver** (`ProjectLayoutRef`, 036) that locates skills and recognizes the layout; the **policy gate + sandbox** (016) which `0 export` never bypasses; and the **secrets boundary** (Principle 9 machinery). It owns only the **four verbs, their parsing/help, their honest reporting, and the blank-skill scaffold**. The hosted-console equivalents of these verbs and any agent-driven invocation policy are **out of scope**.

### Key Entities

- **`0 export <target>`** — the author-facing verb that materializes the project's agent for a named external target via 037; owns argument parsing, the call into the materialization driver, and the honest artifact/strategy/location report. No generation logic of its own.
- **Export target** — the named external target an `0 export` materializes for (an export adapter / a code-shaped runtime); resolved against the registered materialization implementations; an unknown target is a typed error, never a silent substitution.
- **Produced-artifact report** — the verb's honest result for an export: per artifact, its `path`, its generation `strategy` (`deterministic`/`ai`/`copy`), its gate verdict, its `Untrusted`/`Trusted` status, and the write location (build cache vs. committed). A projection of 037's provenance, not a new record.
- **`0 skills list` / `0 skills info <id>`** — the read-only skills verbs; enumerate / detail the skills the project recognizes from the existing registry/catalog across the resolved layout. Write nothing.
- **Skill listing entry** — one recognized skill as the listing shows it: id/name, short description, and the resolved source location. Sourced from `SkillRef`/`SkillManifest`, deduplicated across recognized layout locations.
- **`0 providers list` (alias `0 adapters`)** — the read-only resolution verb; prints the resolved winner per seam + the active runtime, exactly as the kernel resolves at boot (the same computation `0 check` performs). Resolves nothing differently.
- **Resolved-seam entry** — one seam as the listing shows it: the seam (Git host / agent-runtime / render / cache / deploy / data source), its resolved winner, or a **selected-but-unresolved** honest status when the selected plugin is absent.
- **`0 new <skill>`** — the scaffold verb; writes a blank `<skill>/SKILL.md` (Agent-Skills format, conventional frontmatter, empty body) at the recognized skills location; never code; never overwrites an existing skill.
- **Blank skill skeleton** — the scaffolded `SKILL.md`: the conventional Agent-Skills frontmatter and an empty body for the author to fill in; a declarative fact file, not code.
- **Verb outcome / failure kind** — the typed result every verb returns: success or a typed failure (`unrecognized-target`, `skill-not-found`, `skill-exists`, `provider-unresolved`, `gate-refused`) with a meaningful exit status; the contract that makes the verbs scriptable and honest.

## Out of Scope

- **The materialization pipeline itself** — the seam, the required-artifacts manifest contract, the six-step lifecycle, the deterministic-vs-AI split, the eval-gate, the cache/commit/regenerate policy, and the provenance record. Owned by feature 037; `0 export` is only its author-facing front door and reports its outcome.
- **The skills registry/catalog and the `SKILL.md` format** — the `SkillRef`/`SkillManifest` model, the 3-level loader, the catalog resolution and `0 add` install path. Owned by the existing agentic-skills/catalog features; `0 skills *` reads them and `0 new` scaffolds into the recognized location; neither redefines the format.
- **Provider/runtime resolution and the runtime seam** — the kernel's boot-time resolution, the `AgentRuntimeRef`/`RuntimeProviderRef` seam (035), and what `0 check` computes. Owned elsewhere; `0 providers list` surfaces the resolved result, it does not re-implement resolution.
- **The layout resolver** — `ProjectLayoutRef` (036): the dual/multi-layout recognition, precedence, and logging. Owned by 036; the skills/scaffold verbs consume the resolved skills location.
- **The policy gate and the sandbox** (016) — `0 export` never bypasses, simulates, or re-implements them; it reflects their verdict.
- **The secrets/auth machinery** — the by-name resolution mechanism (Principle 9); the verbs only reference a credential by name and never read a raw secret from `ever.yml`.
- **The hosted console / agent-driven invocation** — the platform's equivalent of these verbs and any policy for an agent invoking them through the hosted surface. The bi-modal machine-readable mode of the verbs is in scope (FR-015); the hosted plumbing is not.
- **New export-adapter or runtime plugins** — which external targets exist and what each materializes are owned by the per-target plugin features (the `@ever-zero/export-*` packages, the `@ever-zero/plugin-runtime-*` packages). This feature adds only the verb that drives whatever targets are registered.
- **The HOW** — the exact CLI flag names and short forms, the precise human table/coloring, the machine-output format (e.g. the structured-output shape), the skill-id validation regex, and the help-text wording — deferred to the plan and pinned against the existing CLI conventions.

## Review & Acceptance Checklist

- [ ] Every requirement traces to the design or a named Constitution principle — no invented section numbers.
- [ ] The feature is **native-phrased throughout**: no external product or runtime names appear in the CLI surface, output, or docs; capabilities read as native Ever Zero verbs in generic terms.
- [ ] All four verbs (`0 export <target>`, `0 skills list`/`info`, `0 providers list` + `0 adapters` alias, `0 new <skill>`) are specified with Given/When/Then acceptance scenarios.
- [ ] `0 export` is a **thin front door to 037** — it owns no generation logic, reports artifacts/strategy/location honestly, treats output as inert `Untrusted`, and never bypasses the gates (037 consumed; Principle 6).
- [ ] `0 export` honors 037's write policy (gitignored build cache default, marked-commit opt-in, never the source of truth) and fails honestly on an unrecognized target (Principles 1/5/10).
- [ ] `0 skills list`/`info` and `0 providers list` are **read-only** and report the **actual** registry / **actually-resolved** providers — never fabricated, missing items surfaced honestly (Principles 5/7/8).
- [ ] `0 new` writes only a blank Agent-Skills `SKILL.md` (no code), never overwrites an existing skill (Principles 1/10).
- [ ] The verbs are **additive**: every existing verb is unchanged; the `0 adapters` alias shadows nothing (additive).
- [ ] The verbs **consume, never re-implement**: 037, the skills registry/catalog, provider/runtime resolution + `0 check`, `ProjectLayoutRef` (036), the gate (016), the secrets boundary (CON-002).
- [ ] Native code-free default preserved: only `0 export` reaches 037 and only for a named target; the other three never enter the engine or require code (Principle 1; OSS-only defaults).
- [ ] Secrets by name; bi-modal machine-readable mode; stable typed outcomes/exit statuses (Principles 9/7/12).
- [ ] Constitution Principles 1, 5, 6, 7, 8, 9, 10, 12 are explicitly honored.
- [ ] All genuine gaps are marked `[NEEDS CLARIFICATION]` rather than guessed.

## Clarifications

- [NEEDS CLARIFICATION: Whether `0 export <target>` exposes a **`--dry-run`/plan-only** mode that prints the target's required-artifacts manifest and the would-be strategy per artifact **without** generating, and whether it accepts **multiple targets** in one invocation (each materialized into its own per-target cache namespace, 037 §5.1.1) or strictly one target per run.]
- [NEEDS CLARIFICATION: The exact surfaced **status/exit code** for a partially-gated export when 037's L2 validator toolchain is unavailable on the host (fail-closed-and-report vs. typecheck-only-pending) — to align with 037's pinned honest-seam behavior.]
- [NEEDS CLARIFICATION: For `0 skills list`, the **precedence and shadowed-duplicate display** when the same skill id is recognized under two layout locations (report both with source, or the winning one with a shadow note) — consistent with `ProjectLayoutRef` (036) precedence + logging.]
- [NEEDS CLARIFICATION: For `0 providers list` run **before any `ever.yml` exists** (greenfield), whether to print the default winners with a "default (no selection)" annotation or report "no project configured yet."]
- [NEEDS CLARIFICATION: The **skill-id validation/normalization** rule for `0 new <skill>` (spaces / path separators / reserved chars → error vs. auto-normalize) and the conventional `SKILL.md` frontmatter the scaffold writes — to match the existing skill-id conventions.]
- [NEEDS CLARIFICATION: Whether **`0 adapters`** is a strict alias of `0 providers list` (resolved seam winners only) or **also** lists the available **export targets** `0 export` can target, and how the help text disambiguates the two senses of "adapter" without naming any external product.]
- [NEEDS CLARIFICATION: The exact **machine-readable output** contract for all four verbs (the structured-output shape / flag) that satisfies the bi-modal mode (FR-015) — to be pinned against the existing CLI's projection/output conventions in research.md.]
