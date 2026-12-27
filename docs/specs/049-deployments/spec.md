# Feature Specification: Deployments control surface (a persisted Deployment entity + history page)

**Feature Key**: `049-deployments` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §62 (immutable renders · promote/rollback · the environment model), §32 Table 15 (exactly one deploy target wins per environment), §37/§48 (providers resolved once at boot), §15.2 (provenance-rich render/runtime traces), §70.1 (`0 inspect`), §67/§71.5 (the dashboard rendered as an Ever Zero app over the same tiers/cache), §72.8 (the optional, runtime-installable dashboard plugin) · Builds on framework spec [048-ui-surface-contributions](../048-ui-surface-contributions/spec.md) (the `DashboardPage` registry + `UiSurfacePoint` + the `PageContext` provider-resolution seam + the five 048-added node kinds `nav`/`table`/`key-value`/`log-stream`/`metric`; the `badge`/`status-badge` kinds this feature uses are PRE-EXISTING in `catalog.ts`, NOT 048 additions) and [034-cli-ops-verbs](../034-cli-ops-verbs/spec.md) (the `DeployTargetOps` surface + the immutable-render contract) and [010-deploy-targets](../010-deploy-targets/spec.md) (the `DeployTarget` socket + `DeployResult`/`DeployProvisioning`) · Constitution: Principle 1 (data, not code), Principle 3 (deterministic output), Principle 4 (cache-first), Principle 5 (provenance), Principle 6 (no iframes), Principle 7 (bi-modal), Principle 8 (swappable behind a typed interface), Principle 9 (runtime, capability-scoped; secrets by name), Principle 11 (stable, crawlable URLs).

## Summary

Ever Zero can ship a built render to a host (`DeployTarget.deploy()`), but it keeps **no record of having done so**: `deploy()` is fire-and-forget — it returns an ephemeral `DeployResult` that is discarded, there is no persisted **Deployment** entity, no list/history surface, and no build-lifecycle status. The only enumeration that exists, `listRenders()` over `ever.output/manifest.json`, lists immutable *renders* (build artifacts), is internal-only, and is used solely by bare-`rollback`. As a result a user cannot answer "what did I ship, when, where, and is it live?" from either the CLI or the dashboard.

This feature defines the canonical, persisted **Deployment** entity — the union of the existing fragments (`ImmutableRender` for the shipped artifact + `DeployResult`/`DeployProvisioning` for the host-URL state) plus a **new build lifecycle** (`queued | building | ready | error | canceled | unknown`), timestamps, and the originating surface — backed by a swappable **DeployStore** that records a row at the single deploy chokepoint without changing the `DeployTarget` socket. It exposes that history three ways: a read-first **DeploymentsProvider** (`DeploymentsProviderRef = defineToken('ever.deployments')`), an additive widening of `DeployTargetOps` with `list`/`get`, a new `0 deployments` / `0 list` verb (closing the open question from spec 034), and a **Deployments dashboard page** (contributed through the spec 048 `UiSurfacePoint` from the feature plugin's `register(reg)`, with `nav` metadata so `0 ui` routes to and shows it) that resolves its history through the 048 `PageContext` provider-resolution seam (`ctx.resolve(DeploymentsProviderRef)`) and projects it into the 048-added `table`/`metric` plus the pre-existing tone-coded `badge` IR node kinds, with a detail view that mounts a live `log-stream` of provenance traces. A creds-free default provider over the local `DeployStore` keeps the page useful (real history, or an honest empty state) with zero cloud credentials. Throughout, the **honesty rule** binds: a Deployment never fabricates a URL or a status — an unknown URL is `pending`, an unobservable lifecycle is `unknown`/`ready`, never an invented `building`.

## User Scenarios & Testing

### Primary user story

A user who has deployed a project wants a control surface that answers, at a glance, "what is live, what did I ship, and did anything fail?" They open the dashboard, click **Deployments**, and see a list of every deployment newest-first — each row showing its environment, the commit it shipped, its build status, its host URL (or an honest "pending" when the URL is not yet known), and when it went live — with per-environment summary tiles marking the current production deployment. They click a deployment to drill into its provenance-rich logs and tier mix, and (where the target supports it) promote or roll back from the same surface. The same history is available from the terminal via `0 deployments`, and to agents as JSON/Markdown — one source, every audience.

### Acceptance Scenarios

1. **Given** a project that has shipped one or more deployments, **When** the user opens the Deployments page, **Then** every deployment is listed newest-first with its environment, shipped commit, build status, host URL (or an honest "pending (<reason>)"), and timestamps — derived entirely from the persisted Deployment records, not re-computed by guessing (FR-004, FR-014).

2. **Given** a fresh project that has never deployed, **When** the user opens the Deployments page or runs `0 deployments`, **Then** they see a usable empty state ("no deployments yet") rather than a blank, broken, or error page (FR-004, FR-016).

3. **Given** a deploy is initiated from `0 deploy` or the `/deploy` console action, **When** the deploy runs, **Then** a Deployment row is recorded at the deploy chokepoint with `source` set to `cli` or `console` and its status transitions `queued → ready` on success or `queued → error` on failure — written through the DeployStore without any change to the `DeployTarget.deploy()` socket (FR-005, FR-020).

4. **Given** a target that has shipped an artifact but not yet been assigned a host URL, **When** the deployment is rendered, **Then** its build `status` MAY be `ready` while its `url` is shown as `provisioning: pending (<reason>)` — the two axes are rendered distinctly and the URL is never fabricated (FR-019, FR-021, NFR-006).

5. **Given** a configured DeploymentsProvider with `list`/`get`, **When** the user runs `0 deployments --env production --json`, **Then** the production deployments are printed newest-first as machine-readable rows, exit code 0, with no interactive prompt (FR-011, FR-013, NFR-002).

6. **Given** no deploy plugin / provider is wired, **When** the user opens the Deployments page or runs `0 deployments`, **Then** a clear "deployments not configured" state is shown and the CLI exits cleanly — never an opaque crash or stack trace (FR-007, FR-013, NFR-005).

7. **Given** a deployment in the list, **When** the user opens its detail view, **Then** they see its inspect metadata (routes, tier mix, resolved providers) and a live `log-stream` of provenance-rich traces mounted over a token-gated loopback socket — and no `<iframe>` is used anywhere for the stream (FR-015, NFR-007, **Constitution Principle 6**).

8. **Given** the production alias has been rolled back to an older deployment, **When** the user views the per-environment current pointer, **Then** the surface shows the deployment that is *actually serving* distinctly from the newest-ready one (a "rolled back" indication), rather than implying the newest deployment is live (FR-018).

9. **Given** a provider that supplies `promote`/`rollback`, **When** the user promotes a deployment from the page or `0 promote`, **Then** the production alias is re-pointed at that deployment's existing render with **no rebuild and no re-render** (FR-009).

10. **Given** an agent client requests the Deployments view, **When** it negotiates JSON/Markdown, **Then** it receives the same deployment history the human UI shows, projected from the one Deployment model — human and agent surfaces do not diverge (FR-017, **Constitution Principle 7**).

11. **Given** the DeployStore is briefly unavailable while a deploy runs, **When** recording the Deployment row fails, **Then** the deploy itself still succeeds and reports its real outcome; the unrecorded deploy is logged rather than a fabricated row being written (NFR-006).

12. **Given** the deploy plugin contributes the Deployments page via the 048 `UiSurfacePoint` with `nav: { group: 'Project', label: 'Deployments' }`, **When** a user runs `0 ui` and loads any route, **Then** the page is routable at `/deployments`, appears in the dashboard nav, and `GET /_ever/api/v1/pages` lists it (the page ROUTES and is SEEN, not just an IR builder) — with no edit to `serve.ts`'s router (FR-014, 048 FR-024).

13. **Given** a local project with recorded deploys but ZERO cloud credentials, **When** the user opens the Deployments page, **Then** a creds-free default `DeploymentsProvider` (bound `provides[DeploymentsProviderRef]` over the local `ever.output/deployments.json` store) is resolved through the 048 `PageContext` seam (`ctx.resolve(DeploymentsProviderRef)`) and the page SHOWS the real recorded history; only a genuinely-empty store renders the honest `table.emptyText` empty state, never a hard "not provisioned" error (FR-024, FR-007, NFR-005).

### Edge Cases

- A deployment's `id` is requested but it has been pruned from the store (retention window exceeded) — `get` MUST reject with a typed not-found, never a fabricated record. [NEEDS CLARIFICATION: retention/rollback-depth window — inherited from the `TODO(M5)` render-store deferral (artifact.ts:12); rollback depth is still open.]
- The same render is shipped twice (two deploy events, one artifact) — the two Deployments share `render.id` but have distinct deployment ids. [NEEDS CLARIFICATION: deployment id vs renderId identity — whether a deployment is its own id or aliases the renderId. (FR-002)]
- A fire-and-forget target (every first-party target today) has no observable mid-flight state — the lifecycle cannot truthfully show `building`. [NEEDS CLARIFICATION: status transitions for fire-and-forget targets — whether `building` is ever surfaced, or the lifecycle is only `queued`→`ready|error`. (FR-019)]
- Where the DeployStore physically lives — each provider ships its own durable store vs the CLI persists a local `ever.output/deployments.json`. [NEEDS CLARIFICATION: DeployStore ownership — provider-owned vs core-owned. (FR-006)]
- "Current production deployment" when a rollback has re-pointed prod at an older render — is "current" the alias target or the newest-ready? [NEEDS CLARIFICATION: current-pointer semantics under rollback. (FR-018)]
- A deployment row carries a `provisioning: provisioned` URL but the host has since taken the deployment down — the recorded URL may 404. The store records the URL as last-known; the surface MUST NOT assert liveness it cannot verify.
- A multi-environment project where two environments deployed the same commit — rows MUST remain distinguishable by `env` + deployment id, never collapsed.

## Requirements

### Functional Requirements

- **FR-001**: The framework MUST define a canonical, persisted **Deployment** entity that is the additive union of the existing `ImmutableRender` (shipped artifact: commit, env, `pinnedBy`), `DeployResult` (target name, optional `url`, `DeployProvisioning`), and NEW fields (`status`, `createdAt`, `readyAt?`, `source`, `aliasedAs?`). No field of the existing fragments MAY be dropped or narrowed.
- **FR-002**: A Deployment MUST carry its own stable `id`, DISTINCT from its `render.id`; consumers MUST NOT assume `id === render.id`. [NEEDS CLARIFICATION: whether a single-deploy-per-render target MAY mint `id === render.id` as a degenerate case.]
- **FR-003**: The framework MUST define a read-first **DeploymentsProvider** resolved via `DeploymentsProviderRef = defineToken<DeploymentsProvider>('ever.deployments')`, with REQUIRED `list(filter)` + `get(id)` and OPTIONAL `current(env)`, `promote(id)`, `rollback(id?)`. A read-only history provider (list/get only) MUST be a valid, complete provider.
- **FR-004**: `list` MUST return deployments newest-first and MUST return `[]` (never throw) when there are none; an empty history MUST surface as a usable first-run state.
- **FR-005**: The framework MUST record a Deployment row at the single deploy chokepoint (`DeployOps.deploy()`) by an **additive wrap** around the existing call — it MUST NOT change the `DeployTarget.deploy()` socket, the `deploy` lifecycle hook signature, or any provider's `deploy()` implementation.
- **FR-006**: Persistence MUST sit behind a swappable **DeployStore** seam (the realization of the `TODO(M5)` render-store, artifact.ts:12). [NEEDS CLARIFICATION: whether the DeployStore is provider-owned (durable host record) or core-owned (a local `ever.output/deployments.json`).]
- **FR-007**: When no DeploymentsProvider/store is resolved, every surface (page + verb) MUST degrade to a clear "deployments not configured / none yet" state and MUST NOT throw an opaque error.
- **FR-008**: A Deployment's build `status` MUST be a NEW field (`queued | building | ready | error | canceled | unknown`) SEPARATE from `DeployProvisioning` (the existing URL-knowledge state); the two MUST NOT be conflated or overloaded onto one field.
- **FR-009**: `promote`/`rollback` (on the provider and on the widened ops) MUST re-point an alias at an EXISTING deployment's render — there MUST be NO rebuild/re-render entry point on that path.
- **FR-010**: The framework MUST compute a per-environment **current deployment pointer** distinguishing the deployment currently serving an environment (the alias target) from the newest-ready one. [NEEDS CLARIFICATION: which is "current" when a rollback has re-pointed prod at an older render.]
- **FR-011**: The framework MUST add a `0 deployments` verb (alias `0 list`) that enumerates deployments newest-first, accepting `--env`, `--project`, `--limit`, and `--json`, mirroring `0 inspect` — closing the `[NEEDS CLARIFICATION: 0 redeploy/0 list parity]` open question from spec 034.
- **FR-012**: `DeployTargetOps` MUST be widened ADDITIVELY with OPTIONAL `list(filter)` and `get(id)` methods (its eight existing members unchanged) so every existing implementation and the `FakeDeployTarget` test injection stay assignable.
- **FR-013**: A target/provider without `list`/`get` MUST cause the verb and page to report "deployment listing not supported by the configured target" rather than fail.
- **FR-014**: The dashboard MUST contribute a **Deployments page** through the spec 048 `UiSurfacePoint` (`= definePoint<UiSurfaceContribution>('ever.ui-surface')`) from the feature plugin's `register(reg)` (`reg.get(UiSurfacePoint).add(...)`), registered into 048's `DashboardPageRegistry` AFTER the built-ins, WITH `nav: { group: 'Project', label: 'Deployments' }` metadata — NOT by editing `serve.ts`'s router. A user running `0 ui` locally MUST actually ROUTE to and SEE the page in the nav (it is a routable, navigable page, not merely an IR builder), and `GET /_ever/api/v1/pages` MUST list it (048 FR-024). It MUST project the deployment history into existing catalog node kinds — the 048-added `table` and `metric` PLUS the PRE-EXISTING `badge` (tone-coded lifecycle/url state) — and MUST NOT introduce a new node kind nor redefine/widen `badge`/`status-badge`.
- **FR-024** (extends FR-003, FR-007): A first-party plugin (`ever-zero-cli`'s local default, re-bound by `@ever-zero/plugin-ui` for the dashboard) MUST `provides[DeploymentsProviderRef]` a **creds-free DEFAULT `DeploymentsProvider` over the local `DeployStore`** (`ever.output/deployments.json`) that works with ZERO cloud credentials; the Deployments page's `project(ctx)` MUST resolve THAT provider through the 048 `PageContext` provider-resolution seam (`ctx.resolve(DeploymentsProviderRef)` / the `PageDataResolver` step run before `project`), NOT from the whole-workspace `ctx.data`, into the `DeploymentsReadModel`. A local project with recorded deploys MUST therefore SEE its history in `0 ui`; a genuinely-empty store MUST surface the honest empty state (`table.emptyText`), never a hard "not provisioned" error.
- **FR-015**: The dashboard MUST provide a deployment **detail view** that drills into one deployment's `inspect()` metadata (routes, tier mix, resolved providers) and mounts a live `log-stream` of its provenance-rich `logs()` traces.
- **FR-016**: The Deployments list MUST render distinct, legible states for an empty history, a configured-but-empty target, and a not-configured target — never a blank or broken table.
- **FR-017**: Every Deployments surface (page + verb) MUST be bi-modal: the human table/detail and the agent JSON/Markdown MUST be projected from the one Deployment model behind stable, crawlable routes (`/deployments`, `/deployments/<id>`).
- **FR-018**: The current-deployment pointer MUST expose `rolledBack` so the surface can show "production is serving an older deployment" distinctly from "latest is live".
- **FR-019**: The lifecycle status MUST be reported honestly: a target whose mid-flight state cannot be observed MUST report `queued`→(`ready`|`error`) (or `unknown`) and MUST NOT fabricate `building`. [NEEDS CLARIFICATION: whether `building` is ever surfaced for fire-and-forget targets.]
- **FR-020**: Once a Deployment reaches a terminal status (`ready | error | canceled`), the status MUST be sticky — a later store update MUST NOT regress it to `queued`/`building`; `readyAt` being present MUST imply the deployment reached `ready` at least once.
- **FR-021**: The list and detail views MUST render the lifecycle `status` AND the `provisioning` URL state as SEPARATE signals (two badges/cells), never collapsing "building" and "url pending" into one.
- **FR-022**: The Deployment record MUST store addresses/status/provenance only — never rendered content; `render.output` stays the literal `ever.output/`, never bytes.
- **FR-023**: The `0 deployments` verb MUST be deterministic and scriptable on the one-shot path: a stable exit code, machine-readable `--json` output, and no interactive prompt.

### Non-Functional Requirements & Constraints

- **NFR-001 (Facts, not code — Constitution Principle 1)**: The Deployment record and every Deployments view MUST be derived from data (the store + the workspace/registry) and the package's kit; no UI code or rendered content is committed to any data repo, and the record stores addresses/status only.
- **NFR-002 (Probabilistic planning, deterministic output — Principle 3)**: The list view MUST be a pure, deterministic function of its read-model (same input ⇒ same view) so it is cacheable and golden-snapshottable; the `0 deployments --json` output MUST be deterministic.
- **NFR-003 (Cache-first — Principle 4)**: The Deployments list page MUST be tagged `cached` (a deterministic derivation of the store); only the detail page's live log mount is tagged `live`. Listing MUST NOT touch a model.
- **NFR-004 (Stable, crawlable URLs — Principle 11)**: The Deployments surfaces MUST live behind the stable routes `/deployments` and `/deployments/<id>` (id percent-encoded), addressable and bi-modal.
- **NFR-005 (Graceful absence — Principle 8)**: With no resolved provider, every surface MUST degrade cleanly; the dashboard and CLI MUST function with the deploy plugin absent (the provider is swappable and optional).
- **NFR-006 (Honesty rule — Principle 11 + §62)**: A Deployment MUST NEVER fabricate a `url` or a `status`. An unknown URL is `provisioning: pending`; an unobservable lifecycle is `unknown`/`ready`/`error`; a failed persist MUST NOT fail the deploy nor write a fabricated row.
- **NFR-007 (No iframes — Principle 6)**: The detail view's live log stream MUST be a DOM/WebSocket mount (a `log-stream` node) over a token-gated loopback socket — never an `<iframe>`; every projected view MUST pass `assertNoIframe`.
- **NFR-008 (Runtime, capability-scoped, secrets by name — Principle 9)**: The provider resolves at boot under its token; any host credentials it needs are referenced by name through a secrets provider and never persisted in the Deployment record or `ever.yml`.
- **NFR-009 (Additive only — repo rule)**: Every interface this feature touches (`DeployTargetOps`, the CLI verb set, the dashboard catalog) is WIDENED, never narrowed; no existing public API breaks.
- **NFR-010 (Resolved once at boot — §37/§48)**: The DeploymentsProvider MUST resolve once at boot; the request/render path MUST NOT re-resolve it per request.

## Key Entities

- **Deployment**: The canonical, persisted deploy-event record — the union of the shipped `ImmutableRender`, the `DeployResult`/`DeployProvisioning` URL state, and the new lifecycle (`status`, `createdAt`, `readyAt?`, `source`, `aliasedAs?`). A deploy event, distinct from the render artifact it ships. Records addresses/status only, never content.
- **DeploymentStatus**: The new build-lifecycle axis (`queued | building | ready | error | canceled | unknown`), separate from `DeployProvisioning`. Sticky once terminal; reported honestly for fire-and-forget targets.
- **DeployProvisioning / NotProvisionedReason**: The existing URL-knowledge axis (kept verbatim) — `provisioned` with a real URL, or `pending` with a typed reason. Reused for the per-row URL state; never overloaded with lifecycle.
- **DeploymentsProvider**: The read-first provider (`list`/`get` required; `current`/`promote`/`rollback` optional) resolved via `DeploymentsProviderRef = defineToken('ever.deployments')`. The dashboard and verb depend on this interface, never a concrete target.
- **DeployStore**: The swappable persistence seam (the `TODO(M5)` render-store realized) that records/updates Deployment rows at the deploy chokepoint. Local default (an `ever.output/deployments.json` index) or provider-owned.
- **CurrentDeploymentPointer**: The per-environment "what is live now" record — the alias target (`current`) vs the newest-ready (`latest`) plus a `rolledBack` flag.
- **Deployments page + detail view**: A `DashboardPage` contributed through the spec 048 `UiSurfacePoint` (with `nav` metadata, after the built-ins) that resolves its provider via the 048 `PageContext` seam (`ctx.resolve(DeploymentsProviderRef)`), projecting the history into 048-added `table`/`metric` + the pre-existing tone-coded `badge` IR nodes (list, `cached`) and a `log-stream` detail mount (`live`).
- **DefaultLocalDeploymentsProvider**: The creds-free default `DeploymentsProvider` a first-party plugin `provides[DeploymentsProviderRef]` over the local `DeployStore` (`ever.output/deployments.json`) — list/get over the local rows, no cloud credentials, swappable for a hosted provider behind the same ref.
- **`0 deployments` / `0 list` verb**: The CLI enumeration verb (mirrors `0 inspect`) closing the spec-034 open question; deterministic, scriptable, `--json`.

## Out of Scope

- The actual host-side ship mechanics of `DeployTarget.deploy()` and the per-target publish/upload gates — owned by spec 010-deploy-targets and each `deploy-*` plugin.
- The `DeployTargetOps` promote/rollback/logs/inspect *implementations* for any specific host — this feature defines the read seam + records; the concrete provider impl ships with a hosted/self-host target (no first-party `DeployTargetOps` impl exists today).
- The hosted platform's wrapping of the Deployments page across all projects, a Prisma `Deployment` model, and ingestion via the relay/`WatchInstallation` infra — owned by the hosted platform.
- The 048 UI surface spine itself (`DashboardPage` registry, `UiSurfacePoint`, the `PageContext` provider-resolution seam, and the five 048-added node kinds `nav`/`table`/`key-value`/`log-stream`/`metric`) — owned by spec 048-ui-surface-contributions; this feature consumes it. (The `badge`/`status-badge` catalog kinds 049 reuses pre-date 048 and are owned by `catalog.ts`.)
- The data-repo-change → re-render watch path (`WatchInstallation`, spec 031) — unrelated to deploy-event history.
- The streamed agent console / Ink loop (spec 006/019) — the detail log stream reuses the relay pattern but the console itself is separate work.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to the design-anchor, and invents nothing.
- [ ] The Deployment entity is specified as the additive UNION of `ImmutableRender` + `DeployResult`/`DeployProvisioning` + the new lifecycle, with no existing field dropped (FR-001, NFR-009).
- [ ] The new `status` axis is kept SEPARATE from `DeployProvisioning` (FR-008, FR-021).
- [ ] The honesty rule (never fabricate url/status; failed persist never fails the deploy) is a hard requirement (NFR-006).
- [ ] `DeploymentsProviderRef = defineToken('ever.deployments')` is read-first (list/get required; promote/rollback optional) (FR-003).
- [ ] Recording is an additive wrap at the deploy chokepoint with no `DeployTarget` socket change (FR-005).
- [ ] `DeployTargetOps` is widened with OPTIONAL `list`/`get`; existing members + `FakeDeployTarget` stay assignable (FR-012, NFR-009).
- [ ] The `0 deployments` / `0 list` verb closes the spec-034 open question and is scriptable (`--json`, exit code) (FR-011, FR-023).
- [ ] The page is CONTRIBUTED through the 048 `UiSurfacePoint` (from the plugin's `register(reg)`, after the built-ins, with `nav` metadata), not hardcoded into `serve.ts`, so `0 ui` routes it and `GET /_ever/api/v1/pages` lists it; it reuses existing catalog kinds only — the 048-added `table`/`metric` + the PRE-EXISTING `badge` — and does NOT redefine/widen `badge`/`status-badge` (FR-014, 048 FR-024).
- [ ] A creds-free DEFAULT `DeploymentsProvider` is bound `provides[DeploymentsProviderRef]` over the local `DeployStore`, and the page resolves it via the 048 `PageContext` seam (`ctx.resolve`) — a local project SEES its history with zero credentials; an empty store shows the honest `table.emptyText` state (FR-024, FR-007, NFR-005).
- [ ] The detail log stream is a DOM/WebSocket mount, never an iframe (NFR-007, Principle 6).
- [ ] Surfaces are bi-modal behind stable routes (FR-017, NFR-004).
- [ ] All genuine gaps are marked `[NEEDS CLARIFICATION]` rather than guessed.

## Clarifications

The items below are **open for Governance**. Each records the **shipped provisional default** the contracts encode (so the package matches the spec), behind a seam a ruling can change without changing callers.

- [NEEDS CLARIFICATION: deployment id vs renderId identity (FR-002 / Edge Cases)] — **Shipped default: a Deployment has its own opaque `id`** (1 render : N deployments), with `render.id` separately addressable for promote/rollback; consumers MUST NOT assume equality. A single-deploy-per-render target MAY mint `id === render.id` as a degenerate store choice, never a contract guarantee. Routed to Governance.
- [NEEDS CLARIFICATION: where the DeployStore lives — provider-owned vs core-owned (FR-006 / Edge Cases)] — **Shipped default: a dependency-free LOCAL store** reading/writing `ever.output/deployments.json` (the additive sibling of `manifest.json`), with the `DeployStore` interface as the swap seam so a hosted provider-owned store replaces it without changing callers. Routed to Governance.
- [NEEDS CLARIFICATION: status transitions for fire-and-forget targets (FR-019 / Edge Cases)] — **Shipped default: `queued`→(`ready`|`error`), never a fabricated `building`** (the honesty rule); an `unknown` member exists for a genuinely undeterminable lifecycle. Whether a future progress channel surfaces `building` is routed to Governance.
- [NEEDS CLARIFICATION: current-pointer semantics under rollback (FR-010 / FR-018 / Edge Cases)] — **Shipped default: `current` is the ALIAS target** (what is actually serving), with `latest` exposing the newest-ready and a `rolledBack` flag when they differ. Routed to Governance.
- [NEEDS CLARIFICATION: retention / rollback-depth window (Edge Cases)] — **Inherited from the `TODO(M5)` render-store deferral** (artifact.ts:12); the local store retains all recorded rows until a window is ratified. Rollback depth is still open. Routed to Governance.
