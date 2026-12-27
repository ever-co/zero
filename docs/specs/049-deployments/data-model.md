# Data Model — Deployments control surface (a persisted Deployment entity + history page)

**Feature**: `049-deployments` · **Plan**: ./plan.md · **Spec**: ./spec.md

The authoritative validators / typed seams live in `./contracts/` (`deployment.ts`,
`deployments-provider.ts`, `deployments-page.ts`). The shapes below describe the entities the
feature persists and projects; the contracts are the source of truth the package's vendored copies
are kept in sync with ("vendored, not imported" — CLAUDE.md Known Gotchas).

> **Core invariant.** A `Deployment` is the additive UNION of the existing fragments
> (`ImmutableRender` + `DeployResult`/`DeployProvisioning`) plus a NEW build lifecycle. The lifecycle
> `status` and the URL-knowledge `provisioning` are TWO SEPARATE AXES and MUST NEVER be conflated. The record stores addresses/status/provenance ONLY — never rendered
> content (`render.output` stays the literal `ever.output/`; Constitution Principle 1). A Deployment
> MUST NEVER fabricate a `url` or a `status` (the honesty rule; NFR-006, Principle 11).

Grounding: §62 (immutable renders, promote/rollback, environments), §32 Table 15 (one target per env),
§15.2 (provenance traces), §70.1 (inspect), §67/§71.5 (rendered as an Ever Zero app); Constitution
Principles 1, 3, 4, 5, 6, 7, 8, 9, 11.

---

## On-disk layout (the local default store)

```
ever.output/                     # NEVER committed to the data repo (Principle 1, contracts.ts:29)
  manifest.json                  # EXISTING — the immutable-render index (artifact.ts:50), KEPT
  deployments.json               # NEW — the local DeployStore index (additive sibling), content-free
```

The `deployments.json` index is the dependency-free local default behind the `DeployStore` seam.
[NEEDS CLARIFICATION — FR-006: provider-owned durable store vs this core-owned local store.] A
provider-owned store satisfies the same `DeployStore` interface and replaces the local default
without changing callers.

---

## Entity: Deployment (the canonical record)

The union of the shipped artifact + the per-deploy outcome + the new lifecycle. A deploy EVENT,
distinct from the render artifact it ships.

```ts
interface Deployment {
  /** Own opaque deployment id — DISTINCT from render.id (1 render : N deployments). */
  id: string;                    // [NEEDS CLARIFICATION — FR-002: id vs renderId identity]
  env: Environment;              // 'production' | 'preview' | 'development'
  target: string;                // resolved DeployTargetRef name (e.g. the default 'node') — DeployResult.target
  render: ImmutableRender;       // the shipped artifact (commit, pinnedBy, dataVersion) — fragment 1
  status: DeploymentStatus;      // NEW lifecycle axis (sticky once terminal) — gap #3
  provisioning?: DeployProvisioning;  // EXISTING url-knowledge axis (kept, not overloaded) — fragment 2
  url?: string;                  // present ONLY when KNOWN (the honesty rule) — DeployResult.url
  createdAt: string;             // ISO-8601 — when recorded (NEW)
  readyAt?: string;              // ISO-8601 — when it reached 'ready', if it did (NEW)
  source: 'cli' | 'console';     // which surface initiated it — DeployContext.source
  aliasedAs?: string[];          // current domains — DeployTargetOps.domains (NEW)
}

type Environment = 'production' | 'preview' | 'development';

interface ImmutableRender {       // mirror of apps/cli/src/ops/contracts.ts:25 (UNCHANGED)
  id: string;                     // render id — separately addressable for promote/rollback
  env: Environment;
  commit: string;
  output: 'ever.output/';         // NEVER committed to the data repo
  pinnedBy: { intent: string; dataVersion: string; seed: number };
}
```

**Validation:** `id`, `env`, `target`, `render`, `status`, `createdAt`, `source` required. When
`provisioning?.status !== 'provisioned'`, `url` MUST be absent (honesty). `render.output` MUST be the
literal `'ever.output/'` (content-free). `readyAt` present ⇒ the deployment reached `'ready'`.
**Relationships:** `Deployment.render` → the `ImmutableRender` it ships (1 render : N deployments,
FR-002); `Deployment.aliasedAs` ← `DeployTargetOps.domains`. Grounded: §62.

---

## Entity: DeploymentStatus (the NEW build-lifecycle axis)

```ts
type DeploymentStatus =
  | 'queued'      // recorded; ship not started
  | 'building'    // deploy() in flight (only when truthfully observable)
  | 'ready'       // deploy() resolved — artifact shipped
  | 'error'       // deploy() rejected / publish failed
  | 'canceled'    // canceled before completion
  | 'unknown';    // genuinely undeterminable lifecycle (fire-and-forget escape hatch)

const TERMINAL_DEPLOYMENT_STATUSES = ['ready', 'error', 'canceled'] as const;
```

**Validation:** sticky once terminal — a store `update` MUST NOT move a terminal status back to
`queued`/`building` (FR-020). For a fire-and-forget target, the recorder maps `queued`→(`ready`|
`error`) and MUST NOT fabricate `building` (NFR-006). [NEEDS CLARIFICATION — FR-019: whether
`building` is ever surfaced for fire-and-forget targets.] **Relationships:** ORTHOGONAL to
`DeployProvisioning` (a `ready` deployment may have a `pending` url). Grounded: the design / §3.

---

## Entity: DeployProvisioning / NotProvisionedReason (the KEPT url-knowledge axis)

Mirror of `packages/core/src/deploy/deploy-target.ts:127` — reused verbatim, never overloaded.

```ts
type DeployProvisioning =
  | { status: 'provisioned'; url: string }
  | { status: 'pending'; reason: NotProvisionedReason };

type NotProvisionedReason =
  | 'publish-not-run' | 'publish-failed' | 'upload-not-run' | 'upload-failed';
```

**Validation:** answers "is the host URL known yet?" only; never carries build progress.
**Relationships:** when `provisioned`, `Deployment.url === provisioning.url`; when `pending`,
`Deployment.url` is absent. Grounded: deploy-target.ts:67/117 (the honesty rule).

---

## Entity: CurrentDeploymentPointer (per-environment "what is live")

```ts
interface CurrentDeploymentPointer {
  env: Environment;
  current: Deployment | null;   // the alias target — what is ACTUALLY serving
  latest: Deployment | null;    // the newest 'ready' deployment for this env
  rolledBack: boolean;          // current.id !== latest.id (prod serving an older deployment)
}
```

**Validation:** `current` reflects the alias target (consulting `repointStatus()`), `latest` the
newest-ready; `rolledBack` is `true` iff they differ. [NEEDS CLARIFICATION — FR-010/FR-018: alias
target vs newest-ready as "current".] **Relationships:** computed from the `DeployStore` per env.
Grounded: §62 (rollback re-points an alias).

---

## Entity: DeploymentsProvider + DeployStore (the read + persist seams)

```ts
interface DeploymentListFilter { env?: Environment; project?: string; limit?: number; }

interface DeploymentsProvider {                 // resolved via DeploymentsProviderRef('ever.deployments')
  list(filter: DeploymentListFilter): Promise<readonly Deployment[]>;   // REQUIRED — newest-first, [] when none
  get(id: string): Promise<Deployment>;         // REQUIRED — typed not-found on unknown id
  current?(env: Environment): Promise<CurrentDeploymentPointer>;        // OPTIONAL
  promote?(id: string): Promise<void>;          // OPTIONAL — re-point at EXISTING render, NO rebuild
  rollback?(id?: string): Promise<void>;        // OPTIONAL — revert, NO rebuild
}

interface DeployStore {                          // realizes the TODO(M5) render-store (artifact.ts:12)
  record(deployment: Deployment): Promise<Deployment>;                  // append-only at the row level
  update(id: string, update: DeploymentUpdate): Promise<Deployment>;    // sticky-terminal honored
  list(filter: DeploymentListFilter): Promise<readonly Deployment[]>;
  get(id: string): Promise<Deployment>;
}

interface DeploymentUpdate {
  status?: DeploymentStatus; url?: string; readyAt?: string; aliasedAs?: readonly string[];
  provisioning?: DeployProvisioning;            // kept distinct from status
}
```

**Validation:** `list`/`get` are required and read-only; `promote`/`rollback`/`current` optional (a
read-only history provider is valid — FR-003). `list` returns `[]` (never throws) when empty (FR-004).
`DeployStore.update` MUST honor sticky-terminal (FR-020) and a failed persist MUST NOT fail the deploy
(NFR-006). A first-party plugin (`ever-zero-cli`'s local default, re-bound by `@ever-zero/plugin-ui`) MUST
`provides[DeploymentsProviderRef]` a **creds-free DEFAULT `DeploymentsProvider` over the local
`DeployStore`** (`ever.output/deployments.json`) — `list`/`get` over the local rows, working with ZERO
cloud credentials; the Deployments page resolves IT via the 048 `ctx.resolve` seam (FR-024). A
hosted/self-host provider REPLACES the default behind the same `DeploymentsProviderRef` without
changing callers (Principle 8). **Relationships:** `DeploymentsProvider` reads through a `DeployStore`;
the local default store backs both. Grounded: the spec brief
(`'ever.deployments'`, read-first), the cross-cutting creds-free rule.

---

## Entity: DeployTargetOps (widened — additive)

Mirror of `apps/cli/src/ops/contracts.ts:65` with two OPTIONAL methods appended; the eight existing
members are UNCHANGED so `FakeDeployTarget` + every impl stay assignable (FR-012, NFR-009).

```ts
interface DeployTargetOps {
  // existing (verbatim): deploy, promote, rollback, repointStatus, logs, inspect, domains, alias
  // NEW (additive, OPTIONAL):
  list?(filter: DeploymentListFilter): Promise<readonly Deployment[]>;  // 0 deployments read-path
  get?(id: string): Promise<Deployment>;                                // deployment-event record
}
```

**Validation:** a target without `list`/`get` ⇒ the verb/page report "listing not supported"
(FR-013). **Relationships:** the CLI verb resolves `DeployTargetOps` via `DeployTargetOpsRef`
(deploy-ops.ts:38); both `list` paths read the same `DeployStore`.

---

## Entity: Deployments page read-models + RenderedView (the projection)

The page is projected from these read-models into the SHARED spec-048 IR node kinds (no new kind).

```ts
interface DeploymentsReadModel {
  project: string;
  deployments: readonly Deployment[];           // newest-first; MAY be empty (first-run)
  current: readonly CurrentDeploymentPointer[];  // per environment
}

interface DeploymentDetailReadModel {
  deployment: Deployment;
  inspect?: { routes: readonly string[]; tierMix: Record<string, number>;
              resolvedProviders: Record<string, string>; };   // from DeployTargetOps.inspect (§70.1)
  logSeed?: readonly string[];                                  // from a one-shot logs() drain (§15.2)
}

interface RenderedView {                          // mirror of spec-048 RenderedView
  route: string;                                  // '/deployments' | '/deployments/<id>'
  title: string;
  tier: 'cached' | 'live';                        // list = cached; detail = live (FR-008-via-048)
  nodes: DashboardNode[];                          // 048-added table | metric | log-stream + PRE-EXISTING badge (tone-coded) + other existing kinds
}
```

**Validation:** the list projector is a pure function of `DeploymentsReadModel` (deterministic,
cacheable — NFR-002/NFR-003); empty `deployments` ⇒ the `table.emptyText` empty state (FR-016); the
lifecycle `status` and `provisioning` render as SEPARATE PRE-EXISTING tone-coded `badge` nodes
(catalog.ts `BadgeNode { tone; text }` — NOT a redefined `status-badge`; FR-021); every view passes
`assertNoIframe` (NFR-007, Principle 6). The `DeploymentsReadModel` is NOT read from the whole-workspace
`ctx.data` — the page resolves its creds-free default `DeploymentsProvider` via the 048 `PageContext`
provider-resolution seam (`ctx.resolve(DeploymentsProviderRef)` / the `PageDataResolver` step run before
`project`), so a local project SEES its history and an unbound provider degrades to `table.emptyText`
(FR-024, FR-007; 048 FR-032). **Relationships:** the page is contributed via the 048 `UiSurfacePoint`
(a `UiSurfaceContribution`) from the plugin's `register(reg)`, AFTER the built-ins, with `nav: { group:
'Project', label: 'Deployments' }` metadata so `0 ui` ROUTES it and `GET /_ever/api/v1/pages` lists it
(048 FR-024) — NOT a `serve.ts` edit. Grounded: spec 048 (FR-024/FR-032/FR-033), §67/§71.5.

---

## Relationship summary

```
DeployStore (ever.output/deployments.json | provider-owned)
   │ record/update at the DeployOps.deploy() chokepoint (additive wrap — no socket change)
   ▼
Deployment ──carries──▶ ImmutableRender (1 render : N deployments)
   │ status (lifecycle axis)        provisioning (url-knowledge axis)   ← TWO SEPARATE AXES
   │
   ├── DeploymentsProvider.list/get  (read-first; 'ever.deployments')  ──▶ 0 deployments verb
   │                                                                    └─▶ Deployments page (table/metric/badge — resolved via ctx.resolve(DeploymentsProviderRef), 048 seam)
   ├── DeployTargetOps.list/get      (additive, OPTIONAL)              ──▶ 0 deployments verb (CLI path)
   └── CurrentDeploymentPointer       (current=alias target | latest=newest-ready | rolledBack)

DeployTargetOps.logs()/.inspect()  ──▶ Deployment detail view (log-stream mount, NO iframe; §15.2/§70.1)
```

## Cross-cutting invariants

- **Two axes, never conflated.** `status` (build lifecycle) and `provisioning` (url knowledge) are
  separate fields; a `ready` deployment may have a `pending` url and the page renders both (FR-008/
  FR-021).
- **Honesty.** Never fabricate a `url` or a `status`; an unknown url is `pending`, an unobservable
  lifecycle is `unknown`/`ready`/`error`; a failed persist never fails the deploy nor writes a
  fabricated row (NFR-006, Principle 11).
- **Additive only.** `DeployTargetOps`, the verb set, the dashboard catalog are WIDENED, never
  narrowed; the `DeployTarget.deploy()` socket and every provider `deploy()` body are unchanged
  (FR-005/FR-012, NFR-009, Principle 8).
- **Content-free record.** `render.output` stays the literal `'ever.output/'`; the store records
  addresses/status/provenance only, in `ever.output/` (never the data repo) (Principle 1, FR-022).
- **Sticky terminal.** Once `status ∈ {ready,error,canceled}`, it does not regress; `readyAt` implies
  `ready` (FR-020).
- **Read-first + graceful absence.** `list`/`get` required, control ops optional; with no provider
  resolved every surface degrades to a clear empty/not-configured state (FR-003/FR-007, NFR-005).
- **Creds-free default + page-resolves-own-provider.** A first-party plugin
  `provides[DeploymentsProviderRef]` a creds-free default `DeploymentsProvider` over the local
  `DeployStore`; the Deployments page reaches its history through the 048 `PageContext` seam
  (`ctx.resolve(DeploymentsProviderRef)` / `PageDataResolver`), NOT `ctx.data` — so a zero-credential
  local project SHOWS its real recorded history, with an honest `table.emptyText` state only when the
  store is genuinely empty (FR-024, FR-007; 048 FR-032).
- **Existing kinds only; no redefinition.** The page emits the 048-added `table`/`metric`/`log-stream`
  plus the PRE-EXISTING `badge` (`{ tone; text }`) for the tone-coded lifecycle/url state; it does NOT
  redefine or widen the catalog's `status-badge` (`{ status; label }`, closed enum) — 048 added only
  `nav`/`table`/`key-value`/`log-stream`/`metric` (FR-014).
- **Resolved once at boot.** The provider resolves under its token at boot; the request/render path
  never re-resolves it (NFR-010, §37/§48).
- **No iframes.** The detail log stream is a DOM/WebSocket `log-stream` mount over a token-gated
  loopback socket (NFR-007, Principle 6, 019 precedent).
