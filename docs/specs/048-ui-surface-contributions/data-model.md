# Data Model — @ever-zero/plugin-ui surface contributions

**Feature**: `048-ui-surface-contributions` · **Plan**: ./plan.md · **Spec**: ./spec.md

This feature adds no database and no new on-disk shape. Its "entities" are the **runtime objects** the
extensibility spine introduces: the page descriptor + registry, the kernel contribution shape, the
five additive IR node kinds, the JSON envelope + validator, and the authorization scope. TS-ish
interfaces describe the shapes; the **authoritative typed contracts live in `./contracts/`**
(`ui-surface.ts`, `ui-json-api.ts`) and are vendored into the package (`packages/plugins/ui/
contracts/`), never imported from `docs/specs/`.

> **Core invariant.** Every seam is ADDITIVE: it widens an existing interface (`DashboardNode`,
> `ServeOptions`, the manifest `contributes`, the package `exports`) and ships an in-process default
> that reproduces today's behaviour exactly. No public type or behaviour is removed or narrowed
> (Constitution Principle 8 + the repo's "improve additively, never remove" rule).

Grounding: design §67/§71.5 (the dashboard rendered as an Ever Zero app), §72.8 (optional plugin), and the design over `packages/plugins/ui` + `packages/plugin`. Constitution Principles 1 (facts not
code), 4 (cache-first), 6 (no iframes), 7 (one source, every audience), 8 (swappable), 9 (least
privilege; secrets by name).

---

## Entity: DashboardPage + PageRoute + PageContext

The unit a built-in registers and a plugin contributes. Today a "page" is an implicit projector fn +
a literal route match in `serve.ts:260`; this makes it a first-class
descriptor.

```ts
// ProviderRef<T> is the existing phantom-typed provider token from @ever-zero/plugin (refs end in `Ref`);
// ctx.resolve reads the kernel's boot-resolved binding for it (FR-032). No new token machinery.
type PageRoute = string | { readonly pattern: RegExp };   // exact, or RegExp w/ capture group 1 = param

interface PageContext {
  readonly route: string;        // the matched route as requested
  readonly param?: string;       // capture group 1 (percent-decoded), or undefined for an exact route
  readonly data: unknown;        // the read-only Workspace model + grounding (UNCHANGED — built-ins read this)
  socketUrl(name: string): string;  // token-gated loopback ws:// for a live mount (console/log-stream)
  // FR-032: a typed provider-resolution accessor — returns the kernel-resolved provider bound for a
  // *ProviderRef (resolved once at boot; never re-resolved on the request path). A CONTRIBUTED feature
  // page renders from ITS provider's data via ctx.resolve, not from the whole-workspace ctx.data. An
  // unbound/ungranted ref returns undefined so the page degrades to its honest empty state (no hard error).
  resolve<T>(ref: ProviderRef<T>): T | undefined;
}

interface DashboardPage {
  readonly id: string;           // unique in the registry
  readonly route: PageRoute;
  readonly title: string;
  readonly nav?: { readonly group: string; readonly label: string; readonly order?: number };
  readonly tier: 'cached' | 'live';
  project(ctx: PageContext): RenderedView | Promise<RenderedView>;
}
```

**Validation:** `id` unique; `route` exactly one of string|pattern; `project(ctx)` MUST return a view
whose `route` echoes `ctx.route` and whose `tier` equals `page.tier`; a `'cached'` page MUST be a
deterministic function of its inputs — `ctx.data` (built-ins) and/or the providers `ctx.resolve` returns
(Principle 4). **Relationships:** built-in pages wrap the existing
`renderProjectList`/`renderSettings`/`renderProjectView` and read `ctx.data` unchanged; contributed pages
arrive via `UiSurfaceContribution` and read their feature data via `ctx.resolve`. Grounded: FR-001/FR-002/FR-005/FR-008/FR-011/FR-032.

### The `PageDataResolver` step (FR-032)

`ctx.resolve` is populated by the **`PageDataResolver`** — the per-page data-resolution step the
registry runs **immediately before** `page.project(ctx)`. It binds `ctx.resolve(ref)` to the kernel's
boot-resolved `provides[<Ref>]` provider for the page's CONTRIBUTING plugin, under that plugin's
least-privilege grant. This is the named seam **049–053 reference verbatim** to reach their own feature
data (deployments/logs/secrets/domains/plugins — none of which lives in `ctx.data`). It adds NO new
resolution machinery: it reads the binding the kernel already resolved once at boot (the request path
never re-resolves — the Plugin System invariant). An unbound/ungranted ref returns `undefined` (shipped
default) so the page renders its honest empty state (`table.emptyText`), never a hard "not provisioned"
error; a throwing resolver is isolated into the same visible-degradation path. `ctx.data` is NEVER
narrowed (NFR-002); built-in pages ignore `ctx.resolve`. Grounded: spec D7; FR-032; Principles 8, 9.

---

## Entity: DashboardPageRegistry

The ordered, first-match registry `serve.ts` iterates instead of the `if/else`.

```ts
interface DashboardPageRegistry {
  add(page: DashboardPage): void;     // rejects dup id + dup EXACT route (route-collision, FR-006)
  match(path: string): { readonly page: DashboardPage; readonly param?: string } | null;  // first-match
  pages(): readonly DashboardPage[];  // registry order — source for nav + GET …/pages
}
```

**Validation:** built-in pages registered BEFORE any contribution so a contribution cannot shadow an
exact built-in route; `match` returns `null` for an unknown path (the API unknown-route case).
**Relationships:** populated from built-ins + collected `UiSurfaceContribution`s; consumed by
`serve.ts`'s `view()`, `render-nav.ts`, and the `…/pages`/`…/surfaces` endpoints. FR-001/FR-006.

---

## Entity: UiSurfaceContribution + UiSurfacePoint

The kernel contribution shape (accumulating) any plugin uses to add pages.

```ts
interface UiSurfaceContribution {
  readonly plugin: string;        // e.g. "@ever-zero/deploy-node" — diagnostics + nav grouping
  readonly pages: DashboardPage[];
}

// Defined in packages/plugin/src/points.ts, next to CommandPoint:
//   export const UiSurfacePoint = definePoint<UiSurfaceContribution>('ever.ui-surface');
```

**Validation:** ALL contributions accumulate (none dropped); each page satisfies `DashboardPage`;
folded into the registry after built-ins, under the contributing plugin's least-privilege grant.
**Relationships:** mirrors `CommandPoint`/`ProtocolPoint`; collected in
`@ever-zero/plugin-ui`'s `register(reg)` via `reg.get(UiSurfacePoint)`. Grounded: kernel §4; FR-003/FR-004/FR-007/FR-009; Principle 9.

---

## Entity: Additive DashboardNode content kinds (the shared 049–053 vocabulary)

Five kinds widening the closed union (catalog.ts:136). Primitives-only, JSON-safe, no iframe.

```ts
type NodeValue = string | number | boolean | null;

interface NavNode {            // multi-page chrome — wires to sidebarMenuButtonVariants (theme/variants.ts)
  readonly kind: 'nav';
  readonly items: ReadonlyArray<{ href: string; label: string; active: boolean; group?: string }>;
}
interface TableNode {          // the shared tabular list
  readonly kind: 'table';
  readonly columns: ReadonlyArray<{ key: string; label: string }>;
  readonly rows: ReadonlyArray<Record<string, NodeValue>>;
  readonly rowHref?: ReadonlyArray<string | null>;
  readonly emptyText?: string;
}
interface KeyValueNode {       // masked-capable rows (env/secrets/config)
  readonly kind: 'key-value';
  readonly rows: ReadonlyArray<{ key: string; value: NodeValue; masked?: boolean }>;
}
interface LogStreamNode {      // a live DOM mount slot like console-mount — NEVER an iframe
  readonly kind: 'log-stream';
  readonly streamId: string;
  readonly socketUrl: string;  // token-gated loopback ws://, via PageContext.socketUrl
  readonly seed?: readonly string[];
}
interface MetricNode {         // a KPI tile
  readonly kind: 'metric';
  readonly label: string;
  readonly value: NodeValue;
  readonly delta?: { value: NodeValue; direction: 'up' | 'down' | 'flat' };
}
```

**FOUR-PLACE REGISTRATION** (adding a kind touches all four):
(1) the `DashboardNode` union + `NODE_KINDS` + `CATALOG.version` bump (catalog.ts); (2) the inert-HTML
`renderNode` switch (project-html.ts — the `default: never` check enforces it); (3) the Solid
`solidComponents` map; (4) the React `reactComponents` map. None of the five nests `DashboardNode`
children, so `childNodesOf` needs no new branch (confirm in impl).

**Validation:** a `key-value` row with `masked: true` carries a **redacted placeholder, never a secret
value** (Principle 9, NFR-005); a `table` with empty `rows` renders `emptyText` (a usable first-run
state, FR-015); `log-stream` is a DOM slot, not an iframe (Principle 6); a hosting page with a
`log-stream` MUST be `tier: 'live'`. **Relationships:** these are the vocabulary 049–053 reuse — no
feature reinvents one. Grounded: FR-010/FR-012/FR-013/FR-014/FR-015/FR-016.

---

## Entity: RenderedView + RenderTier (referenced — unchanged)

The existing projected-view shape (render-dashboard.ts:28) the JSON API serialises and a page returns.

```ts
type RenderTier = 'cached' | 'live';
interface RenderedView {
  readonly route: string;
  readonly title: string;
  readonly tier: RenderTier;
  readonly nodes: DashboardNode[];   // the union, now WIDENED with the five kinds above
}
```

**Validation:** `assertNoIframe(nodes)` MUST pass; the JSON `…/view` data equals the HTML's embedded
`__ever_view` IR (data-equivalence). **Nav composition (FR-033):** `serve.ts` PREPENDS the
registry-derived `NavNode` (built by `render-nav.ts` from every page's `nav` metadata + the active
route) as the FIRST node of the served `RenderedView.nodes` — an additive chrome region in a well-known
slot (index 0) that does NOT alter the page BODY nodes the projector returned. FR-002's byte-equivalence
is therefore scoped to the BODY (snapshotted separately from the prepended nav). With a built-in-only
registry the composed nav lists exactly `/`, `/settings`, and the active `/projects/<name>` —
backward-compatible. This is what makes `0 ui` actually route to and SHOW a contributed page, not merely
build an unused IR node. Grounded: FR-021/FR-033; Principle 7.

---

## Entity: ApiEnvelope + the three response shapes

The uniform JSON wrapper + the endpoint payloads.

```ts
interface ApiEnvelope<T> {
  readonly apiVersion: 'v1';
  readonly kitVersion: string;   // CATALOG.version
  readonly data: T;
}

interface PagesResponse {        // GET /_ever/api/v1/pages
  readonly pages: ReadonlyArray<{
    id: string; title: string;
    route: string | { pattern: string };   // RegExp serialised as its source
    tier: RenderTier;
    nav?: { group: string; label: string; order?: number };
    plugin: string;              // "@ever-zero/plugin-ui" for a built-in
  }>;
}
type ViewResponse = RenderedView;            // GET /_ever/api/v1/view?route=<r>
interface SurfacesResponse {                  // GET /_ever/api/v1/surfaces
  apiVersion: 'v1'; kitVersion: string;
  pageIds: readonly string[]; nodeKinds: readonly string[]; contributors: readonly string[];
}
```

**Validation:** `apiVersion === 'v1'`; `kitVersion` is the live `CATALOG.version`; emitted as
`application/json; charset=utf-8`; behind the session-token gate (401 without it). An unknown
`…/view?route=` → a typed 404 envelope (shipped default). **Relationships:** `…/view` serialises the
same `view(route)` as HTML; `…/pages`/`…/surfaces` derive from the registry. Grounded: `UI_API_PREFIX = '/_ever/api/v1/'`; FR-017..FR-024/FR-026.

---

## Entity: parseRenderedView + ParseResult (the inbound validator)

The fail-closed validator the platform imports (none exists today).

```ts
type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: ReadonlyArray<{ path: string; message: string }> };

declare function parseRenderedView(input: unknown): ParseResult<RenderedView>;
declare function serializeView(view: RenderedView, kitVersion: string): ApiEnvelope<ViewResponse>;
```

**Validation:** rejects a non-object, missing/empty `route`/`title`, a `tier` outside the set, a node
with `kind: 'iframe'` (fail closed), and — shipped default — an unknown node kind (with the kind in
`issues`); never throws/executes/fetches. `parseRenderedView(serializeView(v, kv).data)` round-trips
deep-equal. **Relationships:** re-exported from the new `'./api'` package subpath (precedent:
`'./react'`) so the SaaS imports the contract instead of scraping HTML — closing the parity loop.
Grounded: FR-025/FR-027/FR-029; Principles 5, 6.

---

## Entity: AuthorizationPort + ViewerScope (the multi-tenant seam)

The injectable identity → scope seam (additive `ServeOptions.authorizationPort`); default allow-all.

```ts
interface AuthorizationRequest {
  readonly url: string;
  readonly method?: string;
  readonly headers: Readonly<Record<string, string | undefined>>;
}
interface ViewerScope {
  readonly projectIds?: readonly string[];
  readonly allowAllProjects?: boolean;     // the local single-tenant default
  readonly pageIds?: readonly string[];
  readonly allowAllPages?: boolean;        // the local default
  readonly viewer?: string;                // opaque, never a secret
}
interface AuthorizationPort {
  authorize(req: AuthorizationRequest): ViewerScope | null | Promise<ViewerScope | null>;  // null = DENY
}
declare const allowAllAuthorizationPort: AuthorizationPort;   // the default (allow-all, session-gated)
```

**Validation:** the DEFAULT (no port) returns `{ allowAllProjects: true, allowAllPages: true }` for any
request that passed the session gate (today's behaviour). A `null`/rejected/thrown `authorize()`
DENIES (fail closed → 403). The scope filters BOTH `…/pages` and `…/view`/the in-process project list;
the seam only ever NARROWS, never widens the session gate. **Relationships:** analogous to the existing
`RepoAccessPort`; injected via `ServeOptions` like `accessPort`/`consoleCommand`. Grounded: FR-028/FR-031; NFR-006; Principles 8, 9.

---

## Relationship summary

```
packages/plugin: UiSurfacePoint  ──accumulates──▶  UiSurfaceContribution { plugin, pages }
                                                                 │
@ever-zero/plugin-ui register(reg) collects them ────────────────────┘
                                                                 ▼
built-in pages ──▶  DashboardPageRegistry  ◀── contributed pages   (built-ins first; no-shadow)
                          │   match(path) ─▶ PageDataResolver (populate ctx.resolve from provides[<Ref>])
                          │                       │  ─▶ page.project(ctx: PageContext{ data, param,
                          │                       │                          socketUrl, resolve })
                          │                       ▼
                          │                  RenderedView { route, title, tier, nodes: DashboardNode[] }
                          │                       │            (nodes widened: nav/table/key-value/
                          │                       │             log-stream/metric — no iframe)
                          ▼                       ▼
              render-nav (NavNode) ──serve.ts PREPENDS as chrome region (index 0)──▶ served view
                                             serve.ts dispatch:
                                             /_ever/api/v1/*  ──ApiEnvelope──▶ pages|view|surfaces
                                             (after access.verify; scoped by ViewerScope)
                                                       │
AuthorizationPort.authorize(req) ──▶ ViewerScope ──filters──┘   (default = allow-all; null = deny)
                                                       │
platform imports '@ever-zero/plugin-ui/api' ──parseRenderedView──▶ validate ──▶ '@ever-zero/plugin-ui/react' lower
```

## Cross-cutting invariants

- **Additive only.** Every seam widens an existing interface; the built-in HTML stays byte-equivalent
  and the zero-contributor / no-port path reproduces today's behaviour (Principle 8; NFR-002).
- **No iframe, ever.** No node kind is an iframe; `log-stream` is a DOM slot; `assertNoIframe` guards
  every produced view AND `parseRenderedView` rejects an inbound iframe node (Principle 6; FR-016/FR-029).
- **One source, every audience.** The HTML and JSON projections derive from the same `view(route)`;
  human + host surfaces do not diverge (Principle 7; FR-021; NFR-007).
- **Secrets never in the IR.** `key-value` masking + secrets-by-name hold across HTML and JSON; no
  envelope/node/context carries a secret value (Principle 9; NFR-005).
- **Fail-closed authorization.** A `null`/rejected/thrown authorize denies; the default allow-all is
  the only allow path and is session-gated; the seam only narrows (NFR-006; FR-031).
- **Least-privilege contributions.** A contributed page runs under its plugin's declared grant; the
  `ever.ui-surface` manifest entry adds no grant by itself (Principle 9; NFR-003).
- **No new dependency.** The validator is hand-rolled (`ParseResult`); the JSON branch reuses
  `node:http` `DispatchResult`; loopback-only + CORS-off defaults preserved (NFR-004).
- **Nav is composed, not just derived.** `serve.ts` prepends the registry-derived `NavNode` as the
  chrome region (index 0) of every served view, so `0 ui` routes to and SHOWS a contributed page and
  `GET …/pages` lists it; the page BODY snapshot excludes the prepended nav (FR-033; FR-002 scoped to
  the body; FR-024).
- **Per-page provider data through `ctx.resolve`, not `ctx.data`.** A contributed page reaches its own
  feature data via the `PageDataResolver`/`ctx.resolve(ref)` seam (the kernel's boot-resolved
  `provides[<Ref>]` binding under the plugin's grant); `ctx.data` is never widened, built-ins read it
  unchanged, and an unbound ref degrades to the page's honest empty state (FR-032; NFR-002; Principle 9).
