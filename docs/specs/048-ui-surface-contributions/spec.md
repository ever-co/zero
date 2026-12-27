# Feature Specification: @ever-zero/plugin-ui surface contributions (page registry · JSON API · authorization seam)

**Feature Key**: `048-ui-surface-contributions` · **Product**: ui · **Status**: Implemented (aligned to shipped code) · **Design refs**: §67 (the 0 ui dashboard, rendered as an Ever Zero app), §71.5 (the local dashboard flow + the loopback URL), §72.8 (the dashboard — an optional plugin), Constitution Principles 1 (facts not code), 4 (cache-first), 6 (no iframes), 7 (one source, every audience), 8 (everything swappable behind a typed interface), 9 (runtime, least-privilege plugins)

## Summary

This is the **foundation spec** for the dashboard's extensibility — the spine the next five UI feature specs (049–053) build on. Today `@ever-zero/plugin-ui` has no page registry (a hardcoded `if/else` `view(route)` switch in `serve.ts:260`), no navigation IR node, no JSON HTTP endpoint (the `RenderedView` IR is only reachable as an embedded `<script id="__ever_view">` tag), and no way for *other* plugins to contribute pages — the plugin contributes only `ever.command`. This spec introduces all of that, **additively**: an ordered **`DashboardPage` registry** that `serve.ts` iterates instead of the `if/else` chain (built-in pages register themselves, so `renderProjectList` / `renderSettings` / `renderProjectView` keep working unchanged); a kernel **`UiSurfacePoint`** accumulating extension point (`definePoint<UiSurfaceContribution>('ever.ui-surface')`, mirroring `CommandPoint` / `ProtocolPoint`) so any plugin (`deploy-*`, `secrets-*`, `domains`, `plugin-admin`) can contribute a page; five **additive `DashboardNode` content kinds** (`nav`, `table`, `key-value`, `log-stream`, `metric`) as the shared vocabulary 049–053 reuse; a versioned **JSON HTTP API** under `UI_API_PREFIX = '/_ever/api/v1/'` that serialises the *same* `view(route)` output (with `parseRenderedView` + a `'./api'` package export so the platform imports the contract instead of scraping HTML); and an injectable **`AuthorizationPort`** so a multi-tenant host maps its own identity → which projects/pages a request may see, without forking `serve()`.

The dependency-free-default, vendor-free, loopback-only posture of `@ever-zero/plugin-ui` is preserved end to end: every seam ships an in-process default that reproduces today's behaviour exactly. The JSON API is the seam that lets the platform — which does **not** import `@ever-zero/plugin-ui` at all today — consume `/api` + `./react` and close the local-UI ↔ platform parity loop with one shared IR.

## User Scenarios & Testing

### Primary user story

A plugin author building a deployments view (049) wants their page to appear in the dashboard like a built-in, without editing `@ever-zero/plugin-ui`'s `serve.ts`. They register a `DashboardPage` through the kernel's `UiSurfacePoint` from their own plugin's `register(reg)`; on the next `0 ui`, the page is routable, appears in the dashboard navigation, and renders from the shared IR using the `table`/`metric`/`log-stream` content kinds — no fork, no core edit. Separately, the hosted platform wants to render the *same* project views as the local dashboard rather than maintaining a parallel React surface: it fetches the page's `RenderedView` as JSON from `/_ever/api/v1/view?route=…`, validates it with `parseRenderedView`, and lowers it with the package's existing React renderer — scoped to the requesting tenant through an injected `AuthorizationPort`.

### Acceptance Scenarios

1. **Given** `@ever-zero/plugin-ui` with only its built-in pages, **When** the dashboard is served, **Then** `serve.ts` resolves `/`, `/settings`, and `/projects/<name>` through the `DashboardPageRegistry` (the built-ins registered themselves) and the rendered HTML is byte-equivalent to today's, with the `if/else` switch gone. (FR-001, FR-002)

2. **Given** a separate plugin that contributes `{ plugin, pages: [deploymentsPage] }` via `UiSurfacePoint`, **When** the kernel boots `@ever-zero/plugin-ui` with that plugin present, **Then** the contributed page is registered after the built-ins, is routable at its declared route, and appears in the dashboard navigation under its `nav.group`. (FR-003, FR-004, FR-010)

3. **Given** two plugins each contribute pages, **When** the registry is assembled, **Then** every contributed page from every plugin stays active (accumulation), and a contributed page MUST NOT override an exact built-in route. (FR-004, FR-006)

4. **Given** a page composed of the new content kinds, **When** it renders, **Then** the `RenderedView` carries `nav` / `table` / `key-value` / `log-stream` / `metric` nodes drawn from the shared catalog, and `assertNoIframe(view.nodes)` passes (no iframe kind exists). (FR-012, FR-016)

5. **Given** the dashboard is served, **When** a client requests `GET /_ever/api/v1/view?route=/settings`, **Then** the server returns `application/json` — an `ApiEnvelope` with `apiVersion: 'v1'`, the live `kitVersion`, and `data` being the *same* `RenderedView` the HTML path renders for `/settings`. (FR-020, FR-021, FR-022)

6. **Given** the JSON API, **When** a client requests `GET /_ever/api/v1/pages`, **Then** it receives metadata for every registered page (built-in and contributed) in registry order, sufficient to build navigation and a route map without fetching each view. (FR-024)

7. **Given** an unauthenticated request (no/invalid session token), **When** it hits any `/_ever/api/v1/*` endpoint, **Then** it gets `401` exactly as the HTML surface does — the JSON API sits behind the existing session-token gate. (FR-023)

8. **Given** the platform imports `@ever-zero/plugin-ui/api`, **When** it validates a fetched view with `parseRenderedView` and then lowers it with `@ever-zero/plugin-ui/react`, **Then** an inbound payload containing an `iframe`-kind node is rejected (never lowered) and a well-formed view round-trips through `serializeView` → `parseRenderedView` unchanged. (FR-025, FR-027, FR-029)

9. **Given** a host injects an `AuthorizationPort` that scopes a request to one project, **When** that request fetches `/_ever/api/v1/pages` and `…/view?route=/projects/other`, **Then** the page list and the cross-tenant project view are filtered to the allowed scope, while a request with no port injected sees everything (today's behaviour). (FR-028, FR-031)

10. **Given** an injected `AuthorizationPort` returns `null` (or rejects), **When** a request is evaluated, **Then** it is denied (fail closed) — never allowed by default. (FR-031, NFR-006)

11. **Given** a contributed page with `nav: { group, label }` metadata registered through `UiSurfacePoint`, **When** a user runs `0 ui` and loads any route, **Then** `serve.ts` composes the registry-derived `NavNode` into the served view (prepended as the first node) so the page is reachable from the nav and `GET /_ever/api/v1/pages` lists it (the page ROUTES and is SEEN, not just an IR builder); with a built-in-only registry the composed nav lists exactly the built-in pages, preserving today's surface. (FR-010, FR-033, FR-024)

12. **Given** a contributed page that declares a `*ProviderRef` dependency, **When** a request resolves to it, **Then** the registry runs the `PageDataResolver` step before `page.project(ctx)` so `ctx.resolve(ref)` returns the kernel-resolved provider (under the contributing plugin's grant) and the page renders from ITS provider data — not from the whole-workspace `ctx.data`; a built-in page still reads `ctx.data` unchanged. (FR-032, FR-011)

### Edge Cases

- A contributed page's exact route collides with a built-in (`/settings`) or another contributed page's id/exact route — the registry must reject the duplicate distinctly, not silently shadow. [NEEDS CLARIFICATION: for two *pattern* (RegExp) routes that overlap, is first-match-wins acceptable, or must overlap be a hard error?]
- `GET /_ever/api/v1/view?route=<unmatched>` — does the API return `404`, or fall through to the project list the way the HTML surface does today? [NEEDS CLARIFICATION: unknown-api-route policy — 404 vs HTML-parity fall-through.]
- The platform consumes the JSON API cross-origin from a browser — there are no CORS headers today. [NEEDS CLARIFICATION: cross-origin policy — in-process/`./api` import only, or an explicit CORS allowlist.]
- An injected `AuthorizationPort` throws (a network identity check fails) mid-request. [NEEDS CLARIFICATION: surface a `403` (treat-as-deny) or a `5xx`?]
- `parseRenderedView` receives a view with a node kind newer than its catalog (forward-compat with a future `0 ui` version). [NEEDS CLARIFICATION: reject fail-closed, or drop-the-node-with-warning?]
- A contributed page's `project(ctx)` throws, or returns a view whose `tier` disagrees with its declared `tier`, or whose route does not echo `ctx.route` — one bad page must not break the whole dashboard render.
- A contributed page is from a plugin whose least-privilege grant does not cover a resource its render needs (a network host for a live log stream) — the page must degrade visibly, not silently fail or escalate privilege.
- A contributed page's `ctx.resolve(ref)` is called for a `*ProviderRef` the contributing plugin neither granted nor bound (no `provides[<Ref>]`) — the `PageDataResolver` must surface the page's honest empty state (`table.emptyText`), never a hard "not provisioned" error nor a privilege escalation. [NEEDS CLARIFICATION: when `ctx.resolve(ref)` is called for an UNBOUND ref — return `undefined` (the page renders its empty state) vs throw a typed `ProviderUnavailable` the registry catches and degrades? (FR-032)]
- `serve.ts` composes the registry-derived `NavNode` into a view whose projector ALREADY emitted a `nav` node (a page that built its own nav) — the prepended chrome region would double the nav. [NEEDS CLARIFICATION: when a page body already contains a `nav` node, does `serve.ts` skip the prepend (page-owned nav wins), or always prepend the registry nav as chrome? (FR-033)]

## Requirements

### Functional Requirements

#### Page registry (replaces the hardcoded switch)

- **FR-001**: The dashboard MUST resolve a request path to a view through an ordered **`DashboardPageRegistry`** (first-match in registration order), replacing the hardcoded `view(route)` `if/else` chain in `serve.ts:260`.
- **FR-002**: The existing built-in views (`renderProjectList` → `/`, `renderSettings` → `/settings`, `renderProjectView` → `/projects/<name>`) MUST be preserved by registering themselves as built-in `DashboardPage`s; the rendered **page BODY** MUST be byte-equivalent to today's. No built-in behaviour MAY be removed. (Scope note: the byte-equivalence guarantee covers the page body produced by each built-in projector; the registry-derived `nav` chrome region added by FR-033 is a SEPARATE additive region asserted independently, not part of this body snapshot — see FR-033 and the golden-snapshot expectation note.)
- **FR-005**: A `DashboardPage` MUST carry `{ id, route, title, tier, project(ctx) }` and MAY carry `nav { group, label, order? }`; its `route` MAY be an exact string or a `{ pattern }` RegExp whose first capture group is the path parameter (mirroring `PROJECT_ROUTE_RE`).
- **FR-006**: Registration MUST reject a duplicate page `id` and a duplicate **exact** route, and built-in pages MUST be registered before any contributed page so a contribution cannot shadow an exact built-in route.
- **FR-008**: A page declaring `tier: 'cached'` MUST render as a deterministic function of its `ctx.data` (same input ⇒ same view) so the runtime caches it; `'live'` MUST be reserved for pages mounting a live stream (Constitution Principle 4).
- **FR-011**: A page's `project(ctx)` MUST derive its `RenderedView` only from `ctx.data` + the package kit (the built-in pages read `ctx.data` — the resolved workspace model — unchanged); it MUST NOT read UI code from the data repo and MUST NOT perform a repo write as a render side effect (Constitution Principle 1).
- **FR-032** (extends FR-005, FR-011): `PageContext` MUST expose a typed **provider-resolution accessor** — `ctx.resolve(ref)` — returning the kernel-resolved provider bound for that `*ProviderRef` (resolved once at boot, never re-resolved on the request path; Plugin System invariant), so a CONTRIBUTED page renders from **its own provider's data**, not from the whole-workspace `ctx.data`. The registry MUST run a per-page data-resolution step — the named **`PageDataResolver`** seam — that the registry invokes immediately BEFORE `page.project(ctx)`, populating `ctx.resolve` from the contributing plugin's `provides[<Ref>]` bindings under that plugin's least-privilege grant; a page with no provider dependency simply ignores `ctx.resolve`. The built-in pages keep reading `ctx.data` (the resolved workspace) UNCHANGED — `ctx.data` is never narrowed (NFR-002). 049–053 reference `ctx.resolve` / `PageDataResolver` VERBATIM as the seam by which a feature page reaches its own provider data. A page whose resolver/provider is unavailable (an ungranted or unbound `*ProviderRef`) MUST yield the page's honest empty state (e.g. a `table.emptyText`), never a hard "not provisioned" error.

#### Kernel extension point (other plugins contribute pages)

- **FR-003**: The kernel MUST expose an accumulating extension point `UiSurfacePoint = definePoint<UiSurfaceContribution>('ever.ui-surface')` (mirroring `CommandPoint`/`ProtocolPoint` in `packages/plugin/src/points.ts`), where `UiSurfaceContribution = { plugin: string; pages: DashboardPage[] }`.
- **FR-004**: Every `UiSurfaceContribution` from every contributing plugin MUST accumulate — all contributed pages stay active — and MUST be folded into the registry after the built-ins, under the contributing plugin's least-privilege grant.
- **FR-007**: `@ever-zero/plugin-ui` MUST declare `ever.ui-surface` in its `contributes`/consumes surface so the capability is reasoned about from the manifest pre-boot; a kernel without the point (the plugin absent) MUST be unaffected.
- **FR-009**: With zero contributors present, `@ever-zero/plugin-ui` MUST behave exactly as today (built-ins only) — the extension point MUST be a pure addition.

#### Shared content-kind vocabulary

- **FR-012**: The catalog MUST be widened (additively) with five content kinds — **`nav`**, **`table`**, **`key-value`**, **`log-stream`**, **`metric`** — as the shared vocabulary 049–053 reuse; no feature spec MAY reinvent one of these kinds.
- **FR-010**: The `nav` kind MUST be derived from `DashboardPage.nav` metadata across the registry (so a contributed page with `nav` metadata appears in the chrome automatically) and MUST wire to the existing-but-unused `sidebarMenuButtonVariants` (`theme/variants.ts`).
- **FR-033** (extends FR-002, FR-010): `serve.ts` MUST COMPOSE the registry-derived `NavNode` (FR-010) into EVERY served view as an additive chrome region, so a user running `0 ui` locally actually ROUTES to and SEES the navigation — not merely an IR builder. The shipped default composition is **prepending the `nav` node as the first node** of the page's `RenderedView.nodes` (an additive, well-known nav slot at index 0), behind a documented seam a host may relocate. This composition MUST NOT alter the page BODY nodes the projector returned (it only PREPENDS the chrome region — FR-002's body byte-equivalence is preserved), and the served view MUST still pass `assertNoIframe`. With a built-in-only registry the composed nav lists exactly the built-in pages (`/`, `/settings`, and the current `/projects/<name>`) marking the active route, so the surface is backward-compatible (no new pages appear until a plugin contributes one). The golden-snapshot guard (FR-002) MUST therefore snapshot the page BODY separately from the prepended nav region.
- **FR-013**: Each added kind MUST be registered in all four required sites — the `DashboardNode` union + `NODE_KINDS` + `CATALOG.version` bump (`catalog.ts`), the inert-HTML `renderNode` switch (`project-html.ts`, whose `default: never` check enforces it at compile time), the Solid `solidComponents` map, and the React `reactComponents` map — and any container kind MUST be added to `childNodesOf`.
- **FR-014**: A `key-value` row marked `masked` MUST present a redacted placeholder, never a secret value; the IR MUST NOT transport a secret value (secrets are referenced by name — Constitution Principle 9).
- **FR-015**: A `table` MUST support an empty-state (`emptyText`) so a contributed list page renders a usable first-run state, not a blank table.
- **FR-016**: No added kind MAY be (or introduce) an `iframe`; `log-stream` MUST be a DOM-terminal/stream slot like `console-mount`, and `assertNoIframe(view.nodes)` MUST pass for every page's view (Constitution Principle 6).

#### JSON HTTP API

- **FR-017**: The new JSON branch MUST be added to `dispatch` *before* the HTML fallback and *after* the existing `access.verify`, leaving `DispatchResult` unchanged (it already carries any `contentType`); every non-API path MUST render exactly the HTML it does today.
- **FR-018**: The server MUST reserve `UI_API_PREFIX = '/_ever/api/v1/'` (under the existing `/_ever/` namespace, mirroring `CLIENT_ASSET_PREFIX`) with an explicit version segment.
- **FR-019**: Every JSON response MUST be an `ApiEnvelope<T> = { apiVersion: 'v1'; kitVersion: string; data: T }` emitted as `application/json; charset=utf-8`.
- **FR-020**: The server MUST expose `GET …/pages` (metadata for every registered page, in order), `GET …/view?route=<r>` (the `RenderedView` for a route), and `GET …/surfaces` (the capability list — api/kit versions, page ids, node kinds, contributors).
- **FR-021**: `…/view?route=<r>` MUST serialise the SAME internal `view(r)` output the HTML path uses, so the JSON `data` and the HTML's embedded `__ever_view` IR are byte-equal in data.
- **FR-022**: Every response MUST carry the live `kitVersion` (`CATALOG.version`) and `apiVersion: 'v1'` so a consumer can reject a version mismatch before reading `data`.
- **FR-023**: The JSON endpoints MUST sit behind the existing per-session token gate (`access.verify`); an unauthenticated request MUST get `401` exactly as the HTML surface does.
- **FR-024**: `…/pages` MUST list built-in *and* contributed pages, with each page's `plugin` attribution (`'@ever-zero/plugin-ui'` for a built-in).

#### Platform-consumable contract export

- **FR-025**: The package MUST add a `'./api'` subpath export (precedent: the existing `'./react'` export) re-exporting `RenderedView` + `parseRenderedView` + `serializeView` + the page-registry types, so the platform imports the contract rather than scraping HTML.
- **FR-026**: For `…/view?route=<unmatched>`, the API MUST behave per a documented unknown-route policy; the shipped default MUST be a typed `404` envelope rather than a silent fall-through to the project list, behind a seam revisable by Governance.
- **FR-027**: A well-formed view MUST round-trip: `parseRenderedView(serializeView(v, kv).data)` yields the view deep-equal to `v` for every built-in and contributed page.
- **FR-029**: `parseRenderedView` MUST validate untrusted inbound JSON without executing/fetching/mutating; it MUST reject a node with `kind: 'iframe'` (fail closed) and, by the shipped default, reject an unknown node kind, carrying the offending kind in `issues`.

#### Authorization seam

- **FR-028**: `serve()` MUST accept an injectable `authorizationPort?: AuthorizationPort` (additive `ServeOptions` field, like `accessPort`/`consoleCommand`) that maps an `AuthorizationRequest` → a `ViewerScope | null`; the dashboard MUST filter the page list and project views to that scope.
- **FR-030**: The server MUST default to CORS-off (no `Access-Control-*` headers); cross-origin consumption MUST be an explicit `cors.origins` opt-in, behind a seam revisable by Governance.
- **FR-031**: With no `authorizationPort` injected, every page/project that passes the session gate MUST be visible (today's behaviour); an injected port returning `null` (or rejecting) MUST deny (fail closed). The seam MUST only ever narrow visibility, never widen the session gate.

### Non-Functional Requirements & Constraints

- **NFR-001 (Facts, not code — Constitution Principle 1)**: A contributed page MUST render purely from `ctx.data` + the package kit; no page may read or require UI code committed to a data/workspace repo. The catalog/IR are kit-layer inputs in the package.
- **NFR-002 (Improve additively — Constitution Principles 8 + project rule)**: Every seam MUST extend an existing interface, never narrow it. The page registry, the JSON branch, the `'./api'` export, the additive node kinds, and the `authorizationPort`/`cors` `ServeOptions` fields MUST all be widenings; no public type or behaviour may be removed.
- **NFR-003 (Runtime, capability-scoped plugin — Constitution Principle 9)**: A page-contributing plugin MUST install and resolve through the kernel's runtime plugin lifecycle; its contributed pages MUST run under the plugin's declared least-privilege grant. `@ever-zero/plugin-ui` MUST add the `ever.ui-surface` capability without becoming build-wired.
- **NFR-004 (Loopback-only, vendor-free default — Constitution Principle 8)**: The JSON API + page registry MUST stay vendor-free and dependency-free by default; the server MUST keep binding loopback-only and emit no CORS headers unless explicitly configured. No new runtime dependency may be added to `@ever-zero/plugin-ui` to ship this feature.
- **NFR-005 (Secrets never in the IR — Constitution Principle 9)**: No node kind, JSON envelope, or page context may transport a secret value; `key-value` masking and secrets-by-name MUST hold across both the HTML and JSON projections.
- **NFR-006 (Fail-closed authorization — Constitution Principles 9 + 5)**: The authorization seam MUST fail closed — a `null` scope, a rejected `authorize()`, or a thrown port MUST deny, never default-allow; the default (no port) is the only allow-all path and it is gated by the session token.
- **NFR-007 (Bi-modal parity — Constitution Principle 7)**: The HTML and JSON projections of a page MUST derive from one definition (the same `view(route)`); human and agent/host surfaces MUST NOT diverge into separately authored artifacts.
- **NFR-008 (Stable, crawlable routes — Constitution Principle 11)**: Registered pages MUST live behind stable, addressable routes; the page registry MUST preserve the existing stable internal routes (`/`, `/settings`, `/projects/<name>`) and project names MUST stay percent-encoded in links.

## Key Entities

- **DashboardPage**: A page descriptor — a stable id, a route (exact or RegExp pattern), a title, optional nav placement, a cache tier, and a `project(ctx) → RenderedView` projector. The unit a built-in registers and a plugin contributes. Renders purely from `ctx.data` (built-ins) and/or its own provider via `ctx.resolve` (contributed pages) + kit; never an iframe.
- **PageContext / PageDataResolver**: The render context handed to `page.project(ctx)`. Carries the matched `route`/`param`, the unchanged whole-workspace `ctx.data`, the token-gated `socketUrl`, AND the typed provider-resolution accessor `ctx.resolve(ref)` (FR-032). `PageDataResolver` is the named seam the registry runs immediately before `project(ctx)` to populate `ctx.resolve` from the contributing plugin's `provides[<Ref>]` bindings under its grant — so a contributed page reaches its OWN feature data without widening `ctx.data`. 049–053 reference `ctx.resolve` / `PageDataResolver` verbatim. An unbound/ungranted ref yields the page's honest empty state, never a hard error.
- **DashboardPageRegistry**: The ordered, first-match registry `serve.ts` iterates instead of the `if/else` switch. Rejects duplicate ids/exact routes; built-ins register first so contributions cannot shadow them; the source for nav + the `…/pages` endpoint.
- **UiSurfaceContribution**: A plugin's `{ plugin, pages }` contribution to the dashboard, accumulated through the `UiSurfacePoint` extension point so any plugin can add pages without forking `serve()`.
- **UiSurfacePoint**: The kernel accumulating extension point `definePoint<UiSurfaceContribution>('ever.ui-surface')`, the page-contribution analogue of `CommandPoint`. The seam that makes 049–053 (and 053's plugin-contributed pages) possible.
- **Content kinds (`nav`, `table`, `key-value`, `log-stream`, `metric`)**: The five additive `DashboardNode` kinds — the shared IR vocabulary 049–053 reuse. `nav` is multi-page chrome; `table` is the tabular list; `key-value` is masked-capable rows; `log-stream` is a live DOM mount slot; `metric` is a KPI tile. The `nav` node is not merely built — FR-033 has `serve.ts` COMPOSE it into every served view (prepended as the chrome region at index 0) so a contributed page actually routes and is seen.
- **ApiEnvelope**: The uniform JSON response wrapper `{ apiVersion: 'v1', kitVersion, data }` carrying every endpoint payload, so a consumer branches on version before reading data.
- **parseRenderedView**: The inbound validator the platform imports (none exists today) to validate JSON before lowering it to React — fail-closed on iframe and (by default) unknown kinds.
- **AuthorizationPort**: The injectable identity → `ViewerScope` seam (additive `ServeOptions` field) a multi-tenant host supplies to scope pages/projects per tenant, without forking `serve()`. Default = allow-all (preserves single-session behaviour); fails closed.
- **ViewerScope**: What a request may see — allowed project ids / page ids (or allow-all flags) — returned by the authorization port; a `null` scope denies.

## Out of Scope

- The concrete feature pages (deployments, logs, secrets/env, domains, plugin-admin) — those are specs **049–053**, which CONSUME this spec's `DashboardPage` + `UiSurfacePoint` + content kinds. This spec defines the spine only.
- The hosted platform's own routing, Clerk auth, and React page tree — owned by the hosted platform. This spec only provides the `'./api'` export + the `AuthorizationPort` seam the platform *can* consume; wiring them into `one-app.ever.co` is platform work.
- The `RenderEngineRef` (json-render + Solid) wiring that streams the IR through the framework renderer — owned by feature 019 / its TODO M2 (the IR is the stable seam this spec builds on, but the engine wiring is separate).
- The streamed console relay (PTY ↔ wterm) internals and the Ink agent loop — owned by feature 019 and feature 006; `log-stream` reuses the existing relay/socket mechanism, it does not redefine it.
- A write/mutation HTTP API (`POST …/projects`) — out of scope; mutations remain on the in-process `ServedDashboard` object. This spec is read-shaped (GET) only.
- A plugin-config admin write API (toggling/configuring plugins over HTTP) — owned by the kernel/CLI (`ever-yml.ts` helpers); 053's plugin-admin page reads the manifest, it does not introduce a write API here.

## Review & Acceptance Checklist

- [ ] The hardcoded `view(route)` switch is replaced by an ordered `DashboardPageRegistry`, built-ins register themselves, and the HTML output is byte-equivalent (FR-001, FR-002).
- [ ] `UiSurfacePoint = definePoint<UiSurfaceContribution>('ever.ui-surface')` is defined, accumulates, and folds contributions in after built-ins under least-privilege grants (FR-003, FR-004, NFR-003).
- [ ] A contributing plugin can add a routable, navigable page with no edit to `@ever-zero/plugin-ui` (FR-003, FR-010).
- [ ] `serve.ts` composes the registry-derived `NavNode` into every served view (prepended chrome region) so `0 ui` routes the page and `GET …/pages` lists it; FR-002's byte-equivalence is scoped to the page body (FR-010, FR-033, FR-024).
- [ ] `PageContext` exposes `ctx.resolve(ref)` and the registry runs the `PageDataResolver` before `project(ctx)`, so a contributed page renders from its own provider data while built-ins read `ctx.data` unchanged; an unbound ref degrades to the page's empty state (FR-032, FR-011).
- [ ] The five additive content kinds exist, are registered in all four sites, and contain no iframe; masked rows carry no secret (FR-012, FR-013, FR-014, FR-016).
- [ ] `GET /_ever/api/v1/{pages,view,surfaces}` return version-stamped `ApiEnvelope`s of the same `view(route)` data, behind the session gate (FR-019, FR-021, FR-022, FR-023).
- [ ] `parseRenderedView` + `serializeView` round-trip and reject iframe/unknown nodes fail-closed; the `'./api'` export exists (FR-025, FR-027, FR-029).
- [ ] `serve()` accepts an `authorizationPort`; default allows all (session-gated), an injected port narrows and fails closed (FR-028, FR-031, NFR-006).
- [ ] No new runtime dependency; loopback-only + CORS-off defaults preserved (NFR-004).
- [ ] Every FR/NFR traces to the design anchor (§67/§71.5/§72.8) or the design finding; genuine gaps are `[NEEDS CLARIFICATION]`.

## Clarifications

The items below are **open for Governance**. Each records the **shipped provisional default** the implementation encodes (so the spec matches the code) behind a seam a ruling can change without changing callers.

- [NEEDS CLARIFICATION: route-collision between two *pattern* (RegExp) contributed pages — first-match-wins vs hard error? (Edge Cases / FR-006)] — **Shipped default: first-match-wins** in registration order (built-ins first), with overlap reported as a diagnostic; an exact-route duplicate IS a hard error. Revisable to strict-overlap-rejection.
- [NEEDS CLARIFICATION: unknown `…/view?route=<unmatched>` — 404 vs HTML-parity fall-through to the project list? (Edge Cases / FR-026)] — **Shipped default: typed `404` envelope** (the API is stricter than the HTML surface so a host gets an honest signal), behind a seam.
- [NEEDS CLARIFICATION: cross-origin policy for platform consumption — in-process `./api` import only vs CORS allowlist? (Edge Cases / FR-030)] — **Shipped default: CORS OFF**; the platform consumes the IR in-process via the `'./api'` import or by mounting the dispatcher inside its own server; an explicit `cors.origins` allowlist is the opt-in.
- [NEEDS CLARIFICATION: `AuthorizationPort.authorize()` failure mode — `403` (deny) vs `5xx`? (Edge Cases / FR-031)] — **Shipped default: treat-as-deny (`403`)** — a thrown/rejected port denies, never a 5xx that could be read as transient-allow.
- [NEEDS CLARIFICATION: `parseRenderedView` on an unknown-but-non-iframe node kind — reject fail-closed vs drop-with-warning? (Edge Cases / FR-029)] — **Shipped default: REJECT (fail closed)**, with the offending kind in `issues` so a host can opt into relaxation later.
- [NEEDS CLARIFICATION: the exact read-model surface a contributed page may read — full `Workspace` vs a scoped projection? (PageContext / FR-013)] — **Shipped default: the whole resolved workspace** via `ctx.data` (UNCHANGED for built-in pages); a narrower per-page capability projection is routed to Governance behind the `ctx.data` seam. Note this is now COMPLEMENTED by FR-032: a contributed page reaching ITS OWN feature data (deployments/logs/secrets/domains/plugins — none of which lives in `ctx.data`) does so through the typed `ctx.resolve(ref)` / `PageDataResolver` seam, not by widening `ctx.data`.
- [NEEDS CLARIFICATION: `ctx.resolve(ref)` for an UNBOUND/ungranted `*ProviderRef` — return `undefined` (page renders its empty state) vs throw a typed `ProviderUnavailable` the registry catches and degrades? (PageContext / FR-032)] — **Shipped default: return `undefined`** so the page renders its honest empty state (`table.emptyText`) by construction (cross-cutting rule: an HONEST EMPTY STATE, never a hard "not provisioned" error); the `PageDataResolver` additionally isolates a throwing resolver into the same visible-degradation path. Routed to Governance behind the `ctx.resolve` seam.
- [NEEDS CLARIFICATION: nav composition when a page BODY already emits a `nav` node — `serve.ts` skips the prepend (page-owned nav wins) vs always prepends the registry chrome nav? (FR-033)] — **Shipped default: always PREPEND the registry-derived nav as the chrome region** (the well-known nav slot at index 0), leaving any page-authored `nav` in the body untouched; a documented seam lets a host relocate or de-dupe. This keeps FR-002's body byte-equivalence intact (the prepend is additive). Routed to Governance.
