/**
 * Contract: deployment
 * Feature: 049-deployments (a Deployments control surface for a single project's UI plugin)
 *
 * The canonical, persisted `Deployment` entity — the thing the Deployments page lists and the
 * thing a deploy event becomes a row of. Today there is NO such entity: `DeployTarget.deploy()`
 * (packages/core/src/deploy/deploy-target.ts) is fire-and-forget and returns an ephemeral
 * `DeployResult` that is discarded; the only enumeration is `listRenders()` over
 * `ever.output/manifest.json` (apps/cli/src/ops/artifact.ts), which lists immutable RENDERS
 * (build artifacts), not deploy EVENTS, and is internal-only.
 *
 * A `Deployment` is the UNION of the existing fragments + a NEW lifecycle status:
 *   - `ImmutableRender` (apps/cli/src/ops/contracts.ts:25) — the shipped artifact: commit, env,
 *     pinnedBy { intent, dataVersion, seed }. This is the reproducibility spine (Principle 3).
 *   - `DeployResult` (deploy-target.ts:148) — the per-deploy outcome: target name, url?, and the
 *     `DeployProvisioning` host-URL state.
 *   - NEW: a `DeploymentStatus` build lifecycle, timestamps, source surface, and current aliases.
 *
 * KEEP the existing `DeployProvisioning`/`NotProvisionedReason` (vendored verbatim below from
 * deploy-target.ts) for URL KNOWLEDGE — it answers "is the host URL known yet?". The NEW
 * `DeploymentStatus` answers a DIFFERENT question — "where is this deploy in its build lifecycle?".
 * The two are SEPARATE axes and MUST NOT be conflated/overloaded.
 *
 * HONESTY RULE (NFR-006, Constitution Principle 11): a `Deployment` MUST NEVER fabricate a `url`
 * or a `status`. An unknown URL is `provisioning: { status: 'pending', reason }` with `url` absent;
 * a lifecycle whose true state cannot be observed (a fire-and-forget target) reports the conservative
 * `'ready'`/`'unknown'` mapping defined here, never an invented `'building'`.
 *
 * Grounding: design §62 (immutable renders, promote/rollback, env model), §32 Table 15 (one target
 * wins per env), §70.1 (inspect), §15.2 (provenance-rich traces). Spec 049 FR-001..FR-010,
 * FR-018..FR-021, NFR-001/NFR-006. Constitution Principles 1, 3, 8, 9, 11.
 *
 * Self-contained + vendorable: imports nothing from docs/specs and nothing from a vendor. It is the
 * verbatim reference the package's `Deployment` model is kept in sync with ("vendored, not imported"
 * — CLAUDE.md Known Gotchas). The fragments below are RE-STATED here so this file stands alone; the
 * field shapes match deploy-target.ts / contracts.ts EXACTLY (additive only — never narrowed).
 */

// ─────────────────────────────────────────────────────────────────────────────
// Re-stated fragments (mirror packages/core + apps/cli verbatim; self-contained).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The three built-in environments (§62; apps/cli/src/ops/contracts.ts:22). A closed union here;
 * custom NAMED environments are resolved additively for the deploy PATH (ever.yml `environments:`)
 * without changing this shape — a `Deployment.env` is one of these three after resolution.
 */
export type Environment = 'production' | 'preview' | 'development';

/**
 * The immutable rendered artifact `0 build` emits — the artifact a deployment SHIPS (mirror of
 * apps/cli/src/ops/contracts.ts:25). `output` is always `ever.output/` and NEVER committed to the
 * data repo (Principle 1). `pinnedBy` makes the render reproducible by construction (Principle 3).
 */
export interface ImmutableRender {
  /** Render id (the artifact id). DISTINCT from the deployment id — see {@link Deployment.id}. */
  readonly id: string;
  readonly env: Environment;
  /** Source commit (§70.1 inspect). */
  readonly commit: string;
  /** Always `ever.output/`; NEVER committed to the data repo (§62, Principle 1). */
  readonly output: 'ever.output/';
  /** Reproducible by construction — the render is pinned (Principle 3). */
  readonly pinnedBy: {
    readonly intent: string;
    readonly dataVersion: string;
    readonly seed: number;
  };
}

/**
 * The provisioning state of a deploy's host URL (mirror of deploy-target.ts:127). The crawlable
 * host URL is only KNOWN once the artifact is actually published; a target MUST NOT fabricate a
 * guessed URL before that (NFR-006, Principle 11). This is the URL-KNOWLEDGE axis — KEEP it; it is
 * NOT the build lifecycle (see {@link DeploymentStatus}).
 */
export type DeployProvisioning =
  | { readonly status: 'provisioned'; readonly url: string }
  | { readonly status: 'pending'; readonly reason: NotProvisionedReason };

/** Why a deploy's host URL is not yet known (mirror of deploy-target.ts:132). */
export type NotProvisionedReason =
  | 'publish-not-run' // the (env-gated) publish has not executed in this run
  | 'publish-failed' // a publish ran but did not return an addressable URL
  | 'upload-not-run' // the (env-gated) upload step has not executed in this run
  | 'upload-failed'; // an upload ran but did not return an addressable URL

// ─────────────────────────────────────────────────────────────────────────────
// NEW: the deployment build LIFECYCLE.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The build/ship lifecycle of a deployment — the NEW axis no existing field carries (* "There is no `queued|building|ready|error|canceled` deployment-lifecycle status anywhere").
 *
 * This is ORTHOGONAL to {@link DeployProvisioning}: a deployment can be `status: 'ready'` while its
 * url is still `provisioning: 'pending'` (the host has accepted but not yet returned a URL), and
 * conversely a `status: 'building'` deployment has no provisioned URL yet by definition.
 *
 *   - `queued`    — recorded; the deploy has not started shipping yet.
 *   - `building`  — the target's `deploy()` is in flight (packaging/uploading).
 *   - `ready`     — `deploy()` resolved successfully (the artifact shipped).
 *   - `error`     — `deploy()` rejected / the publish failed.
 *   - `canceled`  — the deploy was canceled before completion.
 *
 * [NEEDS CLARIFICATION — FR-019]: a FIRE-AND-FORGET target (every first-party target today) has no observable mid-flight state. The shipped default maps such a target's two observable
 * moments to `queued`→(`ready` on resolve | `error` on reject) and NEVER fabricates `building` — the
 * honesty rule. Whether `building` is ever surfaced for these targets (e.g. via a future progress
 * channel) is routed to Governance. An `'unknown'` member is provided so a store can record a
 * lifecycle it genuinely cannot determine, rather than guessing one of the five.
 */
export type DeploymentStatus =
  | 'queued'
  | 'building'
  | 'ready'
  | 'error'
  | 'canceled'
  | 'unknown';

/** The terminal lifecycle states — once a deployment reaches one of these, `status` is sticky. */
export const TERMINAL_DEPLOYMENT_STATUSES = ['ready', 'error', 'canceled'] as const;
export type TerminalDeploymentStatus = (typeof TERMINAL_DEPLOYMENT_STATUSES)[number];

/** Which surface initiated the deploy (mirror of `DeployContext.source`, deploy-target.ts:114). */
export type DeploymentSource = 'cli' | 'console';

// ─────────────────────────────────────────────────────────────────────────────
// The canonical Deployment entity.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The canonical, persisted deployment record — the union of the existing fragments + the new
 * lifecycle. A `Deployment` is a deploy EVENT (who/when/where shipped which
 * render), distinct from the `ImmutableRender` artifact it ships.
 *
 * Persisted by a {@link DeployStore} at the deploy chokepoint (see ./deployments-provider.ts). The
 * record stores ADDRESSES + STATUS, never rendered content (the registry-as-address discipline —
 * `output` stays `ever.output/`, never the bytes; Principle 1).
 */
export interface Deployment {
  /**
   * The stable deployment id — DISTINCT from `render.id` (promote/rollback today
   * operate on a renderId, with no separate deployment identity).
   * [NEEDS CLARIFICATION — FR-002]: deployment id vs renderId identity. Shipped default: a deployment
   * id is its OWN opaque id (a deploy event can re-ship the same render, so 1 render : N deployments);
   * `render.id` remains separately addressable for promote/rollback. A store MAY, as a degenerate
   * case, mint `id === render.id` for a single-deploy-per-render target — callers MUST NOT assume
   * equality. Routed to Governance.
   */
  readonly id: string;
  /** The environment this deployment targets (one target wins per env — §32 Table 15). */
  readonly env: Environment;
  /** The resolved `DeployTargetRef` name (mirror of `DeployResult.target`) — e.g. the default "node". */
  readonly target: string;
  /** The immutable render artifact this deployment shipped (commit, pinnedBy, dataVersion). */
  readonly render: ImmutableRender;
  /** The NEW build lifecycle status (gap #3). Sticky once {@link TerminalDeploymentStatus}. */
  readonly status: DeploymentStatus;
  /** The EXISTING url-knowledge state (kept, not overloaded). Present when the target tracks it. */
  readonly provisioning?: DeployProvisioning;
  /**
   * The stable, crawlable host URL — present ONLY when actually KNOWN (NFR-006, the honesty rule).
   * Mirrors `DeployResult.url`. A `Deployment` with `provisioning.status === 'pending'` MUST omit
   * `url` rather than fabricate one.
   */
  readonly url?: string;
  /** When the deployment was recorded (ISO-8601). */
  readonly createdAt: string;
  /** When the deployment reached `ready` (ISO-8601), if it did. Absent while non-terminal/error. */
  readonly readyAt?: string;
  /** Which surface initiated it — `0 deploy` (cli) vs the `/deploy` console action (console). */
  readonly source: DeploymentSource;
  /** Current custom/preview domains pointing at this deployment (mirror of `DeployTargetOps.domains`). */
  readonly aliasedAs?: readonly string[];
}

/**
 * A per-environment "current deployment" pointer — the answer to "what is live in production right
 * now?" that no existing field provides (nothing reconciles the current production URL
 * vs preview URLs). Computed from the store (the newest `ready` deployment per env, OR the one the
 * production alias currently points at after a promote/rollback — they can differ).
 *
 * [NEEDS CLARIFICATION — FR-018]: whether "current" means newest-ready or alias-target when a rollback
 * has re-pointed prod at an older render. Shipped default: the ALIAS target (what is actually serving),
 * with the newest-ready exposed as `latest` so the page can show "rolled back" distinctly. Routed to
 * Governance.
 */
export interface CurrentDeploymentPointer {
  readonly env: Environment;
  /** The deployment currently serving this env (the alias target). `null` when nothing is live. */
  readonly current: Deployment | null;
  /** The newest `ready` deployment for this env — equals `current` unless a rollback re-pointed. */
  readonly latest: Deployment | null;
  /** True when `current.id !== latest.id` (production is serving an older deployment). */
  readonly rolledBack: boolean;
}

// INVARIANTS (covered by contract tests):
// I1. UNION — `Deployment` carries every field of `ImmutableRender` (via `render`) and every field
//     of `DeployResult` (`target`, optional `url`, optional `provisioning`) plus the NEW
//     `status`/`createdAt`/`readyAt`/`source`/`aliasedAs`; nothing from the existing fragments is
//     dropped or narrowed (additive-only — FR-001, Principle "improve additively").
// I2. TWO-AXES — `status` (build lifecycle) and `provisioning` (url knowledge) are independent: a
//     fixture with `status: 'ready'` + `provisioning: { status: 'pending', reason: 'publish-not-run' }`
//     is VALID and the page renders both distinctly (FR-021).
// I3. HONESTY — when `provisioning.status !== 'provisioned'`, `url` MUST be absent; a target that
//     cannot observe its lifecycle reports `'unknown'`/`'ready'`/`'error'`, never a fabricated
//     `'building'` (NFR-006, Principle 11, FR-019).
// I4. STICKY-TERMINAL — once `status ∈ TERMINAL_DEPLOYMENT_STATUSES`, a later update MUST NOT move it
//     back to `queued`/`building` (a deploy event does not un-finish — FR-020).
// I5. ID-DISTINCT — `Deployment.id` is its own id; consumers MUST NOT assume `id === render.id`
//     (gap #5; FR-002 — the equality case is a degenerate store choice, not a contract guarantee).
// I6. CONTENT-FREE — a `Deployment` records addresses/status/provenance only; `render.output` stays
//     the literal `'ever.output/'`, never rendered bytes (Principle 1, NFR-001).
// I7. READYAT-IMPLIES-READY — `readyAt` is present ⇒ the deployment reached `'ready'` at least once
//     (timestamps never lead the lifecycle — FR-020).
