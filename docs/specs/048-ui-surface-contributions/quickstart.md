# Quickstart — @ever-zero/plugin-ui surface contributions

**Feature**: `048-ui-surface-contributions` · **Plan**: ./plan.md · **Spec**: ./spec.md

How a developer exercises and verifies the extensibility spine once it is built. Every step maps to an
acceptance scenario in the spec and a requirement that traces to the design doc (§67, §71.5, §72.8) or
the design finding.

> Prereq: a local Ever Zero checkout with `@ever-zero/plugin-ui` built (`pnpm build --filter @ever-zero/plugin-ui`)
> and the sample workspace fixture from feature 019 at
> `packages/plugins/ui/fixtures/ever-workspace/`. The dashboard plugin is installed (`0 add ui`).

---

## 1. Built-in pages resolve through the registry (FR-001/FR-002 · scenario 1)

```bash
0 ui ./packages/plugins/ui/fixtures/ever-workspace
#  ▲ dashboard → http://127.0.0.1:7017/?t=<session-token>
```

**Verify:**
- `/`, `/settings`, and `/projects/<name>` still render exactly as before — the built-in pages
  (`renderProjectList`/`renderSettings`/`renderProjectView`) registered themselves with the
  `DashboardPageRegistry`, and `serve.ts`'s `view(route)` now iterates the registry instead of the
  hardcoded `if/else`.
- The rendered HTML for those routes is **byte-equivalent** to the pre-feature baseline
  (`serve-registry.test.ts` golden snapshot).

---

## 2. Contribute a page from another plugin via UiSurfacePoint (FR-003/FR-004/FR-010 · scenario 2)

In a sibling plugin's `register(reg)`:

```ts
import { UiSurfacePoint } from '@ever-zero/plugin';
import type { DashboardPage } from '@ever-zero/plugin-ui/api';

const deploymentsPage: DashboardPage = {
  id: 'deployments',
  route: '/deployments',
  title: 'Deployments',
  nav: { group: 'Project', label: 'Deployments', order: 20 },
  tier: 'cached',
  project: (ctx) => ({
    route: ctx.route, title: 'Deployments', tier: 'cached',
    nodes: [{ kind: 'table', columns: [{ key: 'id', label: 'ID' }], rows: [], emptyText: 'No deployments yet' }],
  }),
};

export default definePlugin({
  name: '@ever-zero/deploy-node',
  register: (reg) => reg.get(UiSurfacePoint).add({ plugin: '@ever-zero/deploy-node', pages: [deploymentsPage] }),
});
```

**Verify:**
- With that plugin installed, `0 ui` exposes `/deployments` (routable) and the page appears in the
  dashboard navigation under its `nav.group` — with **no edit to `@ever-zero/plugin-ui`** (the
  `ever.ui-surface` extension point folded the contribution in after the built-ins).
- `0 ui` actually ROUTES to and SHOWS the page: `serve.ts` composes the registry-derived `NavNode`
  into the served view (prepended as the first node — FR-033), and `GET /_ever/api/v1/pages` lists the
  page (FR-024). It is not merely an IR builder — it is reachable from the nav (`nav-compose.test.ts`).
- A second contributing plugin's pages ALSO appear — all contributions accumulate; none is dropped
  (`ui-surface-point.test.ts`).
- A contributed page MUST NOT shadow `/settings` or `/` (built-ins register first; a duplicate exact
  route is rejected).
- With a built-in-only registry (no contributors) the composed nav lists exactly `/`, `/settings`, and
  the active `/projects/<name>` — backward-compatible (no new entries until a plugin contributes one).

---

## 2b. A contributed page reads ITS provider data via ctx.resolve (FR-032 · scenario 12)

A feature page reaches data that does NOT live in `ctx.data` (the whole workspace) through the typed
provider-resolution seam — the registry runs the `PageDataResolver` before `project(ctx)`:

```ts
import type { DashboardPage } from '@ever-zero/plugin-ui/api';
import { DeploymentsProviderRef } from '@ever-zero/deploy-node';   // the plugin's own *ProviderRef

const deploymentsPage: DashboardPage = {
  id: 'deployments', route: '/deployments', title: 'Deployments',
  nav: { group: 'Project', label: 'Deployments' }, tier: 'cached',
  project: (ctx) => {
    const deps = ctx.resolve(DeploymentsProviderRef);   // ← ITS provider, NOT ctx.data
    const rows = deps?.list() ?? [];
    return { route: ctx.route, title: 'Deployments', tier: 'cached',
      nodes: [{ kind: 'table', columns: [{ key: 'id', label: 'ID' }], rows,
                emptyText: 'No deployments yet' }] };
  },
};
```

**Verify:**
- The registry runs the `PageDataResolver` immediately before `project(ctx)`, so `ctx.resolve(ref)`
  returns the kernel-resolved provider (bound from the plugin's `provides[<Ref>]` under its grant) —
  the page renders from ITS data, not from `ctx.data` (`page-data-resolver.test.ts`).
- A BUILT-IN page still reads `ctx.data` (the resolved workspace) UNCHANGED and never calls `resolve`.
- With NO provider bound/granted (creds-free), `ctx.resolve(ref)` returns `undefined` and the page
  shows its honest empty state (`emptyText`) — never a hard "not provisioned" error.
  [NEEDS CLARIFICATION — FR-032: unbound ref → `undefined` vs typed `ProviderUnavailable`.]
  **Shipped default: `undefined` → empty state.**

---

## 3. Compose a page from the shared content kinds (FR-012/FR-013/FR-016 · scenario 4)

Build a `RenderedView` from the new kinds:

```ts
const view = {
  route: '/deployments', title: 'Deployments', tier: 'live',
  nodes: [
    { kind: 'nav', items: [{ href: '/deployments', label: 'Deployments', active: true }] },
    { kind: 'metric', label: 'Live', value: 3, delta: { value: '+1', direction: 'up' } },
    { kind: 'table', columns: [{ key: 'url', label: 'URL' }], rows: [{ url: 'acme.example' }] },
    { kind: 'key-value', rows: [{ key: 'TOKEN', value: '••••', masked: true }] },
    { kind: 'log-stream', streamId: 'dpl_1', socketUrl: ctx.socketUrl('dpl_1') },
  ],
};
```

**Verify:**
- `nav` / `table` / `key-value` / `log-stream` / `metric` are in the catalog (`NODE_KINDS`,
  `CATALOG.version` bumped) and lower identically across Solid, React, and inert-HTML
  (`renderer-parity.parity.test.tsx`).
- `assertNoIframe(view.nodes)` passes — `log-stream` is a DOM mount slot, not an iframe.
- The masked `key-value` row shows only the redacted placeholder; no secret value is in the IR
  (`••••`, not the token) — secrets are by name (NFR-005).

---

## 4. Fetch the JSON API (FR-019/FR-021/FR-022/FR-023/FR-024 · scenarios 5, 6, 7)

```bash
T=<session-token-from-step-1>
curl "http://127.0.0.1:7017/_ever/api/v1/pages?t=$T"
curl "http://127.0.0.1:7017/_ever/api/v1/view?route=/settings&t=$T"
curl "http://127.0.0.1:7017/_ever/api/v1/surfaces?t=$T"
curl -i "http://127.0.0.1:7017/_ever/api/v1/view?route=/settings"   # NO token
```

**Verify:**
- Each response is `application/json` and an `ApiEnvelope` — `{ "apiVersion": "v1", "kitVersion":
  "<CATALOG.version>", "data": … }`.
- `…/view?route=/settings` `data` deep-equals the `RenderedView` the HTML path renders for `/settings`
  (the JSON serialises the SAME `view(route)`).
- `…/pages` lists built-in AND contributed pages in registry order, each with its `plugin` attribution.
- The token-less request gets `401` — the JSON API sits behind the existing session gate.

> Edge: `…/view?route=/nope` returns a typed `404` envelope, NOT a fall-through to the project list.
> [NEEDS CLARIFICATION — FR-026: 404 vs HTML-parity fall-through.] **Shipped default: 404.**

---

## 5. Validate a view with parseRenderedView from the platform (FR-025/FR-027/FR-029 · scenario 8)

```ts
import { parseRenderedView, serializeView } from '@ever-zero/plugin-ui/api';
import { DashboardView } from '@ever-zero/plugin-ui/react';

const env = serializeView(myView, kitVersion);          // → ApiEnvelope
const r = parseRenderedView(env.data);
if (r.ok) renderReact(<DashboardView view={r.value} />); // lower the SAME IR the local UI uses
```

**Verify:**
- A well-formed view round-trips: `parseRenderedView(serializeView(v, kv).data)` yields `{ ok: true }`
  deep-equal to `v`.
- An inbound payload containing a node with `kind: 'iframe'` is **rejected** (`{ ok: false }`) and
  never lowered (Principle 6) — fail closed.
- The `'./api'` subpath export exists (precedent: `'./react'`), so the platform imports the contract
  instead of scraping the `__ever_view` script tag.

> Edge: a view with a node kind newer than the validator's catalog.
> [NEEDS CLARIFICATION — FR-029: reject vs drop-with-warning.] **Shipped default: REJECT** (kind in
> `issues`).

---

## 6. Scope visibility with an injected AuthorizationPort (FR-028/FR-031 · scenarios 9, 10)

```ts
const port = {
  authorize: (req) => mapTenant(req.headers) ? { projectIds: ['acme-careers'] } : null,  // null = DENY
};
const dashboard = await serve({ workspace, authorizationPort: port });
```

**Verify:**
- `…/pages` and `…/view?route=/projects/<x>` are **filtered to the allowed scope** — a request scoped
  to `acme-careers` cannot see `/projects/other`.
- With NO `authorizationPort` injected, every page/project that passes the session gate is visible
  (today's behaviour — the default port is allow-all).
- A port returning `null` (or one that throws) **denies** — `403`, never default-allow (fail closed,
  NFR-006).
- No `Access-Control-*` header is emitted (CORS off) unless `cors.origins` is configured.
  [NEEDS CLARIFICATION — FR-030: cross-origin policy.] **Shipped default: CORS OFF.**

---

## 7. Confirm the additive / vendor-free boundary (NFR-002/NFR-004 · scenario 1)

**Verify:**
- `@ever-zero/plugin-ui`'s `package.json` `dependencies` is **unchanged** by this feature — no
  validator/HTTP/auth library was added (`no-new-dep.test.ts`). The validator is hand-rolled; the JSON
  branch reuses `node:http` `DispatchResult`.
- The server still binds **loopback-only** and emits **no CORS headers** by default.
- Removing every contributing plugin leaves `@ever-zero/plugin-ui` behaving exactly as today (built-ins
  only) — the extension point is a pure addition.

---

## Acceptance trace

| Step | Scenario | Requirement(s) | Test |
|---|---|---|---|
| 1 | 1 | FR-001, FR-002, NFR-008 | `page-registry.test.ts`, `serve-registry.test.ts` |
| 2 | 2, 3, 11 | FR-003, FR-004, FR-007, FR-009, FR-010, FR-033, FR-024, NFR-003 | `ui-surface-point.test.ts`, `nav-compose.test.ts` |
| 2b | 12 | FR-032, FR-011, NFR-003 | `page-data-resolver.test.ts` |
| 3 | 4 | FR-012, FR-013, FR-014, FR-015, FR-016, NFR-005 | `catalog-expansion.test.ts`, `renderer-parity.parity.test.tsx` |
| 4 | 5, 6, 7 | FR-017..FR-024, FR-026, NFR-007 | `json-api.test.ts` |
| 5 | 8 | FR-025, FR-027, FR-029, (Principles 5, 6) | `parse-rendered-view.test.ts` |
| 6 | 9, 10 | FR-028, FR-030, FR-031, NFR-006 | `authorize.test.ts` |
| 7 | 1 | NFR-002, NFR-004 | `no-new-dep.test.ts` |
