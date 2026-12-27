# Tasks: Self-building site — demand-driven route synthesis

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: `packages/runtime/src/demand` (the serve-time unmet-demand **harvest** — append-only, fire-and-forget) and `packages/plugins/self-building` (`@ever-zero/plugin-self-building` — the **offline** genesis → rollup → cluster → ground-check → propose/gap → gate → commit pipeline) plus the `.ever/demand/` ledger, `.ever/routes/` manifest, and `.ever/gaps/` content-gap data shapes (reached via the `EverStore` seam). The prebaker (`012-traffic-prerender`), the eval harness (`017-eval-harnesses`), the render runtime (`004-render-ir`), the preview/environment machinery, the policy gate (`016-policy-gate`), the self-improvement commit scaffolding (`013-self-improvement`), and the console review queue (§39) live in other features and are **consumed as integration points**, not re-specified here (CON-001).
>
> **AS-SHIPPED note (path & layout drift fixed):** the plugin lives at `packages/plugins/self-building/` (NOT `packages/self-building/`). The unviable→gap branch is in `synthesis/propose.ts` (`proposeOrGap`/`gapFromCheck`), not a separate `synthesis/gap.ts`. The `.ever/` read/write is the `store.ts` `EverStore` seam (default `InMemoryEverStore`), not `ledger/ledger.ts`. Three modules the original task list did not name now exist and are shipped: `pipeline.ts` (the assembled pipeline + `assertPipelineDeps`), `config.ts` (tunable policy + validation), `seams.ts` (the five typed swap-points). The pass is registered as the `0 synthesize` `CommandContribution` (loop-stage registration is TODO(M1)). The shared shapes are owned by `@ever-zero/runtime` and re-exported by the plugin (NFR-008). The harvest test is `demand-harvest.test.ts`; the propose/gap test is `grounding-and-propose.test.ts`; the gate+commit test is `gate-commit.test.ts`. Existing task text below is preserved verbatim; completion is marked and new tasks (T049–T058) document the shipped additive seams. **NOTHING removed.**
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green.
>
> **Load-bearing guardrail:** the **viable→route / unviable→gap** branch (FR-005/FR-006/FR-007/FR-017) is the anti-thin-content invariant — a cluster the grounding data cannot back becomes a logged `ContentGap`, **never** a shipped page. Its golden-fixture tests (T016) are authored red before any synthesis code exists.

---

## Completion status (as shipped — additive; no task removed)

All Phase A–E tasks below (T001–T048) are **DONE**, with the path/name corrections noted in the AS-SHIPPED note above (read `packages/self-building/…` as `packages/plugins/self-building/…`; `synthesis/gap.ts` → folded into `synthesis/propose.ts`; `ledger/ledger.ts` → the `store.ts` `EverStore` seam). Verification: the package builds and its Vitest suite (`genesis`, `cluster`, `grounding-and-propose`, `gate-commit`, `rollup`, `seams`, `shape-and-todos`, `hardening`, `pipeline-e2e`) plus the runtime `demand-harvest`/`demand-traffic-improvements` tests and the cross-package `apps/e2e/test/self-building.e2e.test.ts` cover FR-001…FR-018. Specific deltas to the original task text:

- **T001** — DONE with deltas: deps are regular `@ever-zero/core` + `@ever-zero/plugin` + `@ever-zero/runtime` (workspace), NOT `peerDependencies`; there is intentionally **no** `zod`/`standard-schema` dependency (structural guards + `validateConfig` + the JSON Schema validate the shapes); `ever` manifest is `{ provides: [], needs: { net: [], secrets: [] } }` (the `fs:['.ever']` access is via the injected `EverStore` seam, FR-023, not a manifest fs grant); registration is the `0 synthesize` command, not a loop stage (FR-024).
- **T005** — DONE; the shipped tree adds `pipeline.ts`, `config.ts`, `seams.ts`, `store.ts`, `contracts.ts` (see T049–T053) and omits `synthesis/gap.ts`/`ledger/ledger.ts` per the deltas above.
- **T007 / T013 / T014** — DONE; shipped test files are `demand-harvest.test.ts` / `grounding-and-propose.test.ts` / `gate-commit.test.ts` respectively (the assertions are equivalent).
- **T034 / T035 / T038** — DONE for the pipeline assembly + command registration; the offline pass is now a REALIZED, creds-free self-improvement **loop stage** (`synthesisLoopStage`/`SYNTHESIS_LOOP_STAGE_NAME`, `pipeline.ts`) exported for a kernel/scheduler to drive directly, and the `0 synthesize` command is a thin MANUAL TRIGGER over that same stage. Only the migration to a *typed kernel loop-stage registration point* is deferred (TODO(M1) — registration-point only, `LoopStage` seam); see T059.
- **T039** — DONE behind the `EverStore` seam (in-memory default); the PR-vs-direct write decision is now REALIZED at the filesystem/git level creds-free (`createFsManifestWriter`, `seams.ts`) — `autonomous` ⇒ `.ever/routes/manifest.json`, `reviewed-pr` ⇒ staged `.ever/proposals/<slug>.json`. Only the live-Git-creds PR-OPENING writer + a fully git-backed `EverStore` are TODO(M2); see T060.
- **T047** — DONE; the five `[NEEDS CLARIFICATION]` items are realized as TODO-annotated seams (`seams.ts`) + config knobs (`config.ts`), each linked to research.md (see T049/T050). THREE of the five now also have a working creds-free non-default backend shipped (indexing promotion T061, fs PR-vs-direct write T060, loop stage T059); only the governance VALUES and the embedder-/Git-creds-gated backends remain open.

---

## Phase A — Setup (package.json, tsconfig, deps, scaffolding)

- **T001** Create the `@ever-zero/plugin-self-building` package manifest at `packages/self-building/package.json` — name `@ever-zero/plugin-self-building`, `type: module`, `exports` → `./src/index.ts` (and built `./dist`), the `ever` manifest field (`contributes` the genesis + synthesis loop stages; `needs: { fs: ['.ever'], … }` — reads/writes `.ever/demand`, `.ever/routes`, `.ever/gaps`), `peerDependencies` on `@ever-zero/core` + `@ever-zero/plugin` (types only), a `standard-schema`/`zod` dependency for ledger/manifest/proposal/gap validation, and `vitest` devDep. NO vendor / embedding / clustering / renderer / deploy-target dependency (NFR-001, plan "deliberately does not depend on…").

- **T002** [P] Add `packages/self-building/tsconfig.json` extending the repo `tsconfig.base` with `strict: true`, `exactOptionalPropertyTypes: true`, and `composite` project refs to `../core` and `../plugin` (types only) so the synthesis plugin imports the grounding/route-manifest core contracts without a vendor edge (plan "Key dependencies"; Principle 8).

- **T003** [P] Add `packages/self-building/vitest.config.ts` wiring Vitest over `packages/self-building/test/`, plus a `tsc --noEmit` type-check script, and `packages/runtime/vitest.config.ts` coverage of the new `packages/runtime/test/harvest.test.ts` (Testing row of plan Technical Context).

- **T004** [P] Add the empty source-tree scaffolding for the harvest side under `packages/runtime/src/demand/` — stub files (`throw new Error('not implemented')`) at `harvest.ts`, `signals.ts`, `spool.ts`, so the serve-time append path resolves while tests are written red (plan Project Structure; FR-002).

- **T005** [P] Add the empty source-tree scaffolding for `@ever-zero/plugin-self-building` — typed stub files (each `throw new Error('not implemented')`) at `packages/self-building/src/index.ts`, `genesis/{genesis,seed-ia}.ts`, `ledger/{rollup,scrub,ledger}.ts`, `synthesis/{cluster,ground-check,propose,gap,anomaly}.ts`, `gate/{gate,commit,autonomy}.ts`, `manifest/route-manifest.ts`, `shape/propose-shape.ts`, so Phase B tests compile and fail (plan Project Structure).

- **T006** Add the shared test fixtures under `packages/self-building/test/fixtures/` — `seed-minimal/` (a handful of `content/jobs/*.md` + `content/about.md`, brand tokens, one intent "a jobs directory", mirroring quickstart §1), `demand-spool/` (raw `DemandEvent`s covering all four `UnmetSignal` kinds, quickstart §2), `cluster-viable/` ("engineering jobs berlin" / "berlin backend roles" → one cluster the jobs data CAN back, quickstart §4–5), `cluster-unviable/` (a pricing-comparison the data CANNOT back, quickstart §5), and `demand-anomaly/` (10k fabricated `/evil` misses, quickstart §9). Depends on T005 type-stub exports being import-resolvable.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Harvest (serve-time) tests

- **T007** [P] Write `packages/runtime/test/harvest.test.ts` — `harvest(event)` appends one `DemandEvent` of each of the four `UnmetSignal` kinds (`route-miss`, `search-no-result`, `agent-absent-resource`, `low-faithfulness`) to the spool and returns `void` **synchronously** (fire-and-forget; no awaited per-request work, like `observe` §73.1), proving the request path stays cache-first (FR-002, NFR-006, Principle 4, quickstart §2). Must fail (stub throws).

### Genesis tests

- **T008** [P] Write `packages/self-building/test/genesis.test.ts` — `genesis(seed)` derives a *seed IA* from the `seed-minimal` fixture (e.g. `/jobs`, `/jobs/eng-1`, `/about`) with **no human-enumerated page tree**, every entry `origin: 'genesis'`, committed to `.ever/routes/` as data not code (FR-001, FR-018, acceptance #1, quickstart §1). Assert genesis is the loop's first turn (same pipeline, no-traffic entry point). Must fail.

### Ledger / rollup tests

- **T009** [P] Write `packages/self-building/test/rollup.test.ts` — an **offline** `rollup()` folds the `demand-spool` fixture into a `DemandLedger` whose `entries` carry all four `signal` kinds with `count`/`lastSeen`/scrubbed `exemplars`, written to `.ever/demand/` as versioned diffable data; intents are normalized + PII-scrubbed and no production DB is touched (FR-003, FR-016, NFR-006, acceptance #2, quickstart §3). Add the portability assertion: a `host-analytics` source normalizes to the **same** in-repo summary shape as `request-log` (FR-015, NFR-007, quickstart §3). Must fail.

- **T010** [P] Write `packages/self-building/test/ledger-schema.test.ts` validating ledger fixtures against `contracts/demand-ledger.schema.json` — valid ledgers (version/source/entries with the four enumerated signals) pass; an unknown signal kind, a missing `count`, `count < 1`, or `additionalProperties` fail (FR-003, FR-014, data-model "DemandLedger"). Must fail.

### Clustering tests

- **T011** [P] Write `packages/self-building/test/cluster.test.ts` — `cluster(ledger)` coalesces semantically related misses so many near-identical probes become ONE `DemandCluster` (`clusters.length < ledger.entries.length`), each carrying a unified `candidateIntent`, its `members`, and an aggregate `weight` (FR-004, acceptance #3, quickstart §4); clustering is deterministic-enough to reproduce across runs of the same fixture (NFR-006). Must fail.

### Ground-check + propose/gap tests (the load-bearing guardrail)

- **T012** [P] Write `packages/self-building/test/ground-check.test.ts` — `groundCheck(cluster)` runs the candidate intent against the real grounding data: the `cluster-viable` fixture returns `{ canAnswerFaithfully: true, groundingQuery, faithfulness ≥ floor }`; the `cluster-unviable` fixture returns `{ canAnswerFaithfully: false }` (FR-005, acceptance #4/#5, quickstart §5). Reuses the grounding path + faithfulness judge as integration points (does not reimplement). Must fail.

- **T013** [P] Write `packages/self-building/test/propose-or-gap.test.ts` — **the core guardrail.** `propose(check)` on a viable check returns a `RouteProposal` with **exactly** `{ url, intent, groundingQuery, layout: { kit, islands } }` and `isRouteProposal()===true`, asserting NO facts (shape, not truth); on an unviable check returns a `ContentGap` `{ reason: 'no-backing-data' }`, `isContentGap()===true`, and **no route / no page** (FR-006, FR-007, NFR-001, NFR-002, acceptance #4/#5, quickstart §5). Add the just-under-floor case: a viable-looking cluster whose `faithfulness` sits below the floor degrades to a gap `{ reason: 'below-faithfulness-floor' }`, never a shipped thin page (FR-017, spec edge case, data-model "GroundingCheck"). Must fail.

### Gate / commit / autonomy tests

- **T014** [P] Write `packages/self-building/test/gate.test.ts` — `gate(proposal)` renders the proposal into its **own immutable preview** (one `previewUrl` per proposal) and eval-scores it; an `admit` requires `policy/a11y/linkIntegrity === 'pass'` and `faithfulness ≥ FAITHFULNESS_FLOOR`; a proposal that **regresses any gated eval or renders unclean** returns `decision: 'reject'` and is not committed (FR-008, FR-009, acceptance #6/#8, quickstart §6). Assert route CREATION defaults to `reviewMode: 'reviewed-pr'` (stricter than prebake/IA tweak), per `contracts/synthesis-gate.policy.md` §3 (FR-011, [NEEDS CLARIFICATION] exact bar). Must fail.

- **T015** [P] Write `packages/self-building/test/commit.test.ts` — `commit(result)` on an `admit` lands a `RouteManifestEntry` (`origin: 'synthesis'`, `status: 'active'`, the proposal's `url`) as a reviewable, versioned, reversible data diff under `.ever/routes/`; a bad batch is a Git revert, not a forensic exercise (FR-010, FR-014, acceptance #7, quickstart §7). A `reject` writes no manifest entry. Must fail.

### Anomaly / abuse tests

- **T016** [P] Write `packages/self-building/test/anomaly.test.ts` — replay the `demand-anomaly` fixture (10k fabricated `/evil` misses); after `rollup()` + `cluster()` the spike's `weight` is **anomaly/rate-gated** so it does NOT by itself drive creation — gating the spike's proposal rejects with `{ code: 'DEMAND_ANOMALY' }` (FR-016, acceptance edge "manufactured/adversarial demand", quickstart §9). Encode the open `[NEEDS CLARIFICATION]` (exact anomaly threshold / PII-scrub classifier → security pass) as a TODO/skipped assertion. Must fail.

### Route-manifest tests

- **T017** [P] Write `packages/self-building/test/route-manifest.test.ts` — the authoritative `.ever/routes/` manifest supports read / grow (append a synthesized entry) / retire (`status: 'retired'`) as data; a synthesized URL that **collides with or substantially overlaps** an existing manifest route is reconciled against the current manifest rather than re-proposed (FR-012, FR-014, §11, acceptance edge "duplicate/overlapping routes"). Encode the open `[NEEDS CLARIFICATION]` (reject vs merge vs IA-restructure) as a TODO/skipped assertion. Must fail.

### Shape-vs-truth tests

- **T018** [P] Write `packages/self-building/test/propose-shape.test.ts` — `proposeShape()` may emit a `ShapeChange` across the five `ShapeDimension`s (`route-set`, `ia-linking`, `composition`, `island`, `rendering`), each carrying a `gate: GateResult` (always gated + preview-rendered + reversible) (FR-012, acceptance #9, quickstart §8); but routing a **content/claim** change through the shape loop is rejected by construction (`throw /reviewed data diff/`) — shape grows under a gate, truth changes only under review (FR-013, NFR-002, acceptance #10, quickstart §8). Must fail.

### End-to-end pipeline integration test

- **T019** Write `packages/self-building/test/pipeline.e2e.test.ts` end-to-end against the `contracts/self-building.ts` `SynthesisPipeline` surface — seed → `genesis()` → `harvest()` ×4 → `rollup()` → `cluster()` → `groundCheck()` → `propose()` → `gate()` → `commit()`: a **viable** cluster yields a grounded `RouteManifestEntry` (preview + evals + manifest diff) and an **unviable** cluster yields a `ContentGap` with no page (full quickstart §1–9 walkthrough; FR-001→FR-017). Depends on the fixtures (T006) and all unit specs (T007–T018) existing red.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### Shared types + harvest (serve-time — no offline dependency)

- **T020** Implement the public data shapes in `packages/self-building/src/index.ts` re-exporting `contracts/self-building.ts` types — `SeedData`, `RouteManifest`/`RouteManifestEntry`/`LayoutRef`, `DemandEvent`/`UnmetSignal`, `DemandLedger`/`DemandLedgerEntry`, `DemandCluster`, `GroundingCheck`, `RouteProposal`, `ContentGap`, `GateResult`, `ShapeChange`/`ShapeDimension`, `SynthesisPipeline`, and the `isRouteProposal`/`isContentGap` type guards — plus the `definePlugin` entry registering genesis + synthesis as loop stages (plan "registers genesis + synthesis as loop stages"). Consumed by all C-phase modules.

- **T021** Implement the four-signal taxonomy in `packages/runtime/src/demand/signals.ts` and the append spool in `packages/runtime/src/demand/spool.ts`, then `harvest()` in `packages/runtime/src/demand/harvest.ts` — capture each `UnmetSignal` at its source (route-miss at routing, no-result at the search path, agent-absent at the protocol/MCP layer, low-faithfulness from eval scores) and **append-only, fire-and-forget** to the spool (no awaited per-request work) (FR-002, NFR-005, NFR-006, Principle 4). Makes T007 green. Depends on T020.

### Ledger (offline rollup)

- **T022** [P] Implement PII-scrub in `packages/self-building/src/ledger/scrub.ts` — normalize each raw demand event to a PII-scrubbed `intent` + scrubbed `exemplars` before it enters the committed ledger; the classifier itself is the deferred security-pass integration point (FR-016, NFR-006, data-model "DemandEvent"/"DemandLedger"). Depends on T020.

- **T023** Implement the offline rollup + ledger read/write/diff in `packages/self-building/src/ledger/rollup.ts` and `packages/self-building/src/ledger/ledger.ts` — fold spooled events into a versioned `DemandLedger`, normalize every `source` (`request-log`/`host-analytics`/`access-log`) to the same in-repo summary, validate against `contracts/demand-ledger.schema.json`, and write to `.ever/demand/` as diffable data; never touch a production DB (FR-003, FR-015, NFR-006, NFR-007). Makes T009 + T010 green. Depends on T020, T022.

### Genesis

- **T024** Implement the seed-IA derivation in `packages/self-building/src/genesis/seed-ia.ts` and `packages/self-building/src/genesis/genesis.ts` — derive the routes the seed data obviously implies (directory index + a few entity pages), emit `RouteManifestEntry`s with `origin: 'genesis'`, and commit the initial manifest to `.ever/routes/`; genesis is the loop's no-traffic first turn, not a separate bootstrap (FR-001, FR-018, §14). Makes T008 green. Depends on T020 and T028 (route-manifest writer).

### Synthesis (cluster → ground-check → propose/gap)

- **T025** [P] Implement semantic clustering in `packages/self-building/src/synthesis/cluster.ts` — coalesce related demand entries into `DemandCluster`s over normalized intents (embedding/similarity backend swappable behind an interface), deterministic-enough for a reproducible offline pass (FR-004, NFR-006, Principle 8). Makes T011 green. Depends on T020.

- **T026** [P] Implement the grounding check in `packages/self-building/src/synthesis/ground-check.ts` — run the cluster's candidate intent against the real grounding data via the existing grounding/retrieval path and judge faithfulness, returning `{ canAnswerFaithfully, groundingQuery?, faithfulness? }`; reuse the grounding interface + faithfulness judge (`017-eval-harnesses`) as consumed integration points (FR-005, NFR-002). Makes T012 green. Depends on T020.

- **T027** Implement the viable/unviable branch in `packages/self-building/src/synthesis/propose.ts` and `packages/self-building/src/synthesis/gap.ts` — a viable check → a `RouteProposal` carrying **exactly** `{ url, intent, groundingQuery, layout }` (asserts no facts); an unviable check (or below-floor faithfulness) → a `ContentGap` (`no-backing-data` / `below-faithfulness-floor`) and **never a route or page** (FR-006, FR-007, FR-017, NFR-001, NFR-002). Makes T013 green. Depends on T020, T026.

- **T028** [P] Implement the route manifest in `packages/self-building/src/manifest/route-manifest.ts` — read / grow / retire the authoritative `.ever/routes/` set as versioned data, with collision/overlap reconciliation against the current manifest so synthesis grows the *missing* set (FR-012, FR-014, §11; [NEEDS CLARIFICATION] reject vs merge vs IA-restructure left as a TODO). Makes T017 green. Depends on T020.

- **T029** [P] Implement anomaly/rate-gating in `packages/self-building/src/synthesis/anomaly.ts` — gate a cluster's `weight` so a manufactured demand spike does NOT by itself drive creation; surface `{ code: 'DEMAND_ANOMALY' }` when a fabricated spike is detected (FR-016; the exact threshold/classifier is the deferred security-pass integration point). Makes T016 green. Depends on T020.

### Gate (preview + evals → commit)

- **T030** Implement the per-proposal gate in `packages/self-building/src/gate/gate.ts` — request one immutable preview render per proposal, collect eval scores (faithfulness/policy/a11y/link-integrity) from the eval harness, and `admit`/`reject` per `contracts/synthesis-gate.policy.md` §2 (reject on any gated-eval regression or unclean render) (FR-008, FR-009). Makes the gate assertions in T014 green. Depends on T020, T027.

- **T031** Implement the stricter route-CREATION autonomy tier in `packages/self-building/src/gate/autonomy.ts` — default a brand-new public URL to `reviewMode: 'reviewed-pr'` (human-reviewed at first), held to a stricter bar than prebake/IA tweak, per `contracts/synthesis-gate.policy.md` §3 (FR-011; [NEEDS CLARIFICATION] exact higher bar left as a TODO). Makes the autonomy assertions in T014 green. Depends on T030.

- **T032** Implement commit in `packages/self-building/src/gate/commit.ts` — an `admit` lands a `RouteManifestEntry` (`origin: 'synthesis'`) as a reviewable, versioned, reversible data diff to `.ever/routes/` via the route-manifest writer; a `reject` writes nothing and leaves the cluster in the ledger (or converts it to a gap) (FR-010, FR-014). Makes T015 green. Depends on T028, T030.

### Shape loop + pipeline orchestration

- **T033** Implement the shape-vs-truth loop in `packages/self-building/src/shape/propose-shape.ts` — `proposeShape()` emits a `ShapeChange` across the five `ShapeDimension`s, each gated/previewed/reversible; reject (by construction) any attempt to route a content/claim edit through the shape loop — shape grows under a gate, truth changes only under review (FR-012, FR-013, NFR-002, NFR-003). Makes T018 green. Depends on T028, T030.

- **T034** Wire the `SynthesisPipeline` surface together in `packages/self-building/src/index.ts` — `genesis` / `harvest` / `rollup` / `cluster` / `groundCheck` / `propose` / `gate` / `commit` driving the offline pass harvest→rollup→cluster→ground-check→propose/gap→gate→commit and returning the right branch (grounded route vs content gap), per `contracts/self-building.ts` (FR-001→FR-017). Makes T019 green. Depends on T021–T033.

---

## Phase D — Integration (wire into runtime / kernel / `.ever` / eval + preview seams)

- **T035** Register `@ever-zero/plugin-self-building` as a kernel plugin in `packages/self-building/src/index.ts` via `definePlugin` — contribute the genesis + synthesis stages to the loop (`013-self-improvement`) and declare `needs` for `.ever` fs access + the eval/grounding/preview capabilities, so the plugin installs at runtime without build-wiring (Principle 8/9; plan "both kernel plugins"). Depends on T034.

- **T036** Wire the harvest signals into the live request path — call `harvest()` from the runtime's routing (`route-miss`), search (`search-no-result`), protocol/MCP (`agent-absent-resource`), and eval (`low-faithfulness`) seams so unmet demand is captured as a side-effect of the normal request path, never a parallel handler (FR-002, NFR-005, quickstart §2). Touches `packages/runtime/src/demand/signals.ts` consumers in `packages/runtime/src/` routing/search/protocol modules.

- **T037** Wire the eval-harness + preview integration into the gate — `packages/self-building/src/gate/gate.ts` requests one immutable preview render per proposal from the preview/environment capability and pulls faithfulness/policy/a11y/link-integrity scores from `017-eval-harnesses`, both as resolved providers (no reimplementation) (FR-008, FR-009, CON-001). Updates `gate.ts` to consume the injected capabilities through `PluginContext`.

- **T038** Wire the offline scheduling seam — register the `rollup()` + synthesis pass as scheduled/build-warm-time offline work (eager-on-bootstrap genesis; traffic-driven rollup + synthesis thereafter) using the §41/§60 tail-build machinery, so no clustering/grounding/synthesis ever runs on the request path (NFR-006, Scheduling row of plan). Touches `packages/self-building/src/index.ts` stage registration.

- **T039** Wire the `.ever/` data-repo layout — ensure `genesis`, `rollup`, `commit`, and `gap` writers target `.ever/routes/`, `.ever/demand/`, and `.ever/gaps/` respectively as committed, diffable data (no generated component code in the data repo) (NFR-001, FR-014). Touches `packages/self-building/src/ledger/ledger.ts`, `manifest/route-manifest.ts`, `synthesis/gap.ts`.

- **T040** Add the workspace wiring so both packages build and test from the repo root — register `packages/self-building` (and the new `packages/runtime/src/demand` surface) in the root workspace config and the Turborepo pipeline (`build`, `test`, `typecheck` tasks), confirming `@ever-zero/plugin-self-building` resolves from the workspace (quickstart §0 prerequisites, `pnpm -w build`). Touches root `package.json` / `pnpm-workspace.yaml` / `turbo.json`.

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- **T041** [P] Author `packages/self-building/README.md` from `quickstart.md` — seed → genesis → harvest → rollup → cluster → viable-route / unviable-gap → gate → commit, plus the abuse-resistance walkthrough and the shape-vs-truth invariant (quickstart §1–9). Docs-only.

- **T042** [P] Add the request-path-cost assertion in `packages/runtime/test/harvest-cost.test.ts` — instrument `harvest()` so it performs only an append (no awaited rollup/cluster/ground-check on the request path), proving harvesting cannot slow the cache-first path (Principle 4, NFR-006, plan "Performance & constraints"). Edge case / perf.

- **T043** [P] Add the no-thin-page guard test in `packages/self-building/test/no-thin-page.test.ts` — assert that across a corpus of deliberately unbacked clusters, synthesis emits a `ContentGap` for every one and **zero** `RouteManifestEntry`/page, locking in the anti-thin-content (anti-programmatic-SEO-penalty) invariant (FR-007, FR-017, NFR-002, Complexity & Risks "load-bearing guardrail"). Edge case / guardrail.

- **T044** [P] Add the shape-not-truth guard test in `packages/self-building/test/shape-not-truth.test.ts` — assert a `RouteProposal` carries only `{ url, intent, groundingQuery, layout }` and **no asserted facts** (facts come from the grounding query at render time), and that no shape-loop path can mutate what a page asserts about the data (FR-013, NFR-001, Complexity & Risks "shape, not truth is a subtle line"). Edge case.

- **T045** [P] Add the migration-synthesis test in `packages/self-building/test/migration.test.ts` — routes the original site never had but visitors keep asking for are synthesized from the demand ledger in shadow/migration mode, so a migrated site grows *past* the incumbent (§24.6, spec edge case "Migration"). Edge case.

- **T046** [P] Add the portability/reversibility test in `packages/self-building/test/portability.test.ts` — move the `.ever/` manifest + ledger + gaps to a different deploy target / roll back a synthesis batch as a Git diff; the site's *shape* is portable and reversible exactly like its content, and harvest/synthesis logic is identical across normalized sources (FR-011 portability, FR-014, FR-015, acceptance #11). Edge case.

- **T047** [P] Record the five open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites, each linked to research.md / the security pass — indexing/sitemap promotion of a new route (`packages/self-building/src/manifest/route-manifest.ts` `indexing` field, FR-012/T017), route-CREATION stricter eval bar (`packages/self-building/src/gate/autonomy.ts`, FR-011/T031), PII-scrub + anomaly threshold (`packages/self-building/src/ledger/scrub.ts` + `synthesis/anomaly.ts`, FR-016/T029), near-duplicate route handling (`packages/self-building/src/manifest/route-manifest.ts`, T017), and the self-building-vs-self-improving terminology (`packages/self-building/README.md`). Docs/comments.

- **T048** [P] Final no-vendor-dependency audit — a `packages/self-building/test/no-vendor.test.ts` (or lint rule) asserting `@ever-zero/plugin-self-building` imports no embedding/clustering vendor, no prebaker, no renderer, no deploy target, and no console UI — it emits only DATA (ledger, manifest diff, gap logs) the rest of the system consumes (NFR-001, CON-001, Principle 8, plan "deliberately does not depend on…"). Edge case / guardrail.

---

## Phase F — Additive seams shipped during hardening (documenting AS-SHIPPED work; T049–T058)

> These tasks document seams and hardening the implementation ADDED after the original T001–T048 plan. They are recorded here so the task list stays complete and no shipped behavior is undocumented. All are **DONE** unless a residual TODO is noted.

- **T049** [DONE] The five spec-open decisions realized as typed swap-points in `packages/plugins/self-building/src/seams.ts` — `SemanticSimilarityBackend` (default `tokenJaccardBackend`), `NearDuplicateResolver` (default `exactUrlResolver`), `IndexingPromotionPolicy` (default `noindexUntilThresholdPolicy`), `ManifestWriter` (default `directManifestWriter`), `LoopStage`, plus `DEFAULT_SEAMS`/`resolveSeams` — each with a deterministic vendor-free default (FR-020, CON-001, Principle 8). Covered by `test/seams.test.ts`. **Update (now real, creds-free):** three of the five seams have had their previously-`TODO`'d non-default backends REALIZED creds-free and shipped in the same file: the engagement-driven indexing promoter (`createEngagementThresholdPolicy`/`engagementThresholdPolicy`/`promoteManifestIndexing` + `DEFAULT_PROMOTION_ENGAGEMENT`/`DEFAULT_PROMOTION_FAITHFULNESS`, see T061), the filesystem PR-vs-direct manifest writer (`createFsManifestWriter`/`nodeFs`/`FsLike`, see T060), and the concrete loop stage (`synthesisLoopStage`/`SYNTHESIS_LOOP_STAGE_NAME` in `pipeline.ts`, see T059). The remaining `TODO`s are precisely scoped: `SemanticSimilarityBackend` `embedding-cosine` and `NearDuplicateResolver` `semantic-overlap` each need an injected embedder (M1, CON-001), and the `ManifestWriter` `git-pull-request` writer needs live Git creds (M2).

- **T050** [DONE] Tunable, validated policy in `packages/plugins/self-building/src/config.ts` — named default constants (`DEFAULT_FAITHFULNESS_FLOOR=0.7`, `DEFAULT_ROUTE_CREATION_FAITHFULNESS_BAR=0.8`, `DEFAULT_MIN_DEMAND`, `DEFAULT_MIN_DISTINCT_EXEMPLARS`, `DEFAULT_SPIKE_DAMPING_FACTOR`, `DEFAULT_BURST_FRACTION_THRESHOLD`), `SelfBuildingConfig`/`AnomalyConfig`, `resolveConfig` (merge over defaults), and `validateConfig`/`SelfBuildingConfigError` (route bar >= floor; ranges) (FR-019; supersedes the inline magic numbers the original tasks implied).

- **T051** [DONE] The `EverStore` seam + `InMemoryEverStore` default in `packages/plugins/self-building/src/store.ts` (the single boundary to committed `.ever/` data); replaces the planned `ledger/ledger.ts`. The on-disk `.ever/` layout is now reachable creds-free via the filesystem `ManifestWriter` (`createFsManifestWriter`, T060). Only the fully git-backed `EverStore` (clone → write → commit through `@ever-zero/git-*`) remains TODO(M2) behind this interface (FR-023, FR-014).

- **T052** [DONE] The assembled pipeline in `packages/plugins/self-building/src/pipeline.ts` — `SelfBuildingPipeline implements SynthesisPipeline` (genesis→harvest→rollup→cluster→groundCheck→propose→gate→commit) + `createSynthesisPipeline` + `runSynthesis` (the full offline turn) + `assertPipelineDeps` (structural validation of the injected context, refusing a blind cast) + `PipelineDeps` (the injected seams, with additive `gateDimension`/`maxGapExemplars`/`seams`/`config`/`scrubber`/`now`/`cluster`/`rollupOptions`) (FR-024, FR-027). Covered by `test/pipeline-e2e.test.ts`.

- **T053** [DONE] Shape ownership: the shared shapes are OWNED by `@ever-zero/runtime` (`packages/runtime/src/demand/contracts.ts`) and RE-EXPORTED by the plugin's `src/contracts.ts`, with the route-set manifest exposed as both `RouteManifest` and the identical `SelfBuildingRouteManifest` alias (NFR-008). M0 collapse to one `@ever-zero/core` contract is a tracked TODO. **Follow-up (open):** add a drift-guard test asserting the runtime and plugin shapes are mutually assignable until the M0 collapse.

- **T054** [DONE] Fail-closed hardening — `synthesis/ground-check.ts` (`safeRetrieve`/`safeJudge`) resolves to unviable on any grounding/judge error; `gate/gate.ts` (`safeRender`/`safeScore`/`failingEvals`) rejects on any preview/scorer error; `synthesis/anomaly.ts` treats a malformed cluster as zero organic demand; `ledger/rollup.ts` skips malformed spool records — none crashes the offline pass (FR-021, FR-022, NFR-006). Covered by `test/hardening.test.ts`.

- **T055** [DONE] Anomaly-gated clusters surface as content gaps — `pipeline.ts` `cluster()` appends an `anomaly-gated:<reason>` gap for a blocked cluster and uses the EFFECTIVE (damped) weight; `synthesis/anomaly.ts` `gateAnomaly` returns `{ allowed, effectiveWeight, reason }` with burst + single-source damping (FR-016, FR-022).

- **T056** [DONE] Bounded serve-time spool — `packages/runtime/src/demand/spool.ts` `DemandSpool` gains optional `maxEvents` (oldest-event eviction ring), `drainUpTo`, `peek`, `size`, `capacity`, `dropped`, `isEmpty`, `clear`; default unbounded (prior behavior), append stays synchronous + non-throwing (FR-025, NFR-006, Principle 4).

- **T057** [DONE] Resolved-hit supply signal — `runtime/src/demand/contracts.ts` `ResolvedHit`/`DemandEventKind`, `harvest.ts` `harvestResolvedHit` (carries log-safe traffic meta), and `ledger/rollup.ts` drops `resolved-hit` from the demand ledger (it feeds the traffic rollup) (FR-026). Covered by `runtime/test/demand-traffic-improvements.test.ts`.

- **T058** [DONE] PII-scrub realized — `ledger/scrub.ts` `DefaultPiiScrubber`/`defaultPiiScrubber`/`PII_REDACTION_RULES`/`REDACTION` (emails, secret-token prefixes, UUIDs, phone runs, long digit runs; idempotent; never throws) + the request-path light scrub `INTENT_SCRUB_PATTERNS`/`normalizeIntent` in `runtime/src/demand/signals.ts`; the production classifier remains the security-pass `[NEEDS CLARIFICATION]` (FR-016).

---

## Phase G — Creds-free realization of previously-deferred seams (T059–T061)

> These tasks document the creds-free backends the implementation has since REALIZED for seams that the original Phase F recorded as `TODO(M1/M2)`. Each shipped a real, deterministic, vendor-free backend behind the existing seam interface — the pipeline shape and output types did NOT change. They are recorded so the task list reflects the AS-SHIPPED reality. **NOTHING removed**; the residual creds-/embedder-gated remainders are noted per task.

- **T059** [DONE] Self-improvement **loop stage** realized creds-free — `packages/plugins/self-building/src/pipeline.ts` `synthesisLoopStage(deps | pipeline, name?)` returns a concrete `LoopStage` (`{ name, run() }`, default name `SYNTHESIS_LOOP_STAGE_NAME = 'self-building:synthesis'`) whose idempotent `run()` invokes `pipeline.runSynthesis()` (rollup → cluster → ground-check → propose/gap → gate → commit) and returns the entries committed this turn (empty spool ⇒ `[]`). Exported from `index.ts` so a kernel/scheduler can register and drive turns directly; the `0 synthesize` `synthesizeCommand` is now a thin manual trigger that builds the same stage and runs one turn (FR-024, FR-018, NFR-006). **Residual:** the migration to a *typed kernel loop-stage registration point* is TODO(M1) — a registration change only (`013-self-improvement`); the `LoopStage` interface in `seams.ts` fixes its target shape.

- **T060** [DONE] Filesystem **PR-vs-direct manifest writer** realized creds-free — `packages/plugins/self-building/src/seams.ts` `createFsManifestWriter({ everDir, manifestPath?, proposalsDir?, indent?, fs? })` (`id: 'fs'`) lays out the §14 `.ever/` data on disk WITHOUT live Git creds: `autonomous` ⇒ direct write to `.ever/routes/manifest.json` + advance the `ManifestSink` (`landed: 'branch'`); `reviewed-pr` ⇒ stage an un-merged `.ever/proposals/<url-slug>.json` and do NOT advance the active manifest (`landed: 'pull-request'`, `pullRequest` = staged path). The fs surface is the injectable `FsLike` seam (default `nodeFs` = real `node:fs/promises`), so tests need no real disk; JSON is deterministic/diff-friendly (sorted-stable, trailing newline). The in-memory `directManifestWriter` stays the default; `createFsManifestWriter` slots in via `PipelineDeps.seams.manifestWriter` / `CommitOptions.writer` unchanged (FR-020 seam 4, FR-010, FR-014, NFR-009, CON-001). **Residual:** the live-Git-creds, PR-OPENING writer (`id: 'git-pull-request'`, clone → write → open PR / fast-forward) is TODO(M2).

- **T061** [DONE] Engagement-driven **indexing promotion** realized creds-free — `packages/plugins/self-building/src/seams.ts` `createEngagementThresholdPolicy(threshold?)` / `engagementThresholdPolicy` (`id: 'engagement-threshold'`, defaults `DEFAULT_PROMOTION_ENGAGEMENT = 10`, `DEFAULT_PROMOTION_FAITHFULNESS = 0.8`): `indexingForNew` still returns `noindex` (a fresh synthesized route is born unindexed), but `promote(entry, signal)` flips an existing SYNTHESIZED route `noindex → index` once it clears BOTH the accrued-engagement floor AND still holds its faithfulness, and NEVER demotes. `promoteManifestIndexing(manifest, signals, policy?, version?)` applies the policy purely across a manifest's synthesized routes (returns a NEW manifest; authored/genesis routes untouched). Creds-free + deterministic: it reads the `RouteEngagement` the caller supplies — the durable per-route engagement signal store is the caller's seam (CON-001), not vendored (FR-020 seam 3, NFR-006, NFR-009). Realizes the "noindex-until-threshold then promote into the sitemap" loop step. **Residual:** the governance VALUE (the exact threshold / whether to promote at all) is the open Governance `[NEEDS CLARIFICATION]`; the durable engagement-signal store binding is the caller's (M2).

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T005 precede all of Phase B and C. T006 (fixtures) depends on T005 (type-stub exports) and gates the integration tests T009–T019.
- **TDD ordering:** every Phase B test (T007–T019) is authored *red* before its Phase C counterpart. Specifically: T007→T021, T008→T024, T009/T010→T023, T011→T025, T012→T026, T013→T027, T014→{T030,T031}, T015→T032, T016→T029, T017→T028, T018→T033, T019→T034.
- **Shared types first:** T020 (the re-exported contract shapes + `definePlugin` entry) blocks every other Phase C module — they all import its types.
- **Harvest chain:** T021 (signals + spool + harvest) depends on T020; its live wiring is T036 (Phase D).
- **Ledger chain:** T022 (scrub) blocks T023 (rollup/ledger). T023 feeds the synthesis pass.
- **Synthesis chain:**
  - T025 (cluster), T026 (ground-check), T028 (route-manifest), T029 (anomaly) each depend only on T020 — independently buildable.
  - T026 (ground-check) blocks T027 (propose/gap).
  - T028 (route-manifest) blocks T024 (genesis commit), T032 (commit), and T033 (shape loop).
- **Gate chain:** T027 (propose/gap) blocks T030 (gate); T030 blocks T031 (autonomy), T032 (commit), and T033 (shape loop).
- **Orchestrator last in C:** T034 (the `SynthesisPipeline` wiring) depends on T021–T033 and makes the e2e test T019 green.
- **Integration after core:** T035–T039 depend on T034; T040 (workspace wiring) can land once both packages compile (after T021 + T034) but before the full suite runs green.
- **Polish last:** T041–T048 depend on a green Phase C/D (the modules they document, profile, or audit must exist).

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 package manifest exists):**
```
T002 [P]  packages/self-building/tsconfig.json
T003 [P]  vitest configs (self-building + runtime)
T004 [P]  packages/runtime/src/demand/* stubs
T005 [P]  packages/self-building/src/** stubs
```
Different files, no shared state — run together. (T006 fixtures follow once T005 exports resolve.)

**Batch 2 — Tests-first, written red in parallel (after T005 + T006):**
```
T007 [P]  runtime/test/harvest.test.ts
T008 [P]  self-building/test/genesis.test.ts
T009 [P]  self-building/test/rollup.test.ts
T010 [P]  self-building/test/ledger-schema.test.ts
T011 [P]  self-building/test/cluster.test.ts
T012 [P]  self-building/test/ground-check.test.ts
T013 [P]  self-building/test/propose-or-gap.test.ts
T014 [P]  self-building/test/gate.test.ts
T015 [P]  self-building/test/commit.test.ts
T016 [P]  self-building/test/anomaly.test.ts
T017 [P]  self-building/test/route-manifest.test.ts
T018 [P]  self-building/test/propose-shape.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T019 e2e follows once these exist.)

**Batch 3 — Independent synthesis modules (after T020 shared types):**
```
T025 [P]  self-building/src/synthesis/cluster.ts
T026 [P]  self-building/src/synthesis/ground-check.ts
T028 [P]  self-building/src/manifest/route-manifest.ts
T029 [P]  self-building/src/synthesis/anomaly.ts
```
No shared file; they converge only at T034 (the orchestrator). (T022 scrub runs in parallel too, ahead of T023.)

**Batch 4 — Polish (after Phase C/D green):**
```
T041 [P]  package README
T042 [P]  runtime/test/harvest-cost.test.ts
T043 [P]  self-building/test/no-thin-page.test.ts
T044 [P]  self-building/test/shape-not-truth.test.ts
T045 [P]  self-building/test/migration.test.ts
T046 [P]  self-building/test/portability.test.ts
T047 [P]  NEEDS-CLARIFICATION TODOs
T048 [P]  self-building/test/no-vendor.test.ts
```
