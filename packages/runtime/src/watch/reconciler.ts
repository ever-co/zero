/**
 * @ever-zero/runtime — the data-repo RECONCILER (spec 031, §15.4; P1-4, FR-016/FR-017).
 *
 * The self-heal for a DROPPED or never-delivered webhook: on an interval it polls the data repo's
 * HEAD SHA, compares it to the LAST-RENDERED SHA, and — on a mismatch — reconciles the drift by
 * running the SAME classify-and-act path a webhook would (FR-016). A dropped webhook therefore
 * cannot cause silent drift (§15.4 open question / research D7). The reconciler is also the
 * convergence backstop for out-of-order / auto-cancelled in-flight deliveries (NFR-007).
 *
 * It reuses the SHARED host-independent decision (`./decision.ts`) and the SAME transport edge the
 * watcher uses (`./watcher.ts`) — there is exactly one decision and one act path; the reconciler is
 * merely a different TRIGGER for it (NFR-001). Same-SHA reprocessing (webhook + reconciler for the
 * same commit) is idempotent (NFR-007): purging an already-stale tag / re-firing for an
 * already-baked head is a harmless no-op.
 *
 * The reconciler does NOT verify an HMAC — there is no inbound payload to verify; it reads HEAD
 * directly through the trusted GitProvider seam, so the FR-015 verify-first gate (which guards
 * untrusted webhook deliveries) does not apply to this trusted path.
 *
 * [NEEDS CLARIFICATION: the polling INTERVAL and WHERE the reconciler runs — host cron, ever.co
 * control-plane job, or an in-runtime timer — is not specified by the design doc (research D7). This
 * module is trigger-agnostic: `reconcileOnce()` is one pass; the scheduler that calls it on an
 * interval is supplied by the host (a `setInterval`, a cron handler, a control-plane job).]
 */

import type { DataVersion } from "@ever-zero/core";
import {
  decide,
  isRebake,
  isRevalidate,
  type ClassifyOptions,
  type PushEvent,
  type ReRenderAction,
  type RouteDependencyGraph,
  type WatchSecrets,
} from "./decision.js";
import type { LastRenderedSha, WatchEdge } from "./watcher.js";

// ---------------------------------------------------------------------------
// Consumed seams (minimal structural subsets until @ever-zero/core widens its exports)
// ---------------------------------------------------------------------------

/**
 * The HEAD-SHA poll the reconciler depends on — the GitProvider's `dataVersion(ref)` (§35), keyed
 * to a ref. Structurally assignable from the full GitProvider (`@ever-zero/git-github`
 * `GitProviderContract`), so any real provider binds without adaptation. `@ever-zero/core` exports
 * `DataVersion` as an opaque string; the GitProvider's `dataVersion` returns the same opaque stamp.
 *
 * SEAM KEPT INTENTIONALLY (M0 promotion landed; this stays a minimal subset). The M0 promotion moved
 * the shared source-layer SHAPES (`DataVersion {ref,hash}`, `CommitInput`, …) into `@ever-zero/core`'s
 * `git` module — but NOT a host-level `GitProvider` INTERFACE, which is legitimately host-specific
 * (each adapter's `verifyWebhook`/`dataVersion` differs). This poller is therefore deliberately the
 * minimal `{ dataVersion }` subset, not the full provider: tightening it to the structured
 * `@ever-zero/core/git` `DataVersion {ref,hash}` would break the OPAQUE-STRING drift check below
 * (`head === baseline` compares string stamps; structural `{ref,hash}` objects would compare by
 * reference) — a behavior change the reconciler's idempotency tests guard against. A real provider
 * still binds structurally; collapsing this onto a host contract would also add a runtime → adapter
 * edge. Leaving the subset is the correct, non-regressing shape.
 */
export interface HeadPoller {
  /** Deterministic per ref; changes on a fact-changing push (FR-008, §35). */
  dataVersion(ref: string): Promise<DataVersion>;
}

/**
 * Resolve the changed-file diff between the last-rendered SHA and the new HEAD into a `PushEvent`
 * the shared `classify`/`decide` can consume. A webhook delivery carries this file list inline; the
 * reconciler — which only learns of a new HEAD by polling — must FETCH the diff to reconstruct an
 * equivalent `PushEvent`, so the reconciled action is byte-identical to the one the missed webhook
 * would have produced (FR-016, NFR-007).
 */
export interface DiffResolver {
  /**
   * Return the push subset describing the change `from → to` on `ref` (the added/modified/removed
   * file lists + the new head SHA). When `from` is unknown (first run), the resolver MAY return the
   * full set of changed files since genesis.
   */
  diff(input: {
    readonly ref: string;
    readonly from?: DataVersion;
    readonly to: DataVersion;
  }): Promise<PushEvent>;
}

// ---------------------------------------------------------------------------
// The reconciler
// ---------------------------------------------------------------------------

export interface ReconcilerDeps {
  /** Polls the data-repo HEAD SHA via `dataVersion(ref)` (§35, FR-016). */
  readonly poller: HeadPoller;
  /** Reconstructs the changed-file `PushEvent` for a drift, so the action matches a webhook's. */
  readonly diffResolver: DiffResolver;
  /** The last-rendered-SHA tracker — the drift baseline (FR-017). */
  readonly lastRendered: LastRenderedSha;
  /** The per-target transport edge — the SAME one the watcher dispatches through (NFR-001). */
  readonly edge: WatchEdge;
  /** The route → data-key dependency graph for precise invalidation (§10, FR-007). */
  readonly deps: RouteDependencyGraph;
  /** The two watch secrets, BY NAME (§15.4). */
  readonly secrets: WatchSecrets;
  /** The data-repo ref the deployed state tracks (e.g. "refs/heads/main"). */
  readonly ref: string;
  /**
   * Optional, additive tuning of the shared classification policy, forwarded to `decide()` so the
   * reconciler's action stays byte-identical to the watcher's for the same options (NFR-001).
   * Defaults to the established behavior, so existing reconcilers are unaffected.
   */
  readonly classifyOptions?: ClassifyOptions;
}

export type ReconcileResult =
  | { readonly drifted: false } // HEAD == last-rendered — nothing to do (the common case)
  | { readonly drifted: true; readonly action: ReRenderAction; readonly to: DataVersion };

/**
 * The data-repo reconciler. One `reconcileOnce()` pass = one drift check + (on drift) one
 * classify-and-act through the SAME shared decision + transport the watcher uses. The host supplies
 * the interval trigger (research D7).
 */
export class Reconciler {
  constructor(private readonly deps: ReconcilerDeps) {}

  /**
   * The in-flight pass, if any. Guarantees the reconcile loop is NON-REENTRANT: a host scheduler
   * whose interval fires again before the previous pass settles (a slow `diff`/transport) does not
   * run two overlapping passes that could double-fire the transport for the same drift or race the
   * `LastRenderedSha` advance. Concurrent callers AWAIT the same pass; the next call after it
   * settles runs a fresh pass. Sequential callers (the steady state) are unaffected (NFR-007).
   */
  private inFlight: Promise<ReconcileResult> | null = null;

  /** Poll the data-repo HEAD SHA via the GitProvider (§35, FR-016). */
  async pollHead(): Promise<DataVersion> {
    return this.deps.poller.dataVersion(this.deps.ref);
  }

  /**
   * Run ONE reconcile pass. If HEAD != last-rendered, reconstruct the equivalent `PushEvent`, run
   * the SAME shared `decide()` a webhook would, dispatch via the transport, and — on an accepted
   * re-bake — advance the last-rendered SHA (FR-016/FR-017). Idempotent: when HEAD == last-rendered
   * (the steady state, and after a same-SHA webhook already acted), it is a no-op (NFR-007).
   *
   * NON-REENTRANT: overlapping calls (a too-eager scheduler) coalesce onto the single in-flight
   * pass instead of racing; the result is awaited by every concurrent caller (NFR-007). A new pass
   * starts only once the previous one settles.
   */
  reconcileOnce(): Promise<ReconcileResult> {
    if (this.inFlight) return this.inFlight;
    const pass = this.runOnce().finally(() => {
      this.inFlight = null;
    });
    this.inFlight = pass;
    return pass;
  }

  /** The body of a single reconcile pass — see {@link reconcileOnce} for the non-reentrancy wrap. */
  private async runOnce(): Promise<ReconcileResult> {
    const head = await this.pollHead();
    const baseline = await this.deps.lastRendered.current();

    if (head === baseline) {
      // No drift — HEAD already reflected. The steady state and the idempotent no-op (NFR-007).
      return { drifted: false };
    }

    // DRIFT — a webhook for `head` was missed (or arrived out of order). Reconstruct the equivalent
    // push and run the SAME classify-and-act path the webhook would have (FR-016, NFR-007).
    const push = await this.deps.diffResolver.diff({
      ref: this.deps.ref,
      from: baseline,
      to: head,
    });
    const action = decide(push, this.deps.deps, this.deps.secrets, this.deps.classifyOptions);

    await this.act(action);

    return { drifted: true, action, to: head };
  }

  /**
   * Dispatch a reconciled action via the SAME transport the watcher uses. A re-bake advances the
   * last-rendered SHA on success (FR-017); a content revalidate marks tags/paths stale (the next
   * request re-renders) without advancing the baked-head baseline.
   */
  private async act(action: ReRenderAction): Promise<void> {
    if (isRebake(action)) {
      await this.deps.edge.triggerRebake(action);
      // MIXED-COMMIT edge case (M1): mirror the watcher — when the (shared) decision opted into the
      // additive mixed policy, the re-bake carries a precise revalidate over the touched content
      // routes; apply it through the SAME transport so the reconciled effect matches a webhook's
      // (NFR-001). ABSENT by default ⇒ a plain re-bake fires no revalidate (FR-020).
      if (action.alsoRevalidate) {
        await this.deps.edge.revalidate(action.alsoRevalidate);
      }
      await this.deps.lastRendered.advance(action.forSha); // FR-017 — only after acceptance
      return;
    }
    if (isRevalidate(action)) {
      // revalidate — purge precise tags/paths via the host transport (FR-005, FR-007).
      await this.deps.edge.revalidate(action);
      return;
    }
    // Exhaustiveness: a future `ReRenderAction` kind without a branch here is a COMPILE error
    // (TS narrows to `never`), and a clear runtime error rather than a silent no-op (defensive).
    // UNREACHABLE by any present input: `act` is PRIVATE and is only ever called from `runOnce()`
    // with the result of `decide()`, which returns ONLY a `revalidate` or `rebake` action (both
    // handled above). The arm guards a future `ReRenderAction` kind; no creds-free input reaches it.
    /* v8 ignore next */
    return assertNeverReconcileAction(action);
  }
}

/** Compile-time exhaustiveness guard for the {@link ReRenderAction} union in the reconciler. */
// UNREACHABLE: only invoked from the private `act` exhaustiveness arm above, which no present
// `ReRenderAction` value can reach (decide() returns only revalidate|rebake). Defensive future-proofing.
/* v8 ignore next 5 */
function assertNeverReconcileAction(action: never): never {
  throw new TypeError(
    `Reconciler.act: unhandled action kind: ${String((action as { kind?: unknown })?.kind)}`,
  );
}

/** Convenience factory mirroring the runtime's `create*` convention. */
export function createReconciler(deps: ReconcilerDeps): Reconciler {
  return new Reconciler(deps);
}

/**
 * In-memory `LastRenderedSha` for tests and single-process VPS edges. The durable implementation
 * (KV / a control-plane row / a committed marker) is host-specific.
 * TODO(M0): the deploy-* plugins / control plane supply the durable backing; this is the in-process
 *   default the runtime ships so the reconciler is usable standalone.
 */
export class InMemoryLastRenderedSha implements LastRenderedSha {
  constructor(private sha: DataVersion = "") {}
  async current(): Promise<DataVersion> {
    return this.sha;
  }
  async advance(to: DataVersion): Promise<void> {
    this.sha = to;
  }
}
