# Tasks: Output modes: site / app / mobile

**Plan**: ./plan.md

> Feature `018-output-modes`. Adds a second axis on top of the one UI plan (§58):
> *how interactive the output is*, selected by an `output` setting (`site` | `app` |
> `mobile`) in `ever.yml`, globally or per route. Each mode is a renderer plugin that
> lowers the same json-render JSON IR to a target — adding a target is adding a plugin,
> never changing the core (§32/§48, FR-009).

**Conventions**
- Tasks are numbered `T001`, `T002`, … in dependency order.
- `[P]` marks a task that can run in parallel with its siblings — it touches a
  different file and shares no state with other `[P]` tasks in the same batch.
- Every task names the concrete file path it touches (absolute under the repo root
  `ever/`), per the plan's Project Structure.
- TDD: every test in Phase B is written to **fail first** (no implementation yet), then
  made to pass in Phases C/D.
- The UI Plan / json-render IR (§58) is **consumed as an opaque imported type** (`UiPlan`
  from `@ever-zero/render`); this feature does not define it (Out of Scope).
- The five `[NEEDS CLARIFICATION]` items (Q1–Q5) gate full sign-off; tasks below stub the
  open seams behind explicit `// TODO(Qn)` markers rather than inventing semantics.

> **As-shipped reconciliation (2026-06).** The paths below were written against a design-time layout
> (a standalone `packages/render/` package, four top-level `plugins/` dirs, and a foundation
> `RendererRef` token). The realized MVP differs: the **entire seam ships inside `@ever-zero/kit-html`**
> (`packages/plugins/kit-html/`), the IR type is `UIPlan` (capital "UI", feature 004-render-ir), and
> the foundation exports `RenderEngineRef` + `RenderKitPoint` (no `RendererRef`). No task below is
> removed; each task's status is annotated against the real file, and a new Phase F adds the
> additive-seam tasks (FR-015..FR-018) plus the shipped-vs-seam-only follow-ups. Real file map:
> - `packages/render/src/output-mode/output-mode.ts` → `packages/plugins/kit-html/src/output-mode/output-mode.ts`
> - `packages/render/src/output-mode/renderer-registry.ts` → folded into `…/src/output-mode/renderer-plugin.ts` (`createRendererRegistry`)
> - `packages/render/src/output-mode/resolve.ts` → folded into `…/src/output-mode/output-mode.ts` (`resolveOutputMode`)
> - `packages/render/src/output-mode/maturity.ts` → declared per-renderer (`maturity` field); a standalone listing module is a follow-up (F4)
> - `plugins/kit-html/src/lower-site.ts` → `…/src/renderer/renderer.ts` (`createSiteRendererPlugin` + `createRenderer`)
> - `plugins/render-islands-solid/src/lower-islands.ts` → `…/src/renderer/renderer.ts` (`createAppIslandsRendererPlugin`)
> - `plugins/render-rsc-react/*` and `plugins/mobile-capacitor/*` → **not yet shipped** (seam-only; F5/F6)
> - test file → `packages/plugins/kit-html/src/__tests__/kit-html.test.ts` (the `output-mode lowering` block)

---

## Status legend (as-shipped annotations, additive — no task removed)

- **[DONE]** — realized in code (file noted inline; usually inside `@ever-zero/kit-html`).
- **[DONE-AS]** — realized but in a different file/shape than written (the as-shipped map above applies).
- **[PARTIAL]** — partly realized; the remainder is a follow-up (see Phase F / research.md Known gaps).
- **[OPEN]** — not yet realized (e.g. RSC/mobile packages, Vite env wiring, kernel/CLI wiring, golden harness).

## Phase A — Setup  (package.json, tsconfig, deps, scaffolding)

> Phase A note: the render-core/per-target package manifests below were the design-time plan. As
> shipped, `@ever-zero/kit-html` (`packages/plugins/kit-html/package.json`) hosts the seam, depending on
> `@ever-zero/core`, `@ever-zero/plugin`, and `zod`. T001–T005 are realized **inside kit-html** (no separate
> `@ever-zero/render`); T006 is the kit-html manifest itself; T007–T010 (separate renderer packages, root
> oxc-transform/snapshot-runner deps) are **[OPEN]** follow-ups.

- **T001** Create the render-core package manifest at
  `packages/render/package.json` — name `@ever-zero/render`, type `module`, exports `./src/index.ts`,
  deps `zod`, devDep on the repo's shared `typescript-config`; declare the `UiPlan` re-export
  surface (json-render IR, §58) as the package's public type.

- **T002** [P] Add the render-core TS config at `packages/render/tsconfig.json`
  extending the workspace base config (`packages/*/tsconfig.json` pattern), `rootDir: src`,
  `composite: true` so kernel/runtime can reference it.

- **T003** [P] Scaffold the render-core source barrel at `packages/render/src/index.ts`
  re-exporting `./output-mode` and the consumed `UiPlan` type from `./refs` (empty stubs for now).

- **T004** [P] Create the consumed render-engine token file at `packages/render/src/refs.ts`
  declaring `RendererRef` (a `ProviderRef<RendererPlugin>` via `defineToken` from `@ever-zero/plugin`)
  and re-exporting the opaque `UiPlan` type owned by §58. One provider wins per mode/environment.

- **T005** [P] Re-export `RendererRef` for plugin authors in `packages/plugin/src/index.ts`
  (append a `RendererRef` token + `RendererPlugin` interface re-export so `definePlugin`
  authors import it from `@ever-zero/plugin`, mirroring the existing `defineToken` pattern).

- **T006** [P] Scaffold the `site` renderer package manifest at
  `plugins/kit-html/package.json` — name `@ever-zero/kit-html`, deps `@ever-zero/plugin`, `@ever-zero/render`.

- **T007** [P] Scaffold the default `app`/islands renderer package manifest at
  `plugins/render-islands-solid/package.json` — name `@ever-zero/render-islands-solid`,
  deps `@ever-zero/plugin`, `@ever-zero/render`, `solid-js`, `@json-render/solid`, `vite@8`.

- **T008** [P] Scaffold the `app`/rsc renderer package manifest at
  `plugins/render-rsc-react/package.json` — name `@ever-zero/render-rsc-react`,
  deps `@ever-zero/plugin`, `@ever-zero/render`, `react`, `react-dom`, `@vitejs/plugin-rsc`, `vite@8`.

- **T009** [P] Scaffold the `mobile`/wrap renderer package manifest at
  `plugins/mobile-capacitor/package.json` — name `@ever-zero/mobile-capacitor`,
  deps `@ever-zero/plugin`, `@ever-zero/render`, `@capacitor/core`, `@capacitor/cli`.

- **T010** Add the shared dev dependencies for generated-interactivity compile and config
  validation to the workspace root `package.json` — `oxc-transform` (server-side compile, no
  in-browser transpiler, D5), `zod` + Standard Schema, and the snapshot test runner used by the
  golden-eval harness. (Single root manifest edit; must land before test/impl phases.)

---

## Phase B — Tests first  (contract/unit/integration — written to FAIL before impl, TDD)

> Phase B status: the realized tests live in **one suite** —
> `packages/plugins/kit-html/src/__tests__/kit-html.test.ts`, `output-mode lowering (site / app / mobile)`
> describe block. T011 (renderer-plugin contract via `LowerResult`), T012-equiv (schema accepts
> `site|app|mobile`, `app` subModes), T013 (`resolveOutputMode` override-else-global), T014
> (registry exact-then-bare lookup, `undefined` on miss), T015-equiv (per-renderer `maturity`),
> T016/T017 (`site` zero islands / `app` islands), and `hydrationFor` are **[DONE-AS]** there. T018
> (`app`/rsc), T019 (`mobile` wrap), T020–T022 (cross-mode integration via kernel/runtime/config),
> and T023 (golden harness) are **[OPEN]** (depend on the unshipped packages / wiring).

- **T011** [P] Contract test for the renderer provider surface at
  `packages/render/src/output-mode/__tests__/renderer-plugin.contract.test.ts` —
  asserts a `RendererPlugin` carries `mode`, optional `subMode`, `hydration`, `maturity`, and a
  `lower(input): LowerResult | Promise<LowerResult>`; asserts `LowerResult` shape (`html?`,
  `islands?`, `shell?`) against `contracts/renderer-plugin.contract.ts`. MUST fail (no impl).

- **T012** [P] Contract test for the `output` config grammar at
  `packages/render/src/output-mode/__tests__/output-mode.schema.test.ts` —
  drives `contracts/output-mode.schema.ts`: `OutputModeSchema` accepts `site|app|mobile`,
  rejects an unrecognized value (Q2 marker present), `GlobalOutputSchema` defaults to `site`,
  `AppSubModeSchema` accepts `islands|rsc`. MUST fail.

- **T013** [P] Unit test for the global + per-route resolver at
  `packages/render/src/output-mode/__tests__/resolve.test.ts` —
  asserts `resolve(global, override)` returns `effectiveMode = override ?? global` (FR-003),
  carries `subMode`, and leaves a `// TODO(Q3)` precedence/nesting case explicitly pending. MUST fail.

- **T014** [P] Unit test for the renderer registry at
  `packages/render/src/output-mode/__tests__/renderer-registry.test.ts` —
  asserts `register()` then `lookup(mode[, subMode])` returns exactly one provider per
  mode/environment (provider semantics, §32); asserts a `// TODO(Q1)` path for an unregistered /
  experimental target (no silent degrade). MUST fail.

- **T015** [P] Unit test for maturity surfacing at
  `packages/render/src/output-mode/__tests__/maturity.test.ts` —
  asserts each first-party renderer declares a `MaturityStatus` (`site`/`app`→`mvp`,
  `mobile`-wrap→`pragmatic-first`) and that the framework can list them author-visibly (FR-013). MUST fail.

- **T016** [P] `site` lowering contract test at
  `plugins/kit-html/src/__tests__/lower-site.test.ts` —
  given a `UiPlan` with interactive-marked nodes, asserts `lower()` emits static `html`, `islands`
  is empty (FR-004), HTML is indexable (FR-012), and a `// TODO(Q4)` case for over-marked
  interactivity under `site`. MUST fail.

- **T017** [P] `app`/islands lowering contract test at
  `plugins/render-islands-solid/src/__tests__/lower-islands.test.ts` —
  asserts `lower()` emits SSR `html` plus an `islands` list containing **only** the plan-marked
  interactive nodes (FR-005, NFR-006) — never whole-page hydration. MUST fail.

- **T018** [P] `app`/rsc lowering contract test at
  `plugins/render-rsc-react/src/__tests__/lower-rsc.test.ts` —
  asserts `lower()` produces the React + server-components projection with `hydration: 'full'`,
  registered as `RendererRef('app','rsc')`. MUST fail.

- **T019** [P] `mobile`/wrap lowering contract test at
  `plugins/mobile-capacitor/src/__tests__/wrap.test.ts` —
  asserts `wrap()` returns a `NativeShellArtifact` for the web build and that the underlying
  `UiPlan` is byte-identical to the web output (FR-006, Scenario 5). MUST fail.

- **T020** [P] Integration test for "switching mode changes no facts" at
  `packages/render/src/output-mode/__tests__/mode-switch-invariance.integration.test.ts` —
  lowers the same route as `site` then `app` from the **same** `UiPlan`; asserts the IR is
  identical and only the renderer + hydration differ (FR-007, FR-008, Scenario 3). MUST fail.

- **T021** [P] Integration test for bi-modal projection across modes at
  `packages/render/src/output-mode/__tests__/bimodal-projection.integration.test.ts` —
  asserts the human (HTML) and agent (Markdown/JSON/MCP) surfaces derive from the same plan in
  every mode and do not diverge (FR-011, Scenario 7). MUST fail.

- **T022** [P] Integration test for stable/crawlable URLs at
  `packages/render/src/output-mode/__tests__/stable-urls.integration.test.ts` —
  lowers one route as `site` and as `app`; asserts the URL is the same addressable/crawlable
  resource and the HTML projection stays indexable in both (FR-012, NFR-004, Scenario 8). MUST fail.

- **T023** Golden-snapshot eval harness (the NFR-001 determinism gate) at
  `packages/render/src/output-mode/__tests__/golden/golden.eval.test.ts` —
  for a fixed `(intent, data-version, seed)`, pins one golden snapshot per mode
  (`site`, `app`, `mobile`) and asserts re-lowering matches byte-for-byte (NFR-001, §3). MUST fail.
  (Depends on the lowering tests' fixtures T016–T019; not `[P]` with them.)

---

## Phase C — Core implementation  (the real modules per data-model/contracts)

> Phase C status: the core is realized **inside `@ever-zero/kit-html`**. T024 (types+schema), T025
> (resolver), T026 (registry), T028 (barrel), T029/T030 (`site`), T031/T032 (`app`/islands) are
> **[DONE-AS]**; T027 (maturity) is **[PARTIAL]** (declared per-renderer, no standalone listing
> module); T033/T034 (`app`/rsc) and T035/T036 (`mobile`) are **[OPEN]** (seam-only, packages unshipped).

- **T024 [DONE-AS]** Implement the `OutputMode` union + Zod schema at
  `packages/render/src/output-mode/output-mode.ts` —
  `OutputMode = 'site'|'app'|'mobile'`, `AppSubMode = 'islands'|'rsc'`, `HydrationLevel`,
  `MaturityStatus`, and the `OutputModeSchema`/`AppSubModeSchema`/`GlobalOutputSchema` validators
  per `contracts/output-mode.schema.ts`. Makes **T012** pass; leaves Q2 behavior as `// TODO(Q2)`.

- **T025 [DONE-AS]** Implement the global + per-route resolver at
  `packages/render/src/output-mode/resolve.ts` (as-shipped: folded into `packages/plugins/kit-html/src/output-mode/output-mode.ts`, fn `resolveOutputMode`) —
  `resolveOutputMode(global, override)` → `{ mode, subMode }` with `effectiveMode = override ??
  global` (FR-003, FR-010); marks the Q3 precedence/nesting branch `// TODO(Q3)`. Makes **T013** pass.

- **T026 [DONE-AS]** Implement the renderer registry / render-kit extension point at
  `packages/render/src/output-mode/renderer-registry.ts` (as-shipped: `createRendererRegistry` in `packages/plugins/kit-html/src/output-mode/renderer-plugin.ts`, exact-then-bare-mode lookup, `undefined` on miss = FR-016) —
  `register(plugin)` and `lookup(mode, subMode?)` with one-provider-wins-per-mode semantics
  (§32/§48); the unregistered/experimental branch is `// TODO(Q1)` (no silent degrade). Makes
  **T014** pass.

- **T027 [PARTIAL]** [P] Implement maturity surfacing at
  `packages/render/src/output-mode/maturity.ts` (as-shipped: `MaturityStatus` is in `…/output-mode/output-mode.ts` and each renderer declares its `maturity` field; a standalone author-facing listing module / `render-modes --status` CLI is the F4 follow-up) —
  `MaturityStatus` values and an author-facing listing of each registered target's status
  (FR-013, D6). Makes **T015** pass.

- **T028 [DONE-AS]** Wire the render-core public surface at
  `packages/render/src/output-mode/index.ts` (as-shipped: re-exported from the kit root `packages/plugins/kit-html/src/index.ts`) —
  barrel-export `output-mode`, `resolve`, `renderer-registry`, `maturity`; re-export
  `RendererPlugin`/`LowerInput`/`LowerResult`/`ResolvedRoute` types from `refs.ts`. Makes
  **T011** type-check.

- **T029 [DONE-AS]** [P] Implement the `site` renderer (`kit-html`) at
  `plugins/kit-html/src/lower-site.ts` (as-shipped: `createSiteRendererPlugin` + `createRenderer().lower(...,'site')` in `packages/plugins/kit-html/src/renderer/renderer.ts`) —
  `lower(plan, route)` → static HTML, **zero** islands (SSR projection, Tier-0/1, FR-004); HTML
  stays indexable (FR-012); over-marked interactivity branch `// TODO(Q4)`. Makes **T016** pass.

- **T030 [DONE-AS]** [P] Register the `site` renderer plugin at
  `plugins/kit-html/src/index.ts` —
  `definePlugin({ name: '@ever-zero/kit-html', provides: [{ ref: RendererRef, impl: { mode: 'site',
  hydration: 'none', maturity: 'mvp', lower } }] })`.
  *As-shipped:* there is no `RendererRef` token; `createSiteRendererPlugin()` returns the
  `{ mode:'site', hydration:'none', maturity:'mvp', lower }` `RendererPlugin` and is exported from the
  kit root for registration via `createRendererRegistry().register(...)`. The kit's `definePlugin`
  provides `RenderEngineRef` and registers a `RenderKitContribution` on `RenderKitPoint`.

- **T031 [DONE-AS]** [P] Implement the default `app`/islands lowering at
  `plugins/render-islands-solid/src/lower-islands.ts` (as-shipped: `createAppIslandsRendererPlugin` + `createRenderer().lower(...,'app')` in `packages/plugins/kit-html/src/renderer/renderer.ts`; the dedicated `render-islands-solid` package + Solid hydration runtime is the F5/OPEN follow-up) —
  `lower(plan, route)` → SSR HTML + hydrate **only** plan-marked interactive nodes (FR-005,
  NFR-006); island descriptors reference Oxc-compiled modules (D5), never raw model code. Makes
  **T017** pass.

- **T032 [DONE-AS]** [P] Register the default `app`/islands renderer plugin at
  `plugins/render-islands-solid/src/index.ts` —
  `definePlugin` providing `RendererRef` with `{ mode: 'app', subMode: 'islands', hydration:
  'islands', maturity: 'mvp', lower }` (the default `app` sub-mode, D4).
  *As-shipped:* `createAppIslandsRendererPlugin()` returns exactly this `RendererPlugin`
  (`{ mode:'app', subMode:'islands', hydration:'islands', maturity:'mvp', lower }`), exported from the
  kit root and registered via `createRendererRegistry().register(...)`; no `RendererRef` token.

- **T033 [OPEN]** [P] Implement the `app`/rsc lowering at
  `plugins/render-rsc-react/src/lower-rsc.ts` (not yet shipped; seam-only — `AppSubMode='rsc'` + `hydrationFor('app','rsc')='full'` exist, but no `render-rsc-react` package registers an `app:rsc` `RendererPlugin`; research.md Known gaps #1) —
  `lower(plan, route)` → React app + server components, `hydration: 'full'`. Makes **T018** pass.

- **T034 [OPEN]** [P] Register the `app`/rsc renderer plugin at
  `plugins/render-rsc-react/src/index.ts` (not yet shipped; see T033) —
  `definePlugin` providing `RendererRef` with `{ mode: 'app', subMode: 'rsc', hydration: 'full',
  maturity: 'mvp', lower }`; the islands-vs-rsc selection key is `// TODO(Q5)` (default stays islands).

- **T035 [OPEN]** [P] Implement the `mobile`/wrap lowering at
  `plugins/mobile-capacitor/src/wrap.ts` (not yet shipped; seam-only — the `mobile` mode + `NativeShellArtifact` type exist, but no `mobile-capacitor` package produces a shell and `lookup('mobile')` returns `undefined` today; research.md Known gaps #2) —
  `wrap(webBuildRef)` → `NativeShellArtifact` (Capacitor native shell, pragmatic first path,
  FR-006); the UI plan is identical to the web output. Makes **T019** pass.

- **T036 [OPEN]** [P] Register the `mobile`/wrap renderer plugin at
  `plugins/mobile-capacitor/src/index.ts` (not yet shipped; see T035) —
  `definePlugin` providing `RendererRef` with `{ mode: 'mobile', hydration: 'islands', maturity:
  'pragmatic-first', lower: wrap }`; mobile-shell route/interactivity constraints `// TODO(Q6)`.

---

## Phase D — Integration  (wire into kernel/runtime/CLI/host)

> Phase D status: **[OPEN]**. The seam is exported and unit-tested inside `@ever-zero/kit-html`, but the
> Vite-environment wiring (T037/T038), the kernel request-pipeline lookup-and-lower (T039), the
> runtime renderer-plugin loader (T040), and the `ever.yml` `output` read path (T041) are not yet
> wired. The CLI `0 build` (`apps/cli/src/commands/build.ts`) already carries a `TODO(infra)` to hand
> the runtime's `BuildCtx` (including output mode) to the kernel — that is the natural home for T039–T041.

- **T037** Vite Environment API wiring for the islands renderer at
  `plugins/render-islands-solid/src/vite-env.ts` —
  declare the `client` + `ssr` Vite 8 environments as separate module graphs in one process (D3,
  §61); export the environment config consumed by the build host.

- **T038** [P] Vite Environment API wiring for the rsc renderer at
  `plugins/render-rsc-react/src/vite-env.ts` —
  declare `client` + `ssr` + `rsc` environments via `@vitejs/plugin-rsc` (D3); export the config.

- **T039** Wire the resolver + registry into the kernel request pipeline at
  `packages/kernel/src/index.ts` —
  on each route request the kernel reads the effective `output` mode (resolver), looks up the
  winning `RendererRef`, and lowers the plan in the request pipeline (Agent picks target from the
  set mode, FR-010, Constitution §2) — cache-first for `site` (NFR-005), never bypassing the cache.

- **T040** [P] Register the four first-party renderer plugins with the kernel plugin loader at
  `packages/runtime/src/index.ts` —
  load `@ever-zero/kit-html`, `@ever-zero/render-islands-solid`, `@ever-zero/render-rsc-react`,
  `@ever-zero/mobile-capacitor` so their `RendererRef` providers populate the registry at runtime
  (Constitution §9 — installed at runtime, not build-wired).

- **T041** Consume the `output` fact from `ever.yml` in the config read path at
  `packages/core/src/index.ts` —
  parse global `output:` and per-route `routes.<path>.output` (per `contracts/ever.yml.example.yml`)
  and hand the values to the resolver (§46 owns the config system; this only reads the `output`
  key). Unrecognized-value handling `// TODO(Q2)`.

---

## Phase E — Polish  (docs, perf, edge cases, eval hooks)

> Phase E status: **[OPEN]** — these polish tasks depend on a green Phase D. The `render-modes --status`
> docs (T042), per-mode perf guard (T043), the `clarifications.todo` Q-stubs (T044), the golden
> snapshots (T045), and the quickstart verification pass (T046) are follow-ups (research.md Known gaps).

- **T042** [P] Author-facing maturity/status command surface documented at
  `plugins/kit-html/README.md` and the render-core docs at
  `packages/render/README.md` — document `render-modes --status` output (FR-013) and the
  mode→renderer mapping table (D4).

- **T043** [P] Performance assertion: scoped hydration regression guard at
  `packages/render/src/output-mode/__tests__/scoped-hydration.perf.test.ts` —
  assert the islands renderer hydrates a count equal to the plan's interactive-node count and
  never the whole page (NFR-006), across a large generated-island fixture.

- **T044** [P] Edge-case coverage stubs for the five open clarifications at
  `packages/render/src/output-mode/__tests__/clarifications.todo.test.ts` —
  one `test.todo` per `[NEEDS CLARIFICATION]` (Q1 experimental target, Q2 invalid value, Q3
  precedence, Q4 over-marked interactivity, Q5 app sub-mode key) so the gate is visible in CI
  until resolved.

- **T045** [P] Wire the golden-snapshot eval into the repo eval hook at
  `packages/render/src/output-mode/__tests__/golden/snapshots/` (commit pinned snapshots for
  `site`/`app`/`mobile`) and reference it from the root test script so `ever eval golden --modes
  site,app,mobile` runs in CI (NFR-001 determinism gate).

- **T046** [P] Quickstart verification pass — execute every step in
  `docs/specs/018-output-modes/quickstart.md` against the built feature and record results inline as a
  checklist (Scenarios 1–8, FR-013, NFR-001); flag any step blocked by Q1–Q5.

---

## Phase F — As-shipped seams + follow-ups  (additive; new tasks, nothing removed)

New tasks documenting the additive seams the realized MVP shipped (spec FR-015..FR-019) and the
shipped-vs-seam-only follow-ups (research.md "Known gaps / follow-ups"). Tasks marked **[DONE-AS]**
are already realized in `@ever-zero/kit-html` and are recorded here for traceability; the rest are **[OPEN]**.

- **T047 [DONE-AS]** `hydrationFor(mode, subMode?)` helper (spec FR-015) at
  `packages/plugins/kit-html/src/output-mode/output-mode.ts` — maps `site→none`, `app→islands`,
  `app+'rsc'→full`, `mobile→none`; covered by the `hydrationFor maps (mode, subMode) → hydration level`
  test. Exported from the kit root.

- **T048 [DONE-AS]** Registry exact-then-bare lookup (spec FR-016) at
  `packages/plugins/kit-html/src/output-mode/renderer-plugin.ts` — `createRendererRegistry().lookup`
  keys by `mode`/`mode:subMode`, exact match then bare-mode fallback, `undefined` on miss (no silent
  degrade; Q1 caller-policy). Covered by `registry resolves exact (mode, subMode) first, then bare mode`.

- **T049 [DONE-AS]** `RenderHtmlOptions` backward-compatible knobs (spec FR-017) at
  `packages/plugins/kit-html/src/renderer/render-html.ts` — `hrefProps`/`textProps`/`maxDepth`,
  threaded through `renderHtml(plan, kit?, options?)` and `KitRenderer.lower(plan, mode, kit?, options?)`;
  deterministic fixed-priority href selection. Defaults reproduce prior output exactly.

- **T050 [DONE-AS]** Deterministic island `moduleId` (spec FR-018) at
  `packages/plugins/kit-html/src/renderer/renderer.ts` — `createAppIslandsRendererPlugin().lower` emits
  `IslandRef { nodeId, moduleId: 'ever-island:<nodeId>' }`; placeholder until the Oxc compile assigns
  the real id (`// TODO(M2)`). Covered by `site RendererPlugin emits zero islands; app-islands plugin emits IslandRefs`.

- **T051 [OPEN]** Ship the `render-rsc-react` package (FR-014) registering an `app:rsc` `RendererPlugin`
  (`hydration:'full'`, `maturity:'mvp'`) and resolve Q5's islands-vs-rsc selection key. Lights up via
  `createRendererRegistry().register(...)` with no kit-html change (FR-009). (Realizes T008/T018/T033/T034/T038.)

- **T052 [OPEN]** Ship the `mobile-capacitor` package (FR-006/FR-014) producing a `NativeShellArtifact`
  for the web build and registering a `mobile` `RendererPlugin` (`maturity:'pragmatic-first'`); resolve
  Q6 shell route/interactivity constraints. (Realizes T009/T019/T035/T036.)

- **T053 [OPEN]** Wire the per-mode golden-snapshot harness (NFR-001) so
  `ever eval golden --modes site,app,mobile` pins one snapshot per mode and re-lowering matches
  byte-for-byte. (Realizes T023/T045; research.md Known gaps #3.)

- **T054 [OPEN]** Implement the `render-modes --status` author-facing maturity listing (FR-013) by
  surfacing the registry's per-renderer `maturity` through the CLI. (Completes T027/T042; research.md Known gaps #4.)

- **T055 [OPEN]** Wire the resolver + registry into the kernel request pipeline and the `ever.yml`
  `output` read path (FR-010, NFR-005) — the natural home is `apps/cli/src/commands/build.ts`'s
  `TODO(infra)` handing the runtime `BuildCtx` (output mode) to the kernel. (Realizes T039–T041.)

- **T056 [DONE-AS]** Concrete `RenderKit` lowering — the **day-0 fallback, REALIZED** (spec FR-019) at
  `packages/plugins/kit-html/src/kit/render-kit.ts`. `createRenderKit(options?)` returns the structural
  `RenderKit { id, version, renderInertHtml(plan) }` a reuser delegates to; the default `lowering: 'render'`
  runs the real `renderHtml` no-iframe stack wrapped as a self-contained inert document, and
  `renderInertDataFallback(plan)` / `lowering: 'data-fallback'` is the kit-owned inert-DATA escape hatch
  (`<script type="application/json" id="ever-app-plan">`, all breakout chars `\uXXXX`-escaped, keys stably
  ordered at every depth). Exported from the kit root with `RenderKitLowering`/`CreateRenderKitOptions`
  types and `KIT_HTML_INERT_PLAN_ID` / `KIT_HTML_UI_BRIDGE_BOOT` constants. This closed the
  `TODO(M-render-kit)` "day-0 fallback" placeholder in `@ever-zero/proto-mcp-apps`'s `emitBundle` (CON-001;
  the kit owns the renderer, §36). Covered by the kit-html suite (`createRenderKit (§58/025)`,
  `renderInertDataFallback (025)`, `createRenderKit lowering: 'data-fallback' (025)`). Residual
  `TODO(M-core)`: move the `RenderKit` type to `@ever-zero/core` when §58/019 publish a canonical version.

---

## Dependencies  (which tasks block which)

- **Setup before everything**: T001–T010 precede all of Phase B/C/D.
  - T001 (render manifest) blocks T002–T005, T024–T028, and every `@ever-zero/render` importer.
  - T004 (`RendererRef`/`UiPlan` tokens) blocks T005, T011, T026, T030/T032/T034/T036.
  - T005 (`@ever-zero/plugin` re-export) blocks all four plugin `index.ts` tasks (T030, T032, T034, T036).
  - T006–T009 (plugin manifests) block their package's tests and impl
    (T006→T016/T029/T030; T007→T017/T031/T032/T037; T008→T018/T033/T034/T038; T009→T019/T035/T036).
  - T010 (root deps: oxc-transform, zod, snapshot runner) blocks all Phase B tests and T031/T033.
- **Tests before implementation (TDD)**: T011–T023 are written to fail before the matching
  Phase C task makes them pass —
  T011→T028, T012→T024, T013→T025, T014→T026, T015→T027,
  T016→T029, T017→T031, T018→T033, T019→T035, T020/T021/T022→T039, T023→T045.
- **Within Phase C**:
  - T024 (OutputMode + schema) blocks T025, T026, T027, T028, and all lowering impls.
  - T025 (resolver) + T026 (registry) block T039 (kernel wiring).
  - T028 (render barrel) blocks the plugin impls that import render types (T029, T031, T033, T035).
  - Each plugin's `lower`/`wrap` impl precedes its `index.ts` registration
    (T029→T030, T031→T032, T033→T034, T035→T036).
- **Integration depends on core + plugins**:
  - T037/T038 (Vite env wiring) depend on T031/T033 respectively.
  - T039 (kernel pipeline) depends on T025, T026, T028.
  - T040 (runtime loader) depends on all four plugin registrations (T030, T032, T034, T036).
  - T041 (config read) depends on T024 (schema) and T025 (resolver).
  - T020/T021/T022 (cross-mode integration tests) pass only after T039 + T040 + T041.
- **Polish last**: T042–T046 depend on a green Phase C/D. T045 (golden snapshots) depends on
  T023's harness + all four lowerings; T046 (quickstart) depends on T039–T041.

---

## Parallel Execution Examples

**Batch 1 — Setup manifests (after T001 lands):** run together, different files, no shared state.
```
T002  packages/render/tsconfig.json
T006  plugins/kit-html/package.json
T007  plugins/render-islands-solid/package.json
T008  plugins/render-rsc-react/package.json
T009  plugins/mobile-capacitor/package.json
```

**Batch 2 — Tests-first (after Setup, all written to FAIL):** independent test files.
```
T011  render-plugin.contract.test.ts
T012  output-mode.schema.test.ts
T013  resolve.test.ts
T014  renderer-registry.test.ts
T015  maturity.test.ts
T016  kit-html/lower-site.test.ts
T017  render-islands-solid/lower-islands.test.ts
T018  render-rsc-react/lower-rsc.test.ts
T019  mobile-capacitor/wrap.test.ts
```

**Batch 3 — Per-plugin lowering implementations (after T028):** one file per plugin, isolated.
```
T029  plugins/kit-html/src/lower-site.ts
T031  plugins/render-islands-solid/src/lower-islands.ts
T033  plugins/render-rsc-react/src/lower-rsc.ts
T035  plugins/mobile-capacitor/src/wrap.ts
```

**Batch 4 — Polish (after Phase C/D green):** docs + perf + eval + clarification stubs.
```
T042  README docs (render + kit-html)
T043  scoped-hydration.perf.test.ts
T044  clarifications.todo.test.ts
T045  golden snapshots + eval hook
T046  quickstart verification pass
```
