/**
 * @ever-zero/runtime — the runtime data-repo WATCHER (spec 031, §15.4; P1-2, FR-015).
 *
 * Wires a raw inbound webhook delivery → `verifyWebhook` (FR-015) → parse → the shared host-
 * independent `decide()` (`./decision.ts`) → the per-target transport (`WatchEdge`). The watcher is
 * the ONE place that enforces VERIFY-FIRST: HMAC signature verification is a HARD precondition
 * performed BEFORE the diff is ever classified or acted on (FR-015, §35/§72.1). An unverifiable
 * payload is rejected and NEVER reaches `decide()`.
 *
 * The DECISION is shared (`./decision.ts`); only the TRANSPORT differs per deploy target — the
 * watcher rides a `WatchEdge` whose `revalidate` / `triggerRebake` the deploy-* plugins implement
 * (§15.3/§15.4 "same decision, different transport"; FR-008, NFR-001). This module imports NO Git
 * host SDK and NO deploy-vendor SDK; verification is delegated to the injected GitProvider seam.
 *
 * Consumed (types only) from adjacent features — NEVER redefined here:
 *   - GitProvider.verifyWebhook  (008-git-providers §35, §72.1) — HMAC verify; the FR-015 gate
 *   - DataVersion                (@ever-zero/core, §35/§10) — the invalidation cache key
 *   - CacheDriverChoice          (010-deploy-targets §15.3/§N.2) — KV/Redis/disk in-place invalidate
 *
 * M0 (promotion landed; the `WebhookVerifier` subset stays). The M0 promotion moved the shared
 *   source-layer SHAPES (`DataVersion`/`CommitInput`/control-plane I/O) into `@ever-zero/core`'s `git`
 *   module — but NOT a host-level `GitProvider` INTERFACE, which is legitimately host-specific
 *   (`GitProviderContract`'s `verifyWebhook` is sync on GitLab/generic, `boolean | Promise<boolean>`
 *   on GitHub). So the local `WebhookVerifier` below stays the minimal `{ verifyWebhook }` subset:
 *   a real provider binds to it structurally, and collapsing it onto a host contract would add a
 *   runtime → adapter edge without removing the per-host divergence. The watcher orchestration is
 *   unchanged. (`CacheDriverChoice` is re-exported from `@ever-zero/core` directly — see below.)
 */

import type { CacheDriverChoice, DataVersion } from "@ever-zero/core";
import {
  decide,
  isRebake,
  isRevalidate,
  type ClassifyOptions,
  type PushEvent,
  type ReRenderAction,
  type RebakeAction,
  type RevalidateAction,
  type RouteDependencyGraph,
  type WatchSecrets,
} from "./decision.js";

// ---------------------------------------------------------------------------
// Consumed seams (minimal structural subsets until @ever-zero/core widens its exports)
// ---------------------------------------------------------------------------

/**
 * The KV/Redis/disk cache-driver target a CF/VPS edge invalidates in place (§15.3 c/d, §N.2).
 * Imported from `@ever-zero/core` (its canonical owner, `deploy/deploy-target.ts`) and re-exported here —
 * byte-identical union, surfaced from the watcher so its consumed-seam types stay in one place.
 */
export type { CacheDriverChoice };

/**
 * The minimal GitProvider subset the watcher depends on — the FR-015 verification gate. Structurally
 * assignable from the full GitProvider (`@ever-zero/git-github` `GitProviderContract`), so any real
 * provider binds without adaptation.
 *
 * SEAM KEPT INTENTIONALLY (M0 promotion landed). The promotion moved the shared source-layer SHAPES
 * into `@ever-zero/core/git`, but the host `GitProvider` INTERFACE stays per-adapter (GitHub's
 * `verifyWebhook` returns `boolean | Promise<boolean>`; GitLab/generic return `boolean`). This
 * verifier deliberately stays the minimal `{ verifyWebhook }` subset — it preserves that
 * sync-or-async flexibility, binds to any provider structurally, and avoids a runtime → adapter
 * dependency. There is no full `GitProvider` interface in `@ever-zero/core` to tighten onto.
 */
export interface WebhookVerifier {
  /**
   * MUST return false (→ reject) on an unverifiable payload (FR-015, §35, NFR-008). May be sync or
   * async; the watcher awaits either form before any classify-and-act.
   */
  verifyWebhook(headers: Record<string, string>, body: Uint8Array): boolean | Promise<boolean>;
}

// ---------------------------------------------------------------------------
// The WATCH EDGE — decision (host-independent, shared) + transport (per target)
// ---------------------------------------------------------------------------

/** §15.3 a–d. The decision is identical for all; the transport differs. */
export type WatchTarget = "vercel" | "ever.co" | "cloudflare" | "node";

export type WatchTransport =
  | "github-push-webhook" // Vercel / VPS (§15.3 b/d)
  | "github-app" // ever.co native, zero-config (§15.3 a)
  | "worker-receiver" // Cloudflare (§15.3 c)
  | "process-receiver"; // VPS/container (§15.3 d)

/**
 * The per-target watch edge: a thin transport adapter over the SHARED decision. The deploy-*
 * plugins implement `revalidate` / `triggerRebake` / `invalidateKeys`; their `decide()` MUST
 * delegate to the shared `decide()` in `./decision.ts` (NFR-001). The runtime watcher only ever
 * calls `decide()` + the transport methods.
 */
export interface WatchEdge {
  readonly target: WatchTarget;
  readonly transport: WatchTransport;

  /**
   * HOST-INDEPENDENT decision (FR-003..FR-008, FR-020). MUST delegate to the shared `decide()`
   * (`./decision.ts`); no adapter may fork it (NFR-001). Assumes the push was already verified
   * upstream (FR-015) — the runtime watcher enforces that before calling here.
   */
  decide(push: PushEvent): ReRenderAction;

  /** TRANSPORT: apply a revalidate via this host's mechanism (Vercel: Ever Zero's own BO-API ISR route). */
  revalidate(action: RevalidateAction): Promise<void>;

  /** TRANSPORT: apply a rebake (POST the Deploy Hook URL / ever.co equivalent). */
  triggerRebake(action: RebakeAction): Promise<void>;

  /** TRANSPORT (CF/VPS): invalidate KV/Redis/disk for the affected keys in place (§15.3 c/d, FR-011). */
  invalidateKeys?(keys: readonly string[], driver: CacheDriverChoice): Promise<void>;
}

/**
 * Tracks the data-repo commit the deployed state currently reflects. Advanced ONLY after a
 * re-render/re-bake for `to` is accepted (FR-017) — the reconciler's drift baseline. Defined here so
 * the watcher can advance it after a successful act; consumed by `./reconciler.ts`.
 */
export interface LastRenderedSha {
  /** The data-repo commit the deployed state currently reflects (FR-017). */
  current(): Promise<DataVersion>;
  /** Advance ONLY after a re-render/re-bake for `to` is accepted (FR-017). */
  advance(to: DataVersion): Promise<void>;
}

// ---------------------------------------------------------------------------
// A raw inbound delivery + the watcher's result
// ---------------------------------------------------------------------------

/**
 * A raw webhook delivery as it arrives at the receiver, BEFORE verification. The watcher verifies
 * the (`headers`, `body`) signature, then reads the parsed `push` subset from `body`. `push` is
 * supplied pre-parsed (the transport adapter owns the host-specific JSON shape); verification is
 * still keyed off the RAW bytes so the HMAC matches what the host signed (FR-015).
 */
export interface WebhookDelivery {
  readonly headers: Record<string, string>;
  /** The raw request body — the bytes the HMAC was computed over (FR-015). */
  readonly body: Uint8Array;
  /** The parsed push subset (the transport adapter parsed `body` into this shape). */
  readonly push: PushEvent;
}

export type WatchOutcome =
  | { readonly status: "rejected"; readonly reason: "unverified" } // FR-015 — bad/absent HMAC
  | { readonly status: "acted"; readonly action: ReRenderAction }; // verified → decided → dispatched

export interface RuntimeWatcherDeps {
  /** The FR-015 verification gate — the injected GitProvider (subset). */
  readonly verifier: WebhookVerifier;
  /** The per-target transport edge (the deploy-* plugin's adapter). */
  readonly edge: WatchEdge;
  /** The route → data-key dependency graph for precise invalidation (§10, FR-007). */
  readonly deps: RouteDependencyGraph;
  /** The two watch secrets, BY NAME (§15.4). */
  readonly secrets: WatchSecrets;
  /** Optional last-rendered-SHA tracker; advanced after a successful act (FR-017). */
  readonly lastRendered?: LastRenderedSha;
  /** The KV/Redis/disk driver for in-place invalidation on CF/VPS edges (§15.3 c/d). */
  readonly cacheDriver?: CacheDriverChoice;
  /**
   * Optional, additive tuning of the shared classification policy (content root / structural paths),
   * forwarded to the shared `decide()`. Defaults to the established behavior, so existing watchers
   * are unaffected (the §15.3/§15.4 "same decision" guarantee holds — this only re-tunes the inputs).
   */
  readonly classifyOptions?: ClassifyOptions;
  /**
   * Fail-closed hardening: when `true`, an EXCEPTION thrown by `verifyWebhook` (not just a `false`
   * return) is treated as an unverified rejection rather than propagated — a defensive default for
   * hostile inputs that crash a brittle verifier. Defaults to `false` to preserve the established
   * behavior (a throwing verifier rejects the promise), so existing callers are unaffected (FR-015).
   * @default false
   */
  readonly treatVerifierErrorAsRejection?: boolean;
}

// ---------------------------------------------------------------------------
// The runtime watcher
// ---------------------------------------------------------------------------

/**
 * The runtime data-repo watcher. Verify-FIRST (FR-015), then run the SHARED decision (`decide()`),
 * then dispatch via the per-target transport. Idempotent on a fixed head SHA (NFR-007): re-handling
 * the same delivery yields the same action and the same (harmless) transport effect.
 */
export class RuntimeWatcher {
  constructor(private readonly deps: RuntimeWatcherDeps) {}

  /**
   * Handle a raw inbound webhook delivery end-to-end.
   *
   * 1. VERIFY the HMAC over the RAW body via the GitProvider — BEFORE anything else (FR-015). A
   *    failed/absent signature returns `{ status: "rejected", reason: "unverified" }`; the push is
   *    NEVER classified or acted on.
   * 2. DECIDE the action via the shared, host-independent decision (`decide()` — `./decision.ts`).
   * 3. DISPATCH the action via the per-target transport (`./act`), advancing LastRenderedSha on a
   *    successful re-bake (FR-017).
   */
  async handle(delivery: WebhookDelivery): Promise<WatchOutcome> {
    // (1) VERIFY-FIRST — the hard FR-015 precondition. Classify/act NEVER runs on an unverified push.
    //     Verification is keyed off the RAW body bytes the host signed; `push` is read only AFTER.
    let verified: boolean;
    try {
      verified = await this.deps.verifier.verifyWebhook(delivery.headers, delivery.body);
    } catch (err) {
      // A throwing verifier rejects by default (the established behavior). When the operator opts in
      // to fail-closed (`treatVerifierErrorAsRejection`), a crash is treated as "unverified" — never
      // as a pass — so a brittle verifier can never let an unverified push through (FR-015).
      if (this.deps.treatVerifierErrorAsRejection) {
        return { status: "rejected", reason: "unverified" };
      }
      throw err;
    }
    if (!verified) {
      return { status: "rejected", reason: "unverified" };
    }

    // (2) DECIDE — the single shared host-independent decision (FR-008, NFR-001).
    const action = decide(delivery.push, this.deps.deps, this.deps.secrets, this.deps.classifyOptions);

    // (3) DISPATCH — the per-target transport applies the action.
    await this.act(action);

    return { status: "acted", action };
  }

  /**
   * Apply a decided action via the edge's transport. `revalidate` may also invalidate KV/Redis/disk
   * keys in place on a CF/VPS edge (§15.3 c/d). `rebake` fires the Deploy Hook and, on success,
   * advances the last-rendered SHA (FR-017). Same head SHA ⇒ same effect (NFR-007).
   */
  async act(action: ReRenderAction): Promise<void> {
    if (isRevalidate(action)) {
      await this.deps.edge.revalidate(action);
      // CF/VPS edges additionally invalidate the affected keys in place (§15.3 c/d, FR-011).
      if (this.deps.edge.invalidateKeys && this.deps.cacheDriver) {
        // Order-preserving de-dup: a tag and a coarse path can coincide, and re-invalidating the
        // same key twice is wasted transport work. De-dup keeps the FIRST occurrence so the order
        // (tags before paths) the existing transport relies on is preserved.
        const keys = dedupe([...action.tags, ...action.paths]);
        if (keys.length > 0) {
          await this.deps.edge.invalidateKeys(keys, this.deps.cacheDriver);
        }
      }
      // A content revalidate does NOT advance LastRenderedSha by SHA on its own: it changes
      // freshness, not the baked head. The reconciler advances on the next accepted re-render/bake.
      return;
    }
    if (isRebake(action)) {
      await this.deps.edge.triggerRebake(action);
      // MIXED-COMMIT edge case (M1, spec.md Edge Cases): when the decision opted into the additive
      // mixed policy, the re-bake carries a precise revalidate over the touched content routes — apply
      // it alongside the re-bake so those routes refresh on the next request without waiting for the
      // (slower) build to land. ABSENT by default ⇒ a plain re-bake fires no revalidate (FR-020).
      if (action.alsoRevalidate) {
        await this.deps.edge.revalidate(action.alsoRevalidate);
        if (this.deps.edge.invalidateKeys && this.deps.cacheDriver) {
          const keys = dedupe([...action.alsoRevalidate.tags, ...action.alsoRevalidate.paths]);
          if (keys.length > 0) {
            await this.deps.edge.invalidateKeys(keys, this.deps.cacheDriver);
          }
        }
      }
      // Advance the baseline ONLY after the re-bake for this SHA is accepted (FR-017).
      await this.deps.lastRendered?.advance(action.forSha);
      return;
    }
    // Exhaustiveness: every `ReRenderAction` kind is handled above. If a new kind is added to the
    // union without a branch here, this line becomes a COMPILE error (TS narrows to `never`) — and a
    // CLEAR runtime error if an out-of-contract object slips past the types (defensive, never silent).
    return assertNeverAction(action);
  }
}

/** Order-preserving de-duplication of a string list (keeps the first occurrence of each value). */
function dedupe(values: readonly string[]): string[] {
  return values.length <= 1 ? [...values] : [...new Set(values)];
}

/**
 * Compile-time exhaustiveness guard for the {@link ReRenderAction} union: unreachable while every
 * kind is handled, and a clear runtime failure (never a silent no-op) for an out-of-contract value.
 */
function assertNeverAction(action: never): never {
  throw new TypeError(
    `RuntimeWatcher.act: unhandled action kind: ${String((action as { kind?: unknown })?.kind)}`,
  );
}

/** Convenience factory mirroring the runtime's `create*` convention (e.g. `createRuntime`). */
export function createRuntimeWatcher(deps: RuntimeWatcherDeps): RuntimeWatcher {
  return new RuntimeWatcher(deps);
}
