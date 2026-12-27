# Phase 0 — Research: @ever-zero/plugin-ui surface contributions

**Feature**: `048-ui-surface-contributions` · **Plan**: ./plan.md · **Spec**: ./spec.md

Decisions are grounded in the design doc (§67, §71.5, §72.8), the
Constitution (Principles 1, 4, 6, 7, 8, 9), and the design over the REAL code —
the design (the `view(route)` switch + the catalog), `ui-server-api` (the HTTP/JSON surface +
auth gating), and the design (extension points + the registrar). Nothing is invented;
every decision cites the design finding (file:line) or the design section. Genuine gaps are marked
`[NEEDS CLARIFICATION]` and routed to Governance rather than guessed.

Each decision: **Decision / Rationale / Alternatives considered.**

---

## D1. The page registry shape (replacing the hardcoded `view(route)` switch)

**Decision:** Introduce an ordered `DashboardPage[]` registry with first-match `match(path)`. A
`DashboardPage` is `{ id, route: string | { pattern: RegExp }, title, nav?, tier, project(ctx) }`.
`serve.ts`'s `view(route)` (serve.ts:260) iterates `registry.match(route)` → `page.project(ctx)`
instead of the literal `if/else` chain. The built-in views register themselves as built-in pages
wrapping the EXISTING projector functions (`renderProjectList`/`renderSettings`/`renderProjectView`,
render-dashboard.ts:75/106/127), so the rendered HTML stays byte-equivalent. Route-collision policy:
a duplicate `id` or duplicate **exact** route is a hard error; two overlapping `{ pattern }` routes
resolve first-match-wins in registration order (built-ins first, so a contribution cannot shadow a
built-in exact route).

**Rationale:** The design is explicit: "There is no page registry, no page
abstraction, no 'page' type. A 'page' = a projector function that returns a `RenderedView` + a
hardcoded route string match in `serve.ts`." The design recommends exactly "replace the `serve.ts:260`
`if/else` with a `DashboardPage[]` array (`{ match, title, project }`), so pages register
declaratively and `view()` iterates." The existing `PROJECT_ROUTE_RE = /^\/projects\/([^/]+)$/`
(serve.ts:138) is the pattern-route precedent (capture group 1 = the param). Constitution Principle
11 (stable routes) is preserved because the built-in routes are unchanged.

**Alternatives considered:**
- *A `Map<routePattern, fn>`* — rejected: a `Map` can't express ordered first-match for overlapping
  patterns, and the design names the array form. An array with `match()` keeps ordering explicit.
- *Leave the `if/else` and add a separate registry only for contributed pages* — rejected: two
  routing layers drift; FR-001 wants ONE registry the built-ins also flow through.

**[NEEDS CLARIFICATION — FR-006]:** pattern-vs-pattern overlap policy. **Shipped default:
first-match-wins** (built-ins first), overlap reported as a diagnostic; exact-route duplicate is a
hard error. Routed to Governance (could become strict-overlap-rejection).

**Nav composition into the served view (FR-033).** The registry is also where the navigation is
COMPOSED, not just derived. Deriving a `NavNode` (FR-010) is necessary but not sufficient: the audit
found no requirement saying WHERE the node enters a served view, while FR-002 demanded byte-equivalent
built-in HTML. **Decision:** `serve.ts` PREPENDS the registry-derived `NavNode` (built via
`render-nav.ts`) as the first node of every page's `RenderedView.nodes` — an additive chrome region in
a well-known nav slot (index 0) — without touching the page BODY the projector returned. FR-002's
byte-equivalence is therefore SCOPED to the page body (snapshotted separately), and the prepended nav
is asserted independently. With a built-in-only registry the composed nav lists exactly `/`,
`/settings`, and the active `/projects/<name>` — backward-compatible, no new entries until a plugin
contributes a page. This makes `0 ui` actually route to and SHOW a contributed page in the nav (the
cross-cutting "routes + GET …/pages lists it" guarantee), rather than building an unused IR node.
**[NEEDS CLARIFICATION — FR-033]:** when a page BODY already emits its own `nav` node — skip the
prepend (page-owned nav wins) vs always prepend the chrome nav. **Shipped default: always PREPEND**
the registry chrome nav (leaving a page-authored body nav untouched), behind a documented relocate/
de-dupe seam. Routed to Governance.

---

## D2. `UiSurfacePoint` — the kernel extension point other plugins contribute through

**Decision:** Define `export const UiSurfacePoint = definePoint<UiSurfaceContribution>('ever.ui-surface')`
in `packages/plugin/src/points.ts`, next to `CommandPoint`/`ProtocolPoint`, where
`UiSurfaceContribution = { plugin: string; pages: DashboardPage[] }`. A page-contributing plugin does
`reg.get(UiSurfacePoint).add({ plugin, pages })` in its `register(reg)`. `@ever-zero/plugin-ui` collects
every contribution at boot and folds the pages into its registry AFTER the built-ins, each under the
contributing plugin's least-privilege grant. `@ever-zero/plugin-ui`'s manifest gains
`contributes: ["ever.command", "ever.ui-surface"]`.

**Rationale:** an `ExtensionPoint<T>` "identifies an ACCUMULATING
capability — many contributions coexist, all stay active (§32)"; `definePoint<T>(id)` (points.ts:52)
is the mint; `reg.get(point).add(item)` (registrar.ts) is the typed accumulator that "never
overrides a prior contribution." This is exactly how `CommandPoint`/`ProtocolPoint`/`ToolPoint`
already work (points.ts:63–112). The design names the missing seam:
"a kernel `ever.dashboard-page` extension point so OTHER plugins (deploy-node, deploy-vercel, etc.)
can contribute their own page — mirrors how `ever.command` is contributed." Constitution Principle 9:
contributions arrive through the runtime lifecycle under declared least-privilege grants.

**Alternatives considered:**
- *A provider ref (`*Ref`, one-winner)* — rejected: pages are "what else?" not "which one?" (points.ts header) — they accumulate; a ref would let only one plugin contribute.
- *Name it `ever.dashboard-page`* — the design's tentative name; chose `ever.ui-surface` (and
  `UiSurfacePoint`) per the brief's agreed contract name so the 12 interlocking specs line up; a
  contribution carries an array of pages, so "surface" (not "page") is the accurate granularity.
- *Collect via a hook instead of a point* — rejected: hooks are config/resolve/setup phases; contributions belong on the registrar accumulation path.

---

## D3. The five additive content kinds + the FOUR-PLACE registration

**Decision:** Widen the closed `DashboardNode` union (catalog.ts:136) with five kinds — `nav`
(multi-page chrome, items `{href,label,active,group?}`), `table` (columns + rows of `NodeValue`,
`emptyText`), `key-value` (rows with a `masked` flag), `log-stream` (a live DOM mount slot like
`console-mount`, `{streamId,socketUrl,seed?}`), and `metric` (`{label,value,delta?}`). All are
primitives-only and JSON-safe. `nav` wires to the existing-but-unused `sidebarMenuButtonVariants`
(theme/variants.ts:82). Each kind is registered in all FOUR sites:
(1) the union + `NODE_KINDS` + `CATALOG.version` bump (catalog.ts); (2) the inert-HTML `renderNode`
switch (project-html.ts:121, whose `default: never` at :204 fails the build until the `case` exists);
(3) the Solid `solidComponents` map (render-solid/components.tsx:87); (4) the React `reactComponents`
map (render-react/components.tsx:103). None of the five nests `DashboardNode` children, so
`childNodesOf` (catalog.ts:202) needs no new branch (confirm in impl).

**Rationale:** The design + GAP 1/2/4: the catalog is "closed by design" but
"ADDITIVE — never remove" (catalog.ts:81); new page content kinds (a log-stream viewer, a
deployments table, a secrets-masked-list) "require editing the core catalog" — which is correct, and
the brief names these exact five as the shared 049–053 vocabulary so each feature does not reinvent a
kind. GAP 2: "no navigation / sidebar IR node … `sidebarMenuButtonVariants` is defined … but nothing
renders it" — `nav` closes it. The design enumerates the four registration sites and the compiler
enforcement (the `never` check for HTML; the partial `ComponentMap` mapped-type means a missing
Solid/React entry silently falls back to `null`, caught by `renderer-parity.parity.test.tsx`).
Constitution Principle 6: `log-stream`/`console-mount` are DOM slots, not iframes; Principle 9 +
NFR-005: a `masked` key-value row carries only a redacted placeholder — the IR never transports a
secret (secrets are by-name).

**Alternatives considered:**
- *One generic `panel` kind covering all five* — rejected: the existing `console-v2-panel` (catalog.ts:129)
  is exactly that "half-built extension stub" with `data: unknown` and no client
  hydration; five typed, primitives-only kinds are deterministic + JSON-safe and lower cleanly.
- *Override existing kinds via the `components` prop instead of new kinds* — rejected: the override
  seam is host-specific RENDERING of existing kinds; a deployments table is a new
  semantic kind the JSON API + agents must understand, not a restyle.

---

## D4. The JSON dispatch branch + the `ApiEnvelope`

**Decision:** Add a JSON branch to `wiring.dispatch` (serve.ts:356) under
`UI_API_PREFIX = '/_ever/api/v1/'`, placed BEFORE the HTML fallback and AFTER the existing
`if (!access.verify(token)) return unauthorized()` (serve.ts:361). It JSON-serialises the SAME
internal `view(route)` output the HTML path uses, wrapped as
`ApiEnvelope<T> = { apiVersion: 'v1'; kitVersion: string; data: T }` with
`contentType: 'application/json; charset=utf-8'`. Endpoints: `GET …/pages` (registered-page
metadata, in order), `GET …/view?route=<r>` (the `RenderedView`), `GET …/surfaces` (capability list).
`DispatchResult` (serve.ts:65) is unchanged. Unknown `…/view?route=<unmatched>` → a typed 404
envelope (NOT the HTML surface's fall-through-to-list).

**Rationale:** The design is the recipe verbatim: "Add a JSON branch BEFORE the
HTML fallback, gated by the same `access.verify(token)` already at line 361 … reserve a versioned
prefix constant (mirror `CLIENT_ASSET_PREFIX`), e.g. `API_PREFIX = '/_ever/api/v1/'`, and dispatch
`…/view?route=…` → `{ apiVersion:'v1', kitVersion: RENDER_KIT_VERSION, view: view(route) }`." The design:
"`DispatchResult` already supports any `contentType`/`body` — no change needed … This is why a JSON
branch is purely additive." §2: `CATALOG.version='0.1.0'` is the only kit version stamp and
`RENDER_KIT_VERSION` re-exports it. §3: the session-token gate already protects both surfaces.
Constitution Principle 7: the JSON view is the agent/host projection of the same definition — bi-modal
by construction.

**Alternatives considered:**
- *Content-negotiation (`Accept: application/json` on the existing path)* — rejected: the design
  notes there's no negotiation today and a versioned `/api/v1/` prefix is the clearer, cacheable
  contract; the brief fixes `UI_API_PREFIX`.
- *Fall through to the project list on an unknown API route (HTML parity)* — the HTML surface does
  this (serve.ts:285), but an API consumer wants an honest 404. **[NEEDS CLARIFICATION — FR-026]**;
  **shipped default: typed 404**, behind a seam.

---

## D5. `parseRenderedView` + the `'./api'` package export

**Decision:** Add a dependency-free `parseRenderedView(input): ParseResult<RenderedView>` (+ its dual
`serializeView(view, kitVersion): ApiEnvelope`) the platform imports to validate inbound JSON before
lowering it to React. It rejects a non-object, missing/empty `route`/`title`, a `tier` outside
`'cached'|'live'`, a node with `kind: 'iframe'` (fail closed), and — by the shipped default — an
unknown node kind (with the kind in `issues`); it never throws/executes/fetches. Re-export it, with
`RenderedView` + the page-registry types, from a NEW `'./api'` package subpath export (precedent: the
existing `'./react'` export, render-react/index.tsx), so the SaaS imports the contract instead of
scraping the `__ever_view` script tag.

**Rationale:** "Export a `parseRenderedView`/validator alongside (none
exists today) so the platform can validate inbound JSON." The design: "add a subpath export (e.g.
`'./api'`) re-exporting `RenderedView`, `view`-style projectors, and a `serializeView`/`parseView`
pair. The `/react` export … is the existing precedent for 'platform-facing' subpaths and should be
the consumer of the same `RenderedView` the JSON endpoint emits — closing the local-UI ↔ platform
parity loop with one shared IR." §6: the platform does NOT import `@ever-zero/plugin-ui` at all today —
this is the seam that enables closing the gap. Constitution Principle 5: never trust unvalidated
input; Principle 6: reject an iframe node fail-closed rather than lower it. Hand-rolled returning the
package's existing `ParseResult` shape keeps the optional plugin dependency-free (NFR-004), mirroring
feature 019's `registry-schema.ts` validators.

**Alternatives considered:**
- *Use a schema library (Zod/Standard Schema) for the validator* — rejected for the same reason
  feature 019 hand-rolled its validators: an OPTIONAL plugin must not pin a validator major (NFR-004).
  The `ParseResult` shape is the swap seam if the framework later exposes a shared catalog.
- *Drop-unknown-node-with-warning* — friendlier to a newer-catalog producer, but a silently-dropped
  node could hide a forged/iframe payload. **[NEEDS CLARIFICATION — FR-029]**; **shipped default:
  REJECT (fail closed)** with the kind in `issues` so a host can opt to relax.

---

## D6. The `AuthorizationPort` seam + scoping + CORS

**Decision:** Add an injectable `authorizationPort?: AuthorizationPort` field to `ServeOptions`
(additive, like `accessPort`/`consoleCommand`, serve.ts:119/134). It maps an `AuthorizationRequest`
(`{url, method?, headers}`) → a `ViewerScope | null`; a `null` scope (or a rejected/thrown
`authorize()`) DENIES (fail closed → 403). The DEFAULT port (when none is injected) returns
`{ allowAllProjects: true, allowAllPages: true }` for any request that already passed the
session-token gate — preserving today's single-session "sees everything" behaviour exactly. The scope
filters BOTH the `…/pages` list and `…/view`/the in-process project list. CORS defaults OFF (no
`Access-Control-*` headers); an explicit `cors.origins` allowlist is the opt-in.

**Rationale:** "There is NO per-user / per-tenant / per-role authorization.
The session token is a single capability for the whole served instance … The platform (Clerk-authed,
multi-org) has no seam here to map ITS user/org identity onto a UI-plugin request." The design: "For
multi-tenant platform auth, this is the place to add an injectable authorization port (analogous to
`RepoAccessPort`) so the platform can map Clerk identity → allowed projects without forking `serve`."
The design: "add new options here (additive, the established pattern: `model`, `accessPort`,
`consoleCommand` were all added this way)." §8: "No content negotiation / CORS / cache headers … A
platform calling cross-origin would hit no CORS headers" — so CORS is an explicit opt-in, default off
to preserve the loopback posture. Constitution Principle 8 (swappable behind a typed interface),
Principle 9 (least privilege), NFR-006 (fail closed).

**Alternatives considered:**
- *Bake Clerk/tenant logic into `serve()`* — rejected: couples the Apache-2.0 plugin to the hosted product
  and a vendor (forbidden, NFR-004 / Principle 8). The port keeps the host's identity logic in the
  host.
- *Default-deny when no port is injected* — rejected: would break the local single-tenant dashboard
  (today's behaviour). The default MUST be allow-all-but-session-gated; the seam only ever NARROWS.
- *CORS `'*'` default* — rejected: a credentialed cross-origin wildcard is unsafe; default-off +
  explicit allowlist. **[NEEDS CLARIFICATION — FR-030 / FR-031]**; **shipped defaults: CORS OFF;
  authorize() failure = treat-as-deny (403)**, both behind seams.

---

## D7. `PageContext` provider resolution — how a contributed page reaches ITS feature data

**Decision:** Add a typed provider-resolution accessor `ctx.resolve(ref)` to `PageContext` and a named
**`PageDataResolver`** step the registry runs immediately BEFORE `page.project(ctx)`. `ctx.resolve`
returns the kernel-resolved provider bound for a `*ProviderRef` (resolved once at boot — the Plugin
System invariant that the request path never re-resolves), populated from the contributing plugin's
`provides[<Ref>]` bindings under that plugin's least-privilege grant. The BUILT-IN pages keep reading
`ctx.data` (the whole resolved workspace) UNCHANGED; `ctx.data` is never narrowed (NFR-002). A
CONTRIBUTED feature page (deployments/logs/secrets/domains/plugins — feature data that does NOT live
in `ctx.data`) renders from its own provider via `ctx.resolve`, not by widening the workspace model.
049–053 reference `ctx.resolve` / `PageDataResolver` VERBATIM as this seam.

**Rationale:** The audit found the spec's `ctx.data` resolves to "the whole resolved workspace" (the
FR-013 clarification) — which carries NONE of a feature's data. Without a per-page resolver, a
deployments page (049) would have no typed path to deployment records except by polluting the shared
workspace model (couples every feature into the core read-model — the opposite of the swappable-plugin
posture, Principle 8). The kernel already resolves providers once at boot through `provides[<Ref>]`
(`@ever-zero/plugin` / the registrar); `ctx.resolve` is the page-scoped read of that already-resolved
binding, so it adds no new resolution machinery and stays creds-free by default (an unbound ref simply
yields the page's empty state). This satisfies the cross-cutting rule that a page resolves ITS provider
through the PageContext seam — not the whole-workspace `ctx.data`.

**Alternatives considered:**
- *Widen `ctx.data` to carry every feature's data* — rejected: couples all of 049–053 into the core
  workspace model + would narrow nothing but bloat everything; violates the additive/swappable posture
  and the FR-013 "whole workspace, not a per-feature grab-bag" default.
- *A separate per-page `data(ctx)` hook returning an opaque blob* — rejected: untyped, and it would
  duplicate the kernel's existing boot-time provider resolution; `ctx.resolve(ref)` reuses the typed
  `*ProviderRef` binding the plugin already declares.

**[NEEDS CLARIFICATION — FR-032]:** `ctx.resolve(ref)` for an UNBOUND/ungranted ref — return
`undefined` (page renders its empty state) vs throw a typed `ProviderUnavailable` the `PageDataResolver`
catches and degrades. **Shipped default: return `undefined`** so the page degrades to its honest empty
state (`table.emptyText`) by construction; a throwing resolver is isolated into the same
visible-degradation path. Routed to Governance.

---

## Boundary notes (explicitly out of scope, recorded so the seams are clean)

- **The concrete feature pages 049–053** (deployments / logs / secrets-env / domains / plugin-admin)
  CONSUME this spine's `DashboardPage` + `UiSurfacePoint` + the five content kinds. Defining them is
  separate work; this spec ships only the spine.
- **The platform (`platform`)** consumes the `'./api'` export + the `AuthorizationPort` seam +
  `'./react'`; wiring them into `one-app.ever.co`'s routing/Clerk auth is platform work (kernel §11 confirm there's no platform consumption today — greenfield there).
- **The `RenderEngineRef` (json-render + Solid) streaming** (feature 019 TODO M2) — the
  IR is the stable seam this spec builds on; streaming it through the framework engine is separate.
- **The PTY/wterm relay internals + the Ink agent loop** (feature 019 / 006) — `log-stream` reuses the
  existing token-gated socket mechanism, it does not redefine it.
- **A write/mutation HTTP API** — mutations stay on the in-process `ServedDashboard` (serve.ts:424);
  this spec is read-shaped (GET) only.

---

## Known gaps / follow-ups

1. **Seven `[NEEDS CLARIFICATION]` items routed to Governance**, each with a shipped default behind a
   seam (spec.md Clarifications): pattern-route collision (first-match-wins); unknown-api-route (404);
   CORS (off); authorize() failure (403/deny); `parseRenderedView` unknown kind (reject);
   `ctx.resolve(ref)` for an unbound ref (return `undefined` → empty state — FR-032); nav composition
   when a page body already emits a `nav` node (always prepend chrome — FR-033). Plus the open
   `ctx.data` read-model surface (full workspace vs scoped projection), now complemented by the
   `ctx.resolve`/`PageDataResolver` seam for per-feature data.
2. **`childNodesOf` confirmation.** The plan assumes none of the five new kinds nests `DashboardNode`
   children; confirm during T016 so `walkNodes`/`assertNoIframe` stay correct (a container kind would
   need a `childNodesOf` branch).
3. **Built-in HTML byte-equivalence.** The registry swap must not change the rendered HTML; a golden
   snapshot (T013/`serve-registry.test.ts`) is the guard. If any whitespace/ordering shifts, the
   built-in page wrappers must call the existing projectors unchanged.
4. **`UiSurfacePoint` item-type location.** Confirm `UiSurfaceContribution`/`DashboardPage` live where
   `CommandContribution` lives (`@ever-zero/plugin`'s `capabilities.ts`) so the point lines up with the
   others (not the cosmetic-mirror `*Ref` split — that caveat is about provider refs, not points).
5. **Manifest grant.** Adding `ever.ui-surface` to `contributes` is pure data and adds no grant; a
   contributed page needing a network host for a live `log-stream` relies on the CONTRIBUTING
   plugin's grant, not `@ever-zero/plugin-ui`'s — verify the grant flows to the contribution (T029).
