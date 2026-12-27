# Tasks: OpenGap standard recognition (`@ever-zero/plugin-opengap`)

**Plan**: ./plan.md · **Spec**: ./spec.md · **Contracts**: ./contracts/

> Scope: a **single opt-in compatibility plugin**, `@ever-zero/plugin-opengap`, that teaches Ever Zero to
> **recognize and run agents authored to the external OpenGap open standard, as-is, with no file
> moved and no code required** — by contributing an OpenGap `LayoutConvention` to `ProjectLayoutRef`
> (feature 036), a **deterministic materialization target** to `MaterializationProviderRef` (feature
> 037), and a `compliance/`-tier mapping to the native risk-tier engine (feature 039), all behind
> the runtime seam `AgentRuntimeRef` (feature 035). It maps every OpenGap concept (`agent.yaml`/
> `SOUL.md`/`RULES.md`/`DUTIES.md`/`PROMPT.md`/sectioned `AGENTS.md`, `skills/`, `knowledge/`,
> `memory/`, `tools/`, `agents/`, `hooks/`, `workflows/`, `compliance/`) onto Ever Zero's existing
> consumers; passes `SKILL.md` **verbatim**; recognizes `memory/` with no schema change; reads
> hooks/workflows **as data** (never executing them by recognizing them); and generates code **only**
> for an opted-in code-shaped guest (never on the native path), born `Untrusted`, eval-gated +
> policy-gated. It lives in `packages/plugins/plugin-opengap/` and **consumes, never re-implements**
> the seams, the policy gate, the risk-tier engine, and the recognized-location consumers.
> **Out of scope** (their own features): the seams themselves (035/036/037), the consumers
> (041 + skills loader/memory store/sub-agent registry/hook+workflow surfaces), the policy
> gate/sandbox, the risk-tier engine + any regulator framework (039 + `@ever-zero/compliance-sec`), the
> Eve/Flue runtime plugins, the other `@ever-zero/export-*` packages, and `agent.yaml`
> `extends`/`dependencies` cross-repo composition (`[NEEDS CLARIFICATION]`).
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in
> parallel with its siblings (different files, no shared state); every task names the concrete file
> path it touches. Order is dependency-aware: Setup → Tests-first (TDD, written to FAIL) → Core →
> Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing /
> not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them
> green.
>
> **Integration-naming rule (binding):** the OpenGap **standard** is named **only** in this package
> (`packages/plugins/plugin-opengap/**`), this spec (`docs/specs/045-opengap-recognition/**`), and
> the README — framed exactly like the `@ever-zero/deploy-vercel` precedent (an external OSS project Ever Zero
> **integrates via its public file conventions**, under its license; **opt-in**; never
> vendored/forked/copied/derived). No task may name the standard in `@ever-zero/core`/`@ever-zero/kernel`/
> `@ever-zero/runtime`/`apps/cli`/any other plugin, and **no task may import the standard's reference
> runtime/CLI source** (FR-016, FR-018).
>
> **Read-only / code-never-required rule:** no task may write, move, rename, or delete a repo file at
> recognition time (Principle 1; FR-002, FR-011); the native runtime MUST run from facts with **zero
> generated code** — code is materialized only for an opted-in code-shaped guest, born `Untrusted`,
> eval+policy gated (FR-009, FR-010, FR-014).

---

## Phase A — Setup (package scaffolding, vendored contracts, fixtures)

- **T001** Scaffold the opt-in plugin package `packages/plugins/plugin-opengap/package.json` — `name "@ever-zero/plugin-opengap"`, `"private": true`, `publishConfig.access "restricted"`, Apache-2.0, ESM (`"type": "module"`), uniform scripts (`build`/`typecheck`/`test`), deps `@ever-zero/core` + `@ever-zero/plugin` (+ `@ever-zero/runtime` for the materialization target) and the in-stack YAML parser — mirroring the `@ever-zero/deploy-vercel` integration-plugin packaging (FR-001, FR-016, CON-001).

- **T002** [P] Add `packages/plugins/plugin-opengap/tsconfig.json` extending `../../../tsconfig.base.json` (ES2023 / NodeNext / strict ESM), and an empty `src/index.ts` exporting a placeholder `definePlugin({ name: '@ever-zero/plugin-opengap' })` so imports resolve while tests are written red (plan "Project Structure").

- **T003** [P] Add the source-tree scaffolding — stub files exporting `{}` / `throw new Error('not implemented')` at `packages/plugins/plugin-opengap/src/{plugin.ts,detect.ts,convention.ts,agent-yaml.ts,compliance.ts,materialize-target.ts,support.ts,needs.ts}` and `src/concepts/{instructions,skills,memory,knowledge,tools,agents,hooks,workflows}.ts`, so imports resolve while tests fail (plan "Project Structure").

- **T004** [P] Vendor the contracts into the spec dir — create `docs/specs/045-opengap-recognition/contracts/opengap-recognition.ts` (illustrative: the OpenGap `LayoutConvention`, the `DetectionSignal`, the `AgentYamlBridge`→`DeclarativeSelection`, the deterministic `MaterializationProvider` target surface, the `RiskTierMapping`, the `SupportLevel` record; doc-block header with `LOAD-BEARING INVARIANT: recognition is read-only and never moves a file; the native runtime generates no code; any materialized artifact is born Untrusted and clears the eval-gate + policy gate`), `contracts/agent-yaml-support.schema.json` (the recognized `agent.yaml` subset + per-field support-level annotations), and `contracts/opengap-config.schema.json` (the opt-in `ever.yml` selection block + options) (plan "Phase 1 — Design"; repo gotcha: contracts are vendored, kept in sync).

- **T005** [P] Mirror the vendored contracts into the plugin as `packages/plugins/plugin-opengap/src/contract.ts` (verbatim copy of the `contracts/opengap-recognition.ts` shapes the plugin implements — source never reaches into `docs/specs/`) (repo gotcha: spec contracts are vendored, not imported).

- **T006** Add the shared OpenGap fixture repos under `packages/plugins/plugin-opengap/test/fixtures/` — `minimal/` (`agent.yaml` + `SOUL.md` only), `full/` (all conventions: `RULES.md`/`DUTIES.md`/`PROMPT.md`/sectioned `AGENTS.md` + `skills/<n>/SKILL.md` + `knowledge/` + `memory/` with `MEMORY.md`/`context.md`/`key-decisions.md`/`memory.yaml`/`daily-log/` + `tools/<n>.yaml` + `agents/<n>/` and `agents/<n>.md` + `hooks/` with `hooks.yaml`/scripts/`bootstrap.md`/`teardown.md` + `workflows/` + `compliance/`), `compliance-high/` (a `compliance/` declaring a `high` tier; plus one using the `medium` variant), `tools-only/` (a `tools/<n>.yaml` with no implementation, to drive the deterministic target), `dual-with-dotever/` (OpenGap + a `.ever/` tree, incl. a same-named `SKILL.md`), `partial-signal/` (`agent.yaml` present, `SOUL.md` absent), and `unsupported-field/` (an `agent.yaml` field with no Ever Zero equivalent). Depends on T003 stub exports being import-resolvable.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Detection + opt-in (FR-001, FR-003, FR-017)

- **T007** [P] Write `packages/plugins/plugin-opengap/test/detect.test.ts` — against `minimal/` and `full/`, the detection signal fires when **both** `agent.yaml` and `SOUL.md` are present and the result is deterministic + logged; against `partial-signal/`, detection reports an **honest "incomplete OpenGap repo"** (not half-recognized). Encode the open `[NEEDS CLARIFICATION]` (partial-signal policy) as a TODO/skipped assertion pending `research.md` (FR-003, acceptance #1; edge case). Must fail (stub throws).

- **T008** [P] Write `packages/plugins/plugin-opengap/test/opt-in.test.ts` — with the plugin **not** selected, layout resolution + native behavior are unchanged and **no** OpenGap convention is contributed; with the plugin selected, the OpenGap convention **is** contributed to `ProjectLayoutRef`. Proves opt-in / off-by-default (FR-001, FR-017, acceptance #2). Must fail.

### Recognition, as-is, non-destructive (FR-002, FR-004)

- **T009** [P] Write `packages/plugins/plugin-opengap/test/recognize-asis.test.ts` — against `full/`, every OpenGap concept (instructions/skills/memory/knowledge/tools/agents/hooks/workflows) resolves at its OpenGap location and is tagged with the **existing** consumer it feeds; hash the fixture tree before and after recognition and assert the hashes are **identical** (no file moved/renamed/deleted/rewritten) and recognition performs **no** filesystem write (FR-002, FR-004, acceptance #1; Principle 1). Must fail.

- **T010** [P] Write `packages/plugins/plugin-opengap/test/instructions-order.test.ts` — against `full/`, `SOUL.md` + `RULES.md` + `DUTIES.md` + `PROMPT.md` + the sectioned `AGENTS.md` are surfaced as instruction sources in a **deterministic, documented order**, and the same fixture yields the same order every run; assembly itself is NOT re-implemented (sources + order only) (FR-005, acceptance #3; NFR-003). Must fail.

- **T011** [P] Write `packages/plugins/plugin-opengap/test/subagents.test.ts` — against `full/`, `agents/<n>/` (recursive dir) and `agents/<n>.md` (single-file) are both recognized as delegation targets for the existing sub-agent registry, with nothing relocated (FR-004, acceptance #7; Principle 1). Must fail.

### Skills verbatim (FR-006)

- **T012** [P] Write `packages/plugins/plugin-opengap/test/skills-verbatim.test.ts` — against `full/`, each `skills/<n>/SKILL.md` is recognized + (for any materialization) passed **byte-for-byte, zero-translation** — `copy`, never generated/AI-processed/schema-transformed; assert the bytes are identical to the source file (FR-006, acceptance #4). Must fail.

### Memory recognition (FR-007)

- **T013** [P] Write `packages/plugins/plugin-opengap/test/memory-recognition.test.ts` — against `full/`, the `memory/` folder (incl. `MEMORY.md`/`context.md`/`key-decisions.md`/`memory.yaml`/`daily-log/`) is recognized as a source for the **existing** memory store with **no schema change**, leveraging the leading-`memory/`-prefix normalization so the path lines up (FR-007, acceptance #5). Must fail.

### Tools + bring-your-own-code (FR-004; feature 037 FR-025)

- **T014** [P] Write `packages/plugins/plugin-opengap/test/tools-yaml.test.ts` — against `tools-only/` and `full/`, `tools/<n>.yaml` (MCP-compatible, JSON-Schema IO) is recognized; a sidecar implementation (`.py`/`.sh`/`.js`) next to the YAML is treated as **bring-your-own-code** (used as-is by a target that can consume it; never clobbered; never required). Encode the open `[NEEDS CLARIFICATION]` (per-guest sidecar handling) as a TODO/skipped assertion (FR-004, acceptance #5b; edge case). Must fail.

### Read-as-data, never execute (FR-008, FR-011; Principles 5/6)

- **T015** [P] Write `packages/plugins/plugin-opengap/test/hooks-workflows-as-data.test.ts` — against `full/`, `hooks/` (`hooks.yaml` + scripts + `bootstrap.md`/`teardown.md`) and `workflows/` are recognized **as data** (their content is available to the hook/workflow surfaces) and **executes nothing** by recognizing it — a fixture hook/script body is NOT run during recognition (FR-008, FR-011, acceptance #6; Principles 5/6). Must fail.

- **T016** [P] Write `packages/plugins/plugin-opengap/test/symlink-out-of-repo.test.ts` — a recognized OpenGap file that is a symlink or points outside the repo root does NOT pull untrusted external content into instruction assembly (the plugin inherits, and does not widen, feature 036's symlink/out-of-repo policy) (FR-011, NFR-004; Principle 5; edge case). Encode the inherited-policy decision as a TODO/skipped assertion pending `research.md`. Must fail.

### `agent.yaml` bridge + honest support (FR-013, FR-015)

- **T017** [P] Write `packages/plugins/plugin-opengap/test/agent-yaml-bridge.test.ts` — selection-relevant `agent.yaml` fields (model preferred/fallback, runtime constraints) are bridged into the host `DeclarativeSelection` (the kernel does NOT open `agent.yaml`); secrets are referenced **by name** only, never inlined/echoed (FR-015, acceptance #11; Principle 1, Principle 9). Must fail.

- **T018** [P] Write `packages/plugins/plugin-opengap/test/honest-support.test.ts` — against `full/` and `unsupported-field/`, each recognized convention + `agent.yaml` field carries a typed, observable support level (`fully`/`partially`/`not-yet`), and an `agent.yaml` field with no Ever Zero equivalent is **reported, never silently dropped or faked** (FR-013, NFR-007, acceptance #9). Encode the open `[NEEDS CLARIFICATION]` (the field-by-field support matrix) as a TODO/skipped assertion pending `research.md`. Must fail.

- **T019** [P] Write `packages/plugins/plugin-opengap/test/agent-yaml-schema.test.ts` — validate fixture `agent.yaml` subsets against `contracts/agent-yaml-support.schema.json`: a recognized subset passes; a secret-bearing/inlined field is rejected per the schema (FR-013, FR-015; Principle 9). Must fail.

### Compliance tier mapping (FR-012)

- **T020** [P] Write `packages/plugins/plugin-opengap/test/compliance-tier-map.test.ts` — against `compliance-high/`, the OpenGap `compliance/` declared tier maps onto the native `RiskTier`/governance posture (feature 039), the `medium` variant normalizes to `standard`, and **no regulator framework is shipped** by this plugin (FR-012, acceptance #8). Encode the open `[NEEDS CLARIFICATION]` (exact normalization + 1:1 map) as a TODO/skipped assertion pending coordination with 039. Must fail.

### Deterministic materialization target (FR-009, FR-010, FR-014)

- **T021** [P] Write `packages/plugins/plugin-opengap/test/materialize-deterministic.test.ts` — with a code-shaped guest selected, the plugin's `MaterializationProviderRef` target produces a guest's required artifact from a `tools-only/` `tools/<n>.yaml` by a **1:1 deterministic map** (no model call), **byte-identical** for the same facts; the artifact is born **`Untrusted<T>`** and is NOT runnable/cacheable/committable until the eval-gate (typecheck + the target's own validator) **and** the policy gate clear it — **no** "trusted because deterministic" exemption; and with the **native** runtime selected the engine is **never entered** and **no** artifact is produced (FR-009, FR-010, FR-014, acceptance #5b/#10; Principles 1/3/6). Must fail.

### Plugin shape + native-phrasing guard (FR-001, FR-016, FR-018)

- **T022** [P] Write `packages/plugins/plugin-opengap/test/plugin-shape.test.ts` — the default export is a valid `EverPlugin` (`definePlugin`) that is **opt-in** (`apply`/selection-gated), `provides` the deterministic target against `MaterializationProviderRef`, `register`s the OpenGap convention + honest-seam capability, and declares a **least-privilege `needs`** manifest (filesystem **read** of the repo; `net: []`; `secrets: []` by default) (FR-001, NFR-006; Principle 9). Must fail.

- **T023** [P] Write `packages/plugins/plugin-opengap/test/native-phrasing.test.ts` — a guard asserting (a) the plugin imports **no** OpenGap reference-runtime/CLI source (only `@ever-zero/*` interfaces + a YAML parser + `node:*`), and (b) the OpenGap standard name does not appear outside this package's own surface in the symbols the plugin exports (the seams it touches stay generic) (FR-016, FR-018, acceptance #12). Must fail.

### Contract integration walkthrough

- **T024** Write `packages/plugins/plugin-opengap/test/recognize-walkthrough.test.ts` end-to-end against the `src/contract.ts` surface — for each fixture: detect (agent.yaml + SOUL.md) → contribute the OpenGap convention → recognize per concept (as-is, nothing moved) → bridge `agent.yaml` into selection → map the `compliance/` tier → (with a code-shaped guest) materialize deterministically into an `Untrusted`, gated artifact → emit the honest support record — covering the full quickstart, with **no file moved** and **no code generated on the native path** (FR-002, FR-004, FR-009, FR-012, FR-013, FR-014). Depends on the fixtures (T006) and all unit specs (T007–T023) existing red.

---

## Phase C — Core implementation (the real recognizer + target per data-model/contracts)

- **T025** Implement the OpenGap **detection signal** in `packages/plugins/plugin-opengap/src/detect.ts` — read-only check for a present `agent.yaml` **and** `SOUL.md`; return a deterministic, logged `DetectionSignal` (`isOpenGap` + the honest "incomplete" case for a partial signal); **no** filesystem write (FR-003, FR-011; Principle 1). Makes T007 green. Depends on T005.

- **T026** Implement the OpenGap **`LayoutConvention`** in `packages/plugins/plugin-opengap/src/convention.ts` — the per-concept OpenGap location rules contributed to `ProjectLayoutRef` (feature 036), recognized **as-is** (no file moved), runtime-agnostic, naming the standard only within this package (FR-002, FR-003, FR-004; Principle 1). Makes the recognition half of T008 + T009 green (with the concept recognizers). Depends on T025.

- **T027** [P] Implement the **instruction** recognizer in `packages/plugins/plugin-opengap/src/concepts/instructions.ts` — locate `SOUL.md`/`RULES.md`/`DUTIES.md`/`PROMPT.md`/the sectioned `AGENTS.md`, read content **as data**, and surface them as instruction sources in the **deterministic documented order** for the existing assembly consumer (FR-004, FR-005). Makes T010 green. Depends on T026.

- **T028** [P] Implement the **skills** recognizer in `packages/plugins/plugin-opengap/src/concepts/skills.ts` — locate `skills/<n>/SKILL.md`, mark it `copy`-verbatim (Agent-Skills), never transform (FR-006). Makes T012 green. Depends on T026.

- **T029** [P] Implement the **memory** recognizer in `packages/plugins/plugin-opengap/src/concepts/memory.ts` — locate `memory/` + the substructure files for the existing memory store, leveraging the leading-`memory/`-prefix normalization; no schema change (FR-007). Makes T013 green. Depends on T026.

- **T030** [P] Implement the **knowledge** + **sub-agent** recognizers in `packages/plugins/plugin-opengap/src/concepts/{knowledge,agents}.ts` — locate `knowledge/` (+ `index.yaml`) as a grounding source and `agents/<n>/`(recursive) / `agents/<n>.md` as sub-agent delegation targets; nothing relocated (FR-004). Makes T011 green. Depends on T026.

- **T031** [P] Implement the **tools** recognizer in `packages/plugins/plugin-opengap/src/concepts/tools.ts` — locate `tools/<n>.yaml` (MCP-compatible, JSON-Schema IO); treat a sidecar `.py`/`.sh`/`.js` as **bring-your-own-code** (used as-is; never clobbered; never required) (FR-004; feature 037 FR-025; edge case). Makes T014 green. Depends on T026.

- **T032** [P] Implement the **hooks** + **workflows** recognizers in `packages/plugins/plugin-opengap/src/concepts/{hooks,workflows}.ts` — locate `hooks/` (`hooks.yaml` + scripts + `bootstrap.md`/`teardown.md`) and `workflows/*.yaml|*.md`, read **as data**, and surface to the hook/workflow surfaces; **execute nothing** by recognizing; inherit (never widen) the symlink/out-of-repo policy (FR-008, FR-011, NFR-004; Principles 5/6). Makes T015 + T016 green. Depends on T026.

- **T033** Implement the **`agent.yaml` bridge + field support matrix** in `packages/plugins/plugin-opengap/src/agent-yaml.ts` — read `agent.yaml` (the standard schema), produce the per-field `SupportLevel`, and map selection-relevant fields (model/runtime) into a `DeclarativeSelection` fragment, secrets **by name** only (FR-013, FR-015; Principle 1, Principle 9). Makes T017 + T019 green (with `support.ts`). Depends on T005.

- **T034** Implement the **honest support record** in `packages/plugins/plugin-opengap/src/support.ts` — the typed, observable `fully`/`partially`/`not-yet` record per convention + `agent.yaml` field; never silent-drop/fake; surfaced via `ObservabilityPoint` (FR-013, NFR-007). Makes T018 green. Depends on T026, T033.

- **T035** Implement the **risk-tier mapping** in `packages/plugins/plugin-opengap/src/compliance.ts` — read the `compliance/` declared tier, normalize the `medium`→`standard` variant, and map onto the native `RiskTier`/governance posture (feature 039); ship **no** regulator framework (FR-012). Makes T020 green. Depends on T005.

- **T036** Implement the **deterministic materialization target** in `packages/plugins/plugin-opengap/src/materialize-target.ts` — satisfy `MaterializationProviderRef`: `requiredArtifacts(target)` (the guest's view) + `materialize(facts, target)` producing artifacts by a **1:1 deterministic map** (no `ai` entry; `SKILL.md` = `copy`), returning **`Untrusted<T>`**; rely on the consumed engine for the eval-gate + policy gate + cache; **never entered on the native path** (FR-009, FR-010, FR-014; Principles 1/3/6). Makes T021 green. Depends on T005, T028 (the `copy` skill rule).

- **T037** Implement the **least-privilege manifest** in `packages/plugins/plugin-opengap/src/needs.ts` — filesystem **read** of the repo; `net: []`; `secrets: []` by default (only a selected guest/compose feature adds a named secret) (NFR-006; Principle 9). Makes the manifest half of T022 green. Depends on T005.

- **T038** Assemble the **`EverPlugin`** in `packages/plugins/plugin-opengap/src/plugin.ts` and re-export it from `src/index.ts` — `definePlugin({ name, apply: <opt-in>, provides: [{ ref: MaterializationProviderRef, impl: materializeTarget }], register(reg) { /* contribute the OpenGap convention + honest-seam capability */ }, needs })`; opt-in, additive, naming the standard only within this package (FR-001, FR-016, FR-017; Principle 8). Makes T022 + T023 + T024 green (with the recognizers). Depends on T026–T037.

---

## Phase D — Integration (wire the plugin into selection; draw the boundaries)

- **T039** Wire the **opt-in selection** end so `apps/cli/src/config/load-config.ts` (the host ever.yml loader), **when `@ever-zero/plugin-opengap` is selected**, also parses the repo's `agent.yaml` into the `DeclarativeSelection` it passes to the kernel — the kernel still never opens `agent.yaml`/`ever.yml` (FR-015; Principle 9). Generic edge (names no standard outside the gated branch's call into the plugin). Depends on T033, T038.

- **T040** [P] Confirm the **kernel selection match** recognizes the plugin's name-tokens (`@ever-zero/plugin-opengap` / `ever-plugin-opengap` / `opengap`) at `packages/kernel/src/config/select.ts` — additive/no-op if already generic; add a co-located test `packages/kernel/test/opengap-selection.test.ts` asserting the plugin resolves once at boot when selected and is absent when not (FR-001, FR-017; Principle 8). Depends on T038.

- **T041** [P] Register the plugin in the catalog/short-name resolver (`packages/plugins/catalog/`) so `0 add opengap` resolves to `@ever-zero/plugin-opengap` (install-at-runtime; data, not code) (Principle 9; FR-001). Data-only entry. Depends on T001.

- **T042** [P] Emit the **detection / precedence / support-level / materialization** events through the existing `ObservabilityPoint` from `packages/plugins/plugin-opengap/src/{detect,support,materialize-target}.ts` so an operator can answer "did Ever Zero recognize my OpenGap repo, and which conventions did it honor?" (NFR-007). Depends on T025, T034, T036.

- **T043** Document the consumer/seam boundaries as JSDoc/contract notes in `packages/plugins/plugin-opengap/src/plugin.ts` — the plugin **consumes, never re-implements** `ProjectLayoutRef` (036), `MaterializationProviderRef` (037), `AgentRuntimeRef` (035), the policy gate (security feature), the risk-tier engine (039), and the recognized-location consumers (instruction assembly 041, skills loader, memory store, sub-agent registry, hook/workflow surfaces); it is the **first** of the OpenGap→Eve→Flue build order (CON-002). Types/JSDoc only; no runtime wiring. Depends on T038.

---

## Phase E — Polish (docs, guardrails, edge cases)

- **T044** [P] Author `packages/plugins/plugin-opengap/README.md` — the integration README (names the OpenGap standard as an external OSS project Ever Zero **integrates via its public conventions**, under its license; opt-in; the `ever.yml` selection; what ships PLANNED; honest seams; boundaries) from `quickstart.md` (FR-001, FR-013, FR-016, FR-018). Docs-only.

- **T045** [P] Author the integration docs page `docs/extending/opengap-recognition.md` (YAML frontmatter; opt-in; the recognized conventions; `SKILL.md` verbatim; `memory/` recognition; code-never-required / generation only for an opted-in guest; the tier mapping; honest support levels) from `quickstart.md` — this is the **one** docs category page where naming the standard is allowed (integration plugin) (FR-001, FR-013, FR-016). Docs-only. (Also add the page under `extending/`; the sidebar is autogenerated.)

- **T046** [P] Add the **opt-in / additive** guard in `packages/plugins/plugin-opengap/test/additive-when-off.test.ts` — with the plugin absent from `ever.yml`, every existing native + `.ever/` behavior is byte-identical (no public API changed, nothing recognized), and adding the selection only **adds** the OpenGap convention (FR-001, FR-017, NFR-002; "improve additively, never remove"). Edge case.

- **T047** [P] Reinforce the **native-phrasing / no-vendor** guard from T023 as a CI lint/test in `packages/plugins/plugin-opengap/test/native-phrasing.test.ts` (+ a `typecheck`/lint hook in `packages/plugins/plugin-opengap/package.json`) — fail the build if any `@ever-zero/core`/`@ever-zero/kernel`/`@ever-zero/runtime`/`apps/cli`/other-plugin source names the OpenGap standard, or if the plugin imports the reference runtime/CLI source (FR-016, FR-018). Guardrail.

- **T048** [P] Add the **read-only / code-never-required** audit in `packages/plugins/plugin-opengap/test/read-only-and-codeless.test.ts` — confirm (test or lint) that recognition uses **no** filesystem write/move/rename/delete API and that the before/after directory-hash invariant (T009) is in the suite, and that the **native** runtime path produces **zero** generated artifacts (the engine is entered only for an opted-in code-shaped guest) (FR-002, FR-009, FR-011, FR-014; Principle 1). Guardrail.

- **T049** [P] Add the **cred/toolchain-gated live test** `packages/plugins/plugin-opengap/test/live/opengap-validator.live.test.ts` — exercise a guest target's **own** validator via its public CLI (`it.skipIf(!hasToolchain(...))`), so a fresh checkout skips it cleanly and the deterministic recognition/materialization path stays creds-free (NFR-009; honest-seams rule). Cred/toolchain-gated.

- **T050** [P] Record the open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — partial-detection policy (`src/detect.ts`; T007), the `agent.yaml` field support matrix (`src/agent-yaml.ts` + `src/support.ts`; T018), risk-tier normalization + map (`src/compliance.ts`; T020), `extends`/`dependencies` v1 scope (`src/agent-yaml.ts`; spec edge case), supported standard version(s) (`src/detect.ts`/`src/agent-yaml.ts`; spec edge case), `ever.yml`-vs-`agent.yaml` precedence (`src/agent-yaml.ts` + the load-config edge; spec edge case), and `tools/*.yaml` sidecar handling per guest (`src/concepts/tools.ts`; T014) — each linked to plan "Complexity & Risks" / spec "Clarifications" and routed to Governance. Docs/comments.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T005 precede all of Phase B and C. T006 (fixtures) depends on T003 (stub exports) and gates the walkthrough T024.
- **TDD ordering:** every Phase B test (T007–T024) is authored *red* before its Phase C counterpart. Specifically: T007→T025, T008→{T026,T038}, T009→{T026,T027–T032}, T010→T027, T011→T030, T012→T028, T013→T029, T014→T031, T015/T016→T032, T017→T033, T018→T034, T019→{T033, contract}, T020→T035, T021→T036, T022→{T037,T038}, T023→{T038, T047}, T024→T038 (the walkthrough).
- **Plugin shape chain:**
  - T025 (detection) is a leaf (depends only on the vendored contract T005).
  - T026 (the OpenGap `LayoutConvention`) depends on T025.
  - T027–T032 (the per-concept recognizers) depend on T026 and are mutually `[P]` (distinct files).
  - T033 (`agent.yaml` bridge + matrix), T035 (tier mapping), T036 (deterministic target), T037 (needs) depend on T005 (and T036 on T028's `copy` rule); mutually `[P]`.
  - T034 (honest support) depends on T026, T033.
  - T038 (`EverPlugin` assembly) depends on T026–T037.
- **Integration after the plugin:** T039 depends on T033, T038; T040/T041/T042/T043 depend on T038 (T041 only on T001; T042 on T025/T034/T036).
- **Polish last:** T044–T050 depend on a green Phase C/D (the modules they document, assert, or audit must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 package exists):**
```
T002 [P]  packages/plugins/plugin-opengap/tsconfig.json + src/index.ts placeholder
T003 [P]  packages/plugins/plugin-opengap/src/{*,concepts/*}.ts stubs
T004 [P]  docs/specs/045-opengap-recognition/contracts/* (vendored)
T005 [P]  packages/plugins/plugin-opengap/src/contract.ts (vendored copy)
```
Different files, no shared state — run together. (T006 fixtures follow once T003 stubs resolve.)

**Batch 2 — Tests-first, written red in parallel (after T006 fixtures):**
```
T007 [P]  test/detect.test.ts
T008 [P]  test/opt-in.test.ts
T009 [P]  test/recognize-asis.test.ts
T010 [P]  test/instructions-order.test.ts
T011 [P]  test/subagents.test.ts
T012 [P]  test/skills-verbatim.test.ts
T013 [P]  test/memory-recognition.test.ts
T014 [P]  test/tools-yaml.test.ts
T015 [P]  test/hooks-workflows-as-data.test.ts
T016 [P]  test/symlink-out-of-repo.test.ts
T017 [P]  test/agent-yaml-bridge.test.ts
T018 [P]  test/honest-support.test.ts
T019 [P]  test/agent-yaml-schema.test.ts
T020 [P]  test/compliance-tier-map.test.ts
T021 [P]  test/materialize-deterministic.test.ts
T022 [P]  test/plugin-shape.test.ts
T023 [P]  test/native-phrasing.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T024 follows once these exist.)

**Batch 3 — Per-concept recognizers in parallel (after T026):**
```
T027 [P]  src/concepts/instructions.ts
T028 [P]  src/concepts/skills.ts
T029 [P]  src/concepts/memory.ts
T030 [P]  src/concepts/{knowledge,agents}.ts
T031 [P]  src/concepts/tools.ts
T032 [P]  src/concepts/{hooks,workflows}.ts
```
Plus the independent leaves `T033`/`T035`/`T037` (and `T036` after T028).

**Batch 4 — Integration in parallel (after T038):**
```
T040 [P]  packages/kernel/test/opengap-selection.test.ts (selection match)
T041 [P]  packages/plugins/catalog/ short-name entry (0 add opengap)
T042 [P]  src/{detect,support,materialize-target}.ts observability emit
T043 [P]  src/plugin.ts boundary JSDoc
```
(T039 — the CLI `load-config.ts` agent.yaml parse — is sequential after T033/T038.)

**Batch 5 — Polish (after Phase C/D green):**
```
T044 [P]  packages/plugins/plugin-opengap/README.md
T045 [P]  docs/extending/opengap-recognition.md
T046 [P]  test/additive-when-off.test.ts
T047 [P]  test/native-phrasing.test.ts CI hook
T048 [P]  test/read-only-and-codeless.test.ts
T049 [P]  test/live/opengap-validator.live.test.ts
T050 [P]  NEEDS-CLARIFICATION TODOs
```
