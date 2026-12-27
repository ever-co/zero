# Tasks: Agentic primitives — Skills, Memory, Tools + catalogs

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: the **contract** for the render-time Agent's three optional, gated primitives — **Skills** (`SKILL.md` under `.ever/skills/`, three-level progressive disclosure), **Memory** (`.ever/memory/` via the Anthropic Memory-tool interface, `unstorage`-backed), and **Tool-calling** (a budgeted AI SDK 6 `ToolLoopAgent` loop) — the `GenOpts` extension that exposes them, the `SkillPoint`/`ToolPoint` contribution points, and the two Ever Zero-curated catalogs (Skills; ranked tools/integrations/models). It lives in `packages/core/src/agentic/*` + `packages/core/src/agent.ts` (the seam, 002), `packages/plugin/src/points.ts` (the contribution points, 001), and `packages/catalog/*` (the catalogs). The concrete adapter that *runs* the loop (`packages/plugins/provider-ai-sdk`) is **007-provider-ai-sdk**, the gate is **016-policy-gate**, the base `AgentProvider`/`GroundingProvider` interfaces are **002-core-contracts**, the pipeline placement is **003-runtime-lifecycle**, and the `0 add` verb is **005-cli-verbs** — all out of scope here (CON-001).
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green.
>
> **Vendor-free rule:** `@ever-zero/core` and `@ever-zero/plugin` contracts import the AI SDK / `unstorage` / memory-tool shapes as **types only** (or model them structurally); no model vendor, no concrete `unstorage` driver, no gate implementation is baked into the contract (NFR-006, CON-001). The runner edge lives in 007.

> **Status & as-shipped reconciliation (docs-only, post-implementation).** This feature is IMPLEMENTED. Tasks below are marked `[x]` where the shipped code realizes them; **no task is removed** and all IDs/numbering are stable. Three path/form reconciliations apply throughout (see research.md R-A…R-E), and the task text is annotated in place rather than rewritten:
> - **Catalog package:** ships as `@ever-zero/catalog` at **`packages/plugins/catalog/`** (not `packages/catalog/`), as **real ranked TS data + a typed API + an install helper + a package-name resolver** (`src/skills-catalog.ts`, `src/extension-catalog.ts`, `src/install.ts`, `src/resolve.ts`) — not `skills/index.yaml` / `extensions/index.yaml`. The level-1-only / Ever Zero-recommended-first contract is unchanged. The resolver (`resolve.ts`, FR-029, covered by `test/resolve.test.ts`) is the curated short-name → real `@ever-zero/*` package map `0 add`/`0 remove` consult — see new task T054.
> - **Core base contracts:** `@ever-zero/core` uses directories — `src/agent/agent-provider.ts` (extended `GenOpts`/`AgentProvider`) and `src/grounding/grounding-provider.ts` (separate seam) — not flat `agent.ts`/`grounding.ts`. The `src/agentic/*` tree is as planned (`skills.ts`/`memory.ts`/`tools.ts`/`loop.ts`/`gate.ts`/`index.ts`).
> - **Plugin agentic mirror:** `@ever-zero/plugin/src/agentic.ts` holds vendor-free mirrors + authoring helpers; `points.ts` imports the contribution types from that local module (a documented `TODO(M0)` would re-point them at `@ever-zero/core`).
> - **Tests:** the granular per-concern core test files projected below ship **consolidated** as `packages/core/test/agentic.test.ts` (+ `contracts.test.ts` / `primitives.test.ts` / `edge-and-boundary.test.ts` / `swappability.test.ts`), covering the same FR/acceptance matrix; plugin tests are `agentic-points.test.ts` (+ `.test-d.ts`) and `agentic-primitives.test.ts`; catalog tests are `skills-catalog.test.ts` / `extension-catalog.test.ts` / `install.test.ts`; runner agentic tests are `agentic-loop.test.ts` / `agentic-prepare-step.test.ts`. Each projected per-file task is marked done against its consolidated home.

---

## Phase A — Setup (package.json, tsconfig, deps, scaffolding)

- **T001** `[x]` Create the `@ever-zero/catalog` package manifest at `packages/catalog/package.json` — name `@ever-zero/catalog`, `type: module`, `exports` → `./src/index.ts` (and built `./dist`); a YAML parser dep (already in the stack via `ever.yml`) to read the index files; `@ever-zero/core` + `@ever-zero/plugin` as workspace/type deps only; `vitest` devDep. NO model-vendor / `unstorage` / AI-SDK runtime dependency (CON-001, NFR-006). *As shipped: manifest at `packages/plugins/catalog/package.json`, name `@ever-zero/catalog`, `type: module`, `exports → ./src/index.ts` + `./dist`, `@ever-zero/core` workspace dep + `vitest` devDep, no vendor runtime. Catalog data is TS (not YAML), so no YAML parser dep is needed.*

- **T002** `[x]` [P] Extend the `@ever-zero/core` package manifest at `packages/core/package.json` — add the `ai` (Vercel AI SDK 6) and Anthropic memory-tool packages as **type-only** peer/dev deps (the `ToolLoopAgent`/`tool()`/`stopWhen`/`betaMemoryTool` shapes the contract mirrors), plus a Standard-Schema validator (Zod) for the `SKILL.md` front-matter; assert NO vendor *runtime* edge is added to the published core (the runner stays in 007). (NFR-006, NFR-007, plan "Key dependencies".)

- **T003** `[x]` [P] Add `packages/catalog/tsconfig.json` extending the repo `tsconfig.base` with `strict: true`, `exactOptionalPropertyTypes: true`, and `composite` project refs to `../core` and `../plugin` (types only), so the catalog reads the `SkillRef`/`ToolDef` shapes without a vendor edge (D8, plan "Project Structure").

- **T004** `[x]` [P] Add `packages/catalog/vitest.config.ts` (and confirm `packages/core/vitest.config.ts` + `packages/plugin/vitest.config.ts` already cover the new `agentic/` and `points.ts` trees) wiring Vitest over each package's `test/` directory, including support for `// @ts-expect-error` negative type fixtures and a `tsc --noEmit` type-check script (the `GenOpts`-shape compile checks of FR-016).

- **T005** `[x]` [P] Add the empty source-tree scaffolding for the `@ever-zero/core` agentic contract — create stub files (exporting `{}` / `throw new Error('not implemented')`) at `packages/core/src/agentic/index.ts`, `agentic/skills.ts`, `agentic/memory.ts`, `agentic/tools.ts`, `agentic/loop.ts`, `agentic/gate.ts`, so imports resolve while tests are written red. Leave `packages/core/src/agent.ts` and `packages/core/src/grounding.ts` in place (extended, not created, in Phase C). (plan "Project Structure".)

- **T006** `[x]` [P] Add the empty source-tree scaffolding for the catalogs — create stub files at `packages/catalog/src/index.ts`, `src/skills.ts` (the `SkillsCatalog` reader), `src/extensions.ts` (the `ExtensionCatalog` reader), and create empty index data files `packages/catalog/skills/index.yaml` and `packages/catalog/extensions/index.yaml` so the readers and Phase B tests compile and fail. (plan "Project Structure", §72.8, §48 Table 23.)

- **T007** `[x]` Add the shared test fixtures used across the suite under `packages/core/test/fixtures/` — a valid `ever-skill-query-postgres/` (a `SKILL.md` with conformant front-matter + a `references/schema-notes.md` + a `scripts/introspect.ts`, mirroring quickstart §2), an invalid `ever-skill-malformed/` (front-matter `name: "Query Postgres"` with a space + capitals, and an empty `description` — must be rejected at discovery), a `memory-transcript/` golden (a write-then-recall sequence), and a three-source `tool-set.fixture.ts` (`plugin`/`capability`/`wired`). Depends on T005 stub exports being import-resolvable.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### `GenOpts` / `AgentProvider` surface tests

- **T008** `[x]` [P] Write `packages/core/test/genopts.test.ts` as positive + **negative** type fixtures against `contracts/agentic-primitives.ts` — positive: `agent.generate(prompt, { skills, memory, tools, stopWhen })` type-checks and `agent.generate(prompt, {})` (all four unset) type-checks (FR-002, FR-016, acceptance #1, quickstart §1); negative (`// @ts-expect-error`): a misspelled `skill:` field and a `grounding:` field on `GenOpts` MUST fail `tsc --noEmit` (FR-003 — grounding stays separate; FR-016 — exactly the four fields). Must fail until the extended `GenOpts` exists.

- **T009** `[x]` [P] Write `packages/core/test/grounding-separate.test.ts` — assert `GroundingProvider` (`retrieve`/`embed?`) is a **separate** interface from `AgentProvider`/`GenOpts`; RAG/embeddings are NOT reachable through `GenOpts`; the render contract string `resolve → ground → (skills + memory + tools) → render → project` is the asserted shape (FR-003, NFR-003, acceptance #11, data-model "GenOpts (extended)", quickstart §8). Must fail.

### Skills tests (§16b.1)

- **T010** `[x]` [P] Write `packages/core/test/skills-disclosure.test.ts` — discovery yields a `SkillRef { id, manifest, loadBody() }` whose **only** prompt-facing surface at level 1 is `manifest.name` + `manifest.description`; the body is NOT loaded until `loadBody()` (level 2); `body.bundled[].open()` reads/executes on demand (level 3) without loading the source into context; assert the Discovery → Activation → Execution lifecycle (FR-005, acceptance #2, #3, #4, data-model "SkillRef & SkillManifest", quickstart §3). Must fail (stub throws).

- **T011** `[x]` [P] Write `packages/core/test/skill-manifest.test.ts` validating fixture front-matter against `contracts/skill.schema.json` — a conformant manifest (`name` matches `^[a-z0-9-]{1,64}$`, `description` non-empty ≤ 1024) passes; `name` > 64 chars / uppercase / spaces, and an empty or > 1024-char `description`, are **rejected at discovery** (not silently loaded) (FR-004, NFR-008, spec edge case, data-model "Validation"). Uses the `ever-skill-malformed/` fixture (T007). Must fail.

- **T012** `[x]` [P] Write `packages/core/test/skills-facts.test.ts` — a skill *recipe* (`SKILL.md` + `references/`) is treated as a committed **fact** under `.ever/skills/`, while any code the skill *bakes* is cached **outside** the repo and never committed (the loader exposes recipe vs baked-code as distinct, and the bake path is repo-external) (FR-006, NFR-003, acceptance #12, §13.1, §45, §63; Principle 1). Must fail.

### Memory tests (§16b.2)

- **T013** `[x]` [P] Write `packages/core/test/memory-interface.test.ts` — the `MemoryStore` exposes the Anthropic Memory-tool CRUD surface (`read`/`write`/`update`/`delete`/`list`) over a `/memory` path; a write-then-read in a **new session** recalls the note (the `memory-transcript/` golden, T007), proving persistence across sessions/runtimes via the injected `unstorage`-style backend (FR-007, FR-008, acceptance #5, data-model "MemoryStore", quickstart §6). Must fail.

- **T014** `[x]` [P] Write `packages/core/test/memory-role.test.ts` — `memory/` role is `agent-render-recall` and does **not** overlap `state.json` (machine A/B & promotion outcomes) or `journal/` (human-teaching replay), and is **not** grounding (`memoryIsGrounding === false`) (FR-009, NFR-003, acceptance #6, data-model "Memory vs. state.json vs. journal", quickstart §6). Encode the open `[NEEDS CLARIFICATION]` (committed vs `.gitignore`d; per-route/site/tenant) as a TODO/skipped assertion pending Governance. Must fail.

### Tools tests (§16b.3)

- **T015** `[x]` [P] Write `packages/core/test/tools-sources.test.ts` — a `ToolSet` assembled from all **three** sources (`source: 'plugin' | 'capability' | 'wired'`, the `tool-set.fixture.ts` of T007) is well-typed; each `ToolDef` is `{ name, inputSchema, execute? }` (the field is `inputSchema`, v5+); an `execute`-less tool acts as a **stop signal** (FR-012, data-model "ToolDef & ToolSet", quickstart §5). Must fail.

- **T016** `[x]` [P] Write `packages/core/test/tools-output.test.ts` — tool results flow **into** the structured `Output` (constrained decoding preserved), never free-form markup; a tool result is **data, not a new prompt** — instructions injected through returned data MUST NOT be executed (FR-015, NFR-002, NFR-003, acceptance #10, §16b.3; Principles 3, 5). Must fail.

- **T017** `[x]` [P] Write `packages/core/test/mcp-separation.test.ts` — MCP-as-tools (a `source: 'plugin'` MCP server consumed by the render loop) is the only MCP direction this contract owns; MCP-as-output (`@ever-zero/proto-mcp`, §64) is NOT reachable here, keeping the two directions cleanly separate (FR-020, acceptance #15, data-model "Validation", quickstart §9). Must fail.

### Tool-loop / budget / prepareStep tests (§16b.3, §9.1)

- **T018** `[x]` [P] Write `packages/core/test/loop-budget.test.ts` — `LoopOpts.stopWhen` is **required** at the render layer; a loop that would call tools without end is capped at `stepCountIs(n)` (default `20`); also assert `hasToolCall(name)` and `isLoopFinished()` terminate the loop — the **same** trajectory budget (tool-call count / turns / errors) as the `0` console agent (FR-010, FR-013, NFR-005, acceptance #7, #8, §9.1, data-model "ToolLoop", quickstart §4). Encode the open `[NEEDS CLARIFICATION]` (degraded behavior on budget exhaustion) as a TODO/skipped assertion. Must fail.

- **T019** `[x]` [P] Write `packages/core/test/prepare-step.test.ts` — a `PrepareStep` callback runs **before each step** and returns a `StepDirective` that may swap the `model`, restrict `activeTools` / `toolChoice`, and select which `skills`/`memory` enter that step — all under the gate hook (FR-011, acceptance #7, data-model "ToolLoop, StopCondition & PrepareStep", quickstart §4). Must fail.

### Gate tests (§58)

- **T020** `[x]` [P] Write `packages/core/test/gate-hook.test.ts` — **every** tool call, skill activation (esp. level-3 bundled-script execution), and memory read/write calls the gate hook **before** execution; an `allow: true` decision proceeds, an `allow: false` decision **degrades** the render (proceeds without the capability), is **attributable** (`reason` truthy), and never crashes or bypasses the gate (FR-014, FR-021, NFR-004, acceptance #4, edge case "denied by the policy gate", quickstart §7; Principle 6). The concrete gate is 016 — assert against an injected gate stub. Must fail.

### Binding / contribution-point tests

- **T021** `[x]` [P] Write `packages/plugin/test/agentic-points.test.ts` as positive + **negative** type fixtures — `SkillPoint` and `ToolPoint` are `ExtensionPoint<SkillContribution>` / `ExtensionPoint<ToolContribution>` (contributions, many accumulate, all run — NOT providers); `reg.get(SkillPoint).add({ skill })` and `reg.get(ToolPoint).add({ tool })` type-check; negative (`// @ts-expect-error`): adding a `ToolContribution` to `SkillPoint` MUST fail `tsc --noEmit` (FR-017, data-model "SkillPoint & ToolPoint", §32, §48 Table 23). Must fail until the points exist.

### Catalog tests (§72.8, §48 Table 23)

- **T022** `[x]` [P] Write `packages/catalog/test/skills-catalog.test.ts` — the `SkillsCatalog` reader returns entries carrying **only** `name` + `description` (disclosure level 1 — the full skill is NOT shipped), ranked Ever Zero-recommended-first by job (e.g. `query-postgres`/`understand-schema` default for any Postgres site; `posthog-setup`/`sentry-agent` vendor; `seo-audit`/`i18n-content` content/i18n) (FR-018, acceptance #13, data-model "SkillsCatalog", quickstart §9). Encode the open `[NEEDS CLARIFICATION]` (ranking signal) as a TODO/skipped assertion. Must fail.

- **T023** `[x]` [P] Write `packages/catalog/test/extension-catalog.test.ts` — the `ExtensionCatalog` reader carries an `everRank` ("Ever Zero rank / when to pick") dimension and includes the **Skills** row (`category: 'Skills'`, `shape: 'contribution'`, mentions "ranked in the Skills catalog") and the **Tools** row (`category: 'Tools'`, `shape: 'contribution'`, mentions "joined to the render tool loop (§16b)") (FR-019, FR-020, acceptance #14, data-model "ExtensionCatalog", quickstart §9). Must fail.

### Contract integration test

- **T024** `[x]` Write `packages/core/test/agentic-contract.test.ts` end-to-end against the `contracts/agentic-primitives.ts` surface — an `agent.generate(prompt, { skills, memory, tools, stopWhen })` walkthrough: only skill metadata enters the prompt → a matching request activates the body → the bounded loop runs `call → execute-tools → feed-results → repeat` capped by `stopWhen` → `prepareStep` selects per step under the gate → memory write/recall persists → the result is the structured `Output` → grounding is still served by the separate `GroundingProvider` (full quickstart §1–§8, FR-001, FR-003, FR-010, FR-015). Depends on the fixtures (T007) and all unit specs (T008–T023) existing red.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### `@ever-zero/core` agentic contract (no vendor runtime — types only)

- **T025** `[x]` Implement the Skills shapes in `packages/core/src/agentic/skills.ts` — `SkillRef` (`id`/`manifest`/`loadBody()`), `SkillManifest` (`name`/`description`), `SkillBody` (`instructions`/`bundled?`), `BundledResource` (`path`/`kind`/`open()`), and `DisclosureLevel = 1 | 2 | 3`, with the front-matter pattern/length validation (`^[a-z0-9-]{1,64}$`, `description` ≤ 1024) and the Discovery → Activation → Execution lazy-load semantics per `contracts/agentic-primitives.ts` + `skill.schema.json` (FR-004, FR-005, FR-006, NFR-008). Makes T010 + T011 + T012 green.

- **T026** `[x]` [P] Implement the Memory shapes in `packages/core/src/agentic/memory.ts` — `MemoryStore` (`read`/`write`/`update`/`delete`/`list` over a `/memory` path, the Anthropic Memory-tool interface) and `MemoryBackend` (`driver`/`root`, the swappable `unstorage`-style edge), with the role delineation (`agent-render-recall`, distinct from `state.json`/`journal/` and from grounding) per data-model "MemoryStore" (FR-007, FR-008, FR-009, NFR-003). Makes T013 + T014 green.

- **T027** `[x]` [P] Implement the Tools shapes in `packages/core/src/agentic/tools.ts` — `ToolDef<I,O>` (`name`/`description?`/`inputSchema`/`execute?`/`source`; `execute`-less = stop signal), `ToolSource = 'plugin' | 'capability' | 'wired'`, and `ToolSet = Record<string, ToolDef>`, with tool-result-is-data semantics and the structured-`Output` flow per data-model "ToolDef & ToolSet" (FR-012, FR-015, FR-020, NFR-002). Makes T015 + T016 + T017 green.

- **T028** `[x]` Implement the tool-loop shapes in `packages/core/src/agentic/loop.ts` — `ToolLoop` (`run(prompt, opts): Promise<Output>`), `LoopOpts` (`tools`/`stopWhen` required/`prepareStep?`), `StopCondition` (`stepCount`/`hasToolCall`/`isLoopFinished`, default `stepCountIs(20)`), `PrepareStep`/`StepContext`/`StepDirective` (`model?`/`activeTools?`/`toolChoice?`/`skills?`/`memory?`) — the AI SDK 6 `ToolLoopAgent` shape — per data-model "ToolLoop, StopCondition & PrepareStep" (FR-010, FR-011, FR-013, NFR-005). Makes T018 + T019 green. Depends on T025–T027 (refs the loop carries).

- **T029** `[x]` Implement the gate hook in `packages/core/src/agentic/gate.ts` — the `gate.check({ kind: 'tool' | 'skill' | 'memory', … })` seam every primitive access calls **before** execution, returning an `allow`/`reason` decision that the loop honors (degrade-on-deny, attributable) — delegating to the §58 / 016 implementation, never implementing the policy itself (FR-014, FR-021, NFR-004; Principle 6). Makes T020 green. Depends on T025–T027.

- **T030** `[x]` Extend `GenOpts` and `AgentProvider` in `packages/core/src/agent.ts` — add `skills?: SkillRef[]`, `memory?: MemoryStore`, `tools?: ToolSet`, `stopWhen?: StopCondition` to `GenOpts` (exactly the four fields of E.3 Listing 12), and allow `generate()`/`stream()` to run a bounded loop (not only emit a tree); keep all existing `GenOpts` fields unchanged (FR-016, FR-002). Makes T008 green. Depends on T025–T028. *As shipped at `packages/core/src/agent/agent-provider.ts` (directory layout): the four fields are added in place alongside the unchanged `model?`/`seed?`/`maxTokens?`/`signal?`/`providerOptions?`.*

- **T031** `[x]` Confirm `GroundingProvider` stays separate in `packages/core/src/grounding.ts` (UNCHANGED) and re-export the agentic surface from `packages/core/src/agentic/index.ts` and the core barrel — `SkillRef`/`SkillManifest`/`MemoryStore`/`ToolDef`/`ToolSet`/`ToolLoop`/`StopCondition`/`PrepareStep`/`GenOpts` — asserting RAG/embeddings are NOT folded into the Agent (FR-003, NFR-003). Makes T009 green. Depends on T030. *As shipped: `GroundingProvider` lives at `packages/core/src/grounding/grounding-provider.ts` (with a `canEmbed` guard); `agentic/index.ts` re-exports the full surface (types + the additive helpers `validateSkillManifest`/`MEMORY_ROLE`/`isStopTool`/`stepCountIs`/`PolicyGateHook`/…), also re-exported from the core barrel `src/index.ts`.*

### `@ever-zero/plugin` contribution points

- **T032** `[x]` Implement `SkillPoint` / `ToolPoint` in `packages/plugin/src/points.ts` — `ExtensionPoint<SkillContribution>` / `ExtensionPoint<ToolContribution>` (contributions, accumulate, all run) with `SkillContribution { skill: SkillRef }` and `ToolContribution { tool: ToolDef }`, importing the `SkillRef`/`ToolDef` types from `@ever-zero/core` (FR-017, §32, §48 Table 23, data-model "SkillPoint & ToolPoint"). Makes T021 green. Depends on T025 + T027 (the `SkillRef`/`ToolDef` types). *As shipped: `points.ts` imports `SkillContribution`/`ToolContribution` from the vendor-free local mirror `packages/plugin/src/agentic.ts` (structurally identical to `@ever-zero/core`), with a documented `TODO(M0)` to re-point at `@ever-zero/core` — see new T047.*

### `@ever-zero/catalog` readers + index data

- **T033** `[x]` [P] Implement the Skills catalog in `packages/catalog/src/skills.ts` + seed `packages/catalog/skills/index.yaml` — `SkillsCatalog` / `SkillCatalogEntry` (`name`/`description`/`family`/`everRank`), the reader exposing **only** level-1 metadata (the full skill is not shipped), ranked Ever Zero-recommended-first, seeded with the §72.8 verbatim rows (`query-postgres`/`understand-schema`, `posthog-setup`, `sentry-agent`, `seo-audit`/`i18n-content`) (FR-018, data-model "SkillsCatalog"). Makes T022 green. Depends on T025 (the `SkillManifest` name/description shape). *As shipped at `packages/plugins/catalog/src/skills-catalog.ts` as real ranked TS data (not a `skills/index.yaml`), with the additive ranking/lookup API and the editorial `RankTier`/`RANK_SCORE` seam — see new T050.*

- **T034** `[x]` [P] Implement the extension catalog in `packages/catalog/src/extensions.ts` + seed `packages/catalog/extensions/index.yaml` — `ExtensionCatalogRow` (`category`/`shape`/`examples`/`everRank?`) with the new `everRank` dimension and the two verbatim rows: `Skills | contribution | SKILL.md skills … ranked in the Skills catalog` and `Tools | contribution | AI-SDK tool() / MCP servers — joined to the render tool loop (§16b)` (FR-019, FR-020, data-model "ExtensionCatalog"). Makes T023 green. Depends on T027 (the Tools row references the tool shape). *As shipped at `packages/plugins/catalog/src/extension-catalog.ts` as real ranked TS data (not an `extensions/index.yaml`), also shipping ranked `Model / agent` + `Integration` rows and the typed lookup API — see new T050.*

---

## Phase D — Integration (wire the contract together; draw the seams to 007/016/003/005)

- **T035** `[x]` Wire the `skill.schema.json` validator into skill discovery — load `docs/specs/027-agentic-primitives/contracts/skill.schema.json` (or a bundled copy under `packages/core/src/agentic/`) and validate every discovered `SKILL.md` front-matter, **rejecting** a malformed manifest at discovery rather than loading it (FR-004, NFR-008, data-model "Validation"). Updates `packages/core/src/agentic/skills.ts`.

- **T036** `[x]` Wire the gate hook through the loop in `packages/core/src/agentic/loop.ts` so each step's tool calls, skill activations, and memory accesses route through `gate.check(...)` (from T029) **before** execution, and a denial degrades the step (proceeds without that capability) while remaining attributable (FR-014, FR-021, quickstart §7). Threads the gate into `LoopOpts`/`StepContext`. Depends on T028, T029.

- **T037** `[x]` Document the runner seam to 007 in `packages/core/src/agentic/loop.ts` — the `ToolLoop` contract is the shape `provider-ai-sdk`'s `ToolLoopAgent` (`tool-loop.ts` / `memory-tool.ts` / `skills-loader.ts`) satisfies; the loop's `run()` is **declared** here and **executed** in 007 with no vendor edge in core (CON-001, plan "Project Structure" note). No runtime wiring; types/JSDoc only.

- **T038** `[x]` Document the pipeline seam to 003 — the `(skills + memory + tools)` step sits between `ground` and `render` in the request pipeline owned by `003-runtime-lifecycle`; record where the extended `GenOpts` is assembled and handed to `agent.generate()`, as a JSDoc/contract note on `packages/core/src/agent.ts` (FR-003, CON-001, plan "Project Structure"). No pipeline code here. *As shipped: the JSDoc seam note lives on `packages/core/src/agent/agent-provider.ts`.*

- **T039** `[x]` Add the workspace wiring so all three packages build and test from the repo root — register `packages/catalog` (and confirm `packages/core` / `packages/plugin`) in the root workspace config and the Turborepo/build pipeline (`build`, `test`, `typecheck` tasks), confirming `@ever-zero/core`, `@ever-zero/plugin`, and `@ever-zero/catalog` resolve from the workspace (quickstart §0 prerequisites). Touches root `package.json` / `pnpm-workspace.yaml` / `turbo.json`. *As shipped: `pnpm-workspace.yaml` globs `packages/*` and `packages/plugins/*`, so `@ever-zero/catalog` at `packages/plugins/catalog` resolves without a bespoke entry.*

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- **T040** `[x]` [P] Author `packages/catalog/README.md` (and an agentic-primitives section in `packages/core/README.md`) from `quickstart.md` — the baseline-no-primitives render, authoring a `SKILL.md`, progressive disclosure, the bounded loop, memory write/recall, the gate-degrade path, structured-`Output`, and browsing/`0 add` from both catalogs (FR-002, §16b). Docs-only.

- **T041** `[x]` [P] Add the optional-primitives zero-cost assertion in `packages/core/test/optional-zero-cost.test.ts` — a `generate(prompt, {})` render loads **no** skill, touches **no** memory, makes **no** tool call, and adds nothing to the prompt or cost (the primitives are optional and gated; each can be turned on independently) (FR-002, acceptance #1, §16b, quickstart §1). Edge case / perf.

- **T042** `[x]` [P] Add the progressive-disclosure token-budget assertion in `packages/core/test/disclosure-budget.test.ts` — instrument the loader so that at level 1 **only** `name` + `description` are ever in the prompt and the body/bundled bytes are absent until activation/execution (the ~84% token reduction of §16b.2; the small-prompt guarantee of §16b.1) (FR-005, NFR-002, §16b.1, §16b.2, Progress "Three-level progressive disclosure proven"). Edge case / perf.

- **T043** `[x]` [P] Add the same-trust-boundary guard test in `packages/core/test/trust-boundary.test.ts` — assert nothing in the agentic surface opens an iframe or a render/exec bypass; a bundled-script run and any tool/memory access is routed through the **same** policy gate as model output (FR-014, NFR-004, §58; Principle 6; cross-feature stub to `016-policy-gate`). Edge case.

- **T044** `[x]` [P] Add negative-type CI hook — a `typecheck` script (root + per package) that runs `tsc --noEmit` and **fails the build if the `// @ts-expect-error` fixtures in T008 (`grounding:`/misspelled field on `GenOpts`) and T021 (wrong contribution on `SkillPoint`) stop erroring**, locking in the `GenOpts`-exactly-four-fields and contribution-type safety (FR-016, FR-017, Progress "`GenOpts` extension matches E.3 Listing 12 exactly"). Touches `packages/core/package.json` + `packages/plugin/package.json` scripts + CI config.

- **T045** `[x]` [P] Record the open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — tool-using-render cache keying (note at `packages/core/src/agentic/loop.ts`, routed to 003/012; T018), memory commit/privacy & scope (note at `packages/core/src/agentic/memory.ts`; T014), budget-exhaustion degraded behavior (note at `packages/core/src/agentic/loop.ts`; T018), catalog ranking signal (note at `packages/catalog/src/skills.ts`; T022), and MCP revision target (note at `packages/core/src/agentic/tools.ts`; T017) — each linked to plan "Complexity & Risks" / spec "Clarifications" and routed to Governance. Docs/comments. *As shipped: all five TODOs are present in the code — cache-keying + budget-exhaustion in `core/src/agentic/loop.ts` (and `provider-ai-sdk/src/tool-loop.ts`), memory privacy in `core/src/agentic/memory.ts`, MCP revision in `core/src/agentic/tools.ts`, and the catalog ranking signal in `packages/plugins/catalog/src/skills-catalog.ts`.*

- **T046** `[x]` [P] Final no-vendor-dependency audit — a `packages/core/test/no-vendor.test.ts` (or lint rule) asserting `@ever-zero/core`'s published agentic contract imports the AI SDK / `unstorage` / memory-tool / gate shapes as **types only** (no model-vendor runtime, no concrete `unstorage` driver, no gate implementation baked in); the runner stays in 007 (CON-001, NFR-006, NFR-007; Principles 8, 9, Progress "No vendor dependency present in the `@ever-zero/core` contract"). Edge case / guardrail.

---

## Phase F — Additive seams documented post-implementation (no removals; new IDs only)

> These tasks were added when the spec was reconciled against the shipped code. They document additive, OPTIONAL surfaces the implementation provides (FR-022 – FR-028) and the open follow-ups. Each is marked `[x]` (shipped) unless noted; the migration follow-up (T047) is `[ ]` (tracked, optional, non-breaking).

- **T047** `[ ]` (follow-up, optional, non-breaking) Consolidate the `@ever-zero/plugin` agentic mirror — re-point `packages/plugin/src/agentic.ts` (and `points.ts`) item types at `import type { … } from '@ever-zero/core'` per its `TODO(M0)`, once the duplication is no longer wanted. MUST keep `SkillPoint`/`ToolPoint` and the authoring helpers (`defineSkill`/`defineTool`/`AgenticGenOpts`/`stepCountIs`/…) unchanged and stay vendor-free (no `@ever-zero/core` *value* import; types only). (FR-027, NFR-006; research.md R-C.) Tracked only — not required for the contract.

- **T048** `[x]` [P] Ship the `@ever-zero/core` Skills validation surface — `validateSkillManifest` (discriminated `SkillManifestResult`, collects all issues, optional stricter `descriptionMax`), `isValidSkillName` / `isValidSkillDescription`, and the constants `SKILL_NAME_PATTERN` / `SKILL_NAME_MAX` / `SKILL_DESCRIPTION_MAX`, in `packages/core/src/agentic/skills.ts`, so a malformed `SKILL.md` is rejected at discovery from the contract itself (FR-022, FR-004; covered by `packages/core/test/agentic.test.ts` "open-standard manifest validation").

- **T049** `[x]` [P] Ship the `@ever-zero/core` Memory / Tools / Loop / Gate helper surfaces — `MemoryOp`/`MEMORY_OPS`/`isMemoryOp`/`MemoryRole`/`MEMORY_ROLE` (memory.ts); `isStopTool`/`isExecutableTool`/`isToolDef` (tools.ts); `stepCountIs`/`hasToolCall`/`isLoopFinished`/`DEFAULT_STEP_COUNT`/`defaultStopCondition`/`isValidStepCount`/`isStopCondition`/`resolveStopCondition` (loop.ts); `PolicyGateHook`/`ALLOW`/`deny`/`isAllowed`/`ALLOW_ALL_GATE` (gate.ts) (FR-023, FR-024, FR-025, FR-026; covered by `packages/core/test/agentic.test.ts`).

- **T050** `[x]` [P] Ship the `@ever-zero/plugin` authoring helpers — `defineSkill` / `defineTool` (typed identities with authoring-time shape validation), `TOOL_SOURCES`, `AgenticGenOpts`, and the vendor-free `StopCondition` builders, in `packages/plugin/src/agentic.ts` (FR-027; covered by `packages/plugin/test/agentic-primitives.test.ts`).

- **T051** `[x]` [P] Ship the `@ever-zero/catalog` typed lookup/ranking API — the Skills-catalog reader API (`listSkills`/`recommendSkills`/`findSkill`/`rankSkills`/`compareSkillsByRank`/`skillsByFamily`/`vendorSkills`/`skillManifest`/… and the `RankTier`/`RANK_TIER_ORDER`/`RANK_SCORE` editorial ranking seam) and the extension-catalog reader API (`listExtensionRows`/`findExtensionRow`/`extensionRowsByShape`/`providerRows`/`contributionRows`/`contributionRowFamilies`), in `packages/plugins/catalog/src/skills-catalog.ts` + `extension-catalog.ts` (FR-028, FR-018, FR-019; covered by the catalog tests). The ranking signal stays the R4 `[NEEDS CLARIFICATION]` (editorial today, swappable to eval-driven via the score map).

- **T052** `[x]` Ship the `0 add <skill>` install helper — `installSkill` / `planSkillInstall` / `renderSkillMarkdown` over an injected `SkillFileSink` (no `node:fs` in the package), idempotent (`force`) with `dryRun`, validating the level-1 manifest before writing a `.ever/skills/<name>/SKILL.md` **fact** (never baked code), with the registry fetch of levels 2/3 surfaced as `InstallSkillResult.bodyPending` (`TODO(M2)`), in `packages/plugins/catalog/src/install.ts` (FR-028, §72.8, catalog.policy.md R1–R3; covered by `packages/plugins/catalog/test/install.test.ts`). The `0 add` verb UX itself stays 005-cli-verbs.

- **T053** `[x]` [P] Document the runner render-tier default budget — `DEFAULT_MAX_STEPS = 8` and `toAiStopWhen(stopWhen, fallbackSteps)` / `stopAfter()` in `packages/plugins/provider-ai-sdk/src/tool-loop.ts`: a tighter, additive render-tier fallback than core's documented `stepCountIs(20)`, clamping non-finite/negative hand-built budgets so the loop is always bounded; the render layer MUST still set `stopWhen` explicitly (FR-013, FR-025, NFR-005; research.md R-D; covered by `provider-ai-sdk/test/agentic-loop.test.ts`).

- **T054** `[x]` [P] Ship the `@ever-zero/catalog` package-name resolver — `resolveCatalogPackage` / `resolveCatalogPackageOrThrow` / `isCatalogPackageAlias` / `catalogPackageAliases` / `catalogPackageMap` / `catalogPackages` in `packages/plugins/catalog/src/resolve.ts` (re-exported from the package barrel `src/index.ts`): the curated short-name → REAL published `@ever-zero/*` package map the CLI's `0 add` / `0 remove` consult, because the friendly verb name and the published package name do NOT line up by a single `ever-plugin-<name>` prefix rule (`ui` → `@ever-zero/plugin-ui`, `mcp` → `@ever-zero/proto-mcp`, `rest` → `@ever-zero/proto-rest`, `ai-sdk` → `@ever-zero/provider-ai-sdk`, …). An already-qualified reference passes through unchanged; an unknown name returns `undefined` (additive — the caller keeps its `ever-plugin-<name>` fallback); a catalogued *skill* name is NOT a package alias (skills route to `.ever/skills/`, packages to the registry). Creds-free DATA only — no IO/network (Principle 9, FR-029, catalog.policy.md R7/R8; covered by `packages/plugins/catalog/test/resolve.test.ts`). The `0 add`/`0 remove` verb UX stays 005-cli-verbs.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T006 precede all of Phase B and C. T007 (fixtures) depends on T005 (agentic stub exports) and gates the integration test T024.
- **TDD ordering:** every Phase B test (T008–T024) is authored *red* before its Phase C counterpart. Specifically: T008→T030, T009→T031, T010/T011/T012→T025, T013/T014→T026, T015/T016/T017→T027, T018/T019→T028, T020→T029, T021→T032, T022→T033, T023→T034, T024→{T030,T031,T028,T029} (the integration walkthrough).
- **`@ever-zero/core` shape chain:**
  - T025 (skills), T026 (memory), T027 (tools) are the leaf shapes — independent of each other.
  - T028 (loop) depends on T025–T027 (the refs the loop carries).
  - T029 (gate hook) depends on T025–T027.
  - T030 (`GenOpts`/`AgentProvider`) depends on T025–T028.
  - T031 (grounding-separate + barrel re-export) depends on T030.
- **Plugin points after core shapes:** T032 (`SkillPoint`/`ToolPoint`) depends on T025 + T027 (the `SkillRef`/`ToolDef` types).
- **Catalogs after core shapes:** T033 (Skills catalog) depends on T025; T034 (extension catalog) depends on T027. Both are otherwise independent of the loop.
- **Integration after core:** T035 depends on T025; T036 depends on T028 + T029; T037/T038 are doc seams over T028/T030; T039 (workspace wiring) can land once all three packages compile (after T031 + T032 + T034) but before the full suite runs green.
- **Polish last:** T040–T046 depend on a green Phase C/D (the modules they document, profile, or audit must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001/T002 package manifests exist):**
```
T003 [P]  packages/catalog/tsconfig.json
T004 [P]  vitest configs (catalog + confirm core/plugin)
T005 [P]  packages/core/src/agentic/* stubs
T006 [P]  packages/catalog/src/* + skills/extensions index stubs
```
Different files, no shared state — run together.

**Batch 2 — Tests-first, written red in parallel (after T006 + T007):**
```
T008 [P]  core/test/genopts.test.ts
T009 [P]  core/test/grounding-separate.test.ts
T010 [P]  core/test/skills-disclosure.test.ts
T011 [P]  core/test/skill-manifest.test.ts
T012 [P]  core/test/skills-facts.test.ts
T013 [P]  core/test/memory-interface.test.ts
T014 [P]  core/test/memory-role.test.ts
T015 [P]  core/test/tools-sources.test.ts
T016 [P]  core/test/tools-output.test.ts
T017 [P]  core/test/mcp-separation.test.ts
T018 [P]  core/test/loop-budget.test.ts
T019 [P]  core/test/prepare-step.test.ts
T020 [P]  core/test/gate-hook.test.ts
T021 [P]  plugin/test/agentic-points.test.ts
T022 [P]  catalog/test/skills-catalog.test.ts
T023 [P]  catalog/test/extension-catalog.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T024 follows once these exist.)

**Batch 3 — Independent core leaf shapes (after T007 fixtures, before the loop wires them):**
```
T025      core/src/agentic/skills.ts   (blocks T028/T032/T033)
T026 [P]  core/src/agentic/memory.ts
T027 [P]  core/src/agentic/tools.ts    (blocks T028/T032/T034)
```
T026 has no downstream sibling dependency; T025/T027 converge at T028 (the loop) and feed the points/catalogs.

**Batch 4 — Catalogs + points in parallel (after T025/T027):**
```
T032 [P]  plugin/src/points.ts
T033 [P]  catalog/src/skills.ts + skills/index.yaml
T034 [P]  catalog/src/extensions.ts + extensions/index.yaml
```
Distinct packages/files; no shared state.

**Batch 5 — Polish (after Phase C/D green):**
```
T040 [P]  package READMEs
T041 [P]  core/test/optional-zero-cost.test.ts
T042 [P]  core/test/disclosure-budget.test.ts
T043 [P]  core/test/trust-boundary.test.ts
T044 [P]  negative-type CI hook
T045 [P]  NEEDS-CLARIFICATION TODOs
T046 [P]  core/test/no-vendor.test.ts
```
