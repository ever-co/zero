/**
 * Contract: deployments-provider
 * Feature: 049-deployments (a Deployments control surface for a single project's UI plugin)
 *
 * The READ-FIRST enumeration/history seam the Deployments page is built on, plus the persistence
 * seam (`DeployStore`) that records a `Deployment` row at the deploy chokepoint, plus the additive
 * widening of the existing CLI-owned `DeployTargetOps` with `list`/`get`.
 *
 * Three seams are defined here, all ADDITIVE:
 *   1. `DeploymentsProvider` + `DeploymentsProviderRef` — the read-first provider the dashboard
 *      page consumes (`list`/`get`, optional `promote`/`rollback`). Token id `'ever.deployments'`.
 *   2. `DeployStore` — the persistence seam backing the `TODO(M5)` render-store
 *      (apps/cli/src/ops/artifact.ts:12). It writes/updates `Deployment` rows; it is wrapped around
 *      `DeployOps.deploy()` (apps/cli/src/ops/deploy-ops.ts) WITHOUT changing the `DeployTarget`
 *      socket — the deploy lifecycle hook stays untouched (additive wrap).
 *   3. `DeployTargetOps` widened with `list(env?)` + `get(id)` — the natural home, since
 *      promote/rollback/logs/inspect already live there and the CLI resolves it via
 *      `DeployTargetOpsRef`. Existing members are RE-STATED verbatim (mirror of
 *      apps/cli/src/ops/contracts.ts:65) and the two new methods are appended as OPTIONAL so every
 *      existing implementation/`FakeDeployTarget` stays assignable (improve additively).
 *
 * Also defines the `0 deployments` / `0 list` verb shape (closes 034 open question 3,
 * 034 data-model:71) mirroring `0 inspect`.
 *
 * READ-FIRST: the page's primary need is enumeration (list/get) + the per-env current pointer. The
 * write/control operations (promote/rollback) are OPTIONAL on the provider — a read-only deployment
 * history works with no provider supplying them (a fire-and-forget target with only a store).
 *
 * Grounding: design §62 (promote/rollback re-point an EXISTING render — never rebuild), §37/§48 (one
 * target wins per env, resolved at boot), §15.2 (logs), §70.1 (inspect), §34 CLI ops verbs. Spec 049
 * FR-003..FR-013, NFR-002..NFR-007. Constitution Principles 8 (swappable behind a typed interface),
 * 9 (runtime, capability-scoped), 5 (provenance), 1 (data-not-code).
 *
 * Self-contained + vendorable: imports nothing from docs/specs and nothing from a vendor. The
 * `Deployment`/`Environment`/`CurrentDeploymentPointer` shapes are re-declared here as opaque imports
 * for documentation; the package substitutes the real types from ./deployment.ts (the package's
 * `Deployment` model is the source of truth, this file is the vendored mirror).
 */

// ─────────────────────────────────────────────────────────────────────────────
// Re-stated companion shapes (mirror ./deployment.ts; kept here so this file stands alone).
// ─────────────────────────────────────────────────────────────────────────────

export type Environment = 'production' | 'preview' | 'development';

/** Opaque stand-in for `Deployment` (./deployment.ts). The package supplies the concrete type. */
export interface Deployment {
  readonly id: string;
  readonly env: Environment;
  readonly target: string;
  readonly status: string;
  readonly createdAt: string;
  readonly url?: string;
  readonly source: 'cli' | 'console';
  // …the full union is defined in ./deployment.ts; this stub carries only the fields this
  //   contract's signatures reference (additive — the concrete type is a superset).
}

/** Opaque stand-in for `CurrentDeploymentPointer` (./deployment.ts). */
export interface CurrentDeploymentPointer {
  readonly env: Environment;
  readonly current: Deployment | null;
  readonly latest: Deployment | null;
  readonly rolledBack: boolean;
}

/** Opaque stand-in for `ImmutableRender` (./deployment.ts) used by the widened ops methods. */
export interface ImmutableRender {
  readonly id: string;
  readonly env: Environment;
  readonly commit: string;
  readonly output: 'ever.output/';
  readonly pinnedBy: { readonly intent: string; readonly dataVersion: string; readonly seed: number };
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. DeploymentsProvider — the READ-FIRST provider the dashboard page consumes.
// ─────────────────────────────────────────────────────────────────────────────

/** The filter a Deployments list query accepts. All fields OPTIONAL (an unfiltered list is valid). */
export interface DeploymentListFilter {
  /** Restrict to one environment (`production` | `preview` | `development`). */
  readonly env?: Environment;
  /**
   * Restrict to one project — the single-project page passes its own name; the platform (spec 029)
   * passes each project in turn. A local single-project install MAY ignore this (one project only).
   */
  readonly project?: string;
  /** Page size. The store returns newest-first; a caller paginates by `limit` + a cursor later. */
  readonly limit?: number;
}

/**
 * The deployments provider — the read-first capability the Deployments page resolves. `list`/`get`
 * are REQUIRED (the history surface); `promote`/`rollback` are OPTIONAL control operations a target
 * MAY supply (they re-point an alias at an EXISTING deployment's render — NEVER rebuild, §62).
 *
 * Resolved once at boot via {@link DeploymentsProviderRef} (Principle 9). The dashboard depends on
 * THIS interface, never a concrete target (Principle 8). When NO provider is resolved (no deploy
 * plugin wired), the page MUST degrade to a clear empty/"not configured" state — never throw an
 * opaque error (FR-007, NFR-005).
 */
export interface DeploymentsProvider {
  /**
   * Enumerate deployments newest-first, filtered. MUST be read-only (no side effects). Returns `[]`
   * (never throws) when there are no deployments — an empty history is a usable first-run state
   * (FR-004, FR-007).
   */
  list(filter: DeploymentListFilter): Promise<readonly Deployment[]>;

  /**
   * Fetch one deployment by its deployment id. MUST reject with a typed not-found error when the id
   * is unknown/pruned (never silently return a fabricated record — the honesty rule, NFR-006). The
   * id is the {@link Deployment.id}, DISTINCT from a renderId (see ./deployment.ts I5).
   */
  get(id: string): Promise<Deployment>;

  /**
   * The per-environment current-deployment pointer (what is live now). Optional: a provider that
   * cannot resolve the alias target MAY omit it and the page falls back to "newest ready" from
   * `list`. (FR-018.)
   */
  current?(env: Environment): Promise<CurrentDeploymentPointer>;

  /**
   * Re-point the production alias at an EXISTING deployment's render — NO rebuild, NO re-render
   * (§62; mirror of `DeployTargetOps.promote`). OPTIONAL: a read-only history provider omits it.
   * Takes a DEPLOYMENT id; the provider resolves it to the underlying renderId for the re-point.
   */
  promote?(id: string): Promise<void>;

  /**
   * Instant revert: re-point production at a prior deployment's render — NO rebuild (§62; mirror of
   * `DeployTargetOps.rollback`). Bare (no id) reverts to the previous production deployment.
   * OPTIONAL.
   */
  rollback?(id?: string): Promise<void>;
}

/**
 * The token under which the deployments provider is resolved. Defined EXACTLY like the other
 * provider tokens in @ever-zero/plugin's `tokens.ts`:
 *
 *   export const DeploymentsProviderRef: ProviderRef<DeploymentsProvider> =
 *     defineToken<DeploymentsProvider>('ever.deployments');
 *
 * This contract declares the id so the package + kernel line up; the concrete `defineToken`
 * machinery lives in @ever-zero/plugin (feature 001). Provider refs end in `Ref` (CLAUDE.md naming).
 * Exactly one provider wins (Principle 8); resolved once at boot, never re-resolved per request.
 */
export interface DeploymentsProviderRef {
  /** Stable token id — MUST be `'ever.deployments'`. */
  readonly id: 'ever.deployments';
  /** Phantom — never present at runtime; carries the provided type for compile-time inference. */
  readonly __provided?: () => DeploymentsProvider;
}

/** The canonical token id of the deployments provider. */
export const DEPLOYMENTS_PROVIDER_TOKEN = 'ever.deployments' as const;

/**
 * THE CREDS-FREE DEFAULT PROVIDER (cross-cutting rule 2 — bind a creds-free default).
 *
 * A first-party plugin (the `ever-zero-cli`-owned local default, optionally re-exported by
 * `@ever-zero/plugin-ui` so the dashboard binds it with zero extra wiring) MUST `provides[DeploymentsProviderRef]`
 * a default `DeploymentsProvider` IMPLEMENTED OVER THE LOCAL {@link DeployStore} (the dependency-free
 * `ever.output/deployments.json` index). This default:
 *   - works with ZERO cloud credentials (it only reads the local store the deploy chokepoint wrote);
 *   - `list`/`get` over the local store rows (newest-first; typed not-found) — so a local project with
 *     recorded deploys SEES its history in `0 ui` and `0 deployments`;
 *   - returns `[]` (honest empty state, never a hard error) when the store is genuinely empty (FR-004);
 *   - omits `promote`/`rollback` unless a hosted target supplies them (read-first — a read-only history
 *     provider is valid, I1).
 *
 * The Deployments page's `project(ctx)` resolves THIS provider via the 048 `PageContext` seam
 * (`ctx.resolve(DeploymentsProviderRef)` / the `PageDataResolver`) into a `DeploymentsReadModel` — it
 * does NOT read deployment history from the whole-workspace `ctx.data`. A hosted/self-host target's
 * durable provider REPLACES this default behind the same `DeploymentsProviderRef` without changing the
 * page or verb (Principle 8). Grounded: 048 FR-032, the cross-cutting creds-free rule.
 */
export interface DefaultLocalDeploymentsProvider extends DeploymentsProvider {
  /** Marker: this default is backed by the local {@link DeployStore} only (no cloud credentials). */
  readonly backedBy: 'local-deploy-store';
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. DeployStore — the persistence seam (backs the TODO(M5) render-store).
// ─────────────────────────────────────────────────────────────────────────────

/** A partial lifecycle update applied to a recorded deployment (status transition + timestamps). */
export interface DeploymentUpdate {
  readonly status?: Deployment['status'];
  readonly url?: string;
  readonly readyAt?: string;
  readonly aliasedAs?: readonly string[];
  /** The url-knowledge state (`DeployProvisioning`), kept distinct from `status` (./deployment.ts). */
  readonly provisioning?: unknown;
}

/**
 * The durable store of `Deployment` rows — the seam the `TODO(M5)` render-store
 * (apps/cli/src/ops/artifact.ts:12) becomes. It is what backs `DeploymentsProvider.list/get` and
 * what the deploy chokepoint writes to.
 *
 * [NEEDS CLARIFICATION — FR-006]: where the `DeployStore` LIVES — provider-owned (each
 * `DeployTarget`/hosted provider ships its own store, the durable host record) vs core-owned (the
 * CLI persists a local store under `ever.output/`, host-independent). Shipped default: a
 * dependency-free LOCAL default store reading/writing an `ever.output/deployments.json` index (the
 * additive sibling of `manifest.json`), with this `DeployStore` as the swap seam so a hosted
 * provider-owned store replaces it without changing callers. Routed to Governance.
 *
 * The store records ADDRESSES + STATUS, never rendered content (Principle 1, NFR-001).
 */
export interface DeployStore {
  /**
   * Record a new deployment row (called at the deploy chokepoint, status typically `'queued'`/
   * `'building'`). Returns the persisted record. MUST be append-only at the row level (a new deploy
   * event is a new row — it never overwrites a prior deployment's identity).
   */
  record(deployment: Deployment): Promise<Deployment>;

  /**
   * Apply a lifecycle update to an existing row (status transition, url learned, readyAt set). MUST
   * honor the sticky-terminal invariant (./deployment.ts I4): once terminal, status does not regress.
   */
  update(id: string, update: DeploymentUpdate): Promise<Deployment>;

  /** Enumerate rows newest-first, filtered — the read-path behind `DeploymentsProvider.list`. */
  list(filter: DeploymentListFilter): Promise<readonly Deployment[]>;

  /** Fetch one row, or reject typed-not-found (the read-path behind `DeploymentsProvider.get`). */
  get(id: string): Promise<Deployment>;
}

/**
 * The additive wrap applied at the deploy chokepoint (`DeployOps.deploy()`,
 * apps/cli/src/ops/deploy-ops.ts:140) — NOT a change to the `DeployTarget.deploy()` socket. It writes
 * a `'queued'` row, runs the underlying deploy, then updates the row to `'ready'`/`'error'` with the
 * learned url/provisioning. This is the single function spec 049 adds to the deploy path; everything
 * else is read-only.
 *
 * MUST be transparent: a failure to PERSIST (store unavailable) MUST NOT fail the deploy itself —
 * recording is best-effort and logged, the deploy outcome is authoritative (NFR-006 honesty: better
 * an unrecorded deploy than a fabricated row). [NEEDS CLARIFICATION — FR-019]: the exact
 * intermediate `'building'` emission for fire-and-forget targets — shipped default omits it (see
 * ./deployment.ts `DeploymentStatus`).
 */
export interface RecordedDeployWrap {
  /**
   * Run a deploy through the store. `runDeploy` is the existing `DeployOps.deploy()` body (returns the
   * shipped render's url); this wrap records `queued`→`ready|error` around it.
   */
  recordDeploy(
    input: {
      readonly render: ImmutableRender;
      readonly env: Environment;
      readonly target: string;
      readonly source: 'cli' | 'console';
    },
    runDeploy: () => Promise<{ readonly url?: string }>,
  ): Promise<Deployment>;
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. DeployTargetOps widened with list/get (additive; mirror of contracts.ts:65 + 2 new methods).
// ─────────────────────────────────────────────────────────────────────────────

/** `0 deploy` flags (mirror of apps/cli/src/ops/contracts.ts:54). */
export interface DeployFlags {
  readonly prod?: boolean;
  readonly prebuilt?: boolean;
  readonly target?: string;
}

/** Provenance-rich render/runtime trace (mirror of contracts.ts:36) — drilled into by the detail view. */
export interface RenderTrace {
  readonly requestId: string;
  readonly route: string;
  readonly tier: 'static' | 'cached' | 'template-fill' | 'synthesis';
  readonly cacheHit: boolean;
  readonly provenance: { readonly model: string; readonly version: string; readonly seed: number };
  readonly timestamp: string;
}

/** `0 inspect <id>` report (mirror of contracts.ts:46) — the detail view's metadata source. */
export interface InspectReport {
  readonly render: ImmutableRender;
  readonly routes: readonly string[];
  readonly tierMix: Readonly<Record<string, number>>;
  readonly resolvedProviders: Readonly<Record<string, string>>;
  readonly buildLog?: string;
}

/**
 * The `DeployTarget`-facing ops the CLI verbs delegate to (mirror of apps/cli/src/ops/contracts.ts:65,
 * vendored verbatim from 034) — WIDENED with `list`/`get`. The existing eight
 * members are unchanged; the two new methods are OPTIONAL so every existing implementation and the
 * `FakeDeployTarget` test injection stay assignable (improve additively — never break a public API).
 *
 * `apps/cli` depends on THIS interface, never a concrete target (Principle 8).
 */
export interface DeployTargetOps {
  // ── existing members (verbatim mirror — DO NOT change shape) ──
  deploy(render: ImmutableRender, flags: DeployFlags): Promise<{ url: string }>;
  /** Re-point the production alias at an EXISTING render. NO rebuild (§62, FR-009). */
  promote(renderId: string): Promise<void>;
  /** Instant revert to a prior render. NO rebuild (§62, FR-009). */
  rollback(renderId?: string): Promise<void>;
  repointStatus(): Promise<{ pending: boolean; from?: string; to?: string }>;
  logs(opts: { follow?: boolean; deployment?: string; json?: boolean }): AsyncIterable<RenderTrace>;
  inspect(id: string, opts: { logs?: boolean }): Promise<InspectReport>;
  domains(action: 'ls' | 'add' | 'rm', domain?: string): Promise<readonly string[]>;
  alias(deployment: string, domain: string): Promise<void>;

  // ── NEW (additive, OPTIONAL) — the enumeration surface promote/rollback/logs already imply ──
  /**
   * `0 list` / `0 deployments` — enumerate deployments newest-first, optionally env-filtered (closes
   * 034 open-q 3). Promotes the internal-only `listRenders()` (artifact.ts:95) to a
   * first-class surface, mapping each retained render to its deployment row via the {@link DeployStore}.
   * OPTIONAL so existing implementations stay assignable; a target without it ⇒ the verb reports
   * "deployment listing not supported by the configured target".
   */
  list?(filter: DeploymentListFilter): Promise<readonly Deployment[]>;

  /**
   * `0 inspect`/page detail — fetch one deployment record (the union: render + url + status). OPTIONAL.
   * Distinct from `inspect()` which returns the render METADATA report; `get()` returns the deployment
   * EVENT record (status/timestamps/source). MUST reject typed-not-found for an unknown id (NFR-006).
   */
  get?(id: string): Promise<Deployment>;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. The `0 deployments` / `0 list` verb shape (mirrors `0 inspect`).
// ─────────────────────────────────────────────────────────────────────────────

/** Flags for the new `0 deployments` (alias `0 list`) verb. Deterministic + scriptable (Principle 3). */
export interface DeploymentsVerbFlags {
  readonly env?: Environment;
  readonly project?: string;
  readonly limit?: number;
  /** `--json` → machine-readable rows (one-shot, scriptable, no prompt). */
  readonly json?: boolean;
}

/** The one-shot verb result (mirror of `OpsVerbResult`, contracts.ts:143). */
export interface OpsVerbResult {
  readonly exitCode: number;
  readonly json?: unknown;
}

/**
 * `0 deployments [--env] [--project] [--limit] [--json]` (alias `0 list`). Resolves the
 * {@link DeploymentsProvider} (or {@link DeployTargetOps.list}), prints newest-first, exits 0 with an
 * empty list when there are no deployments (a usable empty state, NOT an error), and reports a clear
 * "deployments not configured" when no provider is wired (FR-013, NFR-005). Mirrors `commands/
 * inspect.ts`.
 */
export interface DeploymentsVerb {
  run(flags: DeploymentsVerbFlags): Promise<OpsVerbResult>;
}

// INVARIANTS (covered by contract tests):
// I1. READ-FIRST — `DeploymentsProvider.list`/`get` are REQUIRED; `promote`/`rollback`/`current` are
//     OPTIONAL. A read-only history provider (list/get only) is a valid, complete provider (FR-003).
// I2. ADDITIVE-OPS — the widened `DeployTargetOps` keeps all eight existing members byte-for-byte and
//     adds `list`/`get` as OPTIONAL; the existing `FakeDeployTarget` + every first-party target stay
//     assignable with zero changes (FR-005, "improve additively").
// I3. NO-REBUILD — `promote`/`rollback` (provider or ops) re-point an alias at an EXISTING render;
//     there is NO rebuild/re-render entry point on that path (§62, contracts.ts:10, FR-009).
// I4. EMPTY-IS-OK — `list`/the verb return `[]` (never throw) for zero deployments; a missing provider
//     yields a clear "not configured" state, never an opaque crash (FR-004, FR-007, NFR-005).
// I5. STORE-IS-SWAP — `DeployStore` is the single persistence seam; `record`/`update` honor the
//     sticky-terminal invariant; a persist failure is best-effort and MUST NOT fail the deploy
//     (NFR-006). The local default store + a provider-owned store satisfy the same interface (FR-006).
// I6. CHOKEPOINT-WRAP — `RecordedDeployWrap.recordDeploy` wraps `DeployOps.deploy()` WITHOUT changing
//     the `DeployTarget.deploy()` socket or the `deploy` lifecycle hook (additive wrap, FR-005).
// I7. ID-NOT-RENDERID — provider/ops `get(id)`/`promote(id)` take a DEPLOYMENT id; the provider maps
//     it to the underlying renderId for any re-point (gap #5, FR-002).
// I8. RESOLVED-ONCE — the provider resolves at boot under `DeploymentsProviderRef` (Principle 8/9);
//     the request/render path never re-resolves it (FR-012).
// I9. CREDS-FREE-DEFAULT — a first-party plugin `provides[DeploymentsProviderRef]` a default provider
//     over the LOCAL `DeployStore` (`ever.output/deployments.json`) that works with ZERO cloud
//     credentials; the page resolves IT via the 048 `ctx.resolve` seam, so a local project with
//     recorded deploys SEES its history and a genuinely-empty store yields an honest empty state, never
//     a "not provisioned" error (cross-cutting creds-free rule, FR-004, NFR-005; 048 FR-032).
