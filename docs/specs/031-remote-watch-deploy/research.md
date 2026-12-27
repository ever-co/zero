# Phase 0 Research — Local preview + remote watches the data repo

**Feature**: `031-remote-watch-deploy` · **Plan**: ./plan.md · **Spec**: ./spec.md

All decisions are grounded in the design doc: §15.3 (deployment
targets; the two-mode posture), §15.4 (the watcher decision table — Table 39; the two secrets to
guard), §8.1 ("The signal also travels outward"), §62/Table 33 (`0 dev` local-only; `0 watch`),
§24.5 (the two footer URLs), §10 (render tiers / cache keys — revalidate by data-version), §35/§72.1
(the GitProvider `webhooks` capability), and the design. Nothing here is invented; genuine gaps are marked
`[NEEDS CLARIFICATION]`.

---

## D1 — Trigger & verification: GitHub `push` webhook, verified via the existing GitProvider seam

**Decision.** The watcher's trigger is the **data repo's** GitHub `push` webhook. Its payload
carries the **added / modified / removed** file list, which the watcher reads to compute which
routes a diff touches. Every incoming webhook is **verified** (HMAC) via the existing
`GitProvider.verifyWebhook(headers, body)` capability **before** any classify-and-act runs; an
unverifiable payload is rejected and never acted on.

**Rationale.** §15.4: "The trigger is the data repo's GitHub `push` webhook, whose payload carries
the added / modified / removed file list, so the watcher can compute exactly which routes a diff
touches." Research brief Finding 5 (GitHub fires `push` with the changed-files list). The GitProvider
already advertises a `webhooks` capability with `manageWebhook` (provision) and `verifyWebhook`
(reject unverifiable payloads) — §35/§72.1 and the `008-git-providers` contract. Reusing that seam
satisfies FR-003 and FR-015 without adding new crypto here.

**Alternatives considered.** `repository_dispatch` (external → a GitHub Action in the data repo) —
research brief Finding 6 calls this the *inverse* path, useful if Ever Zero wants the watch logic to run
as an Action instead of a hosted receiver. Kept as a **transport option** for the VPS/self-hosted
case, not the default. Vercel *platform* webhooks (`deployment.succeeded`) — research brief Finding 7:
these are *outbound* observability events, distinct from the inbound trigger; rejected as the trigger.

---

## D2 — Diff classification: the rule that realizes Table 39

**Decision.** The classifier maps a verified push's file list to exactly one class:
- **`content`** — only content files under **existing** routes changed.
- **`structural`** — a new route appears, OR `ever.yml` / a kit asset / instructions / skills change,
  OR the committed traffic summary's **hot-set shifts**.
- **`mixed`** — both content and structural files in one push ⇒ **escalates to `structural`** (the
  highest-cost action the diff requires; FR-020).

Ambiguous `.ever/` edits (an instruction/skill that changes *how* existing routes render) default to
**`structural` (re-bake)** for safety.

**Rationale.** §15.4 Table 39 defines the two pure classes verbatim: "Content-only change to existing
routes" and "Structural change (new routes, kit / `ever.yml` / instructions / skills, or a hot-set
shift in the committed traffic summary)." The mixed-escalation and the `.ever/` safety default are
the conservative reading: a stale Tier-0 head baked under old instructions is a correctness bug, so
when in doubt, re-bake.

**Alternatives considered.** Treating every `.ever/` edit as content (cheap revalidate) — rejected:
risks serving a Tier-0 head baked under the old instructions. Treating every push as structural
(always re-bake) — rejected: defeats §15.4's whole point ("it does not blindly rebuild") and
Principle 4 (cache-first).

**Open.** `[NEEDS CLARIFICATION]` the exact `.ever/` threshold rule and whether a mixed commit also
fires per-route revalidation *alongside* the rebuild (research brief "Threshold for re-bake vs.
revalidate"; "Mixed-commit policy").

---

## D3 — Action dispatch: `content ⇒ revalidate`, `structural ⇒ rebake`, keyed off `dataVersion`

**Decision.** The watcher dispatches a tier-aware action:
- **`content` ⇒ revalidate** — call **on-demand revalidation** (`revalidateTag` by data key /
  `revalidatePath` by route). Only the affected routes re-render **on the next request, globally,
  with no build and no redeploy** (Tier-1 / ISR).
- **`structural` ⇒ rebake** — `POST` a **Deploy Hook** to re-run the build step and re-bake the
  Tier-0 head.

Invalidation **keys off the `dataVersion`** already in the cache key (§10) so a stale tag is
**precise, not a blanket purge**.

**Rationale.** §15.4 Table 39 maps each class to exactly this action and tier. Research brief
Finding 3: on-demand revalidation re-renders WITHOUT a rebuild/redeploy; tag-based is the recommended
granular approach; on trigger the path/tag is marked stale in every region and the **next request**
regenerates globally. Research brief Finding 2: Deploy Hooks are the bridge for a full re-deploy
(explicit "headless-CMS content change" use case). §15.4 caption: invalidation keys off the data
version so a stale tag is precise. Satisfies FR-005, FR-006, FR-007, NFR-002.

**Alternatives considered.** "Always redeploy on any change" — rejected by §15.4 ("it does not blindly
rebuild") and Principle 4. "Blanket cache purge on any push" — rejected: §15.4 requires precision via
the data-version key.

---

## D4 — Granularity mapping: invalidate by data tag, with a coarse fallback

**Decision (proposed; confirm in design).** The watcher invalidates **by data tag**: the runtime
records, at render time, which **data keys** each route is grounded on (a route→data-key dependency
graph), so a changed key maps to the precise set of routes to revalidate. When that dependency graph
is **unknown or stale**, the watcher falls back to a **coarser path/section** invalidation — designed
to **over-invalidate, never under-invalidate** (correctness over precision).

**Rationale.** §10/§15.4: invalidation keys off the data version, and "tag-based revalidation is the
recommended approach for granular control" (research brief Finding 3). But routes are **model-resolved
intents, not a static file tree** (spec edge case; §8), so a data diff does not map 1:1 to paths — the
dependency graph is the bridge. The fallback exists because the graph can be missing on a first deploy
or after a kit change.

**Alternatives considered.** Pure path-based invalidation (file path → route path) — rejected: breaks
for model-resolved routes that aggregate many files. Whole-section purge on every change — rejected:
contradicts "precise, not a blanket purge." `[NEEDS CLARIFICATION]` which is the MVP default (research
brief "Granularity mapping").

---

## D5 — Per-target transport adapters: one `WatchEdge` interface, four transports

**Decision.** The watch edge is **one decision interface** (`WatchEdge`) with a **thin transport
adapter per `DeployTarget`**:
- **Vercel** — a GitHub `push` webhook → {Ever Zero revalidation route | Vercel Deploy Hook}.
- **ever.co** — the control plane is itself the **GitHub App**, watching the data repo natively
  (zero-config, no Deploy-Hook URL to wire).
- **Cloudflare (Worker)** — the Worker's own receiver invalidates **KV** for the affected keys.
- **VPS / container / k8s** — the runtime's own receiver invalidates **Redis / disk** in place.

The **decision of which tier to re-run is identical** on every target; only the transport differs.

**Rationale.** §15.3 per-target text (a/b/c/d) and the closing paragraph: "The data-repo watch is
likewise a runtime feature, not a platform lock-in: it uses Vercel Deploy Hooks / ever.co's GitHub
App where present and the runtime's own webhook receiver otherwise, and the decision of which tier to
re-run is identical on every target." §15.4: "The watch edge is a thin adapter per deploy target …
same decision logic, different transport." Satisfies FR-008, FR-009, FR-010, FR-011, NFR-001,
Principle 8. The adapter rides the **existing** `DeployTarget` provider (§15.3/§N.2) and its resolved
`CacheProvider` (unstorage; KV/Redis/disk) — no new vendor edge.

**Alternatives considered.** A Vercel-only watcher — rejected by §15.3 c/d (portability is a stated
requirement). Baking the decision into each adapter — rejected: violates NFR-001 ("no part of the
decision logic may be baked into a single host adapter").

---

## D6 — Vercel ISR via the Build Output API (Ever Zero owns its revalidation endpoint)

**Decision.** On Vercel, Ever Zero owns its **own** revalidation endpoint via the **Build Output API's ISR
support**, emitted into `ever.output/`, rather than relying on a Next.js app.

**Rationale.** §15.4: "Because Ever Zero emits its own Build-Output-API bundle (`ever.output/`, §62), on
Vercel it owns its revalidation endpoint via the Build Output API's ISR support rather than relying on
a Next.js app — the same custom-solution path Vercel documents for non-Next frameworks." Research brief
Finding 4: ISR works without a framework via the Build Output API (a supported "custom solution").
Satisfies FR-012.

**Alternatives considered.** Shipping a hidden Next.js app to get ISR — rejected: Ever Zero is **not** a
Next.js app (§62); it emits its own Build-Output-API bundle and must own its ISR endpoint to keep the
seam clean.

---

## D7 — Reconciler: HEAD-SHA vs last-rendered-SHA self-heal

**Decision.** A **reconciler** runs on an interval, polls the data repo's **HEAD SHA**, compares it to
the deployed state's **last-rendered SHA**, and — on a mismatch — reconciles the drift by running the
**same classify-and-act path** a webhook would. The deployed state advances its `last-rendered SHA`
only after a re-render/re-bake for that commit is accepted.

**Rationale.** Webhooks can be dropped. Research brief "Open questions / Self-heal": "Is there a
reconciler (poll the data repo's HEAD SHA on an interval, compare to last-rendered SHA) so the remote
can't silently drift from the data repo?" — this feature answers **yes** (FR-016, FR-017). The
GitProvider already exposes `dataVersion(ref)` / `DataVersion { ref, hash }` (§35, `008-git-providers`),
so reading HEAD is a seam reuse.

**Alternatives considered.** No reconciler (trust webhooks) — rejected: a single dropped delivery
causes silent, indefinite drift. A full re-bake on every interval — rejected: wasteful; the reconciler
only acts on a **SHA mismatch** and then takes the cheapest correct action via the classifier.

**Open.** `[NEEDS CLARIFICATION]` the polling interval and where the reconciler runs (host cron /
ever.co control-plane job / in-runtime timer) — not specified in the doc.

---

## D8 — Secrets: the two secrets to guard, by name, outside the repo

**Decision.** Two secrets are handled by name through the secrets provider and kept **outside** the
data repo:
1. The **revalidation route's `BYPASS_TOKEN`** — guards the endpoint so only an authenticated push can
   purge a tag; an unauthenticated request is rejected.
2. The **Deploy-Hook URL** — itself a secret (a revocable token; no other auth needed).

Neither is ever committed alongside the content it protects.

**Rationale.** §15.4 "Two secrets to guard": "The revalidation route is guarded by a secret /
`BYPASS_TOKEN` so only an authenticated push can purge a tag; the Deploy-Hook URL is itself a secret
(treat it as a revocable token, no other auth needed). Both live outside the data repo, never committed
alongside the content they protect." Research brief Finding 2 (the Deploy-Hook URL is a secret;
revocable). Satisfies FR-013, FR-014, NFR-005, Principle 1.

**Alternatives considered.** Storing either secret in `ever.yml` for convenience — rejected by
Principle 1 and §15.4. Adding bespoke auth in front of the Deploy Hook — rejected: the URL *is* the
auth; treat-as-token + revoke is the documented model.

---

## D9 — Idempotency & ordering

**Decision.** Processing the same head SHA more than once (a redelivered webhook **and** a reconciler
pass) is **idempotent** — no double effect. Out-of-order deliveries converge on the **latest** SHA (the
reconciler is the convergence backstop). The watcher **tolerates** the host auto-cancelling duplicate
in-flight Deploy-Hook builds.

**Rationale.** Research brief Finding 2: "Duplicate in-flight triggers auto-cancel." NFR-007 requires
idempotent, convergent processing. The `last-rendered SHA` (D7) is what makes same-SHA reprocessing a
no-op and lets a later SHA supersede an earlier one.

**Alternatives considered.** Strict FIFO queue with at-least-once + dedup only — rejected as
insufficient alone: it doesn't cover *dropped* deliveries, which is why the reconciler (D7) is the
real backstop. A lock that serializes all pushes — kept as an implementation option, not a contract
requirement (the plan defers concurrency mechanics).

---

## D10 — Implementation map (as-shipped): consolidated decision module, runtime-owned types

**Decision (records the shipped layout, additive to the Phase-1 plan).** The watch + re-render
decision layer shipped as a **consolidated module** rather than one file per concern, and its types
are owned by **`@ever-zero/runtime`** (not yet `@ever-zero/core`). The Phase-1 plan listed the *intended*
file split; the implementation collapsed several of those into single files. Both describe the same
behavior — this entry records the mapping so the spec stays aligned with the shipped tree. Nothing
was removed; the planned filenames remain valid as a future refactor target (the `TODO(M0)` markers
in code point at exactly that).

**As-shipped file map (verified against the `ever` monorepo):**

| Planned (plan.md / tasks.md) | As-shipped | Notes |
|---|---|---|
| `packages/runtime/src/watch/classify.ts`, `actions.ts`, `routes-from-diff.ts`, `dependency-graph.ts`, `secrets.ts` | `packages/runtime/src/watch/decision.ts` | One PURE host-independent module: `classify`, `decideAction`, `decide`, the `RouteDependencyGraph` seam, `WatchSecrets`, the path→signal table (`DEFAULT_STRUCTURAL_PATHS`), and the coarse-route fallback. |
| `packages/runtime/src/watch/watcher.ts` | `packages/runtime/src/watch/watcher.ts` | `RuntimeWatcher` (verify-first → `decide` → dispatch via `WatchEdge`), plus the `WatchEdge`/`WatchTarget`/`WatchTransport`/`LastRenderedSha`/`WebhookVerifier`/`WebhookDelivery`/`WatchOutcome` types. |
| `packages/runtime/src/watch/reconciler.ts`, `last-rendered.ts` | `packages/runtime/src/watch/reconciler.ts` | `Reconciler` (`reconcileOnce()` + `pollHead()`, non-reentrant) and `InMemoryLastRenderedSha`; `HeadPoller`/`DiffResolver`/`ReconcilerDeps`/`ReconcileResult`. |
| `packages/core/src/watch.ts` (core-owned `WatchEdge` socket) | **not present yet** — types live in `@ever-zero/runtime` | `@ever-zero/core` today exports only `DataVersion` (an opaque `string`) and `DataRepoRef`; it does NOT yet export `GitProvider`/`CacheDriverChoice`/a `WatchEdge` socket. The `contracts/watch-edge.ts` import-from-`@ever-zero/core` is the *target* shape; code carries `TODO(M0)` to move the types to core. |
| `packages/runtime/src/revalidate/route.ts`, `build-output-isr.ts` | **not a runtime module** | Vercel ISR is emitted by `packages/plugins/deploy-vercel/src/build-output.ts` into `.vercel/output/` (Build Output API v3 `config.json` + ISR route rule); the on-demand revalidation HTTP endpoint with the `BYPASS_TOKEN` guard is realized on the hosted platform and via Next.js `revalidateTag`. The `/__ever/revalidate` path is a per-plugin constant (`VERCEL_REVALIDATE_ROUTE`, `CLOUDFLARE_REVALIDATE_ROUTE`, `NODE_REVALIDATE_ROUTE`). |
| `packages/plugins/deploy-*/src/watch-edge.ts` | `packages/plugins/deploy-{vercel,cloudflare,node}/src/watch-edge.ts` + `watch-contract.ts` | `watch-contract.ts` re-exports the ONE `@ever-zero/runtime` decision (referential identity asserted by `no-fork.test.ts`); `watch-edge.ts` supplies only the transport (`createVercelWatchEdge` / `createCloudflareWatchEdge` / `createNodeWatchEdge`). |
| `packages/runtime/test/*.test.ts`, `packages/plugins/deploy-*/test/*.test.ts` | co-located `*.test.ts` next to source | e.g. `packages/runtime/src/watch/decision.test.ts`, `…/watcher.test.ts`, `…/reconciler.test.ts`; `packages/runtime/test/watch-decision.test.ts` + `watch-decision-v2.test.ts`; `deploy-vercel/src/{watch-edge,classify,no-fork}.test.ts`. |

**Runtime export aliasing (verified in `packages/runtime/src/index.ts`).** To avoid colliding with
the runtime's other `classify`/`decide` symbols (audience, placement, codegen), the watch decision is
re-exported from the top-level barrel under namespaced names: `classify → classifyWatch`,
`decideAction → decideWatchAction`, `decide → decideWatch`, `ClassifyOptions → WatchClassifyOptions`,
`StructuralPathRule → WatchStructuralPathRule`, `CacheDriverChoice → WatchCacheDriverChoice`. The
unaliased names are still exported from `packages/runtime/src/watch/index.js`. The deploy-* plugins
re-export the aliased names back to the spec's public names in their `watch-contract.ts`.

**Rationale.** The consolidation keeps the PURE decision in one auditable place (the `no-fork`
guarantee is easiest to assert when there is one module), and runtime-ownership of the types is the
pragmatic intermediate state until `@ever-zero/core` widens its exports (the `TODO(M0)` boundary). The
behavior contracted by §15.4 Table 39, FR-004..FR-008, FR-020, NFR-001 is unchanged.

**Alternatives considered.** Keeping the one-file-per-concern split — deferred, not rejected: the
planned filenames remain the documented refactor target. Moving the types to `@ever-zero/core` now —
deferred to M0 so the watch feature did not have to widen the core's public surface mid-stream.

---

## D11 — Additive hardening seams shipped on top of the contracted behavior

**Decision (records seams added by later hardening, all OPTIONAL and default-preserving).** The
shipped watcher adds the following ADDITIVE seams. Each defaults to the established behavior, so the
§15.4/NFR-001 "same decision" guarantee holds for every existing caller:

- **`ClassifyOptions`** (`{ contentRoot?, structuralPaths? }`) on `classify` / `decide` / each
  `edge.decide(push, options?)` and on `RuntimeWatcherDeps.classifyOptions` / `ReconcilerDeps.classifyOptions`:
  tunes the content-root prefix and the path→signal table without forking the decision logic. Omitting
  it leaves the decision byte-identical to a direct `@ever-zero/runtime` call (FR-008, NFR-001).
- **`DEFAULT_STRUCTURAL_PATHS`** — the frozen, exported default structural-path table (rows for
  `ever.yml`, `ever.yaml`, `.ever/kit/`, `.ever/instructions/`, `.ever/skills/`, `.ever/traffic/`),
  so adapters can INSPECT or EXTEND the policy (`[...DEFAULT_STRUCTURAL_PATHS, …]`) rather than restate it.
- **`treatVerifierErrorAsRejection`** on `RuntimeWatcherDeps` (default `false`): fail-closed hardening —
  when `true`, an EXCEPTION thrown by a brittle `verifyWebhook` is treated as an unverified rejection
  rather than propagated, so a crashing verifier can never let an unverified push through (FR-015).
- **`assertValidPush`** fail-fast structural validation inside `decide()` — a malformed `PushEvent`
  surfaces a clear `TypeError` rather than a downstream `Cannot read properties of undefined`.
- **Non-reentrancy** in `Reconciler.reconcileOnce()` — overlapping calls (a too-eager scheduler)
  coalesce onto the single in-flight pass instead of double-firing the transport or racing the
  `LastRenderedSha` advance (NFR-007).
- **Order-preserving de-dup** in `RuntimeWatcher.act()` before `invalidateKeys` (a tag and a coarse
  path can coincide; re-invalidating the same key twice is wasted transport work) (NFR-007).
- **`InMemoryLastRenderedSha`** — an in-process `LastRenderedSha` the runtime ships so the reconciler
  is usable standalone (the durable backing is host-specific).
- **`isAutoCancelStatus` (409/429) tolerance** + **empty-secret fail-attributably** + **`assertPrecise`
  (refuse a blanket purge)** + **`applyVercelAction`/`applyCloudflareAction`/`applyNodeAction`** dispatch
  helpers on each transport adapter.

**Rationale.** These are defensive/ergonomic additions discovered during hardening; they do not change
the contracted decision, only its robustness and configurability. Documented here so the spec stays
aligned/ahead. Captured as new requirements FR-023..FR-025 / NFR-009 in `spec.md`.

---

## Known gaps / follow-ups (code defects & deferrals observed during alignment — DOCS-ONLY, no code changed)

These are recorded per the docs-only rule; none were fixed in this pass.

- **`0 watch` provisioning is not yet the FR-018 remote provisioner.** `apps/cli/src/commands/watch.ts`
  is a long-lived LOCAL re-render watcher (`TODO(M2)`: "watch content/ + .ever/ + bound DataSources …
  re-render affected routes"); it does NOT yet register the data-repo GitHub `push` webhook + revalidation
  route on a target via `GitProvider.manageWebhook`. There is no shipped `WatchProvisioner` class in the
  framework. The CONTRACT (`contracts/watch-edge.ts` `WatchProvisioner`) and FR-018 describe the intended
  provisioning op; on **ever.co** the provisioning is the native GitHub App (zero-config, feature 026,
  shipped). **Follow-up:** implement the Vercel/VPS `WatchProvisioner.provision` and wire `0 watch` /
  `0 link --watch-data-repo` to call it. (FR-018 is therefore PARTIAL: ever.co done, Vercel/VPS pending.)
- **The runtime ships no `/__ever/revalidate` HTTP handler.** The endpoint contract
  (`contracts/revalidate-route.contract.md`, 401/400/200 + `BYPASS_TOKEN`) is realized today only on the
  **platform** (feature 026) and via per-plugin transport + `revalidateTag`; the framework exposes the
  path as a constant and the `RevalidateAction` shape, not a guarded HTTP route module. **Follow-up:** if
  a framework-owned revalidation route module is wanted (the Phase-1 `revalidate/route.ts`), it remains
  unbuilt — the hosted platform's handlers cover the hosted case.
- **Reconciler diff is a sentinel, not a real compare.** Both the runtime `Reconciler` (via `DiffResolver`)
  and the platform reconciler currently treat a HEAD≠last-rendered drift it cannot diff as STRUCTURAL
  (re-bake) — the platform uses the literal `ever.yml` sentinel path (`RECONCILE_DRIFT_SENTINEL_PATH`).
  This is correct-but-coarse (over-invalidates, never under-invalidates). **Follow-up (`TODO(infra)`):**
  vendor the `GitProvider` `lastRenderedSha..HEAD` compare so a reconciled drift classifies as precisely
  as a webhook would.
- **`@ever-zero/core` has not yet widened its exports.** `DataVersion` is an opaque `string` (not the
  `{ ref, hash }` shape the contracts type via `DataVersion["hash"]`), and `GitProvider`/`CacheDriverChoice`/
  a `WatchEdge` socket are not exported from core. The runtime/plugins carry minimal structural subsets
  with `TODO(M0)` to collapse onto core once it exports them. No behavior gap — only a type-location gap.

## Resolved during implementation (clarifications now answered by shipped code)

- **Deploy-Hook budget / ever.co proxy (CON-002, "Deploy-Hook limit").** RESOLVED for ever.co: the
  hosted edge does NOT consume the user's Vercel Deploy-Hook budget — it re-bakes via the platform's OWN
  internal build trigger (Trigger.dev) rather than a user-owned Deploy Hook URL
  (in the hosted platform). The
  self-hosted Vercel/VPS path still uses a Deploy Hook by name and the per-project cap still applies there.
- **Reconciler ownership (D7, "where it runs").** RESOLVED for ever.co: a control-plane Trigger.dev cron
  job calls the per-pass `reconcile()`. The framework
  runtime stays trigger-agnostic (`reconcileOnce()` is one pass; the host supplies the interval). The
  INTERVAL/cadence remains `[NEEDS CLARIFICATION]`.

---

## Open items routed to Governance (genuine doc gaps)

- **[NEEDS CLARIFICATION] Granularity mapping (D4).** Invalidate by data tag (route→data-key deps
  recorded at render time) vs a coarse path/section fallback when the graph is unknown — which is the
  MVP default? (research brief "Granularity mapping".)
- **[NEEDS CLARIFICATION] Re-bake vs revalidate threshold (D2).** The exact rule for when a `.ever/`
  instruction/skill edit is "structural" enough to fire a Deploy Hook. (§15.4; research brief.)
- **[NEEDS CLARIFICATION] Mixed-commit policy (D2/FR-020).** Whether a content+structural commit also
  fires per-route revalidation alongside the rebuild, or relies on the rebuild alone.
- **[NEEDS CLARIFICATION] Deploy-Hook budget (CON-002).** With a 5-hook/project cap on Vercel Pro,
  does ever.co proxy hooks through its own API for prod+staging+preview? (research brief.)
- **[NEEDS CLARIFICATION] Data-PR previews.** Should a *data-repo* PR spin a preview the watcher
  targets, and does that consume a Vercel preview per data PR? Out of MVP scope. (research brief.)
- **[NEEDS CLARIFICATION] Reconciler interval & ownership (D7).** The polling interval and whether the
  reconciler runs as a host cron, a ever.co control-plane job, or an in-runtime timer — not in the doc.
- **[NEEDS CLARIFICATION] Unit-test runner.** The design doc names no unit-test runner; Vitest is
  chosen for substrate consistency (Appendix L), not from the doc.
```
