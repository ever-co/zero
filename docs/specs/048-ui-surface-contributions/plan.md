# Implementation Plan: @ever-zero/plugin-ui surface contributions (page registry · JSON API · authorization seam)

**Spec**: ./spec.md · **Repo**: ever

> Scope: the extensibility spine inside the existing `packages/plugins/ui` (`@ever-zero/plugin-ui`) plus
> one kernel extension-point definition in `packages/plugin`. Three additive seams: (1) an ordered
> `DashboardPage` registry that replaces the hardcoded `view(route)` `if/else` in `serve.ts:260`
> (built-ins register themselves); (2) a kernel `UiSurfacePoint = definePoint<UiSurfaceContribution>
> ('ever.ui-surface')` so other plugins contribute pages; (3) a versioned JSON HTTP API under
> `UI_API_PREFIX = '/_ever/api/v1/'` + a `parseRenderedView` validator + a `'./api'` package export +
> an injectable `AuthorizationPort`. Five additive `DashboardNode` content kinds (`nav`/`table`/
> `key-value`/`log-stream`/`metric`) are the shared 049–053 vocabulary. OUT of scope (separate
> work/repo): the concrete 049–053 feature pages; the platform's own routing/auth/React tree
> (`platform`); the `RenderEngineRef` json-render wiring and the PTY/wterm relay internals
> (feature 019); a write/mutation HTTP API. Everything traces to the design doc (§67, §71.5, §72.8)
> and the design over the real `packages/plugins/ui` + `packages/plugin` code;
> nothing is invented. Genuine gaps are marked `[NEEDS CLARIFICATION]`.

## Technical Context

| Concern | Choice | WHY |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24, pure ESM** | Repo baseline (CLAUDE.md); `@ever-zero/plugin-ui` is a normal package — no new runtime. |
| Page registry | **An ordered `DashboardPage[]` + first-match `match(path)`**, replacing `view(route)`'s `if/else` (`serve.ts:260`) | today a "page" is implicitly a projector fn + a literal route match. The registry makes pages declarative + contributable; built-ins (`renderProjectList`/`renderSettings`/`renderProjectView`, render-dashboard.ts:75/106/127) register themselves so behaviour is unchanged (FR-002). |
| Plugin contribution | **A kernel accumulating extension point `UiSurfacePoint` (`definePoint<UiSurfaceContribution>('ever.ui-surface')`)** in `packages/plugin/src/points.ts` | The design + points.ts: `ExtensionPoint<T>` = many contributions accumulate (§32). Mirrors `CommandPoint`/`ProtocolPoint` exactly; `reg.get(UiSurfacePoint).add(...)` is the established contribution path (registrar.ts). Plugins install at runtime, least privilege (Principle 9). |
| Content kinds | **5 additive `DashboardNode` kinds** (`nav`/`table`/`key-value`/`log-stream`/`metric`) widening the closed union (`catalog.ts:136`) | the catalog is closed-but-additive ("ADDITIVE — never remove", catalog.ts:81). `nav` fills GAP 2 (wire the unused `sidebarMenuButtonVariants`, variants.ts:82). The FOUR-PLACE registration is the cost; the `default: never` check (project-html.ts:204) compiler-enforces 2 of the 4. |
| JSON API | **A new `dispatch` branch under `UI_API_PREFIX='/_ever/api/v1/'`, before the HTML fallback, after `access.verify`** | `DispatchResult` already carries any `contentType` (serve.ts:65) so the branch is purely additive; `CLIENT_ASSET_PREFIX='/_ever/'` (static-assets.ts:18) is the prefix precedent; the JSON serialises the SAME `view(route)` (serve.ts:260) so HTML/JSON never drift (Principle 7). |
| Inbound validation | **`parseRenderedView(input): ParseResult<RenderedView>`** (hand-rolled, dependency-free) | none exists today; the platform must validate before lowering (Principle 5 — never trust unvalidated input). Hand-rolled returning the package's `ParseResult` shape keeps the optional plugin dependency-free (NFR-004), mirroring the existing `registry-schema.ts` validators (feature 019 D4). |
| Platform export | **A new `'./api'` package subpath export** re-exporting the IR types + validator + page-registry types | the platform does NOT import `@ever-zero/plugin-ui` today; the existing `'./react'` export (render-react/index.tsx) is the platform-facing precedent. `'./api'` lets the SaaS import the contract instead of scraping the `__ever_view` script tag — closing the parity loop with one IR. |
| Authorization | **An injectable `AuthorizationPort` (additive `ServeOptions.authorizationPort`); default allow-all** | today auth is one session token = sees-everything; there is no per-tenant seam. `accessPort`/`consoleCommand` (serve.ts:119/134) are the additive-`ServeOptions` precedent. Default reproduces today (Principle 8 — swappable behind a typed interface; NFR-002 additive). |
| Access / binding | **Unchanged** — keep `SessionAccess` loopback-token + `defaultBinding()` node:http; the JSON branch sits behind `access.verify` | the session-token gate already protects both HTTP + WS (serve.ts:361/376); the JSON endpoints reuse it (FR-023). No new binding. |
| Config / data | **None new** — built-in pages render from the existing `Workspace` model (`src/workspace/model.ts`) via `ctx.data` (unchanged) | projector fns already take the workspace model; `PageContext.data` carries it. No DB, no new config (Principle 1). |
| Per-page provider data | **A typed `ctx.resolve(ref)` accessor + a `PageDataResolver` step the registry runs before `project(ctx)`** (FR-032) | A contributed feature page (deployments/logs/secrets/domains/plugins) reaches data that does NOT live in `ctx.data`; `ctx.resolve` reads the kernel's boot-resolved `provides[<Ref>]` binding under the plugin's grant (no new resolution machinery, request path never re-resolves). 049–053 reference it verbatim; an unbound ref → the page's empty state. `ctx.data` is never narrowed (NFR-002). |
| Nav composition | **`serve.ts` PREPENDS the registry-derived `NavNode` as the chrome region (index 0) of every served view** (FR-033) | Deriving the node (FR-010) is not enough — the audit found no requirement for WHERE it enters a view. Prepending an additive chrome region makes `0 ui` route + SHOW the page while keeping FR-002 body byte-equivalence (the body snapshot excludes the prepended nav). |
| Testing | **Vitest** — registry, point-wiring, catalog FOUR-PLACE parity, JSON-dispatch, `parseRenderedView` round-trip, authz default/deny | Repo baseline; existing suites (`render-dashboard.test.ts`, `server.test.ts`, `catalog-expansion.test.ts`, `renderer-parity.parity.test.tsx`) are the extension targets. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/plugin` (`workspace:*`) — owns `definePoint` + the `ExtensionPoint<T>` machinery; this feature ADDS `UiSurfacePoint` there next to `CommandPoint`/`ProtocolPoint` (points.ts) and consumes it from `@ever-zero/plugin-ui` via `register(reg)`.
- `@ever-zero/kernel` (peer) — discovers the manifest's `contributes: ["ever.command","ever.ui-surface"]` pre-boot and accumulates the contributions through the registrar.
- The existing `@ever-zero/plugin-ui` internals only — `serve.ts` (dispatch/view), `render/kit/catalog.ts` (the IR), `render/render-dashboard.ts` (built-in projectors), `render/renderer-contract.ts` (`renderNodeWith`/`ComponentMap`), `render-solid` + `render-react` (the two maps), `project-html.ts` (the inert switch), `server/access.ts` (the gate). All widened, never replaced.

**The feature deliberately does NOT depend on:** any new runtime package (no HTTP framework, no validator lib, no auth vendor — NFR-004); the hosted platform (the `'./api'` export is *consumed by* the platform, it does not depend *on* it); the `RenderEngineRef`/json-render wiring (the IR is the stable seam; engine wiring is feature 019 TODO M2); the PTY/wterm relay internals (`log-stream` reuses the existing socket mechanism). It ships **no** iframe.

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | NFR-001/FR-011: a contributed page renders from `ctx.data` + the package kit; no UI code is read from a data/workspace repo. The catalog + the new kinds are kit-layer inputs versioned in the package. |
| 2 | Agent is the request handler | **PASS (scoped)** | The dashboard is served at request time from data (feature 019). This feature only adds a registry/dispatch layer in front of the same `view(route)`; it introduces no build-time codegen. The `RenderEngineRef` streaming remains feature 019's seam. |
| 3 | Probabilistic planning, deterministic output | **PASS** | The new kinds are primitives-only (`NodeValue`), JSON-safe, deterministic; `parseRenderedView` validates structurally; no free-form markup path is introduced. |
| 4 | Cache-first: inference is the exception | **PASS** | FR-008: a `'cached'` page is a deterministic fn of `ctx.data`; `'live'` (a `log-stream`/console mount) is the earned exception. The `…/pages`/`…/surfaces` endpoints are pure derivations. |
| 5 | No hallucinated facts — everything grounded | **PASS** | FR-029: `parseRenderedView` rejects untrusted/forged inbound JSON (fail closed on iframe + unknown kinds) and never executes input; pages derive from grounded repo data. |
| 6 | Sandboxed execution — no iframes, ever | **PASS** | FR-016: no added kind is an iframe; `log-stream` is a DOM-terminal slot like `console-mount`; `assertNoIframe` guards every view AND the inbound validator rejects an iframe node. |
| 7 | One source, every audience — bi-modal | **PASS** | NFR-007/FR-021: the JSON `…/view` is the agent/host projection of the SAME `view(route)` the HTML uses; human + host surfaces do not diverge. This feature is precisely the bi-modal seam (one IR → HTML + JSON + React). |
| 8 | Everything swappable except the substrate | **PASS** | The page registry, the `RenderEngine` seam (unchanged), and the new `AuthorizationPort` are all typed interfaces with defaults; the binding stays the injectable `ServerBinding`. No vendor baked in. |
| 9 | Plugins install at runtime, never build-wired | **PASS** | NFR-003/FR-004: page contributions arrive through the kernel's runtime extension point + registrar under least-privilege grants; `@ever-zero/plugin-ui` adds the `ever.ui-surface` capability without build-wiring. Secrets never enter the IR (FR-014, NFR-005). |
| 10 | Self-improvement = reviewable, reversible commits | **NA** | The improvement loop is `packages/runtime`, not this plugin. No self-modifying behaviour here. |
| 11 | Stable, crawlable URLs | **PASS** | NFR-008: registered pages keep stable, addressable routes; the existing `/`, `/settings`, `/projects/<name>` are preserved and names stay percent-encoded. |
| 12 | TypeScript first; one spec across languages | **PASS** | Ships in the Apache-2.0 TS framework repo; no Python/Rust scope; the contract is one TS surface the platform consumes. |

**Violations / gates:** No principle is violated. The one watched item is Principle 2: this feature must remain a *dispatch/registry* layer in front of the existing request-time render — it must not become a build-time route table. The five `[NEEDS CLARIFICATION]` items are open questions routed to Governance, not constitutional conflicts; each has a shipped default behind a seam (spec.md Clarifications).

## Project Structure

Real paths this feature touches in the `ever` monorepo. Everything is **additive** to the existing `packages/plugins/ui` (verified against the package) plus one definition in `packages/plugin`.

```
packages/plugin/
  src/
    points.ts                          # ADD: export const UiSurfacePoint = definePoint<UiSurfaceContribution>('ever.ui-surface')
    capabilities.ts                    # ADD: the UiSurfaceContribution + DashboardPage item types (owned by @ever-zero/core/@ever-zero/plugin per the points.ts pattern)

packages/plugins/ui/
  package.json                         # ADD: "ever".contributes += "ever.ui-surface"; exports += "./api"  (NO new dependency — NFR-004)
  contracts/
    ui-surface.ts                      # in-package re-export of docs/specs/048/contracts/ui-surface.ts (source-of-truth = catalog.ts + the point)
    ui-json-api.ts                     # in-package re-export of docs/specs/048/contracts/ui-json-api.ts
  src/
    index.ts                           # ADD: re-export the registry types + the api module surface (additive)
    plugin.ts                          # ADD: register({ UiSurfacePoint }) — collect contributions; register built-in pages
    render/
      kit/
        catalog.ts                     # WIDEN: add NavNode/TableNode/KeyValueNode/LogStreamNode/MetricNode to the union + NODE_KINDS; bump CATALOG.version; extend childNodesOf for container kinds (table/key-value have none new; nav/log-stream/metric are leaves)
      project-html.ts                  # WIDEN: add a `case` per new kind to renderNode (the `default: never` check enforces it); use escapeHtml/safeInternalHref/safeExternalHref
      render-solid/components.tsx      # WIDEN: add solidComponents entries for the 5 kinds (wire `nav` to sidebarMenuButtonVariants)
      render-react/components.tsx      # WIDEN: mirror reactComponents entries for the 5 kinds
      page-registry.ts                 # NEW: DashboardPage + DashboardPageRegistry (createPageRegistry(): add/match/pages); first-match, reject dup id/exact route; PageContext now carries ctx.resolve(ref); the PageDataResolver step runs before project(ctx) (FR-032)
      built-in-pages.ts                # NEW: wrap renderProjectList/renderSettings/renderProjectView as built-in DashboardPage descriptors (with nav metadata); built-ins read ctx.data unchanged (never ctx.resolve)
      render-nav.ts                    # NEW: derive a NavNode from the registry's pages' nav metadata + the active route (FR-010); serve.ts PREPENDS this node as the chrome region of every served view (FR-033)
    server/
      serve.ts                         # WIDEN: view(route) iterates the registry instead of the if/else; run the PageDataResolver (populate ctx.resolve) before page.project(ctx); PREPEND render-nav's NavNode as the chrome region of every served view (FR-033, body byte-equivalence preserved); add the UI_API_PREFIX dispatch branch (before HTML, after access.verify); thread authorizationPort + cors into ServeOptions + the dispatch/scoping
      api.ts                           # NEW: UI_API_PREFIX, ApiEnvelope, serializeView, the /pages|/view|/surfaces handlers (pure, given a registry + view fn)
      authorize.ts                     # NEW: AuthorizationPort, ViewerScope, allowAllAuthorizationPort (default), scoping helpers (filter pages/projects)
    api/
      index.ts                         # NEW: the './api' subpath entry — re-export RenderedView, parseRenderedView, serializeView, DashboardPage(+registry) types
    validate/
      parse-rendered-view.ts           # NEW: parseRenderedView — dependency-free fail-closed validator (reject iframe + unknown kinds)
  test/
    page-registry.test.ts              # NEW: add/match/order; dup id + exact-route rejection; built-ins-first no-shadow
    ui-surface-point.test.ts           # NEW: contributions accumulate; folded after built-ins; zero-contributor = today's behaviour
    catalog-expansion.test.ts          # EXTEND: the 5 new kinds present in all FOUR places; no iframe kind
    renderer-parity.parity.test.tsx    # EXTEND: Solid ≡ React ≡ inert-HTML for the 5 new kinds
    json-api.test.ts                   # NEW: /pages|/view|/surfaces envelopes; data-equal to view(route); 401 behind gate; 404 unknown route
    parse-rendered-view.test.ts        # NEW: round-trip via serializeView; reject iframe + unknown kind (fail closed)
    authorize.test.ts                  # NEW: default allow-all; injected port narrows; null/throw denies (fail closed)
    serve-registry.test.ts             # NEW: serve() resolves built-in routes via the registry; HTML byte-equivalent to baseline

docs/specs/048-ui-surface-contributions/
  spec.md  plan.md  tasks.md  research.md  data-model.md  quickstart.md
  contracts/
    ui-surface.ts                      # DashboardPage/registry + UiSurfacePoint + the 5 additive node kinds
    ui-json-api.ts                     # UI_API_PREFIX/ApiEnvelope + parseRenderedView/serializeView + AuthorizationPort

# NOT created here (separate spec / separate repo — listed so the boundary is explicit):
#   docs/specs/049..053  (deployments / logs / secrets / domains / plugin-admin pages)  — CONSUME this spine
#   `platform`  (the platform that consumes './api' + './react' + AuthorizationPort)    — separate repo
#   the RenderEngineRef (json-render + Solid) streaming wiring                            — feature 019 TODO M2
```

Notes:
- The contracts are **vendored, not imported** (CLAUDE.md Known Gotchas): `src/**` imports the in-package `contracts/*` re-exports / the real `catalog.ts`, never `docs/specs/`. When a contract changes, update both.
- Adding the `ever.ui-surface` literal to the manifest `contributes` is a pure-data edit (the manifest is read pre-execute); it adds no grant by itself.
- The five new kinds are all **leaf** kinds except where noted; `childNodesOf` needs a branch only for a container kind — none of the five nests `DashboardNode` children (table/key-value/metric carry primitives; nav carries link descriptors; log-stream is a slot), so `walkNodes`/`assertNoIframe` stay correct without a new `childNodesOf` branch. (Confirm during implementation.)

## Phase 0 — Research → `research.md`

Decisions to lock before design (all grounded + §67/§71.5/§72.8):

1. **Page registry shape** — `DashboardPage[]` + first-match `match(path)` vs a `Map<routePattern, fn>`; how built-ins register so the HTML output is byte-equivalent; the route-collision policy (exact = hard error, pattern = first-match). (Resolves FR-001/FR-006.)
2. **`UiSurfacePoint` definition + collection** — defining the point in `points.ts` like `CommandPoint`; where `@ever-zero/plugin-ui` collects `reg.get(UiSurfacePoint)` contributions and folds them into the registry after built-ins, under each plugin's grant. (Resolves FR-003/FR-004.)
3. **The five content kinds + the FOUR-PLACE registration** — exact shapes; which are containers; wiring `nav` to `sidebarMenuButtonVariants`; the compiler-enforced `default: never` discipline. (Resolves FR-012/FR-013.)
4. **JSON dispatch branch + envelope** — the `UI_API_PREFIX` arm before the HTML fallback after `access.verify`; the `ApiEnvelope` shape; the unknown-route policy (404 default). (Resolves FR-017..FR-024, FR-026.)
5. **`parseRenderedView` + the `'./api'` export** — a dependency-free fail-closed validator; round-trip with `serializeView`; the platform-facing subpath mirroring `'./react'`. (Resolves FR-025/FR-027/FR-029.)
6. **`AuthorizationPort` seam + scoping** — the injectable `ServeOptions` field; default allow-all; fail-closed deny; how a `ViewerScope` filters the page list + project views; the CORS default. (Resolves FR-028/FR-030/FR-031.)
7. **`PageContext` provider resolution + nav composition** — the typed `ctx.resolve(ref)` accessor + the `PageDataResolver` step the registry runs before `project(ctx)` so a contributed page reaches ITS provider data (not the whole-workspace `ctx.data`), and where `serve.ts` PREPENDS the registry-derived `NavNode` chrome region so `0 ui` routes + shows the page. (Resolves FR-032/FR-033; built-ins unchanged.)

Each entry: **Decision / Rationale / Alternatives considered**, citing the design finding + design section.

## Phase 1 — Design

- **`data-model.md`** — the runtime entities: `DashboardPage` + `PageRoute` + `PageContext` (now carrying `ctx.resolve(ref)`) + the `PageDataResolver` step, `DashboardPageRegistry`, `UiSurfaceContribution` + `UiSurfacePoint`, the five `DashboardNode` kinds (with the FOUR-PLACE note + the no-iframe + masking invariants) + the `serve.ts` nav-composition (prepend) note, `RenderedView`/`RenderTier` (referenced, unchanged), `ApiEnvelope` + the three response shapes, `parseRenderedView`/`ParseResult`, `AuthorizationPort` + `ViewerScope` — each with validation rules + relationships citing FRs.
- **`contracts/`**:
  - `ui-surface.ts` — `DashboardPage`/`DashboardPageRegistry`/`PageContext`, `UiSurfacePoint`/`UiSurfaceContribution`, and the five additive node kinds (+ the FOUR-PLACE reminder + the invariants block).
  - `ui-json-api.ts` — `UI_API_PREFIX`/`ApiEnvelope`/the three responses, `parseRenderedView`/`serializeView`/the `'./api'` module shape, and `AuthorizationPort`/`ViewerScope`/`allowAllAuthorizationPort` (+ the invariants block).
- **`quickstart.md`** — how a developer exercises the feature once built: register a built-in page through the registry, contribute a page from a second plugin through `UiSurfacePoint` and see it routable + in the nav, compose a page from the new kinds, fetch `/_ever/api/v1/pages` + `…/view?route=…` and confirm the envelope + data-equality + the 401 gate, validate a view with `parseRenderedView` (and watch it reject an iframe), and inject an `AuthorizationPort` that scopes the page list to one project.

## Complexity & Risks

- **The FOUR-PLACE registration is the load-bearing chore.** Each new kind must land in the union+manifest, the inert-HTML switch, the Solid map, and the React map. Mitigation: the `default: never` exhaustiveness check (project-html.ts:204) fails the build for 2 of the 4; the renderer-parity test (`renderer-parity.parity.test.tsx`) catches a silent Solid/React drop (the maps are partial → silent `null` fallback). Extend both tests for the five kinds as part of Phase B.
- **Byte-equivalence of the built-in HTML after the registry swap + the nav prepend (FR-033).** Replacing the `if/else` `view(route)` with a registry must not change the rendered page BODY for `/`, `/settings`, `/projects/<name>`; the registry-derived `nav` node is COMPOSED in (prepended) by `serve.ts` as an additive chrome region, so FR-002's byte-equivalence is scoped to the BODY, asserted separately from the prepended nav. Mitigation: built-ins wrap the *same* projector functions; the golden-snapshot test (`serve-registry.test.ts`) snapshots the page body separately from the prepended nav region, and a dedicated assertion checks the composed nav lists the built-in pages + marks the active route (FR-002, FR-033).
- **Nav is composed, not just derived (FR-033).** A `NavNode` builder that nothing inserts into a served view would leave `0 ui` showing no navigation — the audit gap. Mitigation: `serve.ts` prepends the node at index 0 and `serve-registry.test.ts` asserts the served view starts with the nav region and `GET …/pages` lists every page; the page-body snapshot excludes the chrome region.
- **Per-page provider data without widening `ctx.data` (FR-032).** A contributed feature page must reach its own provider data; pollution of the shared workspace model would couple every feature into the core read-model. Mitigation: `ctx.resolve(ref)` reads the kernel's already-resolved `provides[<Ref>]` binding under the plugin's grant (the request path never re-resolves); the `PageDataResolver` runs before `project(ctx)`; an unbound/ungranted ref returns `undefined` so the page degrades to its empty state (creds-free by default). Built-ins keep reading `ctx.data` unchanged. Cover with a registry/resolver test (extend `page-registry.test.ts`).
- **Registry ordering / no-shadow.** A contributed page must not override `/settings` or `/`. Mitigation: built-ins register first; `add` rejects a duplicate exact route + duplicate id; `match` is first-match (FR-006).
- **Authorization fail-closed integrity.** A multi-tenant host must never see another tenant's projects via a missed filter. Mitigation: the default port is the only allow-all path and is session-gated; a `null`/rejected/thrown port denies; the scope filters BOTH `…/pages` and `…/view` + the in-process project list (NFR-006, FR-031). Cover with `authorize.test.ts`.
- **No new dependency (NFR-004).** The temptation is a validator/HTTP lib. Mitigation: `parseRenderedView` is hand-rolled returning the existing `ParseResult` shape; the JSON branch reuses `node:http` `DispatchResult`; a `no-new-dep` guard test (extend `plugin-wiring`-style) asserts `package.json` `dependencies` is unchanged.
- **`UiSurfacePoint` location confusion.** The `*Ref`/`*Point` cosmetic-mirror caveat is about provider refs; `UiSurfacePoint` is a *point* (accumulating) defined directly in `@ever-zero/plugin/points.ts` next to `CommandPoint` — no core/plugin mirror split. Confirm the item type lives where `CommandContribution` lives (`capabilities.ts`).
- **Seven genuine `[NEEDS CLARIFICATION]` items (routed to Governance; each has a shipped default behind a seam — see spec.md Clarifications):** pattern-route collision policy; unknown-api-route 404 vs fall-through; cross-origin CORS policy; authorize() failure mode (403 vs 5xx); `parseRenderedView` on an unknown-but-non-iframe kind (reject vs drop); `ctx.resolve(ref)` for an unbound ref (return `undefined` → empty state, FR-032); nav composition when a page body already emits a `nav` node (always prepend chrome, FR-033). Plus the open `ctx.data` read-model surface (full workspace vs scoped projection), now complemented by the `ctx.resolve`/`PageDataResolver` seam.

## Progress

> **Reconciled (T032, docs-truthfulness pass).** The extensibility spine shipped in `@ever-zero/plugin-ui`
> + `@ever-zero/plugin` `UiSurfacePoint` and is exercised by the Phase-B suites; Status advanced to
> *Implemented* in spec.md + the specs README. Two Phase-E tests were NOT built as standalone files
> and are DEFERRED (see tasks.md): T028 `no-new-dep.test.ts` (the NFR-004 boundary holds by the
> unchanged `dependencies` set + the in-source vendoring rule, not a dedicated guard) and T031
> `acceptance-trace.test.ts` (the quickstart-trace coverage is folded into the per-step suites). T003's
> vendored contracts shipped IN-SOURCE (header blocks) rather than as `contracts/ui-surface.ts`/
> `contracts/ui-json-api.ts` re-export files.

- [x] Spec read; all FR/NFR traced to §67/§71.5/§72.8 + the design
- [x] Phase 0 research complete (`research.md`) — 7 decisions with rationale + alternatives (incl. D7 PageContext provider resolution)
- [x] Constitution Check passed (Principles 1, 6, 7, 8, 9 explicitly honored; no unjustified violation)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] `DashboardPage` registry replaces the `if/else`; built-in page BODY byte-equivalent (golden snapshot)
- [x] `serve.ts` PREPENDS the registry-derived `NavNode` chrome region into every served view; `0 ui` routes the page + `GET …/pages` lists it; nav lists built-ins with the active route marked (FR-033, FR-024)
- [x] `PageContext` exposes `ctx.resolve(ref)`; the `PageDataResolver` runs before `project(ctx)`; built-ins read `ctx.data` unchanged; an unbound ref degrades to the page's empty state (FR-032)
- [x] `UiSurfacePoint` defined in `points.ts`; contributions accumulate after built-ins under grants
- [x] 5 additive kinds registered in all FOUR places; no iframe; masked rows carry no secret
- [x] JSON API under `/_ever/api/v1/` behind the session gate; envelopes data-equal to `view(route)`
- [x] `parseRenderedView`/`serializeView` round-trip + fail-closed; `'./api'` export added
- [x] `AuthorizationPort` injectable; default allow-all (session-gated); injected port narrows + fails closed
- [x] No new runtime dependency; loopback-only + CORS-off defaults preserved (guarded by review, not a standalone `no-new-dep` test — T028 DEFERRED)
- [x] Seven `[NEEDS CLARIFICATION]` items recorded with shipped defaults; routed to Governance — pattern-collision=first-match (T006), unknown-api-route=404 (T010), CORS=off (T024), authorize-failure=deny (T012), unknown-kind=reject (T011), unbound `ctx.resolve` ref=`undefined`→empty-state (T014a), page-body nav present=always-prepend (T020a)
