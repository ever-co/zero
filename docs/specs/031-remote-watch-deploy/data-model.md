# Data Model — Local preview + remote watches the data repo

**Feature**: `031-remote-watch-deploy` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are the watch-and-re-render domain objects from §15.3 (deployment targets),
§15.4 (Table 39 — the watcher decision table; the two secrets), §8.1 ("the signal also travels
outward"), and §10 (the cache key's data-version). Types are illustrative TypeScript — the
authoritative contracts live in `./contracts/`. Every field traces to a design-doc section or a
spec requirement; nothing is invented. Where a type is **consumed** from an adjacent feature
(`GitProvider`, `DeployTarget`, `DataVersion`), it is referenced, never redefined.

> **As-shipped note (additive; verified against the `ever` monorepo).** The entities below are the
> design model; the shipped types live in **`@ever-zero/runtime`** (`packages/runtime/src/watch/decision.ts`
> for the pure decision; `watcher.ts` for `WatchEdge`/`LastRenderedSha`; `reconciler.ts` for the
> reconciler) rather than `@ever-zero/core`, and the decision file is **consolidated** rather than split
> one-per-entity. Field-level differences from the shipped types are flagged inline below. The full
> plan→shipped file map and the additive seams (`ClassifyOptions`, `DEFAULT_STRUCTURAL_PATHS`,
> `treatVerifierErrorAsRejection`, `assertValidPush`, `InMemoryLastRenderedSha`) are in `research.md`
> D10/D11 and `spec.md` FR-023..FR-025 / NFR-009. Nothing here is removed.

---

## Entity overview & relationships

```
PushEvent (verified) ──classify──> DiffClassification ──dispatch──> ReRenderAction
   │  (head SHA, ref,                ('content'|'structural'|        (Revalidate | Rebake)
   │   added/modified/removed)        'mixed'->structural)                  │
   │                                                                        ▼
   └─ verifyWebhook (GitProvider, §35) ── precondition ──>          WatchEdge (per target)
                                                                     ├─ Vercel:  route | Deploy Hook
RouteDataDependency (recorded at render time, §10)                   ├─ ever.co: GitHub App
   route ──grounded-on──> dataKey[]   ── powers ──> precise tags     ├─ CF:      KV invalidate
                                                                     └─ VPS:     Redis/disk invalidate
Reconciler  polls data-repo HEAD SHA  vs  LastRenderedSha  ──drift──> same classify-and-act path
WatchSecrets:  BYPASS_TOKEN (guards RevalidationRoute) + DeployHook URL (revocable) — OUTSIDE the repo
```

Cardinality summary (§15.4 Table 39):

| Input class | Action | Tier | Build? |
|---|---|---|---|
| **content** (existing routes) | `revalidate` (tag/path) | Tier-1 / ISR | **no build, no redeploy** |
| **structural** (new route / `ever.yml` / kit / `.ever/` / hot-set) | `rebake` (Deploy Hook) | Tier-0 | **build re-runs** |
| **mixed** | escalate → `rebake` | Tier-0 | build re-runs (FR-020) |

---

## PushEvent

The verified GitHub `push` webhook payload subset the watcher reads (§15.4). Verification via the
GitProvider is a **precondition** (FR-015), not a field.

```ts
interface PushEvent {
  /** The data-repo commit this push advanced HEAD to. The unit of "what to render". */
  headSha: string;
  /** The ref/branch the push targeted, e.g. "refs/heads/main". */
  ref: string;
  /** The repo the push came from (the DATA repo, separate from the app repo on Vercel — §15.3 b). */
  repo: { owner: string; name: string };
  /** Payload's changed-file lists — the watcher computes touched routes from these (§15.4). */
  files: { added: string[]; modified: string[]; removed: string[] };
}
```

**Validation.**
- The webhook MUST be verified via `GitProvider.verifyWebhook(headers, body)` **before** a
  `PushEvent` is constructed/acted on; an unverifiable payload is rejected (FR-015, §35).
- `files` is the sole basis for diff classification; the watcher MUST NOT assume a 1:1
  file→route mapping (routes are model-resolved — see `RouteDataDependency`).

---

## DiffClassification

The result of classifying a verified push (§15.4 Table 39). Drives the action choice.

```ts
type DiffClass = 'content' | 'structural' | 'mixed';

interface DiffClassification {
  class: DiffClass;
  /** Routes the diff touches (resolved via RouteDataDependency / coarse fallback). */
  touchedRoutes: string[];
  /** Data keys whose change triggered this (for precise tag invalidation, §10). */
  changedDataKeys: string[];
  /** Why it was classed structural, if so (new-route | ever.yml | kit | instructions | skills | hot-set). */
  structuralReasons?: StructuralReason[];
}

type StructuralReason =
  | 'new-route'
  | 'ever.yml'
  | 'kit-asset'
  | 'instructions'
  | 'skills'
  | 'hot-set-shift';   // a shift in the committed traffic summary (§8.1)
```

**Validation.**
- `content` ⇒ **only** content files under existing routes changed (§15.4 Table 39 row 1).
- `structural` ⇒ any of `structuralReasons` present (§15.4 Table 39 row 2).
- `mixed` (content + structural in one push) ⇒ **escalates to structural** (FR-020); the highest-cost
  action wins — never a silent cheap path.
- An ambiguous `.ever/` edit (instruction/skill that changes *how* existing routes render) defaults
  to **structural** for safety. [NEEDS CLARIFICATION: exact `.ever/` threshold — research D2.]

---

## ReRenderAction

The chosen tier-aware action — exactly one per classified push (§15.4 Table 39).

```ts
type ReRenderAction = RevalidateAction | RebakeAction;

/** content-only → on-demand revalidation; NO build, NO redeploy; next request regenerates (FR-005). */
interface RevalidateAction {
  kind: 'revalidate';
  /** Tags to purge — by data key (revalidateTag). Precise, keyed off dataVersion (§10, FR-007). */
  tags: string[];
  /** Paths to purge — by route (revalidatePath), for routes without a known data-key dependency. */
  paths: string[];
  /** The dataVersion the invalidation is keyed to — a stale tag is precise, not blanket (§15.4). */
  dataVersion: string;   // consumes GitProvider DataVersion.hash (§35, §10)
  // As-shipped: typed `dataVersion: DataVersion` where `@ever-zero/core` `DataVersion = string` today (an
  // opaque hash); equivalent to `DataVersion["hash"]` under the future `{ ref, hash }` shape.
  // The runtime sets it to `push.headSha` — the §10 cache-key stamp.
}

/** structural → fire a Deploy Hook to re-run the build and re-bake the Tier-0 head (FR-006). */
interface RebakeAction {
  kind: 'rebake';
  /** Reference (by name) to the Deploy-Hook URL secret; the URL itself is never inlined (FR-014). */
  deployHookRef: string;
  /** The head SHA this rebuild reflects; advances LastRenderedSha on success (FR-017). */
  forSha: string;
}
```

**Validation.**
- `revalidate` MUST NOT trigger a build or redeploy (NFR-002); it marks tags/paths stale so the
  **next request** re-renders globally (§15.4 Table 39).
- `revalidate.tags`/`paths` MUST be **precise** — derived from `changedDataKeys` /
  `touchedRoutes`, keyed off `dataVersion`; a single-route edit MUST NOT purge the whole cache (FR-007).
- `rebake` MUST build from the **committed repo alone**, no production DB at build (NFR-003,
  Principle 4).
- Either action's re-render MUST be **deterministic**: same `(intent, data-version, seed)` ⇒ same
  output as the original (FR-021, NFR-004, Principle 3).

---

## WatchEdge (the decision interface + per-target transport)

The **host-independent decision interface** plus the **thin transport adapter per `DeployTarget`**.
The decision (`classify → action`) is identical on every target; only the transport differs
(§15.3 closing paragraph, §15.4; FR-008, NFR-001).

```ts
interface WatchEdge {
  /** Which deploy target this edge serves; the decision is the same for all. */
  readonly target: 'vercel' | 'ever.co' | 'cloudflare' | 'node';   // mirrors §15.3 a–d
  /** Transport: how a verified push physically reaches this runtime. */
  readonly transport:
    | 'github-push-webhook'   // Vercel / VPS (§15.3 b/d)
    | 'github-app'            // ever.co native (§15.3 a)
    | 'worker-receiver'       // Cloudflare (§15.3 c)
    | 'process-receiver';     // VPS/container (§15.3 d)

  /** HOST-INDEPENDENT: verify + classify + decide. Identical logic on every target. */
  // As-shipped: `decide(push: PushEvent, options?: ClassifyOptions): ReRenderAction` — the optional,
  // additive `ClassifyOptions` (contentRoot / structuralPaths) defaults to the established behavior,
  // so this signature is unchanged for an existing caller (FR-023, NFR-001). Each adapter delegates
  // to the ONE shared `@ever-zero/runtime` `decide` (referential identity asserted by `no-fork.test.ts`).
  decide(push: PushEvent): ReRenderAction;

  /** TRANSPORT: apply a revalidate (purge tags/paths via this host's mechanism). */
  revalidate(action: RevalidateAction): Promise<void>;
  /** TRANSPORT: apply a rebake (POST the Deploy Hook / ever.co equivalent). */
  triggerRebake(action: RebakeAction): Promise<void>;
  /** TRANSPORT (CF/VPS): invalidate the KV/Redis/disk cache for the affected keys in place (§15.3 c/d). */
  invalidateKeys?(keys: string[]): Promise<void>;
}
```

**Validation.**
- `decide()` MUST be implemented **once** (host-independent) and shared by all adapters; no adapter
  may fork the decision (NFR-001).
- On `vercel`, `revalidate` hits **Ever Zero's own** Build-Output-API ISR endpoint, not a Next.js app
  (FR-012, §15.4).
- On `ever.co`, provisioning is **native GitHub App** — no Deploy-Hook URL to wire by hand
  (FR-009, §15.3 a).
- On `cloudflare`/`node`, `revalidate` is realized via `invalidateKeys` against KV/Redis/disk
  (FR-011, §15.3 c/d).

---

## RevalidationRoute

The Ever Zero-owned HTTP endpoint that purges precise tags/paths on an authenticated push so the next
request re-renders (§15.4). On Vercel it is Ever Zero's own Build-Output-API ISR endpoint (§62).

```ts
interface RevalidationRoute {
  /** The endpoint path Ever Zero owns (in ever.output/ on Vercel — FR-012). */
  readonly path: string;          // e.g. "/__ever/revalidate"
  /** Reference (by name) to the BYPASS_TOKEN secret guarding the route (FR-013). */
  readonly bypassTokenRef: string;
  /** Reject any request lacking the correct token; only an authenticated push may purge (FR-013). */
  handle(req: { token?: string; body: RevalidateAction }): Promise<{ status: 200 | 401 }>;
}
```

**Validation.**
- A request without the correct `BYPASS_TOKEN` MUST be rejected (`401`) before any purge (FR-013,
  §15.4 "Two secrets to guard").
- The token is referenced **by name** via the secrets provider; it MUST NOT appear in `ever.yml`
  or the data repo (NFR-005, Principle 1).

---

## DeployHook

The host's build-trigger URL for the structural (`rebake`) path — a revocable secret (§15.4).

```ts
interface DeployHook {
  /** Reference (by name) to the hook URL secret; the URL itself is never stored inline (FR-014). */
  readonly urlRef: string;
  /** POST to re-run the build step and re-bake Tier-0. Duplicate in-flight triggers may auto-cancel. */
  fire(): Promise<{ triggered: boolean }>;
}
```

**Validation.**
- The URL is a **secret** treated as a revocable token (no other auth needed); it lives **outside**
  the data repo (FR-014, §15.4).
- The watcher MUST tolerate the host auto-cancelling a duplicate in-flight build (NFR-007, research D9).

---

## RouteDataDependency

The render-time record of which data keys a route is grounded on, so a changed key maps to the
**precise** set of routes to revalidate — the basis for "precise, not blanket" (§10, §15.4).

```ts
interface RouteDataDependency {
  route: string;
  /** Data keys this route grounded on at render time (content paths, sources, etc.). */
  dataKeys: string[];
  /** The dataVersion under which this dependency was recorded (§10). */
  recordedAtDataVersion: string;
}
```

**Validation.**
- When the dependency graph is **known**, invalidate by **data tag** (every route grounded on a
  changed key) (D4).
- When it is **unknown/stale**, fall back to a **coarser path/section** invalidation that
  **over-invalidates, never under-invalidates** (D4). [NEEDS CLARIFICATION: MVP default — research D4.]

---

## Reconciler & LastRenderedSha

The self-heal for missed webhooks: poll the data-repo HEAD SHA, compare to the last-rendered SHA,
and reconcile drift via the same classify-and-act path (research brief; FR-016/FR-017).

```ts
interface LastRenderedSha {
  /** The data-repo commit the deployed state currently reflects. */
  sha: string;
  /** Advanced only AFTER a re-render/re-bake for `sha` is accepted (FR-017). */
  advance(to: string): Promise<void>;
}

interface Reconciler {
  /** Poll data-repo HEAD via GitProvider.dataVersion(ref) (§35) on an interval. */
  pollHead(): Promise<string>;            // returns DataVersion.hash for HEAD
  /** If HEAD != LastRenderedSha, run the same classify-and-act path a webhook would (FR-016). */
  reconcile(): Promise<{ drifted: boolean; action?: ReRenderAction }>;
}

// As-shipped (`packages/runtime/src/watch/reconciler.ts`): the single-pass method is
// `reconcileOnce(): Promise<ReconcileResult>` (NON-REENTRANT — overlapping scheduler calls coalesce
// onto the in-flight pass, NFR-007/NFR-009), where
//   type ReconcileResult =
//     | { drifted: false }
//     | { drifted: true; action: ReRenderAction; to: DataVersion };
// `pollHead()` returns `DataVersion`; the reconciler is constructed with `ReconcilerDeps` carrying a
// `HeadPoller`, a `DiffResolver` (reconstructs the equivalent PushEvent for the drift), the
// `LastRenderedSha`, the shared `WatchEdge`, the `RouteDependencyGraph`, the `WatchSecrets`, the
// tracked `ref`, and optional `classifyOptions`. The runtime ships `InMemoryLastRenderedSha` for the
// standalone/single-process case. The platform reconciler (feature 026) is a per-pass
// `reconcile(): Promise<ReconcileSummary>` over all tenants, run by a Trigger.dev cron.
// The `reconcile(edge)`-taking shape in `contracts/watch-edge.ts` is the contract surface; the
// runtime binds the edge at construction (`ReconcilerDeps.edge`) instead — same behavior (FR-016).
```

**Validation.**
- A dropped webhook MUST NOT cause silent drift: the reconciler MUST detect a HEAD≠last-rendered
  mismatch and act (FR-016).
- Same-SHA reprocessing (webhook + reconciler for the same commit) MUST be **idempotent** (NFR-007,
  research D9).
- [NEEDS CLARIFICATION: polling interval and where the reconciler runs — host cron / control-plane
  job / in-runtime timer — research D7.]

---

## WatchSecrets

The two secrets to guard, both outside the data repo, both by name through the secrets provider
(§15.4 "Two secrets to guard").

```ts
interface WatchSecrets {
  /** Guards the RevalidationRoute; only an authenticated push may purge a tag (FR-013). */
  bypassTokenRef: string;   // by NAME, never a value
  /** The Deploy-Hook URL; itself a revocable token (FR-014). */
  deployHookUrlRef: string; // by NAME, never a value
}
```

**Validation.**
- Both MUST be resolved through the secrets provider **by name** and MUST NOT appear in `ever.yml`
  or anywhere in the data repo (NFR-005, Principle 1, §15.4).
- Neither MUST be logged or echoed in a webhook response.

---

## Consumed-not-redefined types (from adjacent features)

These are imported as **types** from `@ever-zero/core`; this feature does not redefine them (CON-001).

| Type | Owner | Used for |
|---|---|---|
| `GitProvider.verifyWebhook` / `manageWebhook` / `dataVersion` | `008-git-providers` (§35) | verify a push; provision the webhook; poll HEAD |
| `DataVersion { ref, hash }` | `008-git-providers` (§35, §10) | the invalidation key (`RevalidateAction.dataVersion`) |
| `DeployTarget` / `TierMapping` / `CacheDriverChoice` | `010-deploy-targets` (§15.3, §N.2) | the host primitives the `WatchEdge` adapter rides; KV/Redis/disk invalidation |
| `DeployTargetRef` token / `definePlugin` | `001-plugin-kernel` (§31) | resolving the per-target adapter through the kernel |
