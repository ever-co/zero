# Tasks: @ever-zero/plugin-ui surface contributions (page registry · JSON API · authorization seam)

**Plan**: ./plan.md

> Scope = the extensibility spine inside the existing `packages/plugins/ui` (`@ever-zero/plugin-ui`) plus
> one extension-point definition in `packages/plugin`: the `DashboardPage` registry (replaces the
> `view(route)` `if/else`, serve.ts:260), the `UiSurfacePoint` kernel point, five additive
> `DashboardNode` content kinds, the versioned JSON API under `/_ever/api/v1/`, `parseRenderedView`
> + the `'./api'` export, the injectable `AuthorizationPort`, the `serve.ts` nav composition (prepend),
> and the `PageContext` provider-resolution seam (`ctx.resolve` + the `PageDataResolver`). All paths are real, from the
> plan's Project Structure. OUT of scope: the 049–053 feature pages; the hosted platform; the
> `RenderEngineRef`/json-render wiring; a write/mutation API.
>
> **Seven `[NEEDS CLARIFICATION]` items** (pattern-route collision; unknown-api-route 404; CORS;
> authorize() failure mode; parseRenderedView unknown-kind; `ctx.resolve` unbound-ref → `undefined`;
> nav composition when a page body already emits a `nav` node) plus the open `ctx.data` read-model
> surface (now complemented by the `ctx.resolve`/`PageDataResolver` seam) are routed to Governance;
> each task encodes the shipped provisional default behind a seam and is marked `(clarification: …)`
> where relevant.

(Conventions: tasks numbered T001..; append `[P]` when parallel — different files, no shared state;
every task names the concrete file path it touches.)

---

## Phase A — Setup

- **T001** `[x]` Add the extension-point item types `UiSurfaceContribution` + `DashboardPage` (+ `PageRoute`/`PageContext`) to `packages/plugin/src/capabilities.ts` (next to `CommandContribution`), self-contained, no vendor import (FR-003, FR-005).
- **T002** `[x]` Define `export const UiSurfacePoint = definePoint<UiSurfaceContribution>('ever.ui-surface')` in `packages/plugin/src/points.ts`, mirroring `CommandPoint`; export from the package index (FR-003).
- **T003** `[x]` [P] **RECONCILED — shipped as IN-SOURCE vendoring, not `contracts/` re-export files.** The two spec contracts are vendored directly in the source-file headers that use them (`src/render/page-registry.ts`, `src/server/api.ts`, `src/validate/parse-rendered-view.ts` each carry an "in-source vendoring of docs/specs/048-.../contracts/…" header block); the package `contracts/` dir keeps only the pre-existing `ever-auth-adapter.ts`. The "contracts vendored, never imported from docs/specs" rule (CLAUDE.md Known Gotchas) is satisfied — `src/**` imports no `docs/specs` path — the deliverable simply lives in-source rather than as separate `contracts/ui-surface.ts`/`contracts/ui-json-api.ts` re-export files (FR-005, FR-019).
- **T004** `[x]` [P] Add the manifest + export wiring to `packages/plugins/ui/package.json`: `"ever".contributes += "ever.ui-surface"`; `exports += { "./api": { "types": …, "import": … } }`. Add NO new `dependencies` (NFR-004, FR-007, FR-025).
- **T005** `[x]` [P] Create empty source skeletons (typed stubs that compile) so the test phase imports resolve: `src/render/page-registry.ts`, `src/render/built-in-pages.ts`, `src/render/render-nav.ts`, `src/server/api.ts`, `src/server/authorize.ts`, `src/api/index.ts`, `src/validate/parse-rendered-view.ts`.

## Phase B — Tests first (written to FAIL — TDD)

- **T006** `[x]` [P] `packages/plugins/ui/test/page-registry.test.ts` — `createPageRegistry()` is first-match in registration order; `add` rejects a duplicate `id` and a duplicate **exact** route; two overlapping `{ pattern }` routes resolve first-match (clarification: pattern collision = first-match-wins); `match('/unknown')` → `null` (FR-001, FR-006).
- **T007** `[x]` [P] `packages/plugins/ui/test/ui-surface-point.test.ts` — contributions from two plugins both accumulate and are folded AFTER the built-ins; a contributed page cannot shadow `/settings`; zero contributors ⇒ exactly today's built-in set (FR-003, FR-004, FR-009).
- **T008** `[x]` [P] EXTEND `packages/plugins/ui/test/catalog-expansion.test.ts` — assert the 5 new kinds (`nav`/`table`/`key-value`/`log-stream`/`metric`) are present in `NODE_KINDS`, in the `DashboardNode` union, and that `CATALOG.version` was bumped; assert NO `iframe` kind and `assertNoIframe` still passes (FR-012, FR-016).
- **T009** `[x]` [P] EXTEND `packages/plugins/ui/test/renderer-parity.parity.test.tsx` — Solid ≡ React ≡ inert-HTML for each of the 5 new kinds (catches a silent partial-map drop) (FR-013).
- **T010** `[x]` [P] `packages/plugins/ui/test/json-api.test.ts` — `GET /_ever/api/v1/pages|view?route=…|surfaces` each return an `ApiEnvelope` (`apiVersion:'v1'` + `kitVersion`) with `application/json`; `…/view` data deep-equals `view(route)`; the endpoints are 401 without the session token; `…/view?route=<unknown>` → typed 404 envelope (clarification: 404 default) (FR-017..FR-024, FR-026).
- **T011** `[x]` [P] `packages/plugins/ui/test/parse-rendered-view.test.ts` — `parseRenderedView(serializeView(v,kv).data)` round-trips deep-equal for the built-in views; rejects a node with `kind:'iframe'` (fail closed); rejects an unknown kind with the kind in `issues` (clarification: reject); never throws/executes (FR-027, FR-029).
- **T012** `[x]` [P] `packages/plugins/ui/test/authorize.test.ts` — default (no port) = allow-all but still session-gated; an injected port scoping to one project filters `…/pages` + `…/view?route=/projects/other`; a port returning `null` denies (403); a port that throws denies (clarification: treat-as-deny) (FR-028, FR-031, NFR-006).
- **T013** `[x]` [P] `packages/plugins/ui/test/serve-registry.test.ts` — booting `serve()` over the fixture, `/`, `/settings`, `/projects/<name>` resolve through the registry and the rendered page BODY is byte-equivalent to a captured baseline (golden snapshot of the body, EXCLUDING the prepended nav chrome region) (FR-002).
- **T013a** `[x]` [P] `packages/plugins/ui/test/nav-compose.test.ts` — `serve.ts` PREPENDS the registry-derived `NavNode` as the first node of every served view; with a built-in-only registry the composed nav lists `/`, `/settings`, the active `/projects/<name>` and marks the active route; a contributed page with `nav` metadata appears in the nav AND `GET /_ever/api/v1/pages` lists it (the page ROUTES and is SEEN); `assertNoIframe` still passes (FR-010, FR-033, FR-024).
- **T013b** `[x]` [P] `packages/plugins/ui/test/page-data-resolver.test.ts` — the registry runs the `PageDataResolver` before `project(ctx)`; a contributed page's `ctx.resolve(ref)` returns the bound provider (rendering from ITS data, not `ctx.data`); a built-in page reads `ctx.data` unchanged and never calls `resolve`; an unbound/ungranted ref → `ctx.resolve(ref) === undefined` and the page renders its empty state (`emptyText`), never a hard error; a throwing resolver degrades visibly (clarification: unbound → `undefined`) (FR-032, NFR-003).

## Phase C — Core implementation

- **T014** `[x]` Implement `packages/plugins/ui/src/render/page-registry.ts` — `DashboardPage`/`PageRoute`/`PageContext` (incl. the typed `resolve<T>(ref): T | undefined` accessor) + `createPageRegistry(): DashboardPageRegistry` (`add`/`match`/`pages`); first-match, dup-id + dup-exact-route rejection (makes T006 pass) (FR-001, FR-005, FR-006, FR-032).
- **T014a** `[x]` Implement the `PageDataResolver` in `packages/plugins/ui/src/render/page-registry.ts` (or a sibling `page-data-resolver.ts`) — `resolverFor(page)` builds the `ctx.resolve(ref)` accessor from the kernel's boot-resolved `provides[<Ref>]` binding under the contributing plugin's grant; the registry runs it immediately BEFORE `page.project(ctx)`; an unbound/ungranted ref returns `undefined` (shipped default → the page's empty state) and a throwing resolver is isolated (clarification: unbound → `undefined`) (FR-032, NFR-003). Depends on T014.
- **T015** `[x]` Implement `packages/plugins/ui/src/render/built-in-pages.ts` — wrap `renderProjectList`/`renderSettings`/`renderProjectView` (render-dashboard.ts) as built-in `DashboardPage` descriptors with nav metadata + tiers; their `project(ctx)` calls the existing projectors with `ctx.data`/`ctx.param`/`ctx.socketUrl` (FR-002, FR-008, FR-011). Depends on T014.
- **T016** `[x]` WIDEN `packages/plugins/ui/src/render/kit/catalog.ts` — add `NavNode`/`TableNode`/`KeyValueNode`/`LogStreamNode`/`MetricNode` to the `DashboardNode` union + `NODE_KINDS`; bump `CATALOG.version`; add a `childNodesOf` branch only for any container kind (the five are leaves — confirm) (makes T008 pass) (FR-012, FR-016).
- **T017** `[x]` WIDEN `packages/plugins/ui/src/render/project-html.ts` — add a `renderNode` `case` for each of the 5 kinds (the `default: never` check enforces it); use `escapeHtml`/`safeInternalHref`/`safeExternalHref`; a `key-value` masked row emits the redacted placeholder only (FR-013, FR-014). Depends on T016.
- **T018** `[x]` [P] WIDEN `packages/plugins/ui/src/render/render-solid/components.tsx` — add `solidComponents` entries for the 5 kinds; wire `nav` to `sidebarMenuButtonVariants` (theme/variants.ts) (FR-010, FR-013). Depends on T016.
- **T019** `[x]` [P] WIDEN `packages/plugins/ui/src/render/render-react/components.tsx` — mirror the `reactComponents` entries for the 5 kinds (parity with Solid) (FR-013). Depends on T016.
- **T020** `[x]` Implement `packages/plugins/ui/src/render/render-nav.ts` — `buildNav(registry, activeRoute): NavNode` deriving items from each page's `nav` metadata (group/label/order), marking the active route; encode names percent-safe (FR-010, NFR-008). Depends on T014, T016.
- **T020a** `[x]` Implement the nav-composition helper consumed by `serve.ts` (in `render-nav.ts`) — `composeNav(view, navNode): RenderedView` PREPENDS the registry-derived `NavNode` as the chrome region (index 0) of the served view WITHOUT altering the page BODY nodes; `assertNoIframe` still passes; a documented seam lets a host relocate/de-dupe (clarification: page-body nav present → always prepend) (FR-033). Depends on T020.
- **T021** `[x]` Implement `packages/plugins/ui/src/validate/parse-rendered-view.ts` — dependency-free `parseRenderedView(input): ParseResult<RenderedView>` + `serializeView(view, kitVersion): ApiEnvelope`; fail-closed on iframe + unknown kind; structural checks per kind (makes T011 pass) (FR-027, FR-029). Depends on T016.
- **T022** `[x]` Implement `packages/plugins/ui/src/server/authorize.ts` — `AuthorizationPort`/`ViewerScope`/`allowAllAuthorizationPort`; `scopePages(pages, scope)` + `scopeProjects(model, scope)`; a thrown/rejected/`null` authorize ⇒ deny (makes T012 pass) (FR-028, FR-031, NFR-006).
- **T023** `[x]` Implement `packages/plugins/ui/src/server/api.ts` — `UI_API_PREFIX`/`ApiEnvelope`/the `/pages`/`/view`/`/surfaces` handlers as pure fns over `(registry, view, kitVersion, scope)`; unknown route → typed 404 envelope (makes the data half of T010 pass) (FR-017..FR-024, FR-026). Depends on T014, T021, T022.

## Phase D — Integration (wire into serve + the plugin)

- **T024** `[x]` WIDEN `packages/plugins/ui/src/server/serve.ts` — (a) build a `DashboardPageRegistry` from built-ins (T015) + collected `UiSurfaceContribution`s; (b) replace the `view(route)` `if/else` (serve.ts:260) with `registry.match(route)` → run the `PageDataResolver` (populate `ctx.resolve`) → `page.project(ctx)`, then PREPEND the `render-nav` `NavNode` as the chrome region (index 0) of every served view via `composeNav` (body byte-equivalence preserved); (c) add the `UI_API_PREFIX` `dispatch` branch BEFORE the HTML fallback, AFTER `access.verify`, delegating to `src/server/api.ts`; (d) add `authorizationPort?`/`cors?` to `ServeOptions`, resolve the scope per request, filter pages/projects; default allow-all + CORS-off (FR-001, FR-002, FR-017, FR-028, FR-030, FR-032, FR-033). Depends on T014a, T015, T020a, T022, T023.
- **T025** `[x]` WIDEN `packages/plugins/ui/src/plugin.ts` — in `register(reg)`, collect `reg.get(UiSurfacePoint)` contributions and thread them into `serve()`'s registry assembly (after built-ins, under each plugin's grant) (FR-003, FR-004, NFR-003). Depends on T002, T024.
- **T026** `[x]` Implement `packages/plugins/ui/src/api/index.ts` — the `'./api'` subpath entry: re-export `RenderedView`, `parseRenderedView`, `serializeView`, `UI_API_PREFIX`, and the `DashboardPage`/registry types for the platform (FR-025). Depends on T021, T023.
- **T027** `[x]` WIDEN `packages/plugins/ui/src/index.ts` — additively re-export the registry types + the surface point re-export + the api surface; keep the existing exports intact (NFR-002). Depends on T014, T023, T026.

## Phase E — Polish

- **T028** `[ ]` **DEFERRED (folded into the shipped wiring/manifest coverage).** No standalone `no-new-dep.test.ts` shipped; the NFR-004 vendor-free boundary holds by the unchanged `package.json` `dependencies` set and the in-source vendoring header rule (T003), and is enforced across the program via the manifest + `src/**` import review. The only dependency added in this program range (`@ever-zero/plugin-admin`) belongs to spec 053, not 048. Nothing guards it as a dedicated test — recommend adding `no-new-dep.test.ts` later if a future dependency creep is a concern (NFR-004).
- **T029** `[x]` [P] Edge-case hardening across `page-registry.ts`/`api.ts`/`authorize.ts`: a page whose `project(ctx)` throws is isolated (one bad page does not break the render); a page whose returned `tier`/`route` disagrees with its descriptor is reported; a contributed page needing an ungranted resource degrades visibly. Extend the matching tests (FR-006 Edge Cases, NFR-003).
- **T030** `[x]` [P] Update `packages/plugins/ui/README.md` — document the `DashboardPage` registry, contributing pages via `UiSurfacePoint`, the five content kinds, the `/_ever/api/v1/` JSON API + the `'./api'` import, and the `AuthorizationPort` seam; link `../../docs/specs/048-ui-surface-contributions/quickstart.md` (NFR-002).
- **T031** `[ ]` **DEFERRED (no standalone `acceptance-trace.test.ts` shipped).** The quickstart-trace coverage is folded into the per-step suites (`page-registry`/`ui-surface-point`/`json-api`/`parse-rendered-view`/`authorize`/`serve-registry`/`nav-compose`/`page-data-resolver`.test.ts), each asserting the FR/NFR its step maps to; a single trace-table test was not built. Clarification-gated assertions remain flagged pending in the individual suites.
- **T032** `[x]` Update `docs/specs/048-ui-surface-contributions/plan.md` Progress checkboxes + record the seven `[NEEDS CLARIFICATION]` resolutions (or that they remain routed to Governance) next to the tasks that encoded a default (T006/pattern-collision, T010/unknown-route, T024/CORS, T012/authorize-failure, T011/unknown-kind, T014a/`ctx.resolve`-unbound-ref, T020a/nav-body-dedupe). *(Done in this reconciliation pass — see plan.md Progress.)*

---

## Dependencies

- **Setup before everything:** T001 → T002 (point needs the item type); T003/T004/T005 scaffold contracts/manifest/skeletons every later task imports.
- **TDD gate:** all Phase B tests (T006–T013) are written and failing BEFORE the Phase C impl that makes them pass.
- **Core chains:**
  - T014 (registry) → {T014a (PageDataResolver), T015, T020, T023, T024}
  - T016 (catalog widen) → {T017, T018, T019, T020, T021}
  - T017 (html switch) gates the `default: never` compile; T018/T019 are the parity pair
  - T020 (buildNav) → T020a (composeNav prepend)
  - {T021, T022} → T023 (api handlers) → T024 (serve wiring)
  - T014a + T015 + T020a + T022 + T023 → T024  (serve runs the resolver + prepends nav + dispatches JSON + scopes)
- **Integration chain:** T024 → T025 (point collection) ; T021+T023 → T026 (`./api`) → T027 (index).
- **Polish (T028–T032)** runs after the modules they harden exist; T032 last.

## Parallel Execution Examples

- **Batch 1 — Setup (after T001/T002):** T003, T004, T005 in parallel (contracts / manifest / skeletons — distinct files).
- **Batch 2 — Tests first (after T003–T005):** T006, T007, T008, T009, T010, T011, T012, T013, T013a, T013b in parallel — each its own `test/*` file.
- **Batch 3 — Catalog renderers (after T016):** T018 (Solid map) and T019 (React map) in parallel; T017 (html switch) lands first to satisfy the `never` check.
- **Batch 4 — Independent core (after T014/T016):** T021 (`parse-rendered-view.ts`) and T022 (`authorize.ts`) in parallel — different subtrees; converge at T023.
- **Batch 5 — Polish:** T028, T029, T030 in parallel; then T031, then T032.
