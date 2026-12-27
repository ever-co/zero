# Feature Specification: Local preview + remote watches the data repo

**Feature Key**: `031-remote-watch-deploy` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §15.3 (deployment targets — the two-mode posture: `0` renders local previews, the deployed target watches the data repo), §15.4 (data-repo change → re-render, tier-aware, Table 39 the watcher decision table, the two secrets to guard), §8.1 ("The signal also travels outward" — a commit to the data repo is the event the remote watches), §62 / Table 33 (ops CLI — `0 dev` is local preview only; `0 watch` / `0 link --watch-data-repo` provisions the webhook + revalidation route), §24.5 (the `0` TUI footer — local-preview URL vs auto-watched remote URL), §10 (render tiers / cache keys — revalidate by data-version; invalidation keys off the data version already in the cache key), §35 / §72.1 (the GitProvider `webhooks` capability — `manageWebhook` / `verifyWebhook`), §15.3/§37 (the DeployTarget Nitro preset; deploy is a packaging concern). Constitution: Principle 1 (data repo is facts, never code), Principle 2 (Agent is the request handler, generation at request time, not a build-time codegen step), Principle 4 (cache-first; builds reproducible from the repo alone), Principle 8 (everything swappable except the fixed substrate), Principle 11 (stable, crawlable URLs).

## Summary

An Ever Zero app has two distinct roles that this feature keeps separate. The `0` CLI renders **local** previews on the developer's machine (`0 dev`, §62) — the laptop is never the production server. The **deployed target** keeps itself in sync by **watching the data repo**: every commit to the data repo is the publish gesture, and the remote re-renders automatically without anyone re-running `0 dev` remotely.

The mechanism is an Ever Zero-owned **data-repo watcher** that receives the GitHub `push` webhook on the data repo, **classifies the diff**, and picks the cheapest tier-aware re-render path rather than blindly rebuilding (§15.4, Table 39):

- **Content-only change to existing routes →** on-demand revalidation (`revalidateTag` by data key / `revalidatePath` by route): the affected routes re-render **on the next request, globally, with no build and no redeploy** — the Tier-1 / ISR path, and the common case.
- **Structural change** (new routes, a kit / `ever.yml` / instructions / skills change, or a hot-set shift in the committed traffic summary) **→** fire a **Vercel Deploy Hook** (or the target's equivalent) to re-run the build step and re-bake the Tier-0 head — reserved for changes that genuinely need a new immutable artifact.

The watch edge is a **thin adapter per deploy target** (§15.3): on Vercel a GitHub `push` webhook → {revalidation route | Deploy Hook}; on ever.co the control plane is itself the GitHub App and watches the data repo natively (zero-config, no Deploy-Hook URL to wire by hand); on Cloudflare / VPS the runtime's own webhook receiver invalidates its KV / Redis / disk cache and re-renders in place. Same decision logic, different transport. Because webhooks can be dropped, the feature also includes a **reconciler** that polls the data repo's HEAD SHA on an interval and reconciles any drift between the data repo and the last-rendered SHA.

This feature is the **watch + re-render decision layer** and its per-target transport adapters. It does not redefine the render tiers, the cache, the GitProvider, or the DeployTarget — it consumes them: it keys invalidation off the **data version already in the cache key** (§10), uses the GitProvider's `webhooks` capability (§35) for transport, and the DeployTarget's host primitives (§15.3) for the revalidation endpoint and Deploy Hook.

## User Scenarios & Testing

### Primary user story

As an Ever Zero site operator (and as the Agent acting on their behalf), I want the **deployed** site to stay in sync with the data repo automatically — so that publishing is just "push the data repo" (or, in the `0` TUI, accept a data diff and let it push), and the remote re-renders only what changed: a content edit re-renders the touched routes with no rebuild, a structural change re-bakes the Tier-0 head, and a dropped webhook is caught by a reconciler — all without my laptop being the production server and without my having to wire any host-specific plumbing by hand on ever.co.

### Acceptance Scenarios

1. **Given** `0 dev` is running on the developer's machine, **When** the developer edits content and watches the footer, **Then** the **local** preview URL hot-updates, and **the laptop does not become the production server** — local preview and remote serving stay distinct roles (§15.3, §24.5).

2. **Given** a deployed target with the data-repo watch configured, **When** a commit lands on the data repo that changes **only content under existing routes**, **Then** the watcher calls **on-demand revalidation** (`revalidateTag` by the affected data key / `revalidatePath` by route) and the affected routes re-render **on the next request, globally, with no build and no redeploy** (Tier-1 / ISR; §15.4 Table 39).

3. **Given** the same deployed target, **When** a commit introduces a **structural change** — a new route, or a change to `ever.yml` / a kit asset / instructions / skills, or a hot-set shift in the committed traffic summary — **Then** the watcher fires a **Deploy Hook** (`POST` to the project's hook URL) to re-run the build step and re-bake the Tier-0 head (§15.4 Table 39).

4. **Given** a `push` webhook payload carrying the added / modified / removed file list, **When** the watcher classifies the diff, **Then** it computes exactly which routes the diff touches and keys invalidation off the **data version already in the cache key** (§10), so a stale tag is **precise, not a blanket purge** (§15.4 caption to Table 39).

5. **Given** the target is **ever.co**, **When** the operator points ever.co at a data repo and its `ever.yml`, **Then** the platform watches the data repo as its **GitHub App** with **no Deploy-Hook URL to wire by hand** — a commit re-renders affected routes or re-bakes Tier-0 automatically (§15.3 a, §22).

6. **Given** the target is **Vercel**, **When** the deployed project is git-bound to one repo and the **data repo is separate**, **Then** the data repo watches via a GitHub `push` webhook → an Ever Zero revalidation route for content changes or a Vercel Deploy Hook for structural changes — the separate-data-repo bridge Vercel's git-binding requires (§15.3 b).

7. **Given** the target is **Cloudflare (Worker)** or a **VPS / container**, **When** a data-repo `push` arrives, **Then** the **runtime's own webhook receiver** catches it and invalidates the **KV / Redis / disk** cache for exactly the affected keys, re-rendering in place — the watch story is portable, not Vercel-only (§15.3 c/d).

8. **Given** a webhook is **dropped or never delivered**, **When** the reconciler runs on its interval, **Then** it polls the data repo's HEAD SHA, compares it to the last-rendered SHA, and — if they differ — reconciles the drift by triggering the same classify-and-act path as a webhook would, so the remote **cannot silently drift** from the data repo (Open question §15.4 / research brief "Self-heal / missed webhooks").

9. **Given** an incoming request to the revalidation route, **When** the request does not carry the correct secret / `BYPASS_TOKEN`, **Then** the route **rejects** it — only an authenticated push can purge a tag (§15.4 "Two secrets to guard").

10. **Given** the Deploy-Hook URL is itself a secret, **When** it is configured, **Then** it is treated as a **revocable token** (no other auth needed) and is stored **outside the data repo**, never committed alongside the content it protects (§15.4 "Two secrets to guard"; Principle 1).

11. **Given** the same data-repo change, **When** it is processed on Vercel vs Cloudflare vs a VPS vs ever.co, **Then** the **decision of which tier to re-run is identical** on every target — only the transport differs (§15.3 closing paragraph, §15.4).

12. **Given** the `0` TUI footer with a deployed repo, **When** the developer accepts data diffs and they are pushed, **Then** the footer shows **two** URLs whose meanings are distinct — the **local preview** URL and the **auto-watched remote** URL the remote keeps in sync — and pushing re-renders the remote automatically (§24.5).

13. **Given** the operator runs `0 watch` (or `0 link --watch-data-repo`), **When** it executes against the chosen target, **Then** it **provisions** the GitHub `push` webhook on the data repo and the revalidation route on the target (and, where applicable, registers the Deploy Hook), without the operator hand-wiring any of it (§62 / Table 33).

14. **Given** Ever Zero emits its own Build-Output-API bundle (`ever.output/`, §62), **When** it runs on Vercel, **Then** it owns its **own** revalidation endpoint via the Build Output API's ISR support rather than relying on a Next.js app — the custom-solution ISR path Vercel documents for non-Next frameworks (§15.4).

### Edge Cases

- A push touches **both** a content file and a structural file in one commit — the diff is mixed. The watcher must escalate to the **highest-cost** action the diff requires (a structural change present ⇒ Deploy Hook), not silently pick the cheap path. [NEEDS CLARIFICATION: whether a mixed commit also fires per-route revalidation *in addition to* the build, or relies on the rebuild alone — §15.4 specifies the two pure classes but not the mixed escalation policy.]
- A change under `.ever/` is **ambiguous**: an edit to an instruction or skill can change *how* existing routes render without adding a route. The classifier needs a documented rule for whether such a change is "structural" (re-bake) or "content" (revalidate-all-affected). [NEEDS CLARIFICATION: the exact `.ever/` structural-threshold rule — research brief "Threshold for re-bake vs. revalidate".]
- A data diff does **not** map 1:1 to routes — Ever Zero routes are model-resolved intents, not a static file tree. The watcher must either invalidate **by data tag** (every route grounded on a changed key — requiring the runtime to have recorded route→data-key dependencies at render time) or **fall back to a coarser path/section invalidation** when the dependency graph is unknown. [NEEDS CLARIFICATION: which strategy is the MVP default — research brief "Granularity mapping".]
- The **Deploy-Hook limit** (5 hooks/project on Hobby/Pro, 10 on Enterprise) is tight if Ever Zero wants per-environment / per-branch hooks (prod + staging + preview). [NEEDS CLARIFICATION: whether ever.co proxies the hook through its own API so it does not consume the user's Vercel hook budget — research brief "Deploy-Hook limit".]
- Two webhook deliveries for two near-simultaneous pushes arrive while a Deploy-Hook build is **in flight** — Vercel auto-cancels duplicate in-flight triggers, but the watcher must not lose the *later* SHA's revalidations. The reconciler is the backstop.
- A webhook arrives whose **signature does not verify** (wrong/absent HMAC) — it MUST be rejected via the GitProvider's `verifyWebhook` (§35) before any classify-and-act runs; an unverifiable payload is never acted on.
- A **data-repo PR** (not the app repo) is opened — §62 gives every data-repo branch a preview. Whether a data-PR also spins a preview the watcher targets (so content is reviewable before it touches production) is out of MVP scope. [NEEDS CLARIFICATION: data-PR preview environments and whether they consume a Vercel preview per data PR — research brief "Preview environments for data PRs".]

## Requirements

### Functional Requirements

- **FR-001**: The system MUST keep **local preview** and **remote serving** as distinct roles: `0 dev` renders previews on the developer's machine and MUST NOT make that machine the production server; the deployed target MUST keep itself in sync by watching the data repo (§15.3, §24.5, Principle 2).

- **FR-002**: The deployed target MUST treat **a commit to the data repo as the publish event** it watches, and MUST re-render automatically on every such commit — without anyone re-running `0 dev` remotely (§15.3, §8.1).

- **FR-003**: The watcher's trigger MUST be the data repo's GitHub `push` webhook, and the watcher MUST read the payload's **added / modified / removed file list** to compute exactly which routes a diff touches (§15.4).

- **FR-004**: The watcher MUST **classify** each diff and pick a **tier-aware action** rather than blindly rebuilding (§15.4 Table 39).

- **FR-005**: A **content-only change to existing routes** MUST trigger **on-demand revalidation** — `revalidateTag` by data key and/or `revalidatePath` by route — so only the affected routes re-render on the **next request, globally, with no build and no redeploy** (Tier-1 / ISR; §15.4 Table 39).

- **FR-006**: A **structural change** — new routes, an `ever.yml` / kit-asset / instructions / skills change, or a hot-set shift in the committed traffic summary — MUST fire a **Deploy Hook** (`POST` to the project's hook URL) to re-run the build step and re-bake the Tier-0 head (§15.4 Table 39).

- **FR-007**: Invalidation MUST key off the **data version already in the cache key** (§10), so a stale tag is **precise, not a blanket purge**; the watcher MUST NOT purge the whole cache for a single-route content edit (§15.4 caption to Table 39).

- **FR-008**: The watch edge MUST be a **thin adapter per deploy target** behind one common decision interface, so that the **decision of which tier to re-run is identical on every target** and only the transport differs (§15.3 closing paragraph, §15.4, Principle 8).

- **FR-009**: On **ever.co**, the platform MUST watch the data repo natively as its **GitHub App**, so pointing ever.co at a data repo + its `ever.yml` already implies watch-and-re-render with **no Deploy-Hook URL to wire by hand** (zero-config) (§15.3 a, §22).

- **FR-010**: On **Vercel**, because the deployed project is git-bound to exactly one repo, the **separate data repo** MUST watch via a GitHub `push` webhook routed to either an Ever Zero revalidation route (content) or a Vercel Deploy Hook (structural) — bridging Vercel's single-repo git binding (§15.3 b).

- **FR-011**: On **Cloudflare** (Worker) and on a **VPS / container / k8s**, the **runtime's own webhook receiver** MUST catch the data-repo `push` and invalidate the **KV / Redis / disk** cache for the affected keys, re-rendering in place — no vendor required (§15.3 c/d).

- **FR-012**: On Vercel, because Ever Zero emits its **own** Build-Output-API bundle (`ever.output/`, §62), the watcher MUST own its **own revalidation endpoint** via the Build Output API's ISR support, rather than relying on a Next.js app (§15.4).

- **FR-013**: The revalidation route MUST be guarded by a **secret / `BYPASS_TOKEN`** so that only an authenticated push can purge a tag; an unauthenticated request MUST be rejected (§15.4 "Two secrets to guard").

- **FR-014**: The Deploy-Hook URL MUST be treated as a **secret** (a revocable token, no other auth needed). Both the revalidation secret and the Deploy-Hook URL MUST live **outside the data repo** and MUST NEVER be committed alongside the content they protect (§15.4 "Two secrets to guard"; Principle 1).

- **FR-015**: An incoming webhook MUST be **verified** (HMAC signature) via the GitProvider's `verifyWebhook` capability **before** any classify-and-act runs; an unverifiable payload MUST be rejected and never acted on (§35 / §72.1).

- **FR-016**: The system MUST include a **reconciler** that, on an interval, polls the data repo's **HEAD SHA**, compares it to the **last-rendered SHA**, and — on a mismatch — reconciles the drift by running the same classify-and-act path a webhook would, so a **dropped webhook cannot cause silent drift** (research brief "Self-heal / missed webhooks").

- **FR-017**: The system MUST track the **last-rendered SHA** (the data-repo commit the deployed state currently reflects) and advance it only after a re-render/re-bake for that commit has been accepted, so the reconciler has an accurate drift comparison (derived from FR-016).

- **FR-018**: The `0` CLI MUST provide a verb (`0 watch` and/or `0 link --watch-data-repo`) that **provisions** the GitHub `push` webhook on the data repo and the revalidation route on the chosen target (registering the Deploy Hook where applicable), so the operator does not hand-wire the transport (§62 / Table 33). [The CLI verb's user-facing surface is owned by the CLI feature; this feature owns the provisioning operation it invokes.]

- **FR-019**: The `0` TUI footer MUST present the **local preview** URL and, when the repo is deployed, the **auto-watched remote** URL as **two distinct** URLs whose meanings differ, communicating that pushing accepted data diffs re-renders the remote automatically (§24.5).

- **FR-020**: A **mixed** commit (content + structural in one push) MUST escalate to the **highest-cost** action the diff requires — the presence of any structural change forces a Deploy Hook (re-bake), never a silent cheap path (derived from §15.4 two classes; mixed-escalation policy).

- **FR-021**: The re-render the watcher triggers MUST preserve **projection determinism**: for a fixed `(intent, data-version, seed)` the re-rendered output MUST be identical to a build-time render of the same commit — the watcher chooses *when/how* to re-render, never *what* a route renders (Principle 3; consumes the render tiers of §8, does not alter them).

- **FR-022**: The watcher MUST NOT require, write, or read **code** in the data repo: the only repo-side artifact is the committed facts (content + `ever.yml` + `.ever/` + traffic summary) whose `push` it watches; webhook secrets and Deploy-Hook URLs live outside the repo (Principle 1, FR-014).

- **FR-023** (additive — configurable classification policy): The shared classification policy MUST accept an **optional, additive `ClassifyOptions`** (`contentRoot`, `structuralPaths`) on `classify` / `decide` / each `WatchEdge.decide(push, options?)` and on the watcher/reconciler deps, so an operator can tune the content-root prefix and the path→structural-signal table **without forking the decision logic**. Every field MUST be OPTIONAL and MUST default to the established behavior, so an existing `decide(push, deps, secrets)` caller is byte-identical (FR-008, NFR-001). The default structural-path table MUST be exported (frozen) so adapters can inspect/extend it (`DEFAULT_STRUCTURAL_PATHS`). *(As-shipped: `packages/runtime/src/watch/decision.ts`.)*

- **FR-024** (additive — fail-fast malformed push): The decision MUST **fail-fast** with a clear error on a structurally malformed `PushEvent` (missing `headSha` / `files` / a non-array `added`/`modified`/`removed`) rather than throwing an opaque downstream error; a correctly-shaped `PushEvent` always passes (additive — the public types only permit the valid shape). *(As-shipped: `assertValidPush` in `decision.ts`.)*

- **FR-025** (additive — provisioning status & ever.co zero-config): The provisioning operation FR-018 invokes is satisfied **natively on ever.co** by the GitHub App (zero-config, no webhook/Deploy-Hook to wire, shipped). The **Vercel/VPS** `WatchProvisioner.provision` that registers the data-repo `push` webhook via `GitProvider.manageWebhook` and returns `{ webhookId, nativeGithubApp:false, revalidationRoutePath }` is **shipped**: `packages/runtime/src/watch/provisioner.ts` (the `WatchProvisioner`), wired into the CLI via `0 link --watch-data-repo` (`apps/cli/src/commands/link.ts` → `apps/cli/src/watch-provision.ts`). It short-circuits to `nativeGithubApp:true` on `ever.co`, registers the `push` webhook (pointed at the revalidation route, signed by the BYPASS_TOKEN ref) when a host GitProvider webhook manager is resolvable, and degrades creds-free to a `planned:true` PLAN (Principle 8). This requirement records the split so the spec stays aligned with the shipped state without weakening FR-009/FR-018.

### Non-Functional Requirements & Constraints

- **NFR-001 (portable, not platform-locked — Principle 8 / §15.3):** The data-repo watch MUST be a **runtime feature, not a platform lock-in**: it uses Vercel Deploy Hooks / ever.co's GitHub App where present and the runtime's own webhook receiver otherwise. No part of the *decision logic* may be baked into a single host adapter — adapters supply transport only.

- **NFR-002 (cache-first, no rebuild on the common path — Principle 4 / §15.4):** The default and common case (content-only change) MUST re-render **without a build or redeploy** (Tier-1 / ISR). A full rebuild is the exception reserved for structural change; the watcher MUST NOT redeploy for a content edit.

- **NFR-003 (reproducible-from-repo builds — Principle 4):** Any re-bake the watcher triggers MUST build the artifact from the **committed data repo alone** (content + traffic summary) and MUST NOT reach a production database at build time; the same commit re-rendered later MUST be reproducible.

- **NFR-004 (deterministic re-render — Principle 3):** A watcher-triggered re-render MUST produce the **same** projected output as the original for the same `(intent, data-version, seed)`; the watch loop changes *cache freshness*, never the *content* of a route.

- **NFR-005 (secrets by name, outside the repo — Principle 1 / §15.4):** The revalidation `BYPASS_TOKEN` and the Deploy-Hook URL MUST be referenced/handled as secrets resolved through the secrets provider and MUST NOT appear in `ever.yml` or anywhere in the data repo.

- **NFR-006 (stable, crawlable URLs — Principle 11):** Re-rendering MUST preserve the **stable URL space**: a revalidate/re-bake updates the resource *behind* a URL, never changes or breaks the address; routes stay addressable, shareable, and crawlable across re-renders.

- **NFR-007 (idempotent & ordered):** Processing the same `push` (same head SHA) more than once — e.g. a redelivered webhook plus a reconciler pass — MUST be **idempotent** (no double effect), and out-of-order deliveries MUST converge on the latest SHA (the reconciler is the convergence backstop). Duplicate in-flight build triggers may be auto-cancelled by the host; the watcher MUST tolerate that.

- **NFR-008 (TypeScript-first — Principle 12):** The watcher, its per-target adapters, and the reconciler MUST ship as part of the single TypeScript runtime; the classify-and-act decision contract is authoritative and MUST NOT be forked by later Python/Rust runtimes.

- **NFR-009 (defensive robustness — additive):** The shipped watch loop MUST be robust to hostile/duplicate/racing inputs without changing the contracted decision: (a) a verifier that **throws** MAY be treated fail-closed as a rejection via an opt-in flag (`treatVerifierErrorAsRejection`, default `false` to preserve established behavior — FR-015); (b) the reconciler's single-pass entry point MUST be **non-reentrant** (overlapping scheduler calls coalesce onto the in-flight pass, never double-fire the transport nor race the `LastRenderedSha` advance — NFR-007); (c) in-place key invalidation MUST **de-duplicate** coinciding tags/paths order-preservingly before dispatch (NFR-007); (d) a transport MUST **tolerate** a host auto-cancelled duplicate in-flight build (e.g. HTTP 409/429) as success, and MUST **refuse a blanket purge** (a revalidate with empty tags+paths) and **fail attributably** (naming the secret REF, never its value) when a Deploy-Hook secret resolves empty (FR-007, FR-014, NFR-007).

- **CON-001 (consumes existing seams, defines no new vendor edge):** This feature MUST be realized over the **existing** provider seams — the `GitProvider.webhooks` capability for transport (§35, `manageWebhook`/`verifyWebhook`), the `DeployTarget` for host primitives and the Deploy-Hook/ISR mapping (§15.3/§37), and the cache key's `dataVersion` for invalidation precision (§10). It MUST NOT introduce a new vendor dependency into the core; per-target transport lives in plugin adapters.

- **CON-002 (Deploy-Hook budget):** On Vercel the watcher MUST operate within the host's Deploy-Hook cap (5/project Hobby/Pro). [NEEDS CLARIFICATION: whether ever.co proxies hooks through its own API to avoid consuming the user's budget for multi-environment setups.]

### Key Entities

- **Data-repo watcher** — the Ever Zero-owned component that receives a verified `push`, classifies the diff, and dispatches the tier-aware action. The decision logic is host-independent; the transport is supplied by a per-target adapter.

- **Push event** — the GitHub `push` webhook payload: the head SHA, the ref/branch, and the added / modified / removed file list. The watcher reads the file list to compute touched routes (§15.4).

- **Diff classification** — the result of classifying a push: `content` (only content under existing routes), `structural` (new routes / `ever.yml` / kit / instructions / skills / hot-set shift), or `mixed` (escalates to structural). Drives the action choice (§15.4 Table 39).

- **Re-render action** — the chosen tier-aware action: `revalidate` (on-demand revalidation by tag/path — no build) or `rebake` (Deploy Hook → build → new Tier-0 head). One of these per classified push (§15.4 Table 39).

- **Watch-target adapter** — the thin per-deploy-target transport: Vercel (push webhook → revalidation route | Deploy Hook), ever.co (native GitHub App), Cloudflare (Worker receiver → KV invalidation), VPS (own receiver → Redis/disk invalidation). Same decision interface, different transport (§15.3).

- **Revalidation route** — the Ever Zero-owned HTTP endpoint (its own Build-Output-API ISR endpoint on Vercel, §62) that, on an authenticated request, purges the precise tags/paths so the next request re-renders. Guarded by a secret / `BYPASS_TOKEN` (§15.4).

- **Deploy Hook** — the host's build-trigger URL (a revocable secret) the watcher `POST`s to re-run the build and re-bake Tier-0 on a structural change (§15.4).

- **Route→data-key dependency** — the record (captured at render time) of which data keys a route is grounded on, so a changed key maps to the precise set of routes to revalidate; the basis for "precise, not blanket" invalidation (§10; granularity open question).

- **Reconciler** — the interval poller that compares the data repo's HEAD SHA to the last-rendered SHA and reconciles drift from missed webhooks via the same classify-and-act path (research brief; §15.4 open question).

- **Last-rendered SHA** — the data-repo commit the deployed state currently reflects; advanced after a successful re-render/re-bake; the reconciler's drift baseline.

- **Watch secrets** — the two secrets to guard: the revalidation `BYPASS_TOKEN` and the Deploy-Hook URL; both live outside the data repo (§15.4).

## Out of Scope

- The **render tiers themselves** (Tier-0…Tier-3), the two-layer cache, constrained decoding and projection — owned by the runtime/render features (§8, §9, §10). This feature *consumes* the tiers and the cache key; it does not define them.
- The **GitProvider** implementation (data-plane/control-plane, `manageWebhook`/`verifyWebhook`) — owned by `008-git-providers`. This feature *uses* the `webhooks` capability; it does not implement Git hosts.
- The **DeployTarget** Nitro presets and tier→host mappings — owned by `010-deploy-targets`. This feature *uses* the target's revalidation/ISR and Deploy-Hook primitives; it does not implement deploy presets.
- The **`0 dev` local renderer** and the **`0` TUI footer** rendering — owned by the CLI/console features (§62, §24.5). This feature defines the *provisioning operation* (`0 watch`) and the *two-URL semantics* the footer must convey, not the CLI/TUI surface.
- The **self-improvement loop** and traffic-summary computation (§13/§8.1) — owned by their features. This feature only *reacts to* a committed traffic-summary change as a structural signal.
- **ever.co's hosted control-plane** internals (the GitHub App registration, the multi-tenant proxy) — the hosted platform; this feature defines the adapter seam ever.co satisfies, not its hosted implementation.
- The **HOW**: choice of webhook-receiver library, the exact diff-classification heuristics' tuning, the reconciler's polling interval, queue/concurrency mechanics — deferred to the plan/research.

## Implementation Status (as-shipped; additive cross-reference, no requirement removed)

This section records where each part lives in the shipped `ever` monorepo and the `platform` repo so
the spec stays aligned with the code. Filenames differ from the Phase-1 plan's intended split (the
decision layer was consolidated); see `research.md` D10 for the full plan→shipped file map. Nothing
is removed — the planned filenames remain the documented refactor target (`TODO(M0)`).

- **Shared decision (FR-004..FR-008, FR-020, FR-023, FR-024, NFR-001):** `packages/runtime/src/watch/decision.ts` — the ONE pure `classify` / `decideAction` / `decide`, the `DEFAULT_STRUCTURAL_PATHS` table, the `RouteDependencyGraph` seam, the coarse-route fallback. Re-exported from the runtime barrel as `classifyWatch` / `decideWatchAction` / `decideWatch`. Tests: `decision.test.ts`, `packages/runtime/test/watch-decision{,-v2}.test.ts`.
- **Runtime watcher (FR-002, FR-003, FR-015, FR-017, NFR-007, NFR-009):** `packages/runtime/src/watch/watcher.ts` — `RuntimeWatcher` (verify-first → `decide` → dispatch via `WatchEdge`), the `WatchEdge`/`WatchTarget`/`WatchTransport`/`LastRenderedSha`/`WebhookVerifier`/`WebhookDelivery`/`WatchOutcome` types. Test: `watcher.test.ts`.
- **Reconciler (FR-016, FR-017, NFR-007):** `packages/runtime/src/watch/reconciler.ts` — `Reconciler` (`reconcileOnce()` + `pollHead()`, non-reentrant), `InMemoryLastRenderedSha`, `HeadPoller`/`DiffResolver`. Test: `reconciler.test.ts`.
- **Per-target transport adapters (FR-008, FR-010, FR-011, FR-012, NFR-001):** `packages/plugins/deploy-{vercel,cloudflare,node}/src/watch-edge.ts` (transport) + `watch-contract.ts` (re-exports the ONE runtime decision; referential identity asserted by `deploy-vercel/src/no-fork.test.ts`). The Cloudflare/Node edges apply a content revalidate via `invalidateKeys` against KV/Redis/disk; Vercel posts to its own revalidation route / Deploy Hook.
- **Vercel ISR emission (FR-012):** `packages/plugins/deploy-vercel/src/build-output.ts` — emits the Build Output API v3 tree under `.vercel/output/` (a `config.json` route table with an ISR/data-cache rule), not a Next.js app. The `/__ever/revalidate` path is the per-plugin constant `VERCEL_REVALIDATE_ROUTE` (with `CLOUDFLARE_REVALIDATE_ROUTE` / `NODE_REVALIDATE_ROUTE`).
- **ever.co transport, revalidation route, reconciler, last-rendered, provisioning (FR-009, FR-013, FR-016, CON-002):** the hosted control plane has the single GitHub-App push endpoint (verify → resolve tenant → decide+act), a watch edge (delegates `decide()` to framework 031, transport = revalidate via `revalidateTag` / re-bake via the platform's **own internal build trigger**, not a user Deploy Hook), a revalidate dispatcher, a reconciler cron, and a last-rendered store.
- **Watch provisioning (FR-018, FR-025):** `packages/runtime/src/watch/provisioner.ts` — the `WatchProvisioner.provision()` that registers the data-repo `push` webhook via `GitProvider.manageWebhook` (§35), wires the target's revalidation route, records the Deploy-Hook (re-bake) leg, and returns `{ webhookId, nativeGithubApp, revalidationRoutePath, deployHookRegistered, planned, receiverUrl }`. Wired into the CLI as `0 link --watch-data-repo` (`apps/cli/src/commands/link.ts` → the `apps/cli/src/watch-provision.ts` bridge, which maps `deployTargetType`→`WatchTarget` and resolves the secret REFs by name). ever.co short-circuits to the native GitHub App (`nativeGithubApp:true`, zero-config); creds-free (no resolvable host webhook manager — the CLI's local git floor has no control-plane) it returns a `planned:true` PLAN, never a silent fake (Principle 8). Test: `apps/cli/test/commands/link-watch-provision.test.ts` drives the REAL command against a fake GitProvider. The long-lived LOCAL re-render watcher `apps/cli/src/commands/watch.ts` (`TODO(M2)`) is a distinct dev-preview verb, unchanged.
- **Consumed-not-redefined types:** `@ever-zero/core` exports `DataVersion` (an opaque `string`) and `DataRepoRef`; it does **not yet** export `GitProvider` / `CacheDriverChoice` / a `WatchEdge` socket (the `contracts/watch-edge.ts` import-from-core is the M0 target). The runtime/plugins carry minimal structural subsets until core widens its exports.

## Review & Acceptance Checklist

- [ ] Local preview (`0 dev`) and remote serving (watch) are kept as **distinct roles**; the laptop is never the production server.
- [ ] The watcher **classifies the diff** and is **tier-aware** — content-only ⇒ revalidate (no build); structural ⇒ Deploy Hook (re-bake) — matching §15.4 Table 39.
- [ ] Invalidation is **precise** (keys off the `dataVersion` in the cache key), not a blanket purge.
- [ ] The watch edge is **portable**: one decision interface, a thin transport adapter per target (Vercel / ever.co / Cloudflare / VPS), with **identical decision logic** everywhere.
- [ ] ever.co is **zero-config** (native GitHub App, no Deploy-Hook URL to wire); Vercel bridges the separate data repo via a `push` webhook.
- [ ] Both **secrets** are guarded and live **outside the data repo** (revalidation `BYPASS_TOKEN`; Deploy-Hook URL as a revocable token).
- [ ] Webhooks are **verified** (`verifyWebhook`) before any action; a bad signature is rejected.
- [ ] A **reconciler** exists so a dropped webhook cannot cause silent drift (HEAD-SHA vs last-rendered-SHA).
- [ ] The footer conveys **two distinct URLs** (local preview vs auto-watched remote).
- [ ] Re-render preserves **projection determinism** and **stable URLs**; the data repo stays **code-free**.
- [ ] No render-tier, GitProvider, or DeployTarget behavior is redefined here — only consumed.
- [ ] Constitution Principles 1, 2, 4, 8, 11 are explicitly honored; no new vendor edge in the core.
- [ ] All `[NEEDS CLARIFICATION]` items are listed below and are genuine gaps, not avoidable omissions.

## Clarifications

- [NEEDS CLARIFICATION: **Granularity mapping.** Does the watcher invalidate by **data tag** (every route grounded on a changed key — requiring the runtime to record route→data-key dependencies at render time), or fall back to a **coarser path/section** invalidation when the dependency graph is unknown? §15.4 keys off the cache's data-version but does not fix the route-resolution strategy for model-resolved (non-file-tree) routes.]
- [NEEDS CLARIFICATION: **Re-bake vs revalidate threshold.** What exactly counts as "structural" enough to fire a Deploy Hook? A new top-level section is clear; an edit to an instruction/skill under `.ever/` is ambiguous (it can change *how* existing routes render). Needs a documented rule (§15.4, research brief).]
- [NEEDS CLARIFICATION: **Mixed-commit policy.** §15.4 specifies two pure classes; the escalation policy for a commit that is both content and structural (FR-020 assumes "escalate to structural") — and whether per-route revalidation also fires alongside the rebuild — is not stated in the doc.]
- [NEEDS CLARIFICATION: **Deploy-Hook budget.** With a 5-hook/project cap on Vercel Pro, does ever.co proxy hooks through its own API to avoid consuming the user's budget for prod+staging+preview (CON-002, research brief)?] — **RESOLVED for ever.co (shipped):** the hosted edge re-bakes via the platform's OWN internal build trigger (Trigger.dev `triggerInternalBuild`), NOT a user-owned Vercel Deploy Hook, so it consumes **none** of the user's hook budget (research D10/"Resolved"). The self-hosted Vercel/VPS path still uses a by-name Deploy Hook and the per-project cap still applies there.
- [NEEDS CLARIFICATION: **Data-PR previews.** Should a *data-repo* PR also spin a preview deployment the watcher targets (so content is reviewable before it touches production), and does that consume a Vercel preview per data PR? Out of MVP scope; routed to Governance (research brief).]
- [NEEDS CLARIFICATION: **Reconciler interval & ownership.** The polling interval and whether the reconciler runs as a host cron, a ever.co control-plane job, or an in-runtime timer is not specified by the doc; chosen in the plan, not from the design text.] — **Ownership RESOLVED for ever.co (shipped):** the reconciler runs as a control-plane Trigger.dev cron job calling the per-pass `reconcile()`; the framework runtime stays trigger-agnostic (`Reconciler.reconcileOnce()` is one pass, the host supplies the interval). The **interval/cadence** itself remains open.
