/**
 * @ever-zero/core — the data-repo WATCH decision TYPES (spec 031-remote-watch-deploy, §15.4).
 * @ever-zero/core · packages/core/src/watch.ts
 *
 * The deployed target WATCHES the data repo and chooses the cheapest re-render path per change — it
 * does NOT blindly rebuild (§15.4). The DECISION (classify → act) is host-independent and IDENTICAL
 * on every deploy target; only the TRANSPORT differs (§15.3 closing paragraph; §15.4: "a thin
 * adapter per deploy target … same decision logic, different transport"). The single authoritative
 * implementation of that decision logic lives in `@ever-zero/runtime` (`src/watch/decision.ts`); THESE are
 * the vendor-free TYPE contracts the decision is expressed over.
 *
 * RELOCATED from `@ever-zero/runtime` per the decision.ts M0: the runtime file carried a `TODO(M0)` to
 * re-export these type bodies from `@ever-zero/core` once `packages/core/src/watch.ts` landed and to delete
 * the local restatement — "the decision logic does not change". The shapes below are BYTE-IDENTICAL
 * to the runtime's prior restatement (same fields, same JSDoc); only the `DataVersion` import is now
 * the local relative one (this IS core). `@ever-zero/runtime` re-exports every name from here, so its
 * public surface is unchanged and the deploy-* plugins keep importing the decision + types via
 * `@ever-zero/runtime` exactly as before.
 *
 * These depend ONLY on `DataVersion`, which `@ever-zero/core` already owns (008-git-providers §35, §10) —
 * so they relocate cleanly with NO new dependency and NO edge back into `@ever-zero/runtime`/`@ever-zero/kernel`
 * (core imports nothing from either; CON-001, NFR-001).
 *
 * See Ever_Framework_Design.pdf §15.3, §15.4; docs/specs/031-remote-watch-deploy/.
 */

import type { DataVersion } from "./data-repo.js"; // §35, §10 — the cache-key data-version stamp

// ---------------------------------------------------------------------------
// Trigger — the verified GitHub push (§15.4)
// ---------------------------------------------------------------------------

/**
 * The push payload subset the watcher reads. Verified via `GitProvider.verifyWebhook` FIRST
 * (FR-015) — verification is a precondition, performed in the runtime watcher BEFORE a `PushEvent`
 * reaches `decide()`; the policy here is pure and assumes an already-verified push.
 */
export interface PushEvent {
  readonly headSha: string;
  readonly ref: string; // e.g. "refs/heads/main"
  readonly repo: { owner: string; name: string }; // the DATA repo (separate on Vercel — §15.3 b)
  /** added/modified/removed — the basis for diff classification (§15.4). */
  readonly files: {
    readonly added: readonly string[];
    readonly modified: readonly string[];
    readonly removed: readonly string[];
  };
}

// ---------------------------------------------------------------------------
// Classification — Table 39 as a typed result (§15.4)
// ---------------------------------------------------------------------------

export type DiffClass = "content" | "structural" | "mixed";

export type StructuralReason =
  | "new-route"
  | "ever.yml"
  | "kit-asset"
  | "instructions" // .ever/ — defaults to structural for safety [NEEDS CLARIFICATION: threshold, research D2]
  | "skills"
  | "hot-set-shift"; // a shift in the committed traffic summary (§8.1)

export interface DiffClassification {
  readonly class: DiffClass;
  /** Routes the diff touches (via RouteDependencyGraph, else a coarse fallback — research D4). */
  readonly touchedRoutes: readonly string[];
  /** Changed data keys, for PRECISE tag invalidation keyed off dataVersion (§10, FR-007). */
  readonly changedDataKeys: readonly string[];
  readonly structuralReasons?: readonly StructuralReason[];
}

// ---------------------------------------------------------------------------
// Action — exactly one per classified push (§15.4 Table 39)
// ---------------------------------------------------------------------------

/** content-only → on-demand revalidation. NO build, NO redeploy; next request regenerates (FR-005). */
export interface RevalidateAction {
  readonly kind: "revalidate";
  readonly tags: readonly string[]; // revalidateTag, by data key — precise (FR-007)
  readonly paths: readonly string[]; // revalidatePath, by route — fallback when deps unknown
  readonly dataVersion: DataVersion; // the key invalidation is precise against (§10, §15.4)
}

/**
 * structural → fire a Deploy Hook to re-run the build and re-bake the Tier-0 head (FR-006).
 *
 * `forSha` is the data-repo HEAD the re-bake targets; it advances `LastRenderedSha` on a successful
 * re-bake (FR-017), so it is typed as `DataVersion` (the same opaque string as the baseline it
 * advances — additive: `DataVersion` is `string`, so existing `string` callers are unaffected).
 */
export interface RebakeAction {
  readonly kind: "rebake";
  readonly deployHookRef: string; // BY NAME — the URL secret is never inlined (FR-014)
  readonly forSha: DataVersion; // advances LastRenderedSha on success (FR-017)
  /**
   * OPTIONAL — present only for a MIXED commit when the caller opts into the §15.4 Edge-Cases policy
   * (`ClassifyOptions.mixedAlsoRevalidate`). A re-bake re-renders the whole site from HEAD, so it
   * already covers the touched content routes; but the build takes time, and the spec leaves open
   * whether a mixed push should ALSO purge the touched content routes IMMEDIATELY so they refresh on
   * the very next request without waiting for the re-bake to land (spec.md Edge Cases — was a
   * [NEEDS CLARIFICATION]). When the option is enabled and the mixed diff touched content routes,
   * this carries the precise revalidate the watcher additionally applies alongside the re-bake. It is
   * ABSENT by default, so every existing rebake-only caller is byte-unchanged (additive — FR-020).
   */
  readonly alsoRevalidate?: RevalidateAction;
}

export type ReRenderAction = RevalidateAction | RebakeAction;

// ---------------------------------------------------------------------------
// The two watch secrets (§15.4 "Two secrets to guard") — referenced BY NAME, outside the repo
// ---------------------------------------------------------------------------

/** Both secrets are resolved by NAME via the secrets provider; never a value, never in ever.yml. */
export interface WatchSecrets {
  /** Guards the revalidation route; only an authenticated push may purge a tag (FR-013). */
  readonly bypassTokenRef: string;
  /** The Deploy-Hook URL; itself a revocable token (FR-014). */
  readonly deployHookUrlRef: string;
}

// ---------------------------------------------------------------------------
// The route → data-key dependency graph (classification-policy.md, §10)
// ---------------------------------------------------------------------------

/**
 * Render-time record of which data keys a route is grounded on — the basis for "precise, not
 * blanket" invalidation (§10, FR-007). When the graph is KNOWN for a dataVersion, the watcher
 * invalidates by data tag; when UNKNOWN/stale, it falls back to a coarse path/section invalidation
 * that over-invalidates, never under-invalidates (research D4).
 */
export interface RouteDependencyGraph {
  /** Routes grounded on a given data key, recorded at render time (§10). */
  routesForDataKey(dataKey: string): readonly string[];
  /** True when the graph is known/fresh for this dataVersion; false → coarse fallback. */
  isKnownFor(dataVersion: DataVersion): boolean;
}
