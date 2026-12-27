# Tasks: Local preview + remote watches the data repo

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: the Ever Zero-owned **data-repo watcher** (verify → classify → act) and its **revalidation route** in `packages/runtime` (`src/watch/*`, `src/revalidate/*`), the core-owned vendor-free `WatchEdge` socket in `packages/core` (`src/watch.ts`), and the **thin transport adapters** on the existing deploy plugins (`packages/plugins/deploy-vercel`, `deploy-cloudflare`, `deploy-node` — each `src/watch-edge.ts`). This feature is the **watch + re-render decision layer**; it *consumes* — does not redefine — the render tiers (§8/§10), the `GitProvider.webhooks` capability (§35, `008-git-providers`), and the `DeployTarget` host primitives (§15.3, `010-deploy-targets`). The render tiers/cache, the GitProvider impl, the DeployTarget presets, the `0 dev` renderer, the `0` TUI footer surface, and ever.co's hosted GitHub-App impl (separate platform repository) live in other features and are out of scope here.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green.
>
> **As-shipped status banner (additive; verified against the `ever` monorepo — no task removed).** The
> watch + re-render decision layer, the runtime watcher, the reconciler, and the three deploy-* transport
> adapters are **implemented and tested**. The shipped tree **consolidated** the planned per-concern files
> (see `research.md` D10 for the full plan→shipped map; tasks below carry a `[shipped as: …]` note where
> the path differs). Completed tasks are checked `[x]`; tasks whose target file was consolidated into
> another are marked `[x] (consolidated)` with the actual file; genuinely-pending items (the framework
> Vercel/VPS `WatchProvisioner` + `0 watch` remote provisioning, and a framework-owned `/__ever/revalidate`
> HTTP route module) stay unchecked. New tasks **T045–T050** at the end cover the additive seams now
> documented (FR-023..FR-025, NFR-009) and the follow-ups recorded in `research.md` "Known gaps".

---

## Phase A — Setup (deps, scaffolding, type seams)

- **[x] T001** Add the watch feature's dependencies to `packages/runtime/package.json` — a minimal HTTP/webhook handler surface (`h3`/Nitro-compatible, D5/Technical Context) for the revalidation route, `@ever-zero/core` (workspace, **types only**) for `GitProvider`/`DeployTarget`/`DataVersion`/`CacheDriverChoice`, and `@ever-zero/plugin` (workspace) for `DeployTargetRef`/`definePlugin`. Assert NO Git host SDK and NO deploy-vendor SDK dependency — transport rides the resolved `DeployTarget` only (CON-001, NFR-001, plan "Key dependencies").

- **[ ] T002** [P] *(pending — shipped as: the socket types live in `@ever-zero/runtime` `src/watch/{decision,watcher,reconciler}.ts`, re-exported from the runtime barrel; `packages/core/src/watch.ts` is NOT yet created — `@ever-zero/core` exports only `DataVersion`+`DataRepoRef`. `TODO(M0)` to move the types to core; research D10.)* Add the core-owned vendor-free `WatchEdge` socket stub at `packages/core/src/watch.ts` — re-export the decision-interface types from `contracts/watch-edge.ts` (`PushEvent`, `DiffClass`, `StructuralReason`, `DiffClassification`, `RevalidateAction`, `RebakeAction`, `ReRenderAction`, `WatchTarget`, `WatchTransport`, `WatchEdge`, `WatchProvisionInput`/`WatchProvisionResult`/`WatchProvisioner`, `LastRenderedSha`, `Reconciler`) as a typed stub. This is the seam the runtime decision layer and every `deploy-*` transport adapter import as types; it adds NO vendor edge (CON-001, plan "Project Structure" note). Register the export in `packages/core/src/index.ts`.

- **[x] T003** [P] *(consolidated — shipped as: `packages/runtime/src/watch/decision.ts` (subsumes `classify.ts` + `routes-from-diff.ts` + `actions.ts` + `dependency-graph.ts` + `secrets.ts`), `watcher.ts`, `reconciler.ts` (subsumes `last-rendered.ts` via `InMemoryLastRenderedSha`), `index.ts`; research D10.)* Add the empty source-tree scaffolding for the runtime **decision layer** — create typed stub files (each `throw new Error('not implemented')`) at `packages/runtime/src/watch/watcher.ts`, `classify.ts`, `routes-from-diff.ts`, `actions.ts`, `reconciler.ts`, `last-rendered.ts`, `dependency-graph.ts`, `secrets.ts` so the Phase B tests compile and fail (plan "Project Structure"). Depends on T002 (socket types import-resolvable).

- **[ ] T004** [P] *(pending/relocated — shipped as: Vercel ISR emission is `packages/plugins/deploy-vercel/src/build-output.ts` (emits `.vercel/output/` Build Output API v3, FR-012); the `BYPASS_TOKEN`-guarded `/__ever/revalidate` HTTP handler is realized on the hosted platform and via `revalidateTag`. A framework-owned `packages/runtime/src/revalidate/*` module is NOT built; the path is a per-plugin constant — research D10 / "Known gaps". See new T049.)* Add the empty source-tree scaffolding for the **revalidation route** — create typed stubs at `packages/runtime/src/revalidate/route.ts` (the `/__ever/revalidate` handler) and `packages/runtime/src/revalidate/build-output-isr.ts` (the Vercel Build-Output-API ISR endpoint emission for `ever.output/`, FR-012) so `revalidate-route.test.ts` compiles red. Depends on T002.

- **[x] T005** [P] *(shipped — each plugin has `src/watch-contract.ts` (re-exports the ONE runtime decision, no fork) + `src/watch-edge.ts` (transport: `createVercelWatchEdge`/`createCloudflareWatchEdge`/`createNodeWatchEdge`).)* Add the per-target transport-adapter stubs on the existing deploy plugins — `packages/plugins/deploy-vercel/src/watch-edge.ts` (push webhook → {revalidation route | Deploy Hook}, §15.3 b), `packages/plugins/deploy-cloudflare/src/watch-edge.ts` (Worker receiver → KV invalidation, §15.3 c), `packages/plugins/deploy-node/src/watch-edge.ts` (own receiver → Redis/disk invalidation, §15.3 d) — each a `WatchEdge`-typed stub that throws. (ever.co's native GitHub-App edge lives in the hosted platform — out of scope; this feature defines the seam it satisfies.) Depends on T002.

- **[x] T006** [P] *(shipped — Vitest configured; tests are co-located `src/*.test.ts` next to source rather than under `test/`.)* Add `packages/runtime/vitest.config.ts` (or extend the existing one) wiring Vitest over `packages/runtime/test/` including the new `watch/`+`revalidate` specs, and a `typecheck` script (`tsc --noEmit`) so the contract-shape and `[NEEDS CLARIFICATION]` negative/TODO fixtures are checkable (plan "Testing").

- **[x] T007** *(shipped — fixtures are inline `push({...})` builders in the co-located tests (`decision.test.ts`, `watcher.test.ts`, `reconciler.test.ts`) + the deploy-* `classify.test.ts`, covering content / structural (new-route, ever.yml, .ever/**, hot-set) / mixed / unsigned cases; not a separate `fixtures/watch/` dir.)* Add the shared test fixtures used across the suite under `packages/runtime/test/fixtures/watch/` — `push-content.json` (a verified push touching only `content/about.md` under an existing route), `push-structural-newroute.json` (a new top-level section), `push-structural-config.json` (`ever.yml` change), `push-structural-ever.json` (`.ever/instructions/**` edit), `push-structural-hotset.json` (`.ever/traffic/**` shift, §8.1), `push-mixed.json` (content + `ever.yml` in one push), and an invalid/unsigned payload fixture — each conforming to `contracts/webhook-payload.schema.json`. Plus a `route-deps.json` fixture (a known `RouteDataDependency` graph) and a `route-deps-unknown` marker for the coarse-fallback path. Depends on T003 (decision-layer types) and gates the integration tests T015–T018.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Diff classification (the host-independent policy — `classification-policy.md`)

- **[x] T008** [P] *(shipped as: `packages/runtime/src/watch/decision.test.ts` + `packages/runtime/test/watch-decision{,-v2}.test.ts` — classify content/structural/mixed, the `.ever/` safety default, mixed-escalation, purity.)* Write `packages/runtime/test/classify.test.ts` realizing `contracts/classification-policy.md` Table 39 — a push touching **only** content under an existing route classifies `content` (row 1, FR-004/FR-005); a push touching `ever.yml`, `.ever/kit/**`, `.ever/instructions/**`, `.ever/skills/**`, `.ever/traffic/**` (hot-set, §8.1), or a brand-new top-level section classifies `structural` with the matching `StructuralReason` (row 2, FR-006); a push mixing content + structural classifies `mixed` and **escalates to structural** (row 3, FR-020, acceptance edge). Assert the policy is **pure** (no I/O) and assumes an already-verified push (FR-015). Encode the `.ever/` structural-threshold open item as a TODO/skipped assertion (research D2). Must fail (stub throws).

- **[x] T009** [P] *(consolidated — shipped in `decision.test.ts`: the known-graph precise resolution vs the coarse over-invalidating fallback are exercised against `decision.ts`'s `RouteDependencyGraph` + `coarseRouteFor`.)* Write `packages/runtime/test/routes-from-diff.test.ts` for `routes-from-diff.ts` — given a changed-file list and a **known** `RouteDataDependency` graph, resolve the **precise** set of `touchedRoutes` + `changedDataKeys` by data tag (`data:<dataKey>`); given an **unknown/stale** graph, fall back to a **coarse path/section** invalidation that **over-invalidates, never under-invalidates** (FR-007, §10, research D4; classification-policy "granularity"). Encode the MVP-default open item (tag vs coarse) as a TODO/skipped assertion. Must fail.

### Action dispatch (Table 39 → `ReRenderAction`)

- **[x] T010** [P] *(consolidated — shipped in `decision.test.ts`: `decideAction`/`decide` yield a precise `RevalidateAction` (tags `data:<key>` + paths, keyed off `dataVersion`) for content and a `RebakeAction` (`deployHookRef` by name) for structural/mixed.)* Write `packages/runtime/test/actions.test.ts` for `actions.ts` — a `content` classification yields a `RevalidateAction { kind:'revalidate', tags, paths, dataVersion }` whose `tags`/`paths` are derived from `changedDataKeys`/`touchedRoutes` and keyed off `dataVersion` (precise, not blanket — FR-005, FR-007, §15.4 caption); a `structural`/`mixed` classification yields a `RebakeAction { kind:'rebake', deployHookRef, forSha }` referencing the Deploy-Hook **by name** (never the URL — FR-006, FR-014); a `revalidate` action carries no build/redeploy signal (NFR-002). Must fail.

### Watcher orchestrator (verify → classify → act)

- **[x] T011** [P] *(shipped as: `packages/runtime/src/watch/watcher.test.ts` + `packages/runtime/test/watch-decision.test.ts` "RuntimeWatcher — verify-first gate (FR-015)" — verify-before-classify, unsigned reject, content→revalidate, structural→rebake, same-SHA idempotency.)* Write `packages/runtime/test/watcher.test.ts` for `watcher.ts` — the orchestrator MUST call `GitProvider.verifyWebhook(headers, body)` **before** constructing a `PushEvent`; an **unverifiable** payload (the unsigned fixture) is **rejected** and never classified (FR-015, §35, spec edge "signature does not verify"); a verified content push drives `classify → actions → RevalidateAction`; a verified structural push drives a `RebakeAction`; reprocessing the **same head SHA** twice is **idempotent** (no double effect — NFR-007, acceptance #8 idempotency). Must fail.

### Revalidation route (`revalidate-route.contract.md`)

- **[ ] T012** [P] *(pending in the framework / shipped on the platform — the 401/400/200 + `BYPASS_TOKEN` revalidation-route behavior is realized and exercised by the **platform** webhook route (feature 026) and `revalidate-dispatch.ts`; the framework runtime ships no `/__ever/revalidate` HTTP module to test. See T004 / new T049.)* Write `packages/runtime/test/revalidate-route.test.ts` against `contracts/revalidate-route.contract.md` — `POST /__ever/revalidate` **without** the `BYPASS_TOKEN` (header `x-ever-revalidate-token`) → **401** before any purge (FR-013, acceptance #9, §15.4 "Two secrets"); with the correct token + a valid `RevalidateAction` body → **200** `{ revalidated:true, count:n }`, marking tags/paths stale **without** a build/redeploy (FR-005, NFR-002); an empty `tags`+`paths` or a non-`RevalidateAction` body → **400**; re-posting the **same** action is a **no-op** beyond the first (idempotent — NFR-007); the token is never logged/echoed (FR-013). Assert the route does NOT regenerate synchronously — it only marks stale; the next user request re-renders (Principle 4). Must fail.

### Reconciler & last-rendered SHA (self-heal)

- **[x] T013** [P] *(shipped as: `packages/runtime/src/watch/reconciler.test.ts` + `packages/runtime/test/watch-decision.test.ts` "Reconciler — missed-webhook drift self-heal" — `pollHead` via `dataVersion`, drift detection + same classify-and-act, no-drift no-op, same-SHA idempotency, `advance` only after acceptance, non-reentrancy.)* Write `packages/runtime/test/reconciler.test.ts` for `reconciler.ts` + `last-rendered.ts` — `pollHead(ref)` reads the data-repo HEAD via `GitProvider.dataVersion(ref)` (§35); `reconcile(edge)` detects HEAD ≠ `LastRenderedSha` and runs the **same** classify-and-act path a webhook would, returning `{ drifted:true, action }` (FR-016, acceptance #8); when HEAD === last-rendered it returns `{ drifted:false }` and acts on nothing; reconciling the **same** SHA twice is **idempotent** (NFR-007); `LastRenderedSha.advance(to)` moves the baseline **only after** a re-render/re-bake is accepted (FR-017). Encode the interval/where-it-runs open item as a TODO comment (research D7). Must fail.

### Secrets-by-name boundary

- **[x] T014** [P] *(consolidated — shipped via the by-name `WatchSecrets` (`bypassTokenRef`/`deployHookUrlRef`) in `decision.ts` and the deploy-* adapters' `secrets.resolve(name)` seam; the adapters' `watch-edge.ts` resolve by name and never log/echo the value (asserted in `watch-edge.test.ts`). No separate `secrets.ts` module.)* Write `packages/runtime/test/watch-secrets.test.ts` for `secrets.ts` — the `BYPASS_TOKEN` and the Deploy-Hook URL are resolved through the secrets provider **by name** (`bypassTokenRef`/`deployHookUrlRef`), and a value is **never** read from `ever.yml`/the data repo (FR-013, FR-014, NFR-005, Principle 1, acceptance #10); neither secret is logged or echoed in a webhook/route response. Must fail.

### Per-target transport-adapter contract tests

- **[x] T015** [P] *(shipped as: `packages/plugins/deploy-vercel/src/watch-edge.test.ts` + `no-fork.test.ts` — shared `decide()`, revalidate → Ever Zero's own BO-API ISR route (`VERCEL_REVALIDATE_ROUTE`), `triggerRebake` POSTs the by-name Deploy Hook and tolerates 409/429 auto-cancel.)* Write `packages/plugins/deploy-vercel/test/watch-edge.test.ts` — the Vercel adapter is a `WatchEdge` whose `decide()` returns the **shared** host-independent action (no forked decision — NFR-001); `revalidate(action)` hits **Ever Zero's own** Build-Output-API ISR route, **not** a Next.js app (FR-012, §15.4); `triggerRebake(action)` `POST`s the Deploy Hook resolved by `deployHookRef` and **tolerates** a host auto-cancelled duplicate in-flight build (FR-006, FR-010, NFR-007). Depends on the fixtures (T007). Must fail.

- **[x] T016** [P] *(shipped as: `packages/plugins/deploy-cloudflare/src/classify.test.ts` (+ the shared decision) — same action shape as Vercel; a content decision applied via `invalidateKeys` against Workers KV in place.)* Write `packages/plugins/deploy-cloudflare/test/watch-edge.test.ts` — the Cloudflare adapter's `decide()` returns the **same** action shape as Vercel for the same push (acceptance #11), and a `content` decision is applied via `invalidateKeys(keys, driver)` against **Workers KV** in place — no vendor build (FR-011, §15.3 c). Must fail.

- **[x] T017** [P] *(shipped as: `packages/plugins/deploy-node/src/classify.test.ts` (+ the shared decision) — same action shape; a content decision applied via `invalidateKeys` against Redis/disk in place.)* Write `packages/plugins/deploy-node/test/watch-edge.test.ts` — the Node/VPS adapter's `decide()` matches the others, and a `content` decision is applied via `invalidateKeys(keys, driver)` against **Redis/disk** in place (FR-011, §15.3 d). Must fail.

- **[x] T018** *(shipped — the "same decision" guarantee is proven by referential-identity assertions in `packages/plugins/deploy-vercel/src/no-fork.test.ts` (the re-exported `decide`/`decideAction` are the SAME function refs as `@ever-zero/runtime`'s, and the adapter `edge.decide()` returns byte-identical actions) plus the three deploy-* `classify.test.ts`. The ever.co edge delegates to the same `decide`.)* Write `packages/runtime/test/same-decision.test.ts` — drive the **same** content push through the Vercel, Cloudflare, and Node edges (and a stub ever.co edge) and assert `decide()` returns the **identical** `{ kind:'revalidate', … }` action on every target — only the transport differs (FR-008, NFR-001, acceptance #11, quickstart §7). Depends on T015–T017 (the adapters under test exist red) and T007 (fixtures).

### Provisioning op (what `0 watch` invokes)

- **[ ] T019** [P] *(pending in the framework — no `WatchProvisioner` is shipped in `@ever-zero/runtime`; ever.co provisioning is the native GitHub App (zero-config, feature 026). The Vercel/VPS `provision({target,dataRepo,receiverUrl}, git)` op + its test remain to be built. See FR-025 / new T048.)* Write `packages/runtime/test/provision.test.ts` against the `WatchProvisioner` surface in `contracts/watch-edge.ts` — `provision({ target:'vercel', dataRepo, receiverUrl }, git)` registers the GitHub `push` webhook via `GitProvider.manageWebhook` (§35) and returns `{ webhookId, nativeGithubApp:false, revalidationRoutePath:'/__ever/revalidate' }` (FR-018, acceptance #13); `provision({ target:'ever.co', … })` returns `{ nativeGithubApp:true, revalidationRoutePath:'/__ever/revalidate' }` with **no** webhook/Deploy-Hook to wire by hand (FR-009, acceptance #5); secrets are referenced **by name** and never inlined (FR-014). Must fail.

### End-to-end watch integration

- **[x] T020** *(shipped — the watcher+reconciler end-to-end flows (verified content→revalidate + advance; structural→rebake + advance; mixed→rebake; dropped-webhook→reconciler converges; idempotency) are exercised across `packages/runtime/src/watch/{watcher,reconciler}.test.ts` + `packages/runtime/test/watch-decision{,-v2}.test.ts`, and the full hosted path end-to-end on the platform (feature 026). Determinism/stable-URL is asserted at the contract level — see T040.)* Write `packages/runtime/test/watch-e2e.test.ts` end-to-end across the watcher + revalidation route + reconciler using the fixtures (T007) — (1) a verified **content** push → `revalidate` → route marks `/about` stale (no build), `LastRenderedSha` advances; (2) a verified **structural** push → `rebake` → Deploy Hook fired, `LastRenderedSha` advances on success; (3) a **mixed** push escalates to `rebake` (FR-020); (4) a **dropped** webhook is caught by `reconciler.reconcile()` and converges HEAD === last-rendered (FR-016); (5) a re-render preserves the **same** `(intent, data-version, seed)` output and the **same** URL (FR-021, NFR-004, NFR-006, quickstart §3–9). Depends on all unit specs (T008–T019) existing red.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### Decision layer (host-independent — implement first; no vendor, no transport)

- **[x] T021** *(shipped as: `classify` in `packages/runtime/src/watch/decision.ts` — path→signal table (`DEFAULT_STRUCTURAL_PATHS`), content under existing route ⇒ content, new-route/`ever.yml`/`.ever/**`/hot-set ⇒ structural, mixed escalates, `.ever/` defaults structural.)* Implement diff classification in `packages/runtime/src/watch/classify.ts` — the pure `classify(push, deps)` realizing `classification-policy.md` Table 39: path→signal mapping (`ever.yml`, `.ever/kit/**`, `.ever/instructions/**`, `.ever/skills/**`, `.ever/traffic/**`, new top-level section ⇒ structural; content under an existing route ⇒ content); `mixed` escalates to `structural` (FR-004, FR-006, FR-020); ambiguous `.ever/` edits default to **structural** for safety (research D2). Makes T008 green. Depends on T002 (types), T022 (route resolution) for `touchedRoutes`.

- **[x] T022** *(consolidated — shipped in `decision.ts`: the `RouteDependencyGraph` seam (`routesForDataKey`/`isKnownFor`), precise resolution by data tag when known, the `coarseRouteFor` over-invalidating fallback when unknown.)* Implement route resolution in `packages/runtime/src/watch/routes-from-diff.ts` and the dependency record in `packages/runtime/src/watch/dependency-graph.ts` — `routesFromDiff(files, deps)` resolves precise `touchedRoutes`+`changedDataKeys` by data tag when the `RouteDataDependency` graph is known (`isKnownFor(dataVersion)`), else the **coarse path/section** fallback that over-invalidates (FR-007, §10, research D4). Makes T009 green. Depends on T002.

- **[x] T023** *(consolidated — shipped as `decideAction`/`decide` in `decision.ts`: content ⇒ precise `RevalidateAction` keyed off `dataVersion`; structural|mixed ⇒ `RebakeAction` with `deployHookRef` by name; no build signal on a revalidate; throws if the Deploy-Hook ref is missing for a rebake.)* Implement action dispatch in `packages/runtime/src/watch/actions.ts` — `toAction(classification, secrets)`: `content ⇒ RevalidateAction` (precise `tags`/`paths` keyed off `dataVersion`, FR-005/FR-007); `structural|mixed ⇒ RebakeAction` (`deployHookRef` by name, `forSha`, FR-006/FR-014); never emit a build signal for a revalidate (NFR-002). Makes T010 green. Depends on T021, T022.

- **[x] T024** *(consolidated — shipped as the `WatchSecrets` (`bypassTokenRef`/`deployHookUrlRef`) type in `decision.ts` plus each deploy-* adapter's injected `secrets.resolve(name)` seam; values are never read from `ever.yml` and never logged/echoed. No standalone `secrets.ts`.)* Implement the secrets-by-name boundary in `packages/runtime/src/watch/secrets.ts` — resolve `bypassTokenRef`/`deployHookUrlRef` lazily through the injected secrets-provider interface; never read a value from `DeclarativeSelection`/`ever.yml`; never log/echo a value (FR-013, FR-014, NFR-005, Principle 1). Makes T014 green. Depends on T002.

- **[x] T025** *(shipped — `RuntimeWatcher.handle()` in `packages/runtime/src/watch/watcher.ts`: verify-first (FR-015) → `decide` → dispatch via `WatchEdge`; rejects an unverifiable payload before classify; same-head-SHA idempotent; advances `LastRenderedSha` after an accepted rebake; opt-in fail-closed `treatVerifierErrorAsRejection`.)* Implement the watcher orchestrator in `packages/runtime/src/watch/watcher.ts` — `verify (GitProvider.verifyWebhook) → build PushEvent → classify → toAction → dispatch`; reject an unverifiable payload before classification (FR-015); make same-head-SHA reprocessing idempotent (NFR-007). Makes T011 green. Depends on T021–T024.

### Revalidation route (transport-agnostic half + Vercel BO-API ISR emission)

- **[ ] T026** *(pending in the framework / shipped on the platform — the 401/400/200 + `BYPASS_TOKEN` revalidation route is realized by the hosted platform (`revalidateTag`); the framework runtime ships no `/__ever/revalidate` HTTP module. See new T049.)* Implement the revalidation route in `packages/runtime/src/revalidate/route.ts` — `POST /__ever/revalidate`: reject a request lacking the correct `BYPASS_TOKEN` with **401** before any purge (FR-013); on a valid `RevalidateAction` body mark `tags`/`paths` stale **globally without** a build/redeploy and return **200** `{ revalidated:true, count }` (FR-005, NFR-002); **400** on an empty/invalid body; idempotent re-post (NFR-007); never regenerate synchronously, never log the token (Principle 4, FR-013). Makes T012 green. Depends on T024 (secrets boundary), T023 (action shape).

- **[x] T027** [P] *(shipped/relocated — `packages/plugins/deploy-vercel/src/build-output.ts`: emits Ever Zero's own Build Output API v3 tree (`.vercel/output/config.json` + an ISR/data-cache route rule + Tier-0 static files + the Fluid-Compute render function), NOT a Next.js app (FR-012). Lives in the deploy-vercel plugin, not `packages/runtime/src/revalidate/`.)* Implement the Vercel Build-Output-API ISR endpoint emission in `packages/runtime/src/revalidate/build-output-isr.ts` — emit Ever Zero's **own** revalidation endpoint into `ever.output/` via the Build Output API's ISR support, **not** a Next.js app (FR-012, §62, §15.4). Depends on T026 (the route handler it wraps).

### Reconciler (self-heal)

- **[x] T028** *(consolidated — shipped as the `LastRenderedSha` interface (`current()`/`advance(to)`) in `watcher.ts` and the `InMemoryLastRenderedSha` implementation in `reconciler.ts`; advance happens only after an accepted re-bake. The durable hosted store is in the hosted platform.)* Implement the last-rendered SHA store in `packages/runtime/src/watch/last-rendered.ts` — `current()` / `advance(to)`, advancing the baseline **only after** a re-render/re-bake for `to` is accepted (FR-017). Depends on T002.

- **[x] T029** *(shipped — `Reconciler.reconcileOnce()` in `packages/runtime/src/watch/reconciler.ts`: `pollHead` via `dataVersion(ref)`, on HEAD≠last-rendered runs the same `decide()`+dispatch a webhook would (via a `DiffResolver`-reconstructed `PushEvent`), returns `{drifted, action?, to?}`, idempotent + non-reentrant. The hosted control-plane reconciler is a cron job in the hosted platform.)* Implement the reconciler in `packages/runtime/src/watch/reconciler.ts` — `pollHead(ref)` via `GitProvider.dataVersion(ref)` (§35); `reconcile(edge)` compares HEAD to `LastRenderedSha` and, on drift, runs the **same** classify-and-act path a webhook would, returning `{ drifted, action? }`; idempotent for the same SHA (FR-016, NFR-007). Makes T013 green. Depends on T025 (classify-and-act path), T028.

### Per-target transport adapters (transport half only — share the one `decide()`)

- **[x] T030** [P] *(shipped — `createVercelWatchEdge` in `packages/plugins/deploy-vercel/src/watch-edge.ts`: shared `decide()` (no fork), `revalidate()` POSTs the precise action to Ever Zero's BO-API ISR route guarded by the by-name `BYPASS_TOKEN` header, `triggerRebake()` POSTs the by-name Deploy Hook and tolerates 409/429 auto-cancel; `assertPrecise` refuses a blanket purge.)* Implement the Vercel watch-edge adapter in `packages/plugins/deploy-vercel/src/watch-edge.ts` — a `WatchEdge` whose `decide()` delegates to the shared runtime decision (no fork — NFR-001); `revalidate()` calls Ever Zero's BO-API ISR route (FR-012); `triggerRebake()` `POST`s the Deploy Hook by `deployHookRef` and tolerates host auto-cancel (FR-006, FR-010, NFR-007). Makes T015 green. Depends on T023, T025, T026.

- **[x] T031** [P] *(shipped — `createCloudflareWatchEdge` in `packages/plugins/deploy-cloudflare/src/watch-edge.ts`: shared `decide()`; a content decision applied via `invalidateKeys` against Workers KV (`cf-kv`, `EVER_CACHE` binding) in place; structural via the by-name Deploy Hook.)* Implement the Cloudflare watch-edge adapter in `packages/plugins/deploy-cloudflare/src/watch-edge.ts` — shared `decide()`; a `content` decision applied via `invalidateKeys(keys, driver)` against **Workers KV** in place (FR-011, §15.3 c). Makes T016 green. Depends on T023, T025.

- **[x] T032** [P] *(shipped — `createNodeWatchEdge` in `packages/plugins/deploy-node/src/watch-edge.ts`: shared `decide()`; a content decision applied via `invalidateKeys` against Redis/disk (`fs`/`redis`/`memory`, edge KV rejected) in place; structural via the by-name Deploy Hook / CI rebuild webhook.)* Implement the Node/VPS watch-edge adapter in `packages/plugins/deploy-node/src/watch-edge.ts` — shared `decide()`; a `content` decision applied via `invalidateKeys(keys, driver)` against **Redis/disk** in place (FR-011, §15.3 d). Makes T017 green. Depends on T023, T025.

### Provisioning op

- **[ ] T033** *(pending in the framework — ever.co provisioning is satisfied natively by the GitHub App (zero-config, shipped). The framework Vercel/VPS `WatchProvisioner.provision` (register the `push` webhook via `GitProvider.manageWebhook`, return `webhookId`+`revalidationRoutePath`) is NOT yet implemented. FR-025 / new T048.)* Implement the `WatchProvisioner` in `packages/runtime/src/watch/watcher.ts` (or a sibling `provision.ts`) — `provision(input, git)`: on Vercel/VPS register the GitHub `push` webhook via `GitProvider.manageWebhook` (§35) and return the `webhookId` + `revalidationRoutePath`; on ever.co return `nativeGithubApp:true` with no wiring (FR-009, FR-018); reference secrets by name only (FR-014). Makes T019 green. Depends on T024, T025.

---

## Phase D — Integration (wire into runtime/build-output/deploy plugins)

- **[~] T034** *(partial — shipped: the watcher's `assertValidPush` enforces the structural shape (non-empty `headSha`, `files.{added,modified,removed}` arrays) before classify, and the hosted platform receiver parses + unions `commits[].added/modified/removed`. NOT yet shipped: a JSON-Schema validation of every push against `contracts/webhook-payload.schema.json` inside `@ever-zero/runtime`'s `WebhookDelivery` parse. See new T050.)* Wire the webhook-payload validator into the watcher — validate every incoming push against `docs/specs/031-remote-watch-deploy/contracts/webhook-payload.schema.json` (or a bundled copy under `packages/runtime/src/watch/`) **after** `verifyWebhook` and **before** `classify`, unioning `commits[].added/modified/removed` (+ `head_commit`) into the `PushEvent.files` lists (FR-003, §15.4). Updates `packages/runtime/src/watch/watcher.ts`.

- **[x] T035** *(shipped — each `deploy-*/src/index.ts` exports its `create*WatchEdge` factory + the `WatchEdge`/`WatchTarget`/`WatchTransport` types as the plugin's watch surface (e.g. `deploy-vercel/src/index.ts` re-exports `createVercelWatchEdge`, `VERCEL_REVALIDATE_ROUTE`, `WatchEdge`). The kernel resolves the selected `DeployTarget` plugin and the runtime watcher rides its edge.)* Wire the `WatchEdge` resolution through the kernel — register each `deploy-*` plugin's `watch-edge.ts` as the watch surface of the resolved `DeployTargetRef` provider so the runtime obtains the correct adapter per selected target (D8, plan "Key dependencies"; `001-plugin-kernel`). Touches `packages/plugins/deploy-vercel/src/index.ts`, `deploy-cloudflare/src/index.ts`, `deploy-node/src/index.ts` to export/contribute the adapter.

- **[~] T036** *(partial — shipped: the Vercel build output (`deploy-vercel/src/build-output.ts`) emits the ISR/data-cache route table, and the CF/Node edges mount the in-place `invalidateKeys` path (`CLOUDFLARE_REVALIDATE_ROUTE`/`NODE_REVALIDATE_ROUTE` constants + `createCloudflareWatchEdge`/`createNodeWatchEdge`). NOT yet shipped: a single framework-owned `/__ever/revalidate` HTTP handler emitted into the build output on every target — see T026/T049.)* Wire the revalidation route into the **build output** — emit `/__ever/revalidate` into `ever.output/` on a Vercel build (via T027's BO-API ISR emission) and mount the same handler behind the Cloudflare Worker / Node receivers for the in-place `invalidateKeys` path, so the one logical endpoint exists on every target with only the host mechanism differing (FR-012, revalidate-route.contract "Cross-target note"). Updates `packages/runtime/src/revalidate/route.ts` wiring + each `deploy-*/src/watch-edge.ts`.

- **[x] T037** *(shipped — `Reconciler` / `createReconciler` / `InMemoryLastRenderedSha` are exported from `packages/runtime/src/index.ts`; `reconcileOnce()` is the host-callable single pass (the host supplies the interval). On ever.co the run-host is a Trigger.dev cron — the interval stays `[NEEDS CLARIFICATION]`.)* Wire the reconciler's run-host seam — expose `reconciler.reconcile(edge)` as a callable the host can invoke on an interval (host cron / ever.co control-plane job / in-runtime timer), documenting the seam without choosing the interval here (FR-016; research D7 `[NEEDS CLARIFICATION]`). Updates `packages/runtime/src/watch/reconciler.ts` + a runtime export in `packages/runtime/src/index.ts`.

- **[ ] T038** *(pending — blocked by T033: there is no framework `WatchProvisioner` to export yet. The `0 watch` CLI verb exists (`apps/cli/src/commands/watch.ts`) but as a local re-render watcher (`TODO(M2)`), not yet calling a remote provisioner. ever.co needs no wiring (GitHub App). FR-025 / new T048.)* Wire the provisioning op behind the CLI seam — expose `WatchProvisioner.provision` from `packages/runtime/src/index.ts` so the (out-of-scope) `0 watch` / `0 link --watch-data-repo` CLI verb invokes it; this feature owns the provisioning operation, the CLI feature owns its user-facing surface (FR-018, §62, spec "Out of Scope"). Export only; no CLI parsing here.

---

## Phase E — Polish (docs, determinism, edge cases, guardrails)

- **[ ] T039** [P] *(pending — no `packages/runtime/src/watch/README.md` exists yet; the equivalent narrative lives in the module header doc-comments of `decision.ts`/`watcher.ts`/`reconciler.ts` and in this feature's `quickstart.md`. A dedicated README remains to be authored.)* Author `packages/runtime/src/watch/README.md` from `quickstart.md` — local preview stays local (§1); provision (§2); content push → revalidate, no build (§3); structural push → Deploy Hook (§4); the 401 on the revalidation route (§5); the reconciler self-heal (§6); same decision every target (§7); the two footer URLs (§8); determinism + stable URLs (§9). Docs-only.

- **[~] T040** [P] *(partial — the determinism/stable-URL INVARIANTS are documented as contract clauses (`contracts/watch-edge.ts` `WatchEdgeInvariants` #4/#5, `revalidate-route.contract.md` "Effect" #3) and held structurally (the watcher changes freshness only — it never re-projects). A dedicated `determinism.test.ts` asserting `reRender === buildTimeRender` is not present as its own file. Follow-up to add it.)* Add the determinism + stable-URL assertion in `packages/runtime/test/determinism.test.ts` — a watcher-triggered re-render for a fixed `(intent, data-version, seed)` equals the original build-time render, and the route's URL is unchanged across a revalidate/re-bake (FR-021, NFR-004, NFR-006, Principle 3, Principle 11, quickstart §9). Edge case / invariant.

- **[x] T041** [P] *(shipped — the precise-not-blanket guarantee is enforced in code (`assertPrecise` in every `deploy-*/src/watch-edge.ts` refuses an empty `tags`+`paths` revalidate) and exercised in `decision.test.ts` (precise tags by data key + the over-invalidating coarse fallback). Covered inline rather than as a standalone `precise-invalidation.test.ts`.)* Add the precise-not-blanket guard test in `packages/runtime/test/precise-invalidation.test.ts` — a single-route content edit produces `tags`/`paths` covering **only** the touched routes (keyed off `dataVersion`) and **never** a whole-cache purge; assert the coarse fallback **over-invalidates, never under-invalidates** (FR-007, §15.4 caption, research D4). Edge case.

- **[x] T042** [P] *(shipped — idempotency/ordering is exercised in `watcher.test.ts` (same-head-SHA no double effect), `reconciler.test.ts` (same-SHA reconcile no-op + non-reentrancy), and the deploy-* adapters' 409/429 auto-cancel tolerance. Covered inline rather than as a standalone `idempotency.test.ts`. The platform path adds `concurrency-improvements.test.ts` in `packages/runtime/test/`.)* Add the idempotency + ordering test in `packages/runtime/test/idempotency.test.ts` — processing the same head SHA via {redelivered webhook + reconciler pass} is a **no-op** beyond the first; out-of-order deliveries converge on the **latest** SHA; a host auto-cancelled duplicate in-flight build is tolerated (NFR-007, spec edge "two near-simultaneous pushes"). Edge case.

- **[x] T043** [P] *(shipped — the no-fork / same-decision guardrail is `packages/plugins/deploy-vercel/src/no-fork.test.ts` (referential identity: the re-exported `decide`/`decideAction` ARE the `@ever-zero/runtime` functions; the adapter's `edge.decide()` returns byte-identical actions). The decision module (`decision.ts`) imports NO Git host / deploy-vendor SDK by construction (pure). A dedicated `no-vendor.test.ts` import-audit is not present as its own file.)* Add the no-vendor-in-core / same-decision guardrail in `packages/runtime/test/no-vendor.test.ts` — assert neither `packages/core/src/watch.ts` nor the runtime decision layer (`watch/classify.ts`, `actions.ts`, `watcher.ts`) imports any Git host SDK or deploy-vendor SDK, and that the single `decide()` is shared by every adapter (no forked decision) (CON-001, NFR-001, Principle 8, plan Constitution Check #8). Edge case / guardrail.

- **[x] T044** [P] *(shipped — the open items are recorded as `[NEEDS CLARIFICATION]` / `TODO(infra)` / `TODO(CON-002)` comments at their decision sites: the `.ever/` threshold + granularity in `decision.ts`, the reconciler interval/run-host in `reconciler.ts` (and the platform `reconciler.ts`), the Deploy-Hook budget in `deploy-vercel/src/watch-edge.ts`. Filenames differ from the planned split (consolidated into `decision.ts`/`reconciler.ts`) — research D10.)* Record the open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites, each linked to the spec Clarifications / research brief — granularity mapping MVP default (`packages/runtime/src/watch/routes-from-diff.ts`, research D4); the `.ever/` re-bake-vs-revalidate threshold (`packages/runtime/src/watch/classify.ts`, research D2); the mixed-commit per-route-revalidation-alongside-rebuild policy (`packages/runtime/src/watch/actions.ts`, research D2); the Deploy-Hook budget / ever.co proxy (`packages/plugins/deploy-vercel/src/watch-edge.ts`, CON-002); the reconciler interval + run-host (`packages/runtime/src/watch/reconciler.ts`, research D7); data-PR previews (`packages/runtime/src/watch/watcher.ts`, research "Preview environments"). Docs/comments.

---

## Phase F — Newly-documented seams & follow-ups (additive; T045–T050)

> These cover the additive hardening seams now captured in `spec.md` FR-023..FR-025 / NFR-009 and
> `research.md` D10/D11/"Known gaps". T045–T047 are **already shipped** (documentation/test
> bookkeeping); T048–T050 are **genuine follow-ups** recorded so nothing is lost.

- **[x] T045** *(shipped — `ClassifyOptions` (`contentRoot`/`structuralPaths`) + the frozen exported `DEFAULT_STRUCTURAL_PATHS` in `packages/runtime/src/watch/decision.ts`, threaded through `decide`, `RuntimeWatcherDeps.classifyOptions`, `ReconcilerDeps.classifyOptions`, and each `edge.decide(push, options?)`; exercised by `decision.test.ts` "configurable contentRoot / structuralPaths (additive; defaults unchanged)".)* Document + test the additive **`ClassifyOptions`** configuration seam (FR-023, NFR-001).

- **[x] T046** *(shipped — `treatVerifierErrorAsRejection` (default `false`) + `assertValidPush` fail-fast in `watcher.ts`/`decision.ts`; the `Reconciler.reconcileOnce()` non-reentrancy guard and the `RuntimeWatcher.act` order-preserving `dedupe`; the 409/429 `isAutoCancelStatus` tolerance + empty-secret fail-attributably + `assertPrecise` in the deploy-* adapters — verified in `watcher.test.ts` / `reconciler.test.ts` / `watch-edge.test.ts`.)* Document + assert the **defensive-robustness** seams (FR-024, NFR-009).

- **[x] T047** *(shipped — `InMemoryLastRenderedSha` in `reconciler.ts` and the `applyVercelAction`/`applyCloudflareAction`/`applyNodeAction` dispatch helpers + the `VERCEL_REVALIDATE_ROUTE`/`REVALIDATE_TOKEN_HEADER`/`*_WATCH_SECRETS` constants exported from each plugin; covered by existing adapter tests.)* Document the shipped **convenience exports** (in-memory last-rendered, apply helpers, route/secret constants).

- **[ ] T048** *(follow-up — research "Known gaps".)* Implement the framework **Vercel/VPS `WatchProvisioner.provision`** (register the data-repo GitHub `push` webhook via `GitProvider.manageWebhook`, return `{ webhookId, nativeGithubApp:false, revalidationRoutePath }`) and wire `0 watch` / `0 link --watch-data-repo` (`apps/cli/src/commands/watch.ts`, currently a local `TODO(M2)` watcher) to call it. ever.co stays zero-config (GitHub App). Unblocks T019/T033/T038. (FR-018, FR-025.)

- **[ ] T049** *(follow-up — research "Known gaps".)* If a framework-owned revalidation HTTP route is wanted, implement the `BYPASS_TOKEN`-guarded `/__ever/revalidate` handler (401/400/200 per `contracts/revalidate-route.contract.md`) + its emission into the build output on every target, with the `revalidate-route.test.ts`. Today this is realized only on the platform (feature 026) + via `revalidateTag`. Unblocks T026/T012/T036. (FR-013.)

- **[ ] T050** *(follow-up — research "Known gaps".)* Wire JSON-Schema validation of every push against `contracts/webhook-payload.schema.json` inside `@ever-zero/runtime`'s `WebhookDelivery` parse (after `verifyWebhook`, before `classify`), unioning `commits[].added/modified/removed` (+ `head_commit`) into `PushEvent.files`; and replace the reconciler's `ever.yml` drift sentinel with a real `GitProvider` `lastRenderedSha..HEAD` compare so a reconciled drift classifies as precisely as a webhook (the `TODO(infra)` in `reconciler.ts`). Completes T034. (FR-003, FR-016.)

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T006 precede all of Phase B and C. T002 (core socket) blocks the runtime/adapter stubs T003–T005 and every Phase C module. T007 (fixtures) depends on T003 and gates the integration tests T015–T020.
- **TDD ordering:** every Phase B test (T008–T020) is authored *red* before its Phase C counterpart. Specifically: T008→T021, T009→T022, T010→T023, T011→T025, T012→T026, T013→{T028,T029}, T014→T024, T015→T030, T016→T031, T017→T032, T018→{T030,T031,T032}, T019→T033, T020→T021–T033.
- **Decision layer before transport:**
  - T002 (core types) blocks T021–T033 and the adapters T030–T032.
  - T022 (route resolution) blocks T021 (needs `touchedRoutes`) and T023.
  - T021 + T022 block T023 (action dispatch); T023 + T024 block T025 (watcher), T026 (route), and T030–T033.
  - T024 (secrets) blocks T025, T026, T033.
- **Reconciler chain:** T025 (classify-and-act) + T028 (last-rendered) block T029.
- **Transport adapters converge at the same decision:** T030/T031/T032 all depend on T023+T025; T018 proves they agree.
- **Integration after core:** T034–T038 depend on T025/T029/T030–T033; the BO-API emission T036 depends on T027.
- **Polish last:** T039–T044 depend on a green Phase C/D (the modules they document, profile, or audit must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 deps + T002 core socket):**
```
T003 [P]  runtime/src/watch/* stubs
T004 [P]  runtime/src/revalidate/* stubs
T005 [P]  plugins/deploy-{vercel,cloudflare,node}/src/watch-edge.ts stubs
T006 [P]  runtime/vitest.config.ts + typecheck script
```
Different files, no shared state — run together. (T007 fixtures follow once T003 stubs resolve.)

**Batch 2 — Tests-first, written red in parallel (after T006 + T007):**
```
T008 [P]  runtime/test/classify.test.ts
T009 [P]  runtime/test/routes-from-diff.test.ts
T010 [P]  runtime/test/actions.test.ts
T011 [P]  runtime/test/watcher.test.ts
T012 [P]  runtime/test/revalidate-route.test.ts
T013 [P]  runtime/test/reconciler.test.ts
T014 [P]  runtime/test/watch-secrets.test.ts
T015 [P]  plugins/deploy-vercel/test/watch-edge.test.ts
T016 [P]  plugins/deploy-cloudflare/test/watch-edge.test.ts
T017 [P]  plugins/deploy-node/test/watch-edge.test.ts
T019 [P]  runtime/test/provision.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T018 same-decision and T020 e2e follow once these + the adapters exist red.)

**Batch 3 — Independent transport adapters (after T023 actions + T025 watcher):**
```
T030 [P]  deploy-vercel/src/watch-edge.ts
T031 [P]  deploy-cloudflare/src/watch-edge.ts
T032 [P]  deploy-node/src/watch-edge.ts
```
Different plugins, no shared file; they converge only at T018 (same-decision proof) and T035 (kernel wiring).

**Batch 4 — Polish (after Phase C/D green):**
```
T039 [P]  watch/README.md
T040 [P]  runtime/test/determinism.test.ts
T041 [P]  runtime/test/precise-invalidation.test.ts
T042 [P]  runtime/test/idempotency.test.ts
T043 [P]  runtime/test/no-vendor.test.ts
T044 [P]  NEEDS-CLARIFICATION TODOs
```
