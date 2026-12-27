# Implementation Plan: Local preview + remote watches the data repo

**Spec**: ./spec.md · **Repo**: ever

> Scope: the Ever Zero-owned **data-repo watcher** (verify → classify → act), its **per-target
> transport adapters** (Vercel / ever.co / Cloudflare / VPS), the **revalidation route**
> (Ever Zero's own Build-Output-API ISR endpoint), and the **reconciler** (HEAD-SHA vs
> last-rendered-SHA). This feature is the **watch + re-render decision layer**; it consumes —
> does not redefine — the render tiers (§8/§10), the `GitProvider.webhooks` capability (§35,
> `008-git-providers`), and the `DeployTarget` host primitives (§15.3, `010-deploy-targets`).
> Everything traces to the design doc (§15.3, §15.4 Table 39, §8.1, §62/Table 33, §24.5, §10,
> §35) and the design; nothing is invented.

## Technical Context

| Concern | Choice | WHY (design doc / research brief / Appendix L) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24**, runtime-agnostic output (Nitro/h3) | Constitution Principle 12 (single TS runtime; Python/Rust deferred, MUST NOT fork the contract). §15.3 "portable along two axes": the same repo behaves identically on a Worker in TS and a VPS in Rust — the watch contract is the guarantee. NFR-008. |
| Trigger transport | **GitHub `push` webhook** on the **data repo** (added/modified/removed file list) | §15.4: "The trigger is the data repo's GitHub `push` webhook, whose payload carries the added / modified / removed file list." Research brief Finding 5 (GitHub fires `push` with the changed-files list). Routed through the GitProvider's `webhooks` capability (§35). |
| Webhook verification | **`GitProvider.verifyWebhook(headers, body)`** (HMAC) before any action | §35/§72.1: the GitProvider advertises `webhooks` and verifies signatures; `008-git-providers` `verifyWebhook` "MUST return false (→ reject) on an unverifiable payload." FR-015. Reuses the existing seam — no new crypto here. |
| Content-change path | **On-demand revalidation** — `revalidateTag` by data key / `revalidatePath` by route (no build, no redeploy) | §15.4 Table 39 row 1 (Tier-1/ISR, the default). Research brief Finding 3: on-demand revalidation re-renders WITHOUT a rebuild; tag-based is the recommended granular approach; the next request regenerates globally. Constitution Principle 4 (cache-first). |
| Structural-change path | **Vercel Deploy Hook** (`POST` to project hook URL) → re-run build → re-bake Tier-0 | §15.4 Table 39 row 2 (Tier-0, reserved). Research brief Finding 2: Deploy Hooks are the bridge for a full re-deploy; explicit use case "content changes from a headless CMS"; the URL is a secret; duplicate in-flight triggers auto-cancel. |
| Invalidation key | **`dataVersion`** — the same value already in the cache key (§10) | §15.4 caption: "Invalidation keys off the data version already in the cache key (§10), so a stale tag is precise, not a blanket purge." `008-git-providers` already exposes `DataVersion { ref, hash }`. FR-007. |
| Revalidation endpoint (Vercel) | **Ever Zero's own Build-Output-API ISR endpoint** (not a Next.js app) | §15.4: "Ever Zero emits its own Build-Output-API bundle (`ever.output/`, §62), so on Vercel it owns its revalidation endpoint via the Build Output API's ISR support." Research brief Finding 4 (ISR works without a framework via the Build Output API). FR-012. |
| Portability model | **One decision interface + a thin transport adapter per `DeployTarget`** | §15.3 closing paragraph + §15.4: "a thin adapter per deploy target … same decision logic, different transport." Constitution Principle 8. The adapter is the `DeployTarget`'s watch-edge surface; the *decision* lives in the runtime, not the platform. FR-008, NFR-001. |
| ever.co transport | **Native GitHub App** (zero-config; no Deploy-Hook URL to wire) | §15.3 a / §22: "the platform watches the data repo as its GitHub App … with no Deploy-Hook URL to wire by hand." FR-009. The hosted impl lives in the hosted platform; this feature owns the seam it satisfies. |
| Cloudflare / VPS transport | **Runtime's own webhook receiver** → invalidate KV / Redis / disk for affected keys | §15.3 c/d: "the runtime's own webhook receiver catches the data-repo `push` and invalidates the KV / Redis cache for the affected keys, re-rendering in place." FR-011. Uses the `CacheProvider` (unstorage) the `DeployTarget` already resolves (§N.2, L.4). |
| Self-heal | **Reconciler** — interval poll of data-repo HEAD SHA vs last-rendered SHA | Research brief "Open questions / Self-heal": "Is there a reconciler (poll the data repo's HEAD SHA on an interval, compare to last-rendered SHA) so the remote can't silently drift?" Answered yes. FR-016/FR-017. [NEEDS CLARIFICATION: interval + where it runs — not in the doc; chosen in research.] |
| Secrets | **Revalidation `BYPASS_TOKEN`** + **Deploy-Hook URL**, both **outside** the repo, by name via the secrets provider | §15.4 "Two secrets to guard"; the revalidation route is guarded by a secret/`BYPASS_TOKEN`, the Deploy-Hook URL is itself a secret. Constitution Principle 1 (never committed alongside content). FR-013/FR-014, NFR-005. |
| CLI provisioning | **`0 watch` / `0 link --watch-data-repo`** provisions the webhook + revalidation route (+ Deploy Hook) | §62/Table 33: "`0 watch` / `0 link --watch-data-repo` provisions that GitHub webhook + revalidation route on the chosen target." FR-018. The CLI verb's surface is owned by the CLI feature; this feature owns the provisioning op it calls. |
| Footer semantics | **Two distinct URLs**: local preview vs auto-watched remote | §24.5: the footer shows the local preview URL and, if deployed, "the deployed URL, which the remote keeps in sync by watching the data repo." FR-019. |
| Testing | **Vitest** (unit: classifier + reconciler; contract: the watch interface; integration: fake-push → action) | Vite-native, consistent with the substrate (Appendix L). [NEEDS CLARIFICATION: the doc names no unit-test runner; Vitest chosen for substrate consistency, not from the doc.] |

**Key dependencies (direct, with WHY):**

- `@ever-zero/core` (workspace, **types only**) — imports the `GitProvider` (with `verifyWebhook`/`manageWebhook`/`dataVersion`/`DataVersion`, §35), the `DeployTarget` (`TierMapping`/`CacheDriverChoice`, §15.3), and the cache-key `dataVersion` type. The watcher references these **sockets**, never a vendor. *(As-shipped: today `@ever-zero/core` exports only `DataVersion` (an opaque `string`) + `DataRepoRef`; the watcher consumes `DataVersion` from core and carries minimal structural subsets of `GitProvider`/`CacheDriverChoice` locally — `WebhookVerifier`, `HeadPoller`, a `CacheDriverChoice` union — with `TODO(M0)` to collapse onto `@ever-zero/core` once it widens its exports. No behavior gap, only a type-location gap — research D10.)*
- `@ever-zero/plugin` (workspace) — the `DeployTargetRef` token and `definePlugin`; the watch-edge adapters are contributions/extensions of the resolved `DeployTarget`, loaded through the kernel (`001-plugin-kernel`).
- The host's webhook/Deploy-Hook/ISR primitives — reached **only** through the resolved `DeployTarget` adapter, never imported into the core (CON-001, NFR-001).

The watcher deliberately does **not** depend on: any specific Git host SDK (it calls `GitProvider`), any specific deploy vendor (it calls `DeployTarget`), or the render tiers' internals (it triggers revalidate/rebake; the tiers re-render themselves).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The only repo-side artifact the watcher touches is committed **facts** (content + `ever.yml` + `.ever/` + traffic summary) whose `push` it watches. Both secrets — the revalidation `BYPASS_TOKEN` and the Deploy-Hook URL — live **outside** the repo, never committed alongside content (FR-014, FR-022, NFR-005; §15.4). |
| 2 | Agent is the request handler | **PASS** | Re-render is **generation at request time** on the next request after a revalidate — not a build-time codegen step. The watcher marks routes stale; the Agent/runtime re-renders on demand (Tier-1/ISR). `0 dev` stays local; the laptop is never the production server (FR-001, FR-002; §15.3). |
| 3 | Probabilistic planning, deterministic output | **PASS** | The watcher changes *cache freshness*, never a route's *content*: a re-render for a fixed `(intent, data-version, seed)` is identical to the original (FR-021, NFR-004). It does not open any projection bypass. |
| 4 | Cache-first; reproducible from repo | **PASS** | The **common** path (content-only) re-renders with **no build/redeploy** (Tier-1/ISR) — inference is still the exception (NFR-002). A re-bake builds from the **committed repo alone**, no production DB at build (NFR-003; §15.4). The watcher *defends* the cache-first ordering by re-rendering cheaply. |
| 5 | No hallucinated facts — grounded | **NA** | Grounding is a render-time concern unchanged by the watch loop. The re-rendered route grounds in the same data repo as the original. |
| 6 | Sandboxed execution — no iframes | **NA** | The watcher ships no rendered output and opens no execution path; it triggers the existing render pipeline, which keeps its policy/sandbox gate. No iframe introduced. |
| 7 | One source, every audience | **NA** | Bi-modal projection is unchanged; a revalidate restages both the human and agent projections of a route through the same plan. |
| 8 | Everything swappable except the fixed substrate | **PASS** | The watch edge is a **thin adapter per `DeployTarget`** behind one decision interface; the decision logic is identical on every target and lives in the **runtime, not the platform** (FR-008, NFR-001; §15.3/§15.4). No vendor edge enters the core (CON-001). |
| 9 | Plugins install at runtime, never build-wired | **PASS** | Transport adapters are resolved through the kernel as part of the `DeployTarget` provider; secrets are referenced **by name** via the secrets provider, never in `ever.yml` (NFR-005). |
| 10 | Self-improvement = reviewable, reversible commits | **NA** (boundary) | The watcher *reacts to* a committed change (incl. a traffic-summary/hot-set shift the self-improvement loop produced) but performs no autonomous repo write itself; publishing is the operator's/Agent's reviewed commit. |
| 11 | Stable, crawlable URLs | **PASS** | A revalidate/re-bake updates the resource **behind** a URL; the address never changes or breaks. Routes stay addressable, shareable, crawlable across re-renders (NFR-006). |
| 12 | TypeScript first; one spec | **PASS** | The watcher/adapters/reconciler ship in the single TS runtime; the classify-and-act contract is authoritative and MUST NOT be forked by later runtimes (NFR-008). |

**Violations / gates:** none. No principle is violated. The open items are genuine doc gaps (granularity mapping; re-bake threshold; mixed-commit policy; Deploy-Hook budget; data-PR previews; reconciler interval) routed to Governance — see Complexity & Risks.

## Project Structure

Real paths this feature creates/touches in the `zero` monorepo (per §43/§65.3 Listing 15). The
**decision layer** is a runtime concern (`packages/runtime`); the **transport** is a thin surface
on each existing `deploy-*` plugin; the **revalidation route** ships in the build output.

```
packages/
  runtime/
    src/
      watch/                          # the host-independent watch + re-render decision layer
        watcher.ts                    # verify -> classify -> act orchestrator (FR-003..FR-008)
        classify.ts                   # diff -> 'content' | 'structural' | 'mixed' (§15.4 Table 39)
        routes-from-diff.ts           # added/modified/removed files -> touched routes + data keys
        actions.ts                    # RevalidateAction | RebakeAction shapes + dispatch (FR-005/FR-006)
        reconciler.ts                 # HEAD-SHA vs last-rendered-SHA drift self-heal (FR-016/FR-017)
        last-rendered.ts              # read/advance the last-rendered SHA (FR-017)
        dependency-graph.ts           # route->data-key deps recorded at render time (granularity; §10)
        secrets.ts                    # BYPASS_TOKEN + Deploy-Hook URL by-name boundary (FR-013/FR-014)
      revalidate/
        route.ts                      # Ever Zero's own revalidation endpoint (BYPASS_TOKEN-guarded)
        build-output-isr.ts           # Vercel Build-Output-API ISR endpoint emission (ever.output/, FR-012)
    test/
      classify.test.ts
      routes-from-diff.test.ts
      reconciler.test.ts
      watcher.test.ts
      revalidate-route.test.ts

  core/
    src/
      watch.ts                        # core-owned WatchEdge socket types (decision interface, vendor-free)

  plugins/
    deploy-vercel/src/
      watch-edge.ts                   # push webhook -> {revalidation route | Deploy Hook} (§15.3 b)
    deploy-cloudflare/src/
      watch-edge.ts                   # Worker receiver -> KV invalidation (§15.3 c)
    deploy-node/src/
      watch-edge.ts                   # own receiver -> Redis/disk invalidation (§15.3 d, VPS)
    # ever.co's native GitHub App watch-edge lives in the hosted platform (§15.3 a) —
    # this feature defines the seam it satisfies, not the hosted impl.

docs/specs/031-remote-watch-deploy/
  spec.md  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    watch-edge.ts                     # the WatchEdge decision interface + per-target adapter shape (TS)
    revalidate-route.contract.md      # the revalidation HTTP endpoint contract (auth, body, effect)
    webhook-payload.schema.json       # the GitHub push payload subset the watcher reads
    classification-policy.md          # the diff -> action policy shape (Table 39 as a policy)
```

Notes:
- The **decision interface** (`WatchEdge`) is core-owned and vendor-free; each `deploy-*` plugin
  implements the *transport* half. This is the §15.3/§15.4 "same decision logic, different
  transport" split made structural (FR-008, NFR-001).
- The watcher imports `GitProvider` and `DeployTarget` as **types** from `@ever-zero/core`; it adds no
  vendor dependency (CON-001).
- The revalidation route is part of the **build output** (`ever.output/`, §62), not a Next.js app
  — Ever Zero owns its ISR endpoint (FR-012).

> **As-shipped (verified against the `zero` monorepo — additive; the tree above is the intended
> Phase-1 split, kept as the refactor target):** the decision layer was **consolidated**, and the
> watch types are owned by **`@ever-zero/runtime`** (not yet `@ever-zero/core`). The full plan→shipped file map
> is in `research.md` **D10**; the seam additions are in **D11** (and `spec.md` FR-023..FR-025 /
> NFR-009). In brief:
> - `packages/runtime/src/watch/decision.ts` — the ONE pure `classify` / `decideAction` / `decide`
>   (subsumes the planned `classify.ts` + `actions.ts` + `routes-from-diff.ts` + `dependency-graph.ts`
>   + `secrets.ts`); `DEFAULT_STRUCTURAL_PATHS`, the `RouteDependencyGraph` seam, the coarse fallback.
> - `packages/runtime/src/watch/watcher.ts` — `RuntimeWatcher` + the `WatchEdge`/`LastRenderedSha`
>   types (the planned `last-rendered.ts` is folded into `reconciler.ts`/`watcher.ts`).
> - `packages/runtime/src/watch/reconciler.ts` — `Reconciler` (`reconcileOnce()`/`pollHead()`,
>   non-reentrant) + `InMemoryLastRenderedSha`.
> - `packages/runtime/src/watch/index.ts` — barrel; re-exported from the top-level runtime barrel
>   under namespaced names (`classifyWatch`/`decideWatchAction`/`decideWatch`/`WatchClassifyOptions`/
>   `WatchStructuralPathRule`/`WatchCacheDriverChoice`) to avoid colliding with the runtime's other
>   `classify`/`decide` symbols.
> - **No** `packages/core/src/watch.ts` yet — `@ever-zero/core` exports `DataVersion` (an opaque `string`)
>   and `DataRepoRef`, not `GitProvider`/`CacheDriverChoice`/a `WatchEdge` socket; the runtime/plugins
>   carry minimal structural subsets with `TODO(M0)` to collapse onto core later.
> - **No** `packages/runtime/src/revalidate/*` — Vercel ISR is `packages/plugins/deploy-vercel/src/build-output.ts`
>   (emits `.vercel/output/` Build Output API v3); the `BYPASS_TOKEN`-guarded revalidation HTTP route is
>   realized on the hosted platform and via
>   `revalidateTag`. The `/__ever/revalidate` path is a per-plugin constant.
> - Each `deploy-*` plugin has `src/watch-contract.ts` (re-exports the ONE runtime decision — no fork)
>   **and** `src/watch-edge.ts` (transport). Tests are **co-located** `src/*.test.ts`, not under `test/`.

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §15.3, §15.4, §8.1, §10, §35, and the
research brief):

1. **Trigger & verification** — GitHub `push` webhook on the data repo, verified via
   `GitProvider.verifyWebhook` before any action. (Decision: reuse the §35 `webhooks` seam.)
2. **Diff classification** — the file-list → `content | structural | mixed` rule that realizes
   Table 39, including the `.ever/` structural threshold and the mixed-commit escalation.
3. **Action dispatch** — `content ⇒ revalidate` (tag/path, no build), `structural ⇒ rebake`
   (Deploy Hook → Tier-0), keyed off `dataVersion` for precision.
4. **Granularity mapping** — invalidate by **data tag** (route→data-key deps recorded at render
   time) with a **coarse path/section fallback** when the dependency graph is unknown.
5. **Per-target transport adapters** — Vercel (webhook → route|hook), ever.co (GitHub App),
   Cloudflare (Worker receiver → KV), VPS (receiver → Redis/disk): one `WatchEdge` interface.
6. **Vercel ISR via the Build Output API** — Ever Zero owns its revalidation endpoint in
   `ever.output/` rather than relying on a Next.js app.
7. **Reconciler** — interval poll of HEAD-SHA vs last-rendered-SHA; idempotent convergence;
   where it runs (host cron / control-plane job / in-runtime timer).
8. **Secrets handling** — the revalidation `BYPASS_TOKEN` and the Deploy-Hook URL, both by-name
   via the secrets provider, both outside the repo.
9. **Idempotency & ordering** — same-SHA reprocessing is a no-op; out-of-order deliveries
   converge on the latest SHA; tolerate host auto-cancel of duplicate in-flight builds.

Each entry written as **Decision / Rationale / Alternatives considered**, citing the
design-doc section or research-brief finding.

## Phase 1 — Design

- **`data-model.md`** — the entities of §15.4/§8.1 as TS-ish interfaces: `PushEvent`,
  `DiffClassification`, `ReRenderAction` (`RevalidateAction` | `RebakeAction`), `WatchEdge`
  (the decision interface + transport), `RevalidationRoute`, `DeployHook`, `RouteDataDependency`,
  `Reconciler` + `LastRenderedSha`, `WatchSecrets` — with validation rules (verify-before-act,
  precise-not-blanket, secrets-outside-repo, deterministic re-render).
- **`contracts/`**:
  - `watch-edge.ts` — the core-owned `WatchEdge` decision interface (`onPush(verified) → action`)
    and the per-target adapter shape (`revalidate`/`triggerRebake`/`invalidateKeys`), demonstrating
    the "same decision, different transport" split.
  - `revalidate-route.contract.md` — the revalidation HTTP endpoint: `BYPASS_TOKEN` auth, request
    body (tags/paths), effect (mark stale globally; next request regenerates), and the rejection
    rule for an unauthenticated request.
  - `webhook-payload.schema.json` — the GitHub `push` payload subset the watcher reads (head SHA,
    ref, added/modified/removed).
  - `classification-policy.md` — Table 39 rendered as an explicit policy shape (input diff → class
    → action), with the `.ever/`-threshold and mixed-escalation rules as `[NEEDS CLARIFICATION]`.
- **`quickstart.md`** — how a developer exercises the feature: `0 dev` for local preview; `0 watch`
  to provision the webhook + route on a target; push a content edit and watch only the touched
  routes revalidate (no build); push a structural change and watch a Deploy-Hook rebuild; drop a
  webhook and watch the reconciler self-heal; confirm the two footer URLs and the two guarded
  secrets.

## Complexity & Risks

- **Route resolution from a diff is the hard part.** Ever Zero routes are **model-resolved intents,
  not a file tree** (spec edge case; §8). Mapping `content/about.md` → the set of routes grounded
  on it requires a **route→data-key dependency graph recorded at render time** (§10). If that
  graph is missing/stale, the watcher must fall back to a **coarser path/section** invalidation —
  correct but less precise. Mitigation: design the dependency record now (Phase 1
  `dependency-graph.ts`); make the fallback explicit and safe (over-invalidate, never
  under-invalidate). `[NEEDS CLARIFICATION]` on the MVP default.

- **The `.ever/` structural threshold is genuinely ambiguous.** An instruction/skill edit changes
  *how* existing routes render without adding a route — content-shaped change, structural-shaped
  effect. Treating it as content (revalidate-all-affected) risks serving a stale Tier-0 head baked
  under the old instructions; treating it as structural (re-bake) is safe but costly. Mitigation:
  default ambiguous `.ever/` edits to **structural (re-bake)** for safety; flag the rule as
  `[NEEDS CLARIFICATION]`.

- **Mixed commits.** §15.4 specifies two *pure* classes; real pushes mix content and structural.
  FR-020 escalates to structural, but whether per-route revalidation *also* fires alongside the
  rebuild is unspecified. Risk: under-invalidating routes the rebuild's cache-by-default skips.
  `[NEEDS CLARIFICATION]`.

- **Dropped/duplicate/out-of-order webhooks.** Webhooks can be lost; two pushes can race; Vercel
  auto-cancels duplicate in-flight builds (research brief Finding 2). The **reconciler** is the
  convergence backstop (FR-016), but it adds a polling cost and a "where does it run" decision
  (host cron vs control-plane vs in-runtime timer) the doc does not settle. `[NEEDS CLARIFICATION]`
  on interval + ownership.

- **Deploy-Hook budget (5/project on Pro).** Per-env/per-branch hooks (prod+staging+preview) can
  exhaust the cap; ever.co may need to proxy hooks through its own API. CON-002,
  `[NEEDS CLARIFICATION]`.

- **Two-secret handling is load-bearing for safety.** A leaked Deploy-Hook URL triggers arbitrary
  rebuilds; a leaked `BYPASS_TOKEN` lets anyone purge tags. Both MUST stay outside the repo and be
  revocable (FR-014). Mitigation: secrets-by-name boundary (`watch/secrets.ts`); never logged.

- **Not redefining adjacent features.** The watcher consumes `GitProvider.verifyWebhook` (§35),
  the `DeployTarget` host primitives (§15.3), and the cache `dataVersion` (§10). Risk: drift if
  those contracts change. Mitigation: import them as types from `@ever-zero/core`; contract tests pin
  the seam shape; this plan adds **no** new method to `GitProvider`/`DeployTarget` beyond the
  watch-edge surface those plugins already implement.

## Progress

- [ ] Spec read; all FR/NFR/CON traced to §15.3/§15.4/§8.1/§62/§24.5/§10/§35 or a constitution principle
- [ ] Phase 0 research complete (`research.md`) — 9 decisions with rationale + alternatives
- [ ] Constitution Check passed (Principles 1, 2, 4, 8, 11 explicitly honored; no vendor edge in core)
- [ ] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [ ] `WatchEdge` decision interface contracted; "same decision, different transport" proven by ≥2 adapters
- [ ] Content-only ⇒ revalidate (no build) and structural ⇒ Deploy-Hook (re-bake) proven against Table 39
- [ ] Invalidation precision proven (keys off `dataVersion`; not a blanket purge)
- [ ] Reconciler proven to self-heal a dropped webhook (HEAD-SHA vs last-rendered-SHA)
- [ ] Both secrets guarded and kept outside the data repo; webhook verified before any action
- [ ] Re-render determinism + stable-URL invariants asserted (same `(intent, data-version, seed)`)
- [ ] No render-tier / GitProvider / DeployTarget behavior redefined; no new vendor dependency in core
- [ ] Six `[NEEDS CLARIFICATION]` items routed to Governance before implementation
```
