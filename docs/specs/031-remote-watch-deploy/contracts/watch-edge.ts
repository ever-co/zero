/**
 * Contract: the data-repo WATCH EDGE — the decision interface + per-target transport.
 *
 * Feature 031-remote-watch-deploy. The deployed target watches the data repo and chooses the
 * cheapest re-render path per change — it does not blindly rebuild (§15.4). The DECISION
 * (verify → classify → act) is host-independent and identical on every target; only the
 * TRANSPORT differs (§15.3 closing paragraph: "the decision of which tier to re-run is identical
 * on every target"; §15.4: "a thin adapter per deploy target … same decision logic, different
 * transport"). FR-003..FR-012, FR-015, FR-020, FR-021; NFR-001..NFR-007.
 *
 * The core (`@ever-zero/core`) owns the vendor-free `WatchEdge` socket; each `packages/plugins/deploy-*`
 * plugin implements the transport half. This feature adds NO new method to GitProvider/DeployTarget
 * beyond this surface, and NO new vendor dependency to the core (CON-001, Principle 8).
 *
 * Consumed (types only) from adjacent features — NEVER redefined here:
 *   - GitProvider.verifyWebhook / dataVersion / DataVersion  (008-git-providers, §35, §10)
 *   - DeployTarget / CacheDriverChoice                       (010-deploy-targets, §15.3, §N.2)
 *   - DeployTargetRef / definePlugin                         (001-plugin-kernel, §31)
 *
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 * AS-SHIPPED ALIGNMENT NOTE (additive; this file remains the TARGET contract — verified against the
 * `ever` monorepo, research D10). The shipped types currently live in `@ever-zero/runtime`
 * (`packages/runtime/src/watch/{decision,watcher,reconciler}.ts`), NOT `@ever-zero/core`: today
 * `@ever-zero/core` exports `DataVersion` (an opaque `string`) + `DataRepoRef` only, and does not yet
 * export `GitProvider` / `CacheDriverChoice` / a `WatchEdge` socket. Code carries `TODO(M0)` to move
 * these onto `@ever-zero/core` and collapse the runtime/plugin structural subsets onto it. Two contract
 * shapes the implementation realizes slightly differently (same behavior):
 *   - `WatchEdge.decide` ships as `decide(push: PushEvent, options?: ClassifyOptions)` — the optional,
 *     additive `ClassifyOptions` (contentRoot / structuralPaths) defaults to the established behavior
 *     so this single-arg contract is honored for every existing caller (FR-023, NFR-001).
 *   - `Reconciler` ships as `reconcileOnce(): Promise<ReconcileResult>` with the `WatchEdge` bound at
 *     construction (`ReconcilerDeps.edge`) rather than passed to `reconcile(edge)`; same behavior
 *     (FR-016). `RevalidateAction.dataVersion` is the opaque `DataVersion` (= `DataVersion["hash"]`
 *     under the future `{ ref, hash }` shape). The framework `WatchProvisioner` is pending on
 *     Vercel/VPS (ever.co is the native GitHub App, shipped — FR-025).
 * ─────────────────────────────────────────────────────────────────────────────────────────────
 */

import type { GitProvider, DataVersion } from "@ever-zero/core"; // §35, §10 — verify + HEAD + cache key
import type { CacheDriverChoice } from "@ever-zero/core"; // §15.3/§N.2 — KV/Redis/disk target

// ---------------------------------------------------------------------------
// Trigger — the verified GitHub push (§15.4)
// ---------------------------------------------------------------------------

/** The push payload subset the watcher reads. Verified via GitProvider.verifyWebhook FIRST (FR-015). */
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
  | "instructions" // .ever/ — defaults to structural for safety [NEEDS CLARIFICATION: threshold]
  | "skills"
  | "hot-set-shift"; // a shift in the committed traffic summary (§8.1)

export interface DiffClassification {
  readonly class: DiffClass;
  /** Routes the diff touches (via RouteDataDependency, else a coarse fallback — research D4). */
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
  readonly dataVersion: DataVersion["hash"]; // the key invalidation is precise against (§10, §15.4)
}

/** structural → fire a Deploy Hook to re-run the build and re-bake the Tier-0 head (FR-006). */
export interface RebakeAction {
  readonly kind: "rebake";
  readonly deployHookRef: string; // BY NAME — the URL secret is never inlined (FR-014)
  readonly forSha: string; // advances LastRenderedSha on success (FR-017)
}

export type ReRenderAction = RevalidateAction | RebakeAction;

// ---------------------------------------------------------------------------
// The WATCH EDGE — decision (host-independent) + transport (per target)
// ---------------------------------------------------------------------------

/** §15.3 a–d. The decision is identical for all; the transport differs. */
export type WatchTarget = "vercel" | "ever.co" | "cloudflare" | "node";

export type WatchTransport =
  | "github-push-webhook" // Vercel / VPS (§15.3 b/d)
  | "github-app" // ever.co native, zero-config (§15.3 a)
  | "worker-receiver" // Cloudflare (§15.3 c)
  | "process-receiver"; // VPS/container (§15.3 d)

export interface WatchEdge {
  readonly target: WatchTarget;
  readonly transport: WatchTransport;

  /**
   * HOST-INDEPENDENT decision (FR-003..FR-008, FR-020). MUST be implemented ONCE and shared by
   * every adapter; no adapter may fork it (NFR-001). Verifies the push (FR-015), classifies the
   * diff (§15.4 Table 39), and returns the tier-aware action. Invalidation keys off dataVersion
   * so it is PRECISE, not a blanket purge (FR-007, §15.4 caption to Table 39).
   *
   * A `mixed` diff escalates to `rebake` — the highest-cost action the diff requires (FR-020).
   */
  decide(push: PushEvent): ReRenderAction;

  /** TRANSPORT: apply a revalidate via this host's mechanism (Vercel: Ever Zero's own BO-API ISR route). */
  revalidate(action: RevalidateAction): Promise<void>;

  /** TRANSPORT: apply a rebake (POST the Deploy Hook URL / ever.co equivalent). */
  triggerRebake(action: RebakeAction): Promise<void>;

  /** TRANSPORT (CF/VPS): invalidate KV/Redis/disk for the affected keys in place (§15.3 c/d, FR-011). */
  invalidateKeys?(keys: readonly string[], driver: CacheDriverChoice): Promise<void>;
}

// ---------------------------------------------------------------------------
// Provisioning — what `0 watch` / `0 link --watch-data-repo` calls (FR-018, §62)
// ---------------------------------------------------------------------------

export interface WatchProvisionInput {
  readonly target: WatchTarget;
  /** The data repo to watch (separate from the app repo on Vercel — §15.3 b). */
  readonly dataRepo: { owner: string; name: string };
  /** The runtime URL that receives the push (the revalidation route / receiver). */
  readonly receiverUrl: string;
}

export interface WatchProvisionResult {
  /** The webhook id created on the data repo (via GitProvider.manageWebhook — §35). Omitted on ever.co. */
  readonly webhookId?: string;
  /** Whether a native GitHub App handled it (ever.co) — no webhook/Deploy-Hook to wire (FR-009). */
  readonly nativeGithubApp: boolean;
  /** The revalidation route path Ever Zero owns on this target (FR-012). */
  readonly revalidationRoutePath: string;
}

/**
 * Provision the data-repo watch on the chosen target. On Vercel/VPS this registers the GitHub
 * push webhook (GitProvider.manageWebhook, §35) and the revalidation route; on ever.co it is a
 * no-op wiring step because the platform is already the GitHub App (FR-009, FR-018, §15.3 a, §62).
 * Secrets (BYPASS_TOKEN, Deploy-Hook URL) are referenced BY NAME and live outside the repo (FR-014).
 */
export interface WatchProvisioner {
  provision(input: WatchProvisionInput, git: GitProvider): Promise<WatchProvisionResult>;
}

// ---------------------------------------------------------------------------
// Reconciler — self-heal for missed webhooks (FR-016/FR-017, research D7)
// ---------------------------------------------------------------------------

export interface LastRenderedSha {
  /** The data-repo commit the deployed state currently reflects. */
  current(): Promise<string>;
  /** Advance ONLY after a re-render/re-bake for `to` is accepted (FR-017). */
  advance(to: string): Promise<void>;
}

export interface Reconciler {
  /** Poll data-repo HEAD via GitProvider.dataVersion(ref) (§35). */
  pollHead(ref: string): Promise<DataVersion>;
  /**
   * If HEAD != LastRenderedSha, run the SAME classify-and-act path a webhook would, so a dropped
   * webhook cannot cause silent drift (FR-016). Same-SHA reprocessing is idempotent (NFR-007).
   */
  reconcile(edge: WatchEdge): Promise<{ drifted: boolean; action?: ReRenderAction }>;
}

// ---------------------------------------------------------------------------
// INVARIANTS every WatchEdge implementation MUST honor
// ---------------------------------------------------------------------------

/**
 * 1. VERIFY-FIRST (FR-015, §35): no `decide()` runs on a push whose signature did not verify via
 *    GitProvider.verifyWebhook.
 * 2. CHEAP COMMON PATH (NFR-002, §15.4): a `content` diff yields `revalidate` — NEVER a build/redeploy.
 * 3. PRECISE INVALIDATION (FR-007, §15.4): tags/paths derive from changed data keys / touched routes,
 *    keyed off dataVersion — never a blanket purge.
 * 4. DETERMINISTIC RE-RENDER (FR-021, NFR-004, Principle 3): the re-rendered output for a fixed
 *    (intent, data-version, seed) equals the original — the edge changes freshness, never content.
 * 5. STABLE URLS (NFR-006, Principle 11): a revalidate/rebake updates the resource BEHIND a URL; the
 *    address never changes or breaks.
 * 6. SECRETS OUTSIDE THE REPO (FR-014, NFR-005, Principle 1): BYPASS_TOKEN and the Deploy-Hook URL are
 *    referenced by name via the secrets provider, never committed alongside content.
 * 7. SAME DECISION, EVERY TARGET (FR-008, NFR-001, §15.3): `decide()` is host-independent; adapters
 *    supply transport only.
 */
export interface WatchEdgeInvariants {
  readonly verifyFirst: true;
  readonly cheapCommonPath: true;
  readonly preciseInvalidation: true;
  readonly deterministicReRender: true;
  readonly stableUrls: true;
  readonly secretsOutsideRepo: true;
  readonly sameDecisionEveryTarget: true;
}
