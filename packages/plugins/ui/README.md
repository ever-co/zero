# @ever-zero/plugin-ui

The **`0 ui` dashboard** — Ever Zero's open-source, Git-backed control surface for teams and
projects. **Apache-2.0.** See [the workspace design](../../../docs/design/18-ever-zero-as-a-product.md).

It is an **optional plugin** under `packages/plugins/ui` — **some users install it (`0 add ui`)
to get the `0 ui` dashboard, others never do.** It is not wired into the core at build time;
the kernel loads it at runtime like any other plugin. It also exposes a rich importable
surface (the workspace model + validators, the auth contract, the render IR, and the
server/console runtime types — all re-exported from `src/index.ts`) so a hosted
service can wrap it. The original pre-alpha stub types (`Workspace`, `ProjectRef`,
`WorkspaceTeam`, `Role`, `VERSION`) are kept as a `@deprecated` back-compat surface so existing
importers keep compiling.

It will eventually be **rewritten as a pure Ever Zero app** — no Next.js / web framework — rendered
by Ever Zero itself from the `ever-workspace` data plus kit/asset files in this package, never code.

## What it is

- `0 ui [path]` opens a browser dashboard (served by the local process, *streamed* to the
  browser — not run in it) over a **`ever-workspace`** Git repo you own. `0 ui`, `0 ui .`,
  and `0 ui ./workspace` all work.
- The workspace repo is a **registry, not a vault**: team settings + one file per project
  (name, a pointer to the project's *own* data repo, the setup inferred at import, deploy
  target). Each project is its own data repo — **project ↔ repo**.
- Opening a project **streams the Ever Zero agent console** (the Ink loop, §39) to the browser as a
  raw byte stream — the process's **PTY relayed over a WebSocket**, rendered by **wterm**
  (Vercel Labs) as a web terminal with real text selection, copy, and find. The browser is only
  the screen; **no `<iframe>` is used anywhere** (Constitution Principle 6). The relay owns a
  trustworthy session status (`starting` / `live` / `exited` / `crashed` / `disconnected`) so a
  crashed process or dropped connection is reflected, never frozen.
- **The dashboard is Ever Zero dogfooding itself** — the Agent renders it from the workspace
  repo's data; no bespoke backend.

## Running locally

This plugin is the **whole** dashboard experience and it is Apache-2.0: projects, the create/import
wizards, the workspace registry, the streamed console, and **single-team** use — all
available locally without a hosted account.

The hosted platform (one-app.ever.co) wraps it to add the hosted-only extras:
multi-team/orgs, billing, hosted execution, and account management.

## Install & run

```bash
0 add ui                         # install the plugin at runtime (no core build change)
0 ui ./fixtures/ever-workspace   # open the dashboard over a local ever-workspace repo
0 ui                             # implicit cwd — also `0 ui .`
0 ui --no-open                   # print the URL only; do not launch a browser
0 remove ui                      # remove it; the rest of Ever Zero keeps working unchanged
```

`0 ui [path]` resolves and validates the workspace, checks identity through the
`EverAuthAdapter` (non-blocking — see Security), boots the local server, and opens the browser.
It prints the actual `Dashboard serving at …` URL. Browser launch is **best-effort**: it
no-ops in headless/CI (`CI` / `EVER_NO_OPEN` env, or a Linux box with no display) and only
absolute `http:` / `https:` URLs are handed to the OS opener.

Pointing `0 ui` at a directory that is **not** an `ever-workspace` raises a distinct, typed
`WorkspaceResolutionError` with a `reason` (`not-found` | `not-a-directory` | `missing-ever-yml`
| `missing-projects`) and actionable guidance — never an empty or broken dashboard.

## Security model (local, authenticated tool)

- **Loopback-only bind.** The HTTP server and the PTY relay socket bind to `127.0.0.1`
  (`LOOPBACK_HOST`), never the wildcard `0.0.0.0` — the dashboard is not exposed on the network.
- **Per-session capability token.** Each served instance mints an opaque token (24 bytes ≈ 192
  bits by default) the browser must present on both the HTTP surface and the WebSocket upgrade,
  verified in **constant time**. The token is session-scoped and **never written to a workspace
  file**.
- **Walk-forward ports.** The default port is `7017`; if it is taken, `0 ui` probes forward
  (up to 50 by default) so concurrent instances each bind a free port. The walk-forward also
  covers the bind-time race (a port probed free but claimed before the live bind: a TOCTOU
  `EADDRINUSE` retries on the next port), so concurrent boots never collide. An explicit port is
  honored exactly (no walk — its conflict surfaces); ephemeral `0` is honored.
- **Non-blocking identity.** `0 ui` does **not** hard-block on a missing sign-in: read-only
  views (derived from local YAML) still serve with a sign-in affordance; GitHub operations that
  need a token surface a distinct, typed `AuthError`. The GitHub token is held only transiently
  to pass to Git host calls — never cached, persisted, or stored in `ever.yml`.

## Importable surface (`@ever-zero/plugin-ui`)

`src/index.ts` re-exports the typed, vendor-free seams the kernel and the hosted wrapper consume:

- **Plugin** — `uiPlugin` (default + named), `uiCommandContribution`, `authAdapterFromContext`.
- **Manifest** — `UI_MANIFEST`, `UI_PLUGIN_NAME`, `UI_CONSOLE_TOOLS` (`['open-project',
  'create-project']`).
- **Auth (vendor-free `EverAuthAdapter`)** — `AuthError`, `isAuthError`, `DashboardAuth`,
  `AuthProviderRef`, `everAuthAdapterFrom`, and the `EverAuthAdapter` / `CurrentUser` /
  `GitHubToken` types.
- **Workspace model + validators** — `parseWorkspaceConfig`, `parseTeamConfig`,
  `parseProjectEntry`, `resolveWorkspace` / `tryResolveWorkspace` /  `WorkspaceResolutionError`,
  `readRegistry`, `createProject` / `DuplicateProjectError`, `registryRepoState`,
  `projectDataRepoAccess`, plus the `Workspace` / `ProjectRegistryEntry` / `Member` types.
- **Render kit (IR)** — the closed `DashboardNode` catalog (`CATALOG`, `NODE_KINDS`,
  `assertNoIframe`, `walkNodes`, `MASKED_VALUE_PLACEHOLDER`) — **22 kinds** including the
  `connection-panel` Git surface and the five 048 surface kinds (`nav` / `table` / `key-value` /
  `log-stream` / `metric`, below) — and the projection (`renderProjectList`, `renderSettings`,
  `renderProjectView`, `renderConnectionSection`, `RenderTier`).
- **Page registry + surface contributions (048)** — `createPageRegistry`, `foldContributions`,
  `builtInPages` / `builtInRegistry` / `builtInSingleProjectPage`, `createPageDataResolver` /
  `projectPageView`, `buildNav` / `composeNav`, `DuplicatePageError`, `BUILT_IN_PLUGIN`,
  `PROJECT_ROUTE_PATTERN`, and the `DashboardPage` / `PageContext` / `UiSurfaceContribution` /
  `PageDataResolver` types (below).
- **Hosted mode (Ever One parity R73/R101)** — `runUiCommand(args, { hosted: { token, authorizationPort, port? } })` serves a platform that calls the JSON API **server-side**. Its fixed token gates every request (`createSessionAccess({ token })`, at least `MIN_FIXED_TOKEN_LENGTH` chars), and its narrowing port is **composed** with any host port (`composeAuthorizationPorts`). Composition can only narrow: every port must allow, and the scopes intersect (`intersectScopes`). A `null`, a throw or a rejection denies. In this mode the dashboard listens on all interfaces, never opens a browser and never logs its token-bearing URL. The `0` CLI fills `hosted` from `@ever-zero/deploy-ever` when Ever One runs it (`EVER_UI_TOKEN`). A given `port` is bound exactly: a busy port fails rather than moving. **Not reached by Ever One yet.** Ever One makes these calls to the project's **deployed site** (its `ever-one` site runs `node server/index.mjs`), not to a `0 ui` process, and the site runtime does not mount the dashboard API. Until the site serves it (or Ever One runs `0 ui` beside the site), this mode is built and tested but unused.
- **Logs surface (050)** — the entries table ends with a **Degraded** column (the entry's
  `degradation` kinds, FR-028; empty when clean). `createLogsPage` / `createLogsSurfaceContribution` (the `/logs`
  `DashboardPage` `@ever-zero/plugin-logs` contributes through the 048 `UiSurfacePoint`, with
  `nav: { group: 'Observability', label: 'Logs' }`), `parseLogsFilter` / `paramsFromRoute` /
  `logQueryFromFilter` (TOTAL query-string filter parsing — an unknown `level`/`source` or
  unparseable bound is dropped, never an error), `projectLogTable` (entries → the 048 `table`
  kind), `LOGS_ROUTE` / `LOG_TABLE_COLUMNS` / `DEFAULT_LOGS_LIMIT` / `LOGS_EMPTY_TEXT` /
  `LOGS_NOT_CONFIGURED_TEXT`, plus the `LogsFilter` / `SyncQueryableLogsProvider` types. The page
  resolves its data via `ctx.resolve(LogsProviderRef)` (the 048 `PageDataResolver` seam) — never
  `ctx.data`; the default view is `tier: 'cached'`, `?follow=1` adds the `log-stream` live mount
  (`tier: 'live'`), and an unbound provider degrades to the honest `table.emptyText` state.
- **Git / connection surface** — `buildConnectionPanel`, `renderConnectionSection`,
  `CLI_READ_ONLY_CONNECTION_CAPS`, the intent consts (`INTENT_CONNECT` / `INTENT_CHANGE` /
  `INTENT_DISCONNECT`, `CONNECTION_INTENTS`), and the `HostAction` / `FormField` / `ActionBinding` /
  `ConnectionAffordance` / `ConnectionFacts` / `ConnectionCaps` / `ConnectionScope` types (below).
- **Server** — `serve`, `findFreePort`, `createSessionAccess`, `localUrl`,
  `DEFAULT_DASHBOARD_PORT` (`7017`), `LOOPBACK_HOST`.
- **JSON API + validator + authorization (048, also via `@ever-zero/plugin-ui/api`)** — `UI_API_PREFIX`
  / `UI_API_ENDPOINTS` / `handleApiRequest`, `parseRenderedView` / `serializeView` /
  `ApiEnvelope`, `allowAllAuthorizationPort` / `scopeWorkspaceProjects` / `pageAllowed` /
  `matchAllowed`, and the `AuthorizationPort` / `ViewerScope` / `PagesResponse` /
  `SurfacesResponse` types (below).
- **Console** — `childProcessSpawner`, `createRelay`, `mountWtermClient`, `encodeResizeFrame`.
- **Command** — `runUiCommand`, `openBrowser`, `isHeadless`, `isOpenableUrl`.

## Dashboard page registry & surface contributions (spec 048)

The dashboard is **extensible without forking `serve()`** — the spine specs 049–053 build on
(`docs/specs/048-ui-surface-contributions/`, quickstart in that folder):

- **`DashboardPage` registry (FR-001/FR-002).** `serve()` resolves every request through an ordered
  first-match `DashboardPageRegistry` (`createPageRegistry`) instead of the old `view(route)`
  if/else. The built-ins (`/` → `renderProjectList`, `/settings` → `renderSettings`,
  `/projects/<name>` → `renderProjectView`, plus the single-project view) register themselves FIRST
  (`builtInRegistry` / `builtInSingleProjectRegistry`), so their page **BODY is byte-equivalent** to
  before (golden-guarded in `test/serve-registry.test.ts`). `add` rejects a duplicate page `id` and
  a duplicate **exact** route with a typed `DuplicatePageError` (FR-006); overlapping `{ pattern }`
  routes are first-match-wins (shipped default, routed to Governance).
- **`UiSurfacePoint` contributions (FR-003/FR-004).** Any plugin contributes pages from its
  `register(reg)`: `reg.get(UiSurfacePoint).add({ plugin, pages })` (the point lives in
  `@ever-zero/plugin`'s `points.ts`, id `ever.ui-surface`; this package declares the capability in its
  manifest `contributes`). `0 ui` threads the kernel-accumulated contributions through
  automatically (the CLI bridge reads the point off the resolved registry; this plugin's
  contributed verb passes them to `serve({ surfaceContributions })` — see `src/plugin.ts`); a host
  embedding `serve()` directly hands them over the same option. `foldContributions` folds them in
  AFTER the built-ins (a
  contribution can never shadow a built-in route — a rejected page is reported on
  `ServedDashboard.surfaceDiagnostics` and skipped, never a boot failure). Zero contributors ⇒
  exactly today's surface (FR-009).
- **Five additive content kinds (FR-012..FR-016)** — the shared 049–053 vocabulary: `nav` (chrome
  links, wired to `sidebarMenuButtonVariants`), `table` (columns + primitive rows + `emptyText`
  first-run state), `key-value` (rows with `masked: true` rendering `MASKED_VALUE_PLACEHOLDER` **by
  construction** — the value is never read), `log-stream` (an inert DOM mount slot like
  `console-mount` — never an iframe), and `metric` (a KPI tile with an optional signed delta).
  Registered in all FOUR places (catalog union, inert-HTML switch, Solid map, React map);
  `CATALOG.version` is now `0.3.0`.
- **`ctx.resolve` / `PageDataResolver` (FR-032).** `PageContext` carries `route` / `param` /
  `data` (the UNCHANGED whole-workspace model built-ins read) / `socketUrl(name)` and the typed
  `resolve(ref)` accessor a CONTRIBUTED page uses to reach **its own provider's data**. The registry
  runner (`projectPageView`) runs the `PageDataResolver` immediately before `project(ctx)`, fed from
  the optional `serve({ providerBindings })` map (`ref.id → provider`, or a `(refId, plugin) →
  provider` grant-scoping function). An unbound/ungranted ref resolves `undefined` → the page
  renders its **honest empty state** (`table.emptyText`), never a hard "not provisioned" error; a
  throwing resolver or projector degrades the same visible way (one bad page never breaks the
  dashboard).
- **Nav composition (FR-010/FR-033).** `buildNav(registry.pages(), active)` derives one `nav` node
  from the pages' `nav: { group, label, order? }` metadata (a pattern-routed page is listed only
  while ACTIVE, labelled with the decoded param, linking the encoded route), and `serve()`
  **prepends** it as the first node of every served view (`composeNav` — the chrome slot at index
  0; the page body is untouched; an empty nav composes nothing, so single-project mode stays
  byte-identical).

## Deployments page (spec 049) — the first 048 consumer

The **Deployments control surface** (`docs/specs/049-deployments/`, quickstart in that folder) is
the first concrete consumer of the 048 spine — contributed, never hardcoded:

- **Two contributed pages** (`src/surface/deployments-page.ts`, bundled by
  `deploymentsSurfaceContribution()` and registered on `UiSurfacePoint` from this plugin's
  `register(reg)` — `serve.ts`'s router is untouched): `/deployments` (the history list, `tier:
  cached`, `nav: { group: 'Project', label: 'Deployments' }` so `0 ui` routes it and
  `GET /_ever/api/v1/pages` lists it) and `/deployments/<id>` (the detail view, `tier: live`).
- **Pure projectors** (`src/render/render-deployments.ts`): `projectDeploymentsList` (per-env
  `metric` tiles + the current-production `badge` — a rolled-back production is shown distinctly —
  + a newest-first `table` whose rows link to the detail route; an empty history renders the honest
  `emptyText` first-run state) and `projectDeploymentDetail` (a `detail-list` + the **two axis
  badges** — build lifecycle AND url knowledge, never conflated — + inspect metadata + a
  `log-stream` mount over the token-gated socket; never an iframe). Only EXISTING catalog kinds are
  emitted (the 048-added `table`/`metric`/`log-stream` + the pre-existing `badge`); the tone
  mapping lives once in `src/render/deployment-badges.ts`.
- **Creds-free by default (049 FR-024).** `runUiCommand` binds the local
  `ever.output/deployments.json` read port (`createLocalDeploymentsReadPort`) under the
  `ever.deployments` ref id (`withDefaultProviderBindings`), so the pages'
  `ctx.resolve(DeploymentsProviderRef)` answers with ZERO cloud credentials — a local project with
  recorded deploys **sees its real history**; an unbound/async provider degrades to the honest
  empty state. A host-supplied binding for the same ref wins (a hosted provider swaps in behind the
  same token). `withDefaultSurfaceContributions` folds the pages exactly once (deduped by id) even
  on a standalone `runUiCommand`.
- The honest url rule holds everywhere: an unknown host url renders `pending (<reason>)`, never a
  fabricated link.

## Domains surface (spec 052 — add existing, verify ownership, attach)

The first capability built ON the 048 spine, shipped inside this plugin:

- **A contributed page, not a router edit (052 FR-019).** `plugin.ts`'s `register(reg)` contributes
  `domainsSurfaceContribution` (`{ plugin: '@ever-zero/plugin-ui', pages: [domainsPage,
  domainDetailPage] }`) through the kernel's `UiSurfacePoint`: `/domains` (exact, `tier: 'cached'`,
  `nav: { group: 'Project', label: 'Domains' }`) + the `/domains/<name>` pattern detail. `0 ui`
  routes it, the nav chrome shows it, and `GET /_ever/api/v1/pages` lists it with its plugin
  attribution.
- **Existing kit kinds only (052 FR-022).** `renderDomains(Domain[])` projects the pool `table`
  (honest `emptyText`: ``no domains tracked — run `0 domains add <name>` ``), per-domain `section`s
  with the **pre-existing** `status-badge` `{ status; label }` (the verification word rides the
  LABEL over the closed enum: verified→`active`, pending/verifying→`provisioning`,
  failed→`dangling`), the DNS challenge through `key-value`, and verify/attach `action` routes. No
  node kind is added or redefined.
- **Provider via `ctx.resolve` (052 FR-020).** The page resolves `DomainsProviderRef` (token
  `ever.domains`, from `@ever-zero/plugin`) through the 048 `PageDataResolver` seam and reads the
  provider's sync `listSnapshot()`; an unbound ref (or an async-only provider on this synchronous
  render path) degrades to the empty state — never a hard "not provisioned" error. The `0 ui`
  bridge threads the invocation's `providerBindings` (`ref.id → the boot-resolved instance`)
  into `serve({ providerBindings })`, so the page reaches the SAME provider the kernel bound.
- **The creds-free default (052 FR-018).** The plugin now **provides** `ever.domains`
  (`createDefaultDomainsProvider()` — @ever-zero/core's `Domain` store over `nodeDnsResolver()`),
  FILE-BACKED at `.ever/domains.json` under the working directory (the same convention the CLI's
  registry-less fallback uses) so the one-shot `0 domains add → verify → attach` flow persists
  across processes and `0 ui` renders the SAME pool: `add`/`verify`/`attach` work with ZERO cloud
  credentials, and `verify` stays gated on a REAL DNS match (creds-free ≠ fabricated).
- **Registry widening + the BINDING union (052 FR-012/FR-021).** `ProjectRegistryEntry.deploy`
  additively accepts `domains?: string[]` (unique, normalized FQDNs; names ONLY — never a
  challenge/status/token) next to the UNCHANGED legacy `domain?: string`; `attachedDomainsOf(deploy)`
  is the NORMATIVE de-duplicated union (a legacy-only entry always survives — tested).
  `createRegistryDomainsMirror(ws)` mirrors attach/detach into `projects/<name>.yml` as reviewable,
  reversible Git diffs.

## Ever Zero Secrets surface (spec 051 — masked, value-free, capability-honest)

The secrets management page, riding the same 048 spine:

- **A contributed page, not a router edit (051 FR-019).** `plugin.ts`'s `register(reg)` contributes
  `secretsSurfaceContribution` (`{ plugin: '@ever-zero/plugin-ui', pages: [secretsPage] }`) through the
  kernel's `UiSurfacePoint`: `/secrets` (exact, `tier: 'cached'`, `nav: { group: 'Project', label:
  'Ever Zero Secrets' }`). `0 ui` routes it, the nav chrome shows it, and `GET /_ever/api/v1/pages`
  lists it with its plugin attribution.
- **Existing kit kinds only (051 FR-015).** `renderSecrets(SecretMeta[], SecretDescriptor[],
  backend)` projects a provider-switcher `section` (`badge` + `action` routes), a masked
  `key-value` list (EVERY row `masked: true`, its `value` already `MASKED_VALUE_PLACEHOLDER` — the
  IR physically cannot transport a secret value), the `SecretMeta` `table`, and the value-free
  `SecretDescriptor[]` form (`detail-list`). No node kind is added or redefined.
- **Provider via `ctx.resolve` (051 FR-020).** The page resolves `SecretsProviderRef` (token
  `ever.secrets`, from `@ever-zero/plugin`) through the 048 `PageDataResolver` seam. A `list`-capable
  winner with the sync `listSnapshot()` seam (the creds-free `@ever-zero/provider-secrets-ever` sealed
  store, FR-021) renders REAL masked names; a `get`/`has`-only winner (the FR-001 env default) or
  an unbound ref renders the honest empty state (`table.emptyText`: `no secrets backend configured — select a provider`)
  — never a hard "not provisioned" error, never a blank. The `0 ui` bridge binds the
  boot-resolved `ResolvedRuntime.secrets.provider` under `ever.secrets`.

## Sandbox surface (spec 054 — the active server-sandbox backend, exposed)

The server-sandbox selection page, riding the same 048 spine:

- **A contributed page, not a router edit (054 FR-014).** `plugin.ts`'s `register(reg)` contributes
  `sandboxSurfaceContribution` (`{ plugin: '@ever-zero/plugin-ui', pages: [sandboxPage] }`) through the
  kernel's `UiSurfacePoint`: `/sandbox` (exact, `tier: 'cached'`, `nav: { group: 'Project', label:
  'Sandbox' }`). `0 ui` routes it, the nav chrome shows it, and `GET /_ever/api/v1/pages` lists it
  with its plugin attribution.
- **Existing kit kinds only (054 FR-018).** `renderSandbox(backendInfo)` projects the selection
  `section`, the active-backend `badge`, the available-backend `table` (each row flagged via
  `@ever-zero/core`'s `isCommercialOptInBackend` — `vercel-sandbox` commercial opt-in, `agentos` OSS),
  and — when a managed provider advertises one — the BY-NAME access token as a masked `key-value`
  row (`MASKED_VALUE_PLACEHOLDER`; a value never crosses the page). No node kind added.
- **Provider via `ctx.resolve` (054 FR-015/FR-016).** The page resolves `SandboxProviderRef`
  (token `ever.sandbox`, from `@ever-zero/plugin`) through the 048 `PageDataResolver` seam: a resolved
  provider renders the REAL active backend (`node:vm` for the LOCKED OSS floor); an unbound ref
  renders the honest empty state (`table.emptyText`: `no sandbox provider resolved — default
  node:vm`) — never a hard "not provisioned" error, never a blank. The `0 ui` bridge binds the
  boot-resolved `ResolvedRuntime.sandbox.provider` under `ever.sandbox`.

## Plugins surface (spec 053 — list, activate & configure plugins per project)

The plugin-management pages, riding the same 048 spine over the shared `@ever-zero/plugin-admin` seam:

- **Contributed pages, not a router edit (053 FR-027).** `plugin.ts`'s `register(reg)` contributes
  `pluginsSurfaceContribution` (`{ plugin: '@ever-zero/plugin-ui', pages: [pluginsPage,
  pluginDetailPage] }`) through the kernel's `UiSurfacePoint`: `/plugins` (exact, `tier: 'cached'`,
  `nav: { group: 'Project', label: 'Plugins' }`) + the `/plugins/<name>` pattern detail. `0 ui`
  routes them, the nav chrome shows them, and `GET /_ever/api/v1/pages` lists them.
- **Existing kit kinds only (053 NFR-008).** `projectPluginsList(InstalledPlugin[])` groups the
  census by category (`section`s of a `table`, `rowHref` to the detail) with the KIND-DRIVEN
  affordance (FR-018): a provider row renders a single-select `button-link` (one wins per layer,
  §32), an extension row a checkbox-style `button-link` (accumulate), a `library`/`docs` row none.
  The detail view: the real `status-badge` (degraded/healthy), tone `badge` chips, the grounded
  facts `detail-list`, the schema-driven config section, and the SECRETS SUB-FORM binding the 051
  `SecretDescriptor` NAMES only — never a value. Every view states changes apply on the NEXT boot
  (no hot-toggle, §75.3).
- **Provider via `ctx.resolve` (053 FR-029).** The pages resolve `PluginAdminProviderRef` (token
  `ever.plugin-admin`, from `@ever-zero/plugin-admin`) through the 048 `PageDataResolver` seam. This
  plugin BINDS the creds-free local default (`createLocalPluginAdmin` — the shared enumerator over
  the project's `ever.yml` + `node_modules`, FR-028) whose sync `listSnapshot()` renders the REAL
  no-exec census; an unbound ref (or a fresh project) renders the honest empty state
  (`table.emptyText`: `` No plugins installed — run `0 add <name>`. ``) — never "not provisioned".

## JSON API, `./api` export & authorization (spec 048, consumable half)

The dashboard is **consumable by a platform** without HTML scraping — three additive seams
(FR-017..FR-031; contracts vendored from `docs/specs/048-ui-surface-contributions/contracts/ui-json-api.ts`):

- **`GET /_ever/api/v1/{pages,view,surfaces}` (FR-017..FR-024).** A versioned JSON surface under
  the reserved `/_ever/api/` namespace (`UI_API_PREFIX`), dispatched BEFORE the HTML fallback and
  AFTER the same `access.verify` session gate as HTML (no token ⇒ `401`, exactly like HTML). Every
  response is an `ApiEnvelope` — `{ apiVersion: 'v1', kitVersion: CATALOG.version, data }` with
  `application/json; charset=utf-8` — so a consumer can reject a version mismatch before reading
  `data`:
  - `…/pages` — registry metadata for every page (built-in AND contributed, in registry order,
    each with its `plugin` attribution and a serialisable route descriptor);
  - `…/view?route=<r>` — the **same** internal `view(route)` the HTML path embeds as
    `__ever_view` (JSON and HTML never drift in data). An unknown route gets a **typed `404`
    envelope** (`{ error: { code: 'unknown-route', … } }`) — never a silent project-list
    fall-through (the shipped FR-026 default, behind a seam);
  - `…/surfaces` — feature detection: api/kit versions, page ids, `CATALOG.nodes` kinds,
    contributing plugins.
  Any other `/_ever/api/*` path (or `/v2/…`) gets a typed `404` envelope. **CORS is OFF by
  default** — no `Access-Control-*` header is ever emitted unless `serve({ cors: { origins: […] }
  })` opts in with an exact-match allowlist (FR-030).
- **`@ever-zero/plugin-ui/api` (FR-025/FR-027/FR-029).** The dependency-free contract subpath
  (`src/api/index.ts`, mirroring `./react`): the `RenderedView`/`DashboardNode` IR types, the page
  registry types, the endpoint shapes, the authorization seam, and the validator pair —
  `serializeView(view, kitVersion)` ⇄ `parseRenderedView(input)`. The validator is **fail-closed**:
  it rejects any `kind: 'iframe'` node wherever it hides (Principle 6 — never lowered), rejects any
  UNKNOWN kind with the offending kind in `issues` (shipped FR-029 default), validates every node's
  structural shape, never throws or executes input, and round-trips
  (`parseRenderedView(serializeView(v, kv).data)` deep-equals `v`).
- **`AuthorizationPort` (FR-028/FR-031).** An additive `serve({ authorizationPort })` seam (like
  `accessPort`): `authorize(req)` maps a request (already past the session gate) → a `ViewerScope`
  (`projectIds` / `pageIds` / `allowAll*`) that **narrows** the page list, the nav, and project
  views on BOTH surfaces (HTML `403` / JSON `403` envelope; the project-list body is filtered via
  `scopeWorkspaceProjects`). No port ⇒ allow-all (today's behaviour, byte-for-byte). A port
  returning `null`, throwing, or rejecting ⇒ **deny, fail closed** (`403` — the shipped treat-as-
  deny default). The seam only ever narrows; it never widens past the session token.

## Git / connection surface (`connection-panel`)

The dashboard can render an **editable Git connection** — the repository a project (or the
workspace registry itself) is backed by — and offer **connect / change / disconnect** actions. This
is the single, headless `connection-panel` IR kind (the 17th catalog kind, added in `0.2.0`).

- **One headless kind, scope-agnostic.** `connection-panel` carries the connection facts
  (`host` / `owner` / `repo` / `branch?` / `visibility?` / `status` / `access` — never a secret) plus
  a list of host-bound **affordances**. The pure factory `buildConnectionPanel({ scope, connection,
  caps, routes })` emits it; `scope` is `'project'` (a project data-repo — **Feature (a)**) or
  `'workspace'` (the registry-repo that stores all project links/config — **Feature (c)**). The
  **exact same factory** serves both — the platform reuses it unchanged for the workspace scope.
- **The host binds the mutation; the package never performs it.** Each affordance's `action` is a
  **serialisable** `HostAction` — `{ intent, method: 'POST', endpoint?, fields, confirm? }`. There is
  **no behaviour in the package**. The inert-HTML target serializes each available affordance to a
  real `<form method="post" action="…">` (every value HTML-escaped, **no inline script, no iframe**),
  so it works with JavaScript disabled (the progressive-enhancement baseline). The Solid/React
  renderers optionally thread an `ActionBinding` host (`DashboardView({ view, host })`); when present a
  submit calls `host.onAction(intent, payload)`, and when **absent the form falls back to its inert
  POST action** — so existing host-less callers keep compiling and rendering (no API break).
- **CLI = read-only; platform = live binding.** In single-project / CLI mode there is one data repo
  and no connect/change concept, so the caps default to all-unavailable with a read-only reason
  (`CLI_READ_ONLY_CONNECTION_CAPS`: *"one data repo has no connect/change concept; edit ever.yml /
  git remote"*) — the panel renders explained, disabled controls. The hosted platform passes the caps
  it computed from the actor's permissions plus the per-intent POST `routes`, and binds the mutation
  (Octokit / git remote / DB write).
- **`type-to-confirm` on disconnect only.** The one destructive intent carries a
  `{ kind: 'type-to-confirm', match, label }` guard — the user must type the repo's `owner/repo` to
  confirm; the live renderers gate the submit button until it matches, and the inert form renders a
  required confirmation input.
- **Selector fields, headless (rc.5).** The connect/change fields are `<select>`s: `host` ships a
  static `GitHub` option plus **disabled SOON** options (`GitLab` / `Bitbucket`) via
  `FormField.disabledOptions` (lowered to `<option disabled>` in every target), while `owner` / `repo`
  / `branch` carry a `FormField.asyncSource` (`'git-owners'` / `'git-repos'` / `'git-branches'`)
  marker — a hint, surfaced as `data-async-source`, that the **host** fills the live options (the
  package never reaches a Git API). The current connection value stays prefilled. `ConnectionCaps`
  also gains an optional `readOnlyKind: 'rbac' | 'state'` so the host can distinguish an action that
  doesn't exist in this *state* (omit it) from one the actor *lacks permission* for (show with a note).
- **Gated + additive.** `renderConnectionSection` / the optional `connection` option on
  `renderSingleProjectView` and `renderProjectView` insert the section **only when caps are passed** —
  absent caps, the views are byte-identical to before (an additive regression guard).

## Vendor-free provider ports

To stay minimal-dependency and removable, heavier capabilities are reached through small
**injectable ports**, each with a dependency-free default and a documented production binding —
so the design's choices bind at the call site without bloating (or locking) this optional plugin:

| Port | Default | Production binding |
|---|---|---|
| `ServerBinding` (HTTP/WS) | `node:http` | Nitro v3 / h3 v2 |
| `PtySpawner` / `PtyHandle` | `child_process` pipes (`childProcessSpawner`) | `node-pty` |
| `GitStatusPort` (registry working state) | injected stub | `isomorphic-git` `statusMatrix` |
| `RepoAccessPort` (data-repo reachability) | injected stub | Octokit `repos.get` |
| `RenderEngine` (IR → inert HTML) | the package's own `DashboardNode` engine (`createDashboardEngine`), served THROUGH the runtime two-layer cache + tiers (`renderThroughEngine`) — cache-first, provenance-carrying; falls back to the hand-rolled `projectDashboardHtml` when no engine is resolved | a bespoke `DashboardNode` engine bound behind `RenderEngineRef` |
| wterm client port (`WTermTerminal` / `WebSocketLike`) | structural stub | wterm (Vercel Labs) |

Registry files are validated by **hand-rolled, dependency-free validators**
(`src/workspace/registry-schema.ts`) returning a Standard-Schema-style `ParseResult<T>`; they
enforce the two load-bearing invariants — **registry-not-vault** (strict schemas reject any
unknown/`content` key) and **secrets-never-in-YAML** (a token/secret/password-looking key is
rejected). The shared Zod-via-Standard-Schema catalog is the swap seam (TODO M2).

The plugin deliberately does **not** depend on any auth vendor (`better-auth`, `@clerk/*`) or any
hosted platform package (`platform`, Postgres/Prisma, `@trigger.dev/*`, `stripe`), and ships
**no** iframe.

## Package layout

```
packages/plugins/ui/
  ever.plugin.ts        # root discovery entry — thin re-export of src/plugin.ts
  contracts/
    ever-auth-adapter.ts# in-package re-export of the EverAuthAdapter contract
  src/
    index.ts            # the importable surface (+ a @deprecated back-compat surface)
    plugin.ts           # the real definePlugin(): contributes `0 ui`, depends on AuthProviderRef
    manifest.ts         # the typed `ever` manifest (kept in sync with package.json "ever")
    command/            # ui-command.ts (runUiCommand) + open-browser.ts (best-effort opener)
    workspace/          # model · resolve-workspace · read-registry · registry-schema ·
                        #   create-project · repo-state
    server/             # serve · port (walk-forward) · access (loopback + session token)
    render/             # render-dashboard (IR projection) + kit/catalog (DashboardNode IR) +
                        #   actions/contract (serialisable HostAction + buildConnectionPanel)
    render-solid/       # the Solid component map + DashboardView (CLI self-served UI)
    render-react/       # the mirrored React component map + DashboardView (Platform surface)
    console/            # relay (PTY ↔ WS) · pty (PtySpawner) · wterm-client
    auth/               # contract (EverAuthAdapter) · adapter (DashboardAuth) · tokens
  test/                 # vitest unit/contract/integration suites
  fixtures/             # ever-workspace (sample registry) + not-a-workspace (edge case)
```

## Develop

```bash
pnpm --filter @ever-zero/plugin-ui build       # tsc -p tsconfig.json
pnpm --filter @ever-zero/plugin-ui typecheck   # tsc --noEmit
pnpm --filter @ever-zero/plugin-ui test        # vitest run
```

Requires Node ≥ 24. Direct deps are only `@ever-zero/plugin` + `yaml`; `@ever-zero/core` / `@ever-zero/kernel`
are peers. The package `exports` resolve `.` to `./src/index.ts` (types from `./dist/index.d.ts`).

> Status: pre-alpha. The plugin instance, the `0 ui` command, the loopback+token server, the
> PTY↔wterm console relay, the typed render IR, the workspace registry reader/validators/writer,
> and the vendor-free auth adapter are all implemented and covered by the `test/` suite. The
> **`RenderEngineRef` seam is now WIRED (019 FR-010/FR-017/NFR-002):** the dashboard IR is served AT
> REQUEST TIME through a resolved `RenderEngine` over the runtime's two-layer cache + tiers (a real
> Ever Zero render, cache-first with a served-tier/hit-layer provenance report), defaulting to the
> package's own creds-free `DashboardNode` engine and falling back to the hand-rolled
> `projectDashboardHtml` serializer when no engine is resolved. The remaining seams (all behind
> stable ports) are the Nitro/`node-pty`/isomorphic-git/Octokit/wterm production bindings — tracked
> for M2+ (§44). See `docs/specs/019-ui-plugin/` for the full spec, plan, and task list.

## Changelog

### unreleased (spec 052 — the Domains surface: add-existing / verify / attach)

- **ADD: the contributed Domains pages** (`src/surface/domains-page.ts` + `src/render/
  render-domains.ts`) — `/domains` (+ the `/domains/<name>` pattern detail) contributed through
  `UiSurfacePoint` from `register(reg)` with `nav: { group: 'Project', label: 'Domains' }`;
  projected through EXISTING kit kinds only (`table` + `status-badge` + `key-value` + `action`),
  provider resolved via `ctx.resolve(DomainsProviderRef)`, honest `table.emptyText` degradation
  (052 FR-019/FR-020/FR-022).
- **ADD: the creds-free default `DomainsProvider`** (`src/surface/default-domains-provider.ts`) —
  bound as `provides[DomainsProviderRef]` (manifest `provides: ['ever.domains']`); @ever-zero/core's
  local store over `nodeDnsResolver()`; `createRegistryDomainsMirror` lands attach/detach in
  `projects/<name>.yml` `deploy.domains` as reviewable Git diffs (052 FR-008/FR-018).
- **WIDEN (additive): the registry `deploy` block** — `domains?: string[]` next to the UNCHANGED
  legacy `domain?: string` (strict allow-list now `['target','domain','domains']`); NEW BINDING
  `attachedDomainsOf` de-duplicated union — a legacy-only entry always survives (052
  FR-012/FR-021, NFR-004).

### unreleased (spec 048 — surface contributions, slice 2: JSON API / `./api` / authorization)

- **ADD: the `/_ever/api/v1/{pages,view,surfaces}` JSON surface** (`src/server/api.ts`) — a
  `dispatch` branch BEFORE the HTML fallback, AFTER the session-token gate (`401` exactly like
  HTML); version-stamped `ApiEnvelope`s of the SAME `view(route)` data the HTML embeds; typed
  `404` envelopes for unknown routes/endpoints (FR-017..FR-026).
- **ADD: the `@ever-zero/plugin-ui/api` subpath** (`src/api/index.ts` + the package `exports` map) —
  the platform-facing contract: IR + registry types, endpoint shapes, `serializeView`, and the
  dependency-free fail-closed `parseRenderedView` (`src/validate/parse-rendered-view.ts`; rejects
  iframe + unknown kinds, round-trips, never throws) (FR-025/FR-027/FR-029).
- **ADD: `serve({ authorizationPort })`** (`src/server/authorize.ts`) — an injectable
  `AuthorizationPort` → `ViewerScope` that narrows pages + projects on BOTH surfaces; absent ⇒
  allow-all (unchanged); `null`/throw/reject ⇒ `403` deny, fail closed (FR-028/FR-031, NFR-006).
- **ADD: `serve({ cors })`** — CORS stays OFF by default (no `Access-Control-*` header, ever);
  `cors.origins` is the explicit exact-match opt-in echoed on API responses only (FR-030).
- **WIDEN (additive): `DispatchResult.headers?`, `ServerWiring.dispatch(url, meta?)`** (may return
  a Promise only when an async port is injected — the default sync path is unchanged); the
  node:http binding passes method + headers and awaits via `Promise.resolve`.
- Additive only: no existing export/behaviour removed; no new runtime dependency (NFR-002/NFR-004).

### unreleased (spec 048 — surface contributions, slice 1: registry/IR spine)

- **ADD: the `DashboardPage` registry** (`src/render/page-registry.ts`) — `serve()`'s `view(route)`
  now resolves through an ordered first-match registry; the built-ins register FIRST
  (`src/render/built-in-pages.ts`) and their page BODY stays **byte-equivalent** (FR-001/FR-002).
  Typed `DuplicatePageError` on duplicate id / exact route (FR-006).
- **ADD: `UiSurfacePoint` contributions** — the kernel point `ever.ui-surface` (defined in
  `@ever-zero/plugin`), folded in after the built-ins via `foldContributions` /
  `serve({ surfaceContributions })`, with fold diagnostics on `ServedDashboard.surfaceDiagnostics`
  (FR-003/FR-004/FR-009); manifest `contributes` += `ever.ui-surface` (FR-007).
- **ADD: five additive `DashboardNode` kinds** — `nav` / `table` / `key-value` / `log-stream` /
  `metric`, registered in all four render sites; `CATALOG.version` `0.2.0 → 0.3.0`; masked
  key-value rows render `MASKED_VALUE_PLACEHOLDER` by construction (FR-012..FR-016).
- **ADD: `ctx.resolve` / `PageDataResolver`** — the per-page provider-resolution step run before
  `project(ctx)`, fed by `serve({ providerBindings })`; unbound/ungranted/throwing ⇒ `undefined` ⇒
  the page's honest empty state; a throwing/async projector degrades to an alert view (FR-032).
- **ADD: nav composition** — `buildNav` + `composeNav`; `serve()` prepends the registry-derived nav
  chrome to every served view (empty nav composes nothing — single-project mode unchanged)
  (FR-010/FR-033).
- Additive only: no existing export/behaviour removed; no new runtime dependency (NFR-002/NFR-004).

### 0.2.0-rc.5

- **ADD: selector connection fields** — the `connection-panel`'s connect/change fields (`host` /
  `owner` / `repo` / `branch`) are now `kind: 'select'` (were free `text`), so the host can offer real
  choices while the package stays **headless**:
  - `FormField` gains two OPTIONAL, serialisable fields: `asyncSource?: 'git-owners' | 'git-repos' |
    'git-branches'` (a hint that the **host** fills the `<select>`'s live options) and
    `disabledOptions?: FormFieldOption[]` (statically-emitted **disabled** `<option>`s, e.g. SOON
    providers). The new `FormFieldAsyncSource` type is re-exported from the barrel.
  - `connectFields()` now emits `host` as a select with the one enabled option `GitHub` (default) +
    `disabledOptions` `GitLab — SOON` / `Bitbucket — SOON`, and `owner`/`repo`/`branch` as selects with
    the matching `asyncSource` marker (empty static options — the host fills them) keeping the current
    value prefilled.
  - `disabledOptions` lower to `<option disabled>` in **all three** targets (inert `project-html`,
    React, Solid); the host-fill hint surfaces as `data-async-source` on the `<select>`. Selects now
    mark the matching `<option selected>` in every target (cross-renderer byte-parity preserved).
  - `ConnectionCaps` gains an OPTIONAL `readOnlyKind?: 'rbac' | 'state'` so the host can distinguish a
    *state*-unavailable action (omit it) from an *rbac*-unavailable one (show it with a note). Purely
    advisory + additive — the package renders read-only affordances identically.
  - Additive only: existing static-select + text-field behaviour is unchanged; `CATALOG.version` stays
    `0.2.0`; `publishConfig.access` stays `restricted`.

### 0.2.0-rc.4

- **ADD: the `connection-panel` Git/connection surface** (the 17th `DashboardNode` kind — see
  *Git / connection surface* above). A single, headless, **scope-agnostic** kind for the editable Git
  connection (connect / change / disconnect) that the platform reuses **unchanged** for both a project
  data-repo (Feature (a)) and the workspace registry-repo (Feature (c)).
  - New `src/render/actions/contract.ts`: the **serialisable** `HostAction` contract
    (`FormField` / `ConfirmGuard` / `ConnectionAffordance` / `ConnectionFacts` / `ConnectionCaps` /
    `ConnectionRoutes`), the optional `ActionBinding` host interface, and the pure
    `buildConnectionPanel({ scope, connection, caps, routes })` factory. `type-to-confirm` is on
    disconnect only.
  - Lowered through the one `renderNodeWith` walk to all three targets with byte-identical class
    strings: inert HTML (a real `<form method=post>` per affordance, every value escaped, **no inline
    script, no iframe**) and the Solid + React renderers (cva-styled forms whose submit calls an
    optional `host.onAction`, **falling back to the inert form action** when no host is bound).
  - `renderConnectionSection` + the optional `connection` caps on `renderSingleProjectView` /
    `renderProjectView` insert the section **only when caps are passed** — absent caps the views are
    **byte-identical** to `0.2.0-rc.3` (additive regression guard). `CLI_READ_ONLY_CONNECTION_CAPS`
    is the single-project read-only default.
  - `inputVariants` added to `theme/variants.ts` (shadcn/ui `input.tsx` class strings).
  - `CATALOG.version` bumped `0.1.0 → 0.2.0`; all 16 prior IR kinds and the public React/Solid API
    are unchanged (additive only). `publishConfig.access` stays `restricted`.
