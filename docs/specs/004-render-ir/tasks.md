# Tasks: Presentation: json-render IR, catalog & renderers

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: `packages/render-engine` (`@ever-zero/render-engine` — **Layer 1**: the `defineCatalog` API, `catalog.prompt()` guardrail, the plain-JSON IR, validation, repair/fallback, streaming heal, audience projection, the `json-render` adapter wrap point, and the `RenderEngineRef` provider socket) and `packages/plugins/kit-html` (`@ever-zero/kit-html` — **Layer 2**: the DEFAULT renderer that lowers the one IR to inert HTML + Solid signal islands, output modes, and kit assets, exposed behind `RendererRef`), plus the interop scaffold `packages/plugins/render-a2ui` (`@ever-zero/render-a2ui` — IR→A2UI translator, boundary-only). The `kit-solid` / `kit-react` / `kit-lit` renderers beyond their `RendererRef` registration point, the constrained-decode backend, the Oxc/Tier-3 code path, the cache pipeline, and the Web-Worker sandbox/policy gate live in other features and are out of scope here.
>
> **v2 scope (T051–T060):** this feature additionally (a) accepts a typed **execution `Placement`** (`'server/edge'|'vercel-sandbox'|'governed-client'`) as a *lowering input* the policy gate decides — the *decision*, the `clientExecution` profile, the Vercel-Sandbox microVM, and the governed-client Worker/QuickJS-WASM boundary stay in [026-client-execution-tier](../026-client-execution-tier/spec.md) over [016-policy-gate](../016-policy-gate/spec.md); and (b) adds the **fourth audience projection**, `agent-mcp-apps`, lowering the one IR to an inert MCP-Apps `ui://` (`text/html;profile=mcp-app`, SEP-1865) bundle — the SEP-1865 resource registration, `_meta.ui.*` tool wiring, visibility policy, and `_meta.ui.csp` derivation stay in [025-mcp-apps-projection](../025-mcp-apps-projection/spec.md) / `@ever-zero/proto-mcp-apps`. Both keep the json-render IR + Solid default unchanged: one catalog, one IR, no re-planning, and the **human** surface stays iframe-free (the MCP-Apps iframe is the foreign host's, per SEP-1865; §9.4 scope note, §36, §58.2).
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish. Package names follow the repo convention `@ever-zero/*` (the `@repo/*` in quickstart.md is a sketch). `packages/*` tsconfigs extend `../../tsconfig.base.json`; `packages/plugins/*` extend `../../../tsconfig.base.json`.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green.

---

## Implementation status (as shipped — additive; NO task removed or renumbered)

The feature shipped in ONE package, **`@ever-zero/kit-html`** (`packages/plugins/kit-html`), rather than the three planned packages. Status legend used below: **[x] done**, **[~] done-but-relocated/reshaped** (the behaviour shipped, at a different path or in a different form than the task's literal file), **[deferred]** (not yet built), **[moot]** (premise no longer applies). All file paths in tasks T001–T060 that say `packages/render-engine/...` or `packages/plugins/render-a2ui/...` should be read against this mapping (see plan.md "AS-SHIPPED ALIGNMENT"):

| Task(s) | Status | As shipped |
|---|---|---|
| T001 (`@ever-zero/render-engine` manifest, pin json-render) | [moot] | No separate engine package and no `json-render` dep; engine ships in `@ever-zero/kit-html` (research G1/G2, FR-024/FR-026). |
| T002 (`@ever-zero/kit-html` manifest) | [~] | Shipped as `packages/plugins/kit-html/package.json` (deps: `@ever-zero/core`, `@ever-zero/plugin`, `zod`; NO `@json-render/solid`). |
| T003 (`@ever-zero/render-a2ui` manifest) | [deferred] | A2UI translator not built (FR-014 note, research G2). |
| T004–T006 (tsconfig/vitest scaffolding) | [~] | `kit-html/tsconfig.json` + vitest; one package, not three. |
| T007–T008 (src stubs) | [~] | Real modules shipped under `kit-html/src/{catalog,ir,engine,renderer,output-mode,projection,policy,plugin}`. |
| T009 (fixtures) | [~] | In-test fakes + `defaultCatalog` (`src/catalog/default-catalog.ts` mirrors the careers catalog); tests in `src/__tests__/kit-html.test.ts`. |
| T010 (catalog + guardrail test) | [x] | `defineCatalog`/`buildGuardrail`; tested (Acceptance 1). |
| T011 (validate test) | [x] | `validatePlan`: off-catalog/prop-invalid/structural; tested. |
| T012 (stream-heal test) | [x] | `streamPlan` heal-on-partial + JSON-Patch; tested (Acceptance 6). |
| T013 (repair test) | [x] | `repairOrFallback`/`safeTemplate`; node-level degrade then root fallback; tested (Acceptance 7). |
| T014–T015 (projection + golden) | [x] | `project`/`projectJson`/`projectMarkdown`; deterministic; tested. (Golden uses determinism assertions, not `toMatchFileSnapshot` files.) |
| T016 (adapter-boundary audit) | [moot] | No `json-render` to confine (research G1). |
| T017–T020 (kit-html lower/islands/output-mode/kit-assets tests) | [x] | `renderHtml`/`createRenderer`/output-mode seam/`kitVersion`; tested (Acceptance 3/8, R6). |
| T021 (renderer-swap test) | [~] | Swap *mechanism* exercised via factories; React/Lit renderer packages are follow-ons. |
| T022 (A2UI translate test) | [deferred] | With T003. |
| T023 (engine-api integration test) | [x] | `createRenderEngine`/`asCoreRenderEngine` end-to-end; tested. |
| T024 (json-render adapter + version) | [moot] | research G1; re-activates on adoption (FR-024). |
| T025 (IR types) | [~] | `src/ir/ir-types.ts` (+ `from-core.ts` bridge). |
| T026–T027 (catalog + prompt) | [x] | `src/catalog/{define-catalog,catalog,prompt}.ts`. |
| T028 (validate) | [x] | `src/engine/validate.ts` (sync + `validatePlanAsync`). |
| T029 (stream) | [x] | `src/engine/stream.ts`. |
| T030 (repair) | [x] | `src/engine/repair.ts`. |
| T031 (project-json/markdown) | [~] | Combined in `src/engine/project.ts`. |
| T032 (engine surface + index) | [~] | `src/engine/render-engine.ts` + `src/index.ts`. |
| T033–T037 (renderer core/islands/output-mode/kit-assets/registration) | [~] | `src/renderer/{renderer,render-html,escape,kit-assets}.ts` + `src/output-mode/*` + `src/plugin/kit-html-plugin.ts`. Islands = declarative hook points (hydration runtime is a sibling plugin, research G3). |
| T038 (A2UI translator impl) | [deferred] | With T003. |
| T039–T043 (kernel wiring / human-html delegation / kit-option validation / runtime-install test / workspace) | [~] | Plugin binds `RenderEngineRef` + `RenderKitPoint` (`src/plugin/kit-html-plugin.ts`); `kit-assets`/`kitVersion`; package in the workspace. |
| T044–T050 (READMEs / no-iframe / TTFB / bi-modal / adapter-pin CI / clarif TODOs / A2UI audit) | [~]/[moot] | No-iframe + bi-modal + determinism asserted in `kit-html.test.ts`; adapter-pin CI [moot] (G1); A2UI audit [deferred] (G2); clarifications recorded as TODO comments + research. |
| T051 (contract/data-model: add `Placement` + `'agent-mcp-apps'`) | [~] | Realized as SEPARATE seams instead of a `lower({placement})` arg + a fourth `Audience` (FR-025; contract/data-model now document both). |
| T052 (v2 stub files) | [~] | `src/policy/placement.ts` + `src/projection/mcp-apps.ts` shipped as real modules. |
| T053 (placement test) | [x] | `createPlacementDecider` decisions tested (Acceptance 10/11; renderer placement-agnostic so artifact identity is trivial). |
| T054–T055 (MCP-Apps projection + golden) | [x] | `projectMcpApp` tested (Acceptance 12/13; deterministic; no iframe; fail-closed CSP). |
| T056 (placement fixtures) | [x] | In-test `STRICT_PLACEMENT`/caps/`req` fixtures. |
| T057 (engine placement threading) | [~] | Placement is decided by `createPlacementDecider` (policy gate), not threaded through `lower`; the engine stays placement-agnostic (stronger). |
| T058 (MCP-Apps projection impl) | [x] | `src/projection/mcp-apps.ts`. |
| T059 (renderer placement handling) | [~] | No renderer placement branch needed (transparent); the decider owns deny/no-runtime fallback. |
| T060 (seam wiring + v2 guardrails) | [~] | `@ever-zero/proto-mcp-apps` consumes the seam; no-iframe asserted; 004↔025 one-directional (see G4 for the consolidation follow-up). |

> The detailed per-task entries below are unchanged (kept for traceability). New follow-up tasks added by this docs pass are **T061–T064** at the end.

---

## Phase A — Setup (package.json, tsconfig, deps, scaffolding)

- **T001** Create the `@ever-zero/render-engine` package manifest at `packages/render-engine/package.json` — name `@ever-zero/render-engine`, `type: module`, `exports` → `./src/index.ts` (types `./dist/index.d.ts`); dependencies: `json-render` **pinned to the `0.19.x` line** (D5, NFR-008), `zod`, `@standard-schema/spec`; `@ever-zero/plugin` + `@ever-zero/core` as workspace/type deps only (for the `RenderEngineRef`/`RendererRef` provider tokens); `vitest` devDep; `scripts` for `build`/`typecheck`/`test`. The ONLY package allowed to depend on `json-render` (FR-017, NFR-008, plan "Project Structure").

- **T002** [P] Create the `@ever-zero/kit-html` package manifest at `packages/plugins/kit-html/package.json` — name `@ever-zero/kit-html`, `type: module`, `exports` → `./src/index.ts`; dependencies: `@json-render/solid` (the Solid renderer binding) and `@ever-zero/render-engine` (`workspace:*`); `@ever-zero/plugin` + `@ever-zero/core` as workspace/type deps; `vitest` devDep. NO direct `json-render` import — it consumes the engine via `@ever-zero/render-engine` (D2, NFR-003, plan "Project Structure").

- **T003** [P] Create the `@ever-zero/render-a2ui` package manifest at `packages/plugins/render-a2ui/package.json` — name `@ever-zero/render-a2ui`, `type: module`, `exports` → `./src/index.ts`; dependencies: `@ever-zero/render-engine` (`workspace:*`) and `a2ui` **pinned to the `0.9.x` line** (boundary-only, D5/D4, NFR-008). Assert it is NOT a `RenderEngineRef` provider (FR-014, NFR-003).

- **T004** [P] Add `packages/render-engine/tsconfig.json` extending `../../tsconfig.base.json` with `strict: true`, `exactOptionalPropertyTypes: true`, and `composite` project refs to `../plugin` and `../core` (types only) — strict mode is load-bearing for the typed catalog/IR contract (`contracts/render-engine.contract.ts`).

- **T005** [P] Add `packages/plugins/kit-html/tsconfig.json` and `packages/plugins/render-a2ui/tsconfig.json`, each extending `../../../tsconfig.base.json` with `strict: true` and a project reference to `../../render-engine` (types only), so each plugin imports the engine's `UIPlan`/`Catalog`/`RendererRef` types without re-importing `json-render` (D2, D5).

- **T006** [P] Add `packages/render-engine/vitest.config.ts`, `packages/plugins/kit-html/vitest.config.ts`, and `packages/plugins/render-a2ui/vitest.config.ts` wiring Vitest over each package's `test/` directory, with golden-snapshot support (`toMatchFileSnapshot`) for the determinism + lowering tests (NFR-001) and a separate `tsc --noEmit` typecheck script.

- **T007** [P] Add the empty source-tree scaffolding for `@ever-zero/render-engine` — create stub files (exporting `{}` / `throw new Error('not implemented')`) at `packages/render-engine/src/index.ts`, `catalog/{define-catalog,catalog,prompt}.ts`, `ir/{ir-types,validate,repair,stream}.ts`, `adapter/{json-render-adapter,version}.ts`, `provider/render-engine-ref.ts`, `projection/{project-json,project-markdown}.ts`, so Phase B tests compile and fail (plan "Project Structure").

- **T008** [P] Add the empty source-tree scaffolding for `@ever-zero/kit-html` — stub files at `packages/plugins/kit-html/src/index.ts`, `renderer.ts`, `hydrate-islands.ts`, `output-mode.ts`, `kit-assets.ts` — and for `@ever-zero/render-a2ui` — stub files at `packages/plugins/render-a2ui/src/index.ts`, `ir-to-a2ui.ts` — each a typed stub that throws `not implemented`, so Phase B renderer/translator tests compile and fail.

- **T009** Add the shared test fixtures used across the suite under `packages/render-engine/test/fixtures/` — port `contracts/catalog.schema.ts` into `careers-catalog.ts` (the `defineCatalog` careers kit) and `plans.ts` (`validPlan`, `offCatalogPlan` referencing `CarouselOfDoom`, `partialPlan` with a `_partial` JobsBoard), plus `streaming-chunks.ts` (an ordered list of JSON-Patch-style chunks that progressively build `validPlan`, including a truncated-mid-component tail), `bad-props-plan.ts` (a node whose props fail the Zod schema → `reason: 'prop-invalid'`), and `kit-assets/` (`theme.json`, `styles.css`, `Hero.css`, `effects.js` mirroring quickstart §10). Depends on T007 type stubs being import-resolvable.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Catalog & guardrail tests

- **T010** [P] Write `packages/render-engine/test/catalog.test.ts` — `defineCatalog(spec)` returns a `Catalog` whose `components`/`actions` are exactly the declared set, with unique names and each `ComponentDef.props` a Standard Schema (FR-001, data-model "Catalog" Validation). Then assert `catalog.prompt()` returns a `GenerationGuardrail` whose `text` enumerates **exactly** `Hero`, `JobsBoard`, `JobCard` and their typed props and **nothing outside the catalog** (a name not in the catalog MUST NOT appear), and whose `catalogVersion` matches (FR-002, NFR-001, acceptance #1, quickstart §1–2). Must fail (stub throws).

### IR validation tests

- **T011** [P] Write `packages/render-engine/test/validate.test.ts` against the `ValidationResult` contract — `validate(validPlan, catalog)` → `{ ok: true, plan }`; `validate(offCatalogPlan, catalog)` → `{ ok: false, reason: 'off-catalog', node }` because `CarouselOfDoom` is not in `catalog.components` (FR-004, rule R1, acceptance #2, quickstart §3); `validate(badPropsPlan, catalog)` → `{ ok: false, reason: 'prop-invalid' }` when a node's props fail its `ComponentDef.props` Zod schema (rule R2). Must fail.

### Streaming heal tests

- **T012** [P] Write `packages/render-engine/test/stream-heal.test.ts` — `stream(chunks, catalog)` is an `AsyncIterable<UIPlan>` yielding **progressively more complete** snapshots; a `_partial` JobsBoard arriving with only `heading` exposes that field and does **not** block the Hero/siblings (FR-006, rule R4, acceptance #6, quickstart §7); a stream **truncated mid-component** still yields a usable last snapshot rather than throwing (edge case "truncated mid-component", NFR-007). Must fail.

### Repair / fallback tests

- **T013** [P] Write `packages/render-engine/test/repair.test.ts` — `repairOrFallback(brokenPlan, catalog)` returns a plan that **passes** `validate`, so a subsequent `project(...)` never emits a broken render (FR-005, rule R5, acceptance #7, quickstart §8). Encode the open `[NEEDS CLARIFICATION]` (node-level degradation vs whole-plan safe-template fallback) as a TODO/`test.todo` pending Governance (research.md open item 1). Must fail.

### Audience projection tests

- **T014** [P] Write `packages/render-engine/test/projection.test.ts` — from **one** `validPlan`, `project(plan, 'human-html')`, `project(plan, 'agent-json')`, and `project(plan, 'agent-markdown')` each return `{ audience, body }` deriving from the same plan **without re-planning**; the JSON body round-trips to the IR, the Markdown body lists the rendered components, and the three are mutually consistent (FR-012, NFR-002, rule R7, acceptance #5, quickstart §6). Must fail.

- **T015** [P] Write the determinism golden test `packages/render-engine/test/projection.golden.test.ts` — for a fixed `meta:{intent,dataVersion,seed}` the `human-html`/`agent-json`/`agent-markdown` projections match committed golden snapshots byte-for-byte; re-running with the same inputs yields identical output (NFR-001, Constitution P3, plan "Determinism gate"). Must fail.

### Adapter-boundary test

- **T016** [P] Write `packages/render-engine/test/adapter-boundary.test.ts` — a static-import audit asserting that **only** `src/adapter/json-render-adapter.ts` imports `json-render`, and that `src/adapter/version.ts` pins the supported range to the `0.19.x` line (FR-017, NFR-008, D5, plan "Adapter boundary verified"). Must fail until the adapter exists and the audit passes.

### Renderer (`kit-html`) tests

- **T017** [P] Write `packages/plugins/kit-html/test/lower.golden.test.ts` — `lower(validPlan, 'app')` returns `{ html, hydrate }` where `html` is **inert** (no `<script>` for non-interactive nodes) and contains **no `<iframe>` anywhere** (FR-009, NFR-005, acceptance #3, quickstart §4); the HTML matches a committed golden snapshot; the `Hero`/`JobCard` markup is static. Must fail.

- **T018** [P] Write `packages/plugins/kit-html/test/islands.test.ts` — `hydrate` lists **only** the plan-marked-interactive nodes (`JobsBoard`, which carries an `InteractivityMark`), never `Hero`/`JobCard` (islands model, FR-011, rule R3, acceptance #3, quickstart §4); `supports('Hero')` etc. return the renderer's component coverage (the renderer-portability/unsupported-fallback `[NEEDS CLARIFICATION]` recorded as `test.todo`, research.md open item 2). Must fail.

- **T019** [P] Write `packages/plugins/kit-html/test/output-mode.test.ts` — `lower(validPlan, 'site')` emits zero islands (static), `lower(validPlan, 'app')` hydrates the marked islands, and `lower(validPlan, 'mobile')` lowers the same plan to the wrapped/native shell; `site` vs `app` differ **only by hydration level** off the same plan (FR-013, acceptance #8, quickstart §9, data-model "OutputMode"). Must fail.

- **T020** [P] Write `packages/plugins/kit-html/test/kit-assets.test.ts` — `lower(validPlan, 'app', { theme, styles:[stylesCss, heroCss], effects:[effectsJs] })` themes the output while it **still validates against the catalog schemas**; the effective `kitVersion = hash(catalog + assets)` so changing `Hero.css` changes `kitVersion` (FR-016, NFR-006, edge case §58.1, acceptance/quickstart §10). Must fail.

### Renderer-swap integration test

- **T021** Write `packages/plugins/kit-html/test/renderer-swap.test.ts` — lower the **same** `validPlan` through the `kit-html` `Renderer` and through a stub `kit-react`/`kit-lit` `Renderer` (a minimal in-test impl of the `RendererRef` contract) and assert the **catalog, the IR plan, and the route inputs are byte-identical** across renderers — only the `RendererRef` token changed (FR-008, FR-010, NFR-003, acceptance #4, quickstart §5). Depends on the fixtures (T009). Must fail.

### A2UI interop (boundary-only) tests

- **T022** [P] Write `packages/plugins/render-a2ui/test/translate.test.ts` — `toA2UI(validPlan)` produces an A2UI v0.9 wire payload at the boundary; assert the package **does not** register a `RenderEngineRef` and the core IR handed in is still json-render (`validPlan` unchanged) (FR-014, NFR-003, acceptance #9, quickstart §11, D4). Must fail.

### Engine-API integration test

- **T023** Write `packages/render-engine/test/engine-api.test.ts` end-to-end against `contracts/render-engine.contract.ts` — construct the `RenderEngine` (token `'RenderEngineRef'`) and walk the full quickstart: `defineCatalog` → `catalog.prompt()` → `stream(chunks)` heal → `validate` → `repairOrFallback` on the bad plan → `project` to all three audiences, exercising the documented `ValidationResult` shapes (FR-001–FR-006, FR-012, full quickstart §1–8). Depends on the fixtures (T009) and all unit specs (T010–T022) existing red.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### `@ever-zero/render-engine` adapter + IR types (no renderer dependency — implement first)

- **T024** Implement the single `json-render` wrap point in `packages/render-engine/src/adapter/json-render-adapter.ts` and the pinned range in `packages/render-engine/src/adapter/version.ts` — re-export the json-render primitives the engine needs (catalog construction, JSON-Patch stream parsing) through Ever Zero-side types so no other module imports `json-render` directly; `version.ts` asserts the `0.19.x` supported range (FR-017, NFR-008, D5). Makes T016 green. No test of its own beyond the boundary audit.

- **T025** [P] Implement the IR types in `packages/render-engine/src/ir/ir-types.ts` — `UIPlan`, `UINode`, `InteractivityMark`, `DataBinding` (with `_partial`) per `contracts/render-engine.contract.ts` + data-model "UIPlan/UINode". Pure types; consumed across the engine and both renderers.

### `@ever-zero/render-engine` catalog + engine modules

- **T026** Implement the catalog in `packages/render-engine/src/catalog/catalog.ts` and `packages/render-engine/src/catalog/define-catalog.ts` — `defineCatalog(spec)` returns a `Catalog` (`id`, `version`, `components`, `actions`, `prompt()`), validating unique component/action names and that each `props`/`input` is a Standard Schema (FR-001, data-model "Catalog"/"ComponentDef"/"ActionDef"), constructed through the adapter (T024). Makes the `defineCatalog` half of T010 green. Depends on T024, T025.

- **T027** Implement the guardrail in `packages/render-engine/src/catalog/prompt.ts` — `catalog.prompt()` derives a `GenerationGuardrail` whose `text` enumerates exactly the catalog's components and typed props (and nothing else) and carries `catalogVersion` (FR-002, NFR-001, data-model "GenerationGuardrail"). Makes the `prompt()` half of T010 green. Depends on T026.

- **T028** Implement IR validation in `packages/render-engine/src/ir/validate.ts` — `validate(plan, catalog)` walks the tree; an off-catalog `UINode.component` → `{ ok:false, reason:'off-catalog', node }` (rule R1); props failing `ComponentDef.props` → `{ ok:false, reason:'prop-invalid' }` (rule R2); otherwise `{ ok:true, plan }`, per the `ValidationResult` contract (FR-004). Makes T011 green. Depends on T025, T026.

- **T029** Implement streaming heal in `packages/render-engine/src/ir/stream.ts` — `stream(chunks, catalog)` incrementally applies JSON-Patch-style chunks (via the adapter) yielding progressively more complete `UIPlan` snapshots; a `_partial` node surfaces its known fields without blocking siblings; a truncated tail yields a usable last snapshot (FR-006, NFR-007, rule R4). Makes T012 green. Depends on T024, T025.

- **T030** Implement repair/fallback in `packages/render-engine/src/ir/repair.ts` — `repairOrFallback(plan, catalog)` returns a plan that passes `validate`, repairing where possible and otherwise substituting a safe hand-written kit template so a broken render is never delivered (FR-005, rule R5). Wire the node-level-vs-whole-plan granularity behind a documented seam pending the `[NEEDS CLARIFICATION]` (research.md open item 1). Makes T013 green. Depends on T028.

- **T031** [P] Implement audience projection in `packages/render-engine/src/projection/project-json.ts` and `packages/render-engine/src/projection/project-markdown.ts` — pure functions from one validated `UIPlan` to `{ audience, body }` for `agent-json` and `agent-markdown`, never re-planning (FR-012, NFR-002, rule R7). Depends on T025.

- **T032** Implement the engine surface in `packages/render-engine/src/provider/render-engine-ref.ts` and the public entry `packages/render-engine/src/index.ts` — the `RenderEngine` object (`token: 'RenderEngineRef'`) wiring `validate`/`stream`/`repairOrFallback`/`project` (including the `human-html` projection seam handed to a `RendererRef`), and re-exporting `defineCatalog`, the IR/contract types, and the `RenderEngineRef` provider token from `index.ts` (FR-007, FR-012, FR-015, contract `RenderEngine`). Makes T014 + T015 + T023 green. Depends on T026–T031.

### `@ever-zero/kit-html` renderer (Layer 2)

- **T033** Implement the renderer core in `packages/plugins/kit-html/src/renderer.ts` — `lower(plan, mode, kit?)` returning `{ html, hydrate }`: inert HTML for the tree, no `<iframe>` ever, with the `Renderer` shape (`token:'RendererRef'`, `name:'kit-html'`, `supports()`) per the contract (FR-009, NFR-005, contract `Renderer`). Consumes `@ever-zero/render-engine` IR types only. Makes T017 green. Depends on T025/T032 (engine types).

- **T034** Implement islands hydration in `packages/plugins/kit-html/src/hydrate-islands.ts` — emit a hydration descriptor for **only** the plan-marked-interactive nodes (`InteractivityMark`), lowering them to Solid signal islands via `@json-render/solid`; non-interactive nodes stay static (FR-011, rule R3, §61). Makes T018 green. Depends on T033.

- **T035** [P] Implement output modes in `packages/plugins/kit-html/src/output-mode.ts` — `site` (zero islands), `app` (hydrate marked islands), `mobile` (wrapped/native shell), all lowering the **same** plan at different hydration levels (FR-013, data-model "OutputMode"). Makes T019 green. Depends on T033, T034.

- **T036** [P] Implement kit-asset consumption in `packages/plugins/kit-html/src/kit-assets.ts` — apply `theme`/`styles`/`effects`/`snippets` to the lowered output while it still validates against the catalog; compute `kitVersion = hash(catalog + assets)` so an asset change invalidates the cache key (FR-016, NFR-006, §58.1, edge case). Makes T020 green. Depends on T033.

- **T037** Implement the renderer registration entry in `packages/plugins/kit-html/src/index.ts` — `definePlugin`-register the `kit-html` `RendererRef` (default) wiring `renderer.ts` + `output-mode.ts` + `kit-assets.ts`, exporting `Renderer as KitHtml` so a project selects it by token in `ever.yml` with no core change (FR-008, FR-010, Constitution P9, quickstart §4–5). Makes T021 green. Depends on T033–T036.

### `@ever-zero/render-a2ui` interop translator (boundary-only)

- **T038** [P] Implement the IR→A2UI translator in `packages/plugins/render-a2ui/src/ir-to-a2ui.ts` and its registration in `packages/plugins/render-a2ui/src/index.ts` — `A2UITranslator` (`token:'A2UIInteropRef'`, `toA2UI(plan)`) producing a pinned A2UI v0.9 wire payload at the boundary; register as an interop translator, **NOT** a `RenderEngineRef` (FR-014, NFR-003, D4, contract `A2UITranslator`). Makes T022 green. Depends on T025/T032 (engine IR types).

---

## Phase D — Integration (wire into kernel/runtime/host as relevant)

- **T039** Register both provider sockets against the kernel's render-kit extension point — wire `RenderEngineRef` (from `@ever-zero/render-engine`) and `RendererRef` (`kit-html` default) as `definePlugin` provider registrations so the runtime selects engine + renderer by token from `ever.yml` (`render.engine: json-render`, `render.renderer: kit-html`), with discovery picking up a freshly installed renderer plugin and no core rebuild (Constitution P8/P9, §72.4, quickstart §5). Updates `packages/render-engine/src/index.ts` + `packages/plugins/kit-html/src/index.ts` to export their plugin manifests.

- **T040** Wire the `human-html` audience projection through the selected `RendererRef` in `packages/render-engine/src/provider/render-engine-ref.ts` — `project(plan, 'human-html')` delegates to the bound renderer's `lower(plan, mode)` so HTML and the JSON/Markdown agent projections derive from the **one** validated plan (FR-012, NFR-002, §75.2). Defines the engine↔renderer seam consumed at boot; tokens only, no vendor wiring.

- **T041** Validate kit options against the catalog at the renderer boundary in `packages/plugins/kit-html/src/kit-assets.ts` — before applying `KitAssets`, assert the post-asset output still validates against the catalog schemas (rule R6/§58.1) and fold the asset hash into `kitVersion`; expose `kitVersion` so the (out-of-scope) cache subsystem can use it as a key (NFR-006). Threads the engine's `validate` into the renderer path.

- **T042** Add the runtime-install seam test `packages/render-engine/test/runtime-install.test.ts` — prove that selecting a second renderer token (a freshly added `ever-plugin`-style `RendererRef` fixture) re-lowers the same catalog + IR through the lifecycle with **no engine change and no core rebuild** (Constitution P9, FR-008, acceptance #4, quickstart §5). Depends on T039/T040.

- **T043** Add the workspace wiring so all three packages build and test from the repo root — register `packages/render-engine`, `packages/plugins/kit-html`, and `packages/plugins/render-a2ui` in `pnpm-workspace.yaml` and the root `package.json` build/test/typecheck scripts (and `turbo.json` if/when present), confirming `@ever-zero/render-engine`, `@ever-zero/kit-html`, and `@ever-zero/render-a2ui` resolve from the workspace (quickstart prereqs). Touches root `package.json` / `pnpm-workspace.yaml`.

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- **T044** [P] Author `packages/render-engine/README.md` and `packages/plugins/kit-html/README.md` from `quickstart.md` — define a catalog, derive the guardrail, validate/stream/repair an IR plan, lower it via `kit-html` to inert HTML, project to JSON/Markdown, and swap the renderer token to React/Lit without changing the catalog or IR (FR-001–FR-013, quickstart §1–11). Docs-only.

- **T045** [P] Add the no-iframe / islands guardrail test `packages/plugins/kit-html/test/no-iframe.test.ts` — assert no lowering path in `kit-html` ever emits `<iframe>` and that the only hydrated nodes are island-marked, so the default path stays inert HTML + signal islands (NFR-005, Constitution P6, plan "No-iframe / islands gate"). Edge case / guardrail.

- **T046** [P] Add the streaming-TTFB perf assertion `packages/render-engine/test/stream-ttfb.test.ts` — instrument `stream()` so the shell/known parts flush on the first usable snapshot and a half-arrived component never blocks the first paint (FR-006, NFR-007, §60, plan "Streaming UX"). Perf / edge case. Depends on T029.

- **T047** [P] Add the bi-modal consistency property test `packages/render-engine/test/bimodal.test.ts` — for a corpus of valid plans, assert `human-html`, `agent-json`, and `agent-markdown` projections are derived from the identical validated plan (no field appears in one audience that was re-planned for another) (FR-012, NFR-002, Constitution P7, plan "Bi-modal gate"). Edge case.

- **T048** [P] Add the adapter-pin CI hook — a `typecheck`/lint step (root + `@ever-zero/render-engine`) that **fails the build if any module other than `adapter/json-render-adapter.ts` imports `json-render`**, or if `adapter/version.ts` drifts off the pinned `0.19.x` range, locking in the single-wrap-point invariant (FR-017, NFR-008, plan "Adapter boundary verified"). Touches `packages/render-engine/package.json` scripts + CI config.

- **T049** [P] Record the four open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — per-node repair-vs-fallback granularity (`packages/render-engine/src/ir/repair.ts`, T030/T013), catalog renderer-portability vs per-renderer unsupported-component fallback (`packages/plugins/kit-html/src/renderer.ts` `supports()`, T033/T018), the pinned upstream version range (`packages/render-engine/src/adapter/version.ts`, T024), and the render-engine package path (resolved to `packages/render-engine`, noted in its README) — each linked to research.md "Open clarifications". Docs/comments.

- **T050** [P] Final A2UI-boundary audit — a `packages/plugins/render-a2ui/test/no-core-ir.test.ts` (or lint rule) asserting `render-a2ui` never registers a `RenderEngineRef`, is not imported by `@ever-zero/render-engine`, and only translates at the boundary, so A2UI never becomes the core IR (FR-014, NFR-003, D4, plan "Project Structure"). Edge case / guardrail.

---

## Phase F — v2: execution placement (spec 026) + MCP-Apps `ui://` projection (spec 025)

> Same TDD discipline: F-tests (T053, T056) are authored *red* before their impl. These extend — never fork — the json-render IR + the `kit-html` Solid default. Add `Placement` and `'agent-mcp-apps'` to `contracts/render-engine.contract.ts` and the data-model first (T051) so the tests compile.

### Setup / contracts

- **T051** Extend `contracts/render-engine.contract.ts` and `data-model.md` — add `type Placement = 'server/edge' | 'vercel-sandbox' | 'governed-client'`, widen `RendererRef.lower(plan, mode, opts?)` so `opts` carries `placement` (default `'server/edge'`) and the `kit` assets, and add `'agent-mcp-apps'` to the `Audience` union returned by `project(plan, audience)` (FR-018, FR-021; plan "Phase 1 — Design"). Pure contract/data-model edit; unblocks the F tests and impl. Depends on the existing contract (T032 surface shape).

- **T052** [P] Add the v2 stub source files so the F tests compile and fail — `packages/render-engine/src/placement/placement.ts` (the `Placement` type + the lowering-input shape), `packages/render-engine/src/projection/project-mcp-apps.ts`, and `packages/plugins/kit-html/src/placement.ts` — each a typed stub that throws `not implemented`. Mirrors the new plan "Project Structure" entries.

### Tests first (red)

- **T053** [P] Write `packages/plugins/kit-html/test/placement.test.ts` — `lower(validPlan, 'app', { placement })` returns a **byte-identical** artifact for `placement: 'server/edge'`, `'vercel-sandbox'`, and `'governed-client'` (placement is transparent to the rendered artifact — FR-019, NFR-010, acceptance #10); and `lower(validPlan, 'app', { placement: 'governed-client', clientExecution: 'deny' })` (or with no client runtime) **falls back to server/edge** and emits no client-executed output, asserting `governed-client` is never the fallback-of-record (FR-018, FR-020, acceptance #11, §58.2). Assert **no `<iframe>`** appears at any placement. Must fail (stub throws).

- **T054** [P] Write `packages/render-engine/test/project-mcp-apps.test.ts` — `project(validPlan, 'agent-mcp-apps')` returns `{ audience: 'agent-mcp-apps', body }` where `body` is an inert `text/html;profile=mcp-app` bundle derived from the **same** `validPlan` with **no re-planning** (round-trips against the same catalog as the `human-html`/`agent-json`/`agent-markdown` projections — FR-021, acceptance #12, §36); assert the bundle itself contains **no `<iframe>`** (the host supplies the sandbox — FR-022, acceptance #13) and that this package does **not** register a SEP-1865 resource / `_meta.ui.*` (that is spec 025 — FR-023). Must fail.

- **T055** [P] Extend the determinism golden test `packages/render-engine/test/projection.golden.test.ts` to add the fourth projection — for a fixed `meta:{intent,dataVersion,seed}` the `agent-mcp-apps` projection matches a committed golden snapshot byte-for-byte (NFR-001, Constitution P3). Must fail until T058. (Touches the existing T015 file; not `[P]` with T015's other edits.)

- **T056** [P] Extend the fixtures `packages/render-engine/test/fixtures/plans.ts` (or a new `placement-fixtures.ts`) with the placement/clientExecution inputs (`denyProfile`, `noRuntime`, `allowWorker`) and the expected fourth-projection golden, reusing `validPlan` — no new catalog (Constitution P7; depends on T009 fixtures). Must be import-resolvable before T053/T054 run.

### Implementation (green)

- **T057** Implement placement threading in `packages/render-engine/src/placement/placement.ts` and wire it through `packages/render-engine/src/provider/render-engine-ref.ts` — `lower(plan, mode, { placement, ... })` passes `placement` to the bound `RendererRef` unchanged; the engine never *decides* placement (it is the gate's, spec 026). Update `packages/render-engine/src/index.ts` re-exports. Makes the engine half of T053 green. Depends on T051, T052, T032.

- **T058** Implement the MCP-Apps projection in `packages/render-engine/src/projection/project-mcp-apps.ts` and wire `'agent-mcp-apps'` into `project(...)` in `packages/render-engine/src/provider/render-engine-ref.ts` — lower the one validated `UIPlan` to an inert `text/html;profile=mcp-app` `ui://` bundle (reusing the same inert-HTML lowering as the human path, no re-planning, no second catalog), exposing it as the fourth audience so spec 025's `@ever-zero/proto-mcp-apps` consumes this seam (FR-021–FR-023, §36). Makes T054 + T055 green. Depends on T051, T052, T031/T032.

- **T059** Implement placement handling in `packages/plugins/kit-html/src/placement.ts` and consume it from `packages/plugins/kit-html/src/renderer.ts` / `output-mode.ts` — honor the `placement` input so the lowered artifact is identical across placements; when `placement: 'governed-client'` but `clientExecution: 'deny'` or no client runtime is detected, fall back to `server/edge` and emit no client-executed output; never emit `<iframe>` at any placement (FR-018–FR-020, NFR-005/NFR-010, §58.2). Makes the renderer half of T053 green. Depends on T057, T033/T035. Record the `vercel-sandbox`-transparency-vs-branch `[NEEDS CLARIFICATION]` as a `test.todo`/comment (research.md v2 open item).

### Integration / polish

- **T060** Thread placement + the MCP-Apps audience through the engine↔renderer seam at boot and add the v2 guardrails — update T040's `human-html`/`lower` delegation so it forwards `placement` from the gate (spec 026) to the bound `RendererRef`, and confirm `project(plan, 'agent-mcp-apps')` is selectable alongside `agent-json`/`agent-markdown` from the one plan (FR-018, FR-021; §75.2). Add a `packages/plugins/kit-html/test/no-iframe.test.ts` assertion (extending T045) that **no placement and no MCP-Apps lowering** ever emits an iframe on the human path, and a `render-engine` boundary assertion that `project-mcp-apps.ts` does **not** import `@ever-zero/proto-mcp-apps` / register a SEP-1865 resource (the 004↔025 seam stays one-directional — FR-023, NFR-005). Depends on T057–T059, T040, T045.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T008 precede all of Phase B and C. T009 (fixtures) depends on T007 (engine type stubs) and gates the integration tests T021/T023/T042.
- **TDD ordering:** every Phase B test (T010–T023) is authored *red* before its Phase C counterpart. Specifically: T010→{T026,T027}, T011→T028, T012→T029, T013→T030, T014/T015→{T031,T032}, T016→T024, T017→T033, T018→T034, T019→T035, T020→T036, T021→T037, T022→T038, T023→T032.
- **Adapter + IR types before everything in the engine:** T024 (json-render adapter) blocks T026, T029, T032; T025 (IR types) blocks T028, T029, T031, T032, and both renderers (T033, T038).
- **`@ever-zero/render-engine` before its consumers:** the engine surface T032 blocks the `kit-html` renderer (T033) and the A2UI translator (T038), which import its IR/contract types.
- **Engine internal chain:**
  - T026 (catalog) blocks T027 (prompt) and T028 (validate).
  - T028 (validate) blocks T030 (repair, must produce a validate-passing plan).
  - T026–T031 all block T032 (the engine surface wires them together).
- **Renderer internal chain:** T033 (renderer core) blocks T034 (islands), T035 (output modes), T036 (kit assets), and T037 (the registration entry that wires them).
- **Integration after core:** T039/T040 depend on T032 + T037; T041 depends on T036 + T028; T042 depends on T039/T040; T043 (workspace wiring) can land once all three packages compile (after T032 + T037 + T038) but before the full suite runs green.
- **Polish last:** T044–T050 depend on a green Phase C/D (the modules they document, profile, or audit must exist). T046→T029, T045→T034.
- **v2 (Phase F) after core:** T051 (contract/data-model widening) + T052 (stubs) gate the F tests. TDD: T053→T059 (and the engine half via T057), T054/T055→T058. Module chain: T051→{T052,T057,T058}; T057 (engine placement threading) precedes T059 (renderer placement) and needs T032; T058 (MCP-Apps projection) needs T031/T032; T056 (fixtures) needs T009 and precedes T053/T054. Integration T060 depends on T057–T059 + T040 + T045. None of Phase F fork the IR or the Solid default — they extend the existing seams.

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 engine manifest exists):**
```
T002 [P]  packages/plugins/kit-html/package.json
T003 [P]  packages/plugins/render-a2ui/package.json
T004 [P]  packages/render-engine/tsconfig.json
T005 [P]  kit-html + render-a2ui tsconfig.json
T006 [P]  vitest configs (all three packages)
T007 [P]  packages/render-engine/src/* stubs
T008 [P]  kit-html + render-a2ui src/* stubs
```
Different files, no shared state — run together. (T009 fixtures follow once T007 stubs resolve.)

**Batch 2 — Tests-first, written red in parallel (after T008 + T009):**
```
T010 [P]  render-engine/test/catalog.test.ts
T011 [P]  render-engine/test/validate.test.ts
T012 [P]  render-engine/test/stream-heal.test.ts
T013 [P]  render-engine/test/repair.test.ts
T014 [P]  render-engine/test/projection.test.ts
T015 [P]  render-engine/test/projection.golden.test.ts
T016 [P]  render-engine/test/adapter-boundary.test.ts
T017 [P]  kit-html/test/lower.golden.test.ts
T018 [P]  kit-html/test/islands.test.ts
T019 [P]  kit-html/test/output-mode.test.ts
T020 [P]  kit-html/test/kit-assets.test.ts
T022 [P]  render-a2ui/test/translate.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T021 + T023 follow once these exist.)

**Batch 3 — Independent engine modules (after T024 adapter + T025 IR types):**
```
T031 [P]  render-engine/src/projection/{project-json,project-markdown}.ts
```
followed once the renderer core (T033) exists by the independent renderer modules:
```
T035 [P]  kit-html/src/output-mode.ts
T036 [P]  kit-html/src/kit-assets.ts
T038 [P]  render-a2ui/src/ir-to-a2ui.ts + index.ts
```
No shared file; they converge only at T032 (engine surface) / T037 (renderer entry).

**Batch 4 — Polish (after Phase C/D green):**
```
T044 [P]  package READMEs
T045 [P]  kit-html/test/no-iframe.test.ts
T046 [P]  render-engine/test/stream-ttfb.test.ts
T047 [P]  render-engine/test/bimodal.test.ts
T048 [P]  adapter-pin CI hook
T049 [P]  NEEDS-CLARIFICATION TODOs
T050 [P]  render-a2ui/test/no-core-ir.test.ts
```

**Batch 5 — v2 tests-first, written red (after T051 contract widening + T052 stubs + T056 fixtures):**
```
T053 [P]  kit-html/test/placement.test.ts          (placement-transparent artifact + governed-client fallback)
T054 [P]  render-engine/test/project-mcp-apps.test.ts (fourth projection, no re-plan, host owns the iframe)
T055 [P]  render-engine/test/projection.golden.test.ts (extend: agent-mcp-apps golden)
```
Then v2 impl converges: T057 (engine placement) → T059 (renderer placement); T058 (MCP-Apps projection) → T055/T054 green; T060 wires the seam + guardrails.

---

## Phase G — Follow-ups recorded by the docs-alignment pass (additive; not yet done)

> These extend the task list to cover the documented as-shipped seams and the Known gaps in research.md (G1–G4). They are NEW tasks (no existing task removed). Each is a normal future-work item, not part of the original red→green flow.

- **T061** [follow-up] Decide and document the json-render stance (research G1, FR-024): either (a) formally accept the hand-rolled json-render-style engine in `@ever-zero/kit-html` as the boundary (own exported types = the single insulation point) and drop the adapter-pin CI guard from scope, or (b) adopt upstream `json-render` behind a single `packages/plugins/kit-html/src/adapter/json-render-adapter.ts` + pinned `version.ts`, re-activating the T016/T048 adapter-boundary guard. Governance decision; update spec FR-017/FR-024/NFR-008 + research D1/D5 to match. Docs/decision; no code unless (b) is chosen.

- **T062** [follow-up] Consolidate the duplicated MCP-Apps lowering (research G4, spec FR-023/025 CON-001): have `@ever-zero/proto-mcp-apps` (`packages/plugins/proto-mcp-apps/src/project-ui-resource.ts` + `meta-ui/derive-csp.ts`) consume `@ever-zero/kit-html`'s `projectMcpApp`/`deriveCsp` rather than re-implement them, so the deterministic bundle + CSP derivation have one source of truth. Add a test asserting the kit seam and the plugin produce the same bundle/CSP for the same input. (Code task — out of scope for this docs-only pass.)

- **T063** [follow-up] Build the deferred A2UI boundary translator (research G2, FR-014): create `packages/plugins/render-a2ui` (`@ever-zero/render-a2ui`) with `toA2UI(plan)` + an `A2UIInteropRef`-style boundary registration that imports `@ever-zero/kit-html`'s IR types only, NEVER registers `RenderEngineRef`, and is not imported by `@ever-zero/kit-html`. Port T022/T050 (translate + no-core-IR audit) as its tests. (Code task — future.)

- **T064** [follow-up] Land the Solid islands hydration runtime + server-side island compile (research G3): the sibling `render-islands-solid` plugin that consumes `@ever-zero/kit-html`'s `data-ever-island` hook points and the Oxc-compiled island `moduleId` (replacing the synthetic `ever-island:<nodeId>` id in `src/renderer/renderer.ts`), so `app` mode is end-to-end hydrating under the policy gate. (Code task — future; out of scope here.)
