# Tasks: Traffic-aware pre-rendering (TPR)

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: `packages/traffic` (`@ever-zero/traffic` — the demand recorder, scheduled rollup writer, `DemandSource` seam, ranker, head-policy, prebaker/promotion, the summary + config schemas) plus three thin touch-points: the runtime PERSIST stage (`packages/runtime/src/pipeline/persist.ts`), the CLI build/deploy commands (`apps/cli/src/commands/`), and two optional `DemandSource` plugins (`plugins/demand-cloudflare-zone`, `plugins/demand-access-log`). The full caching subsystem, the Tier-2/3 distillation/eval loop, deploy-target packaging, the request-render pipeline stages, and the cron/scheduler mechanism are out of scope (spec "Out of Scope"); TPR only consumes the `CacheProvider`/`RenderEngine`/`GitProvider` seams and emits to `ever.output/`.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish. `@ever-zero/traffic` is a workspace package under `packages/*`, so its `tsconfig.json` extends `../../tsconfig.base.json`; the two `DemandSource` plugins live under `plugins/*` and extend `../../../tsconfig.base.json`.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green.

---

## As-built status (additive — read before the task list)

The capability shipped **inside `@ever-zero/runtime`** rather than a standalone `@ever-zero/traffic` package. The Phase A–E tasks below are kept verbatim as the *design-intent* plan; their **realised equivalents** live in the runtime. Below, each original task carries an as-built note in brackets. No task was deleted; new tasks **T046–T053** capture the shipped work and the forward-looking follow-ups (research.md "Known gaps / follow-ups" G1–G6). Authoritative code: `packages/runtime/src/{hooks,types,errors,runtime}.ts`, `packages/runtime/src/traffic/{record,rollup}.ts`, `packages/runtime/src/tiers/{promote,tier0-prebake}.ts`; tests: `packages/runtime/test/{demand-traffic-improvements,tiers-and-promotion}.test.ts`; artifact schema: `docs/specs/003-runtime-lifecycle/contracts/traffic-artifact.schema.json`.

**Equivalence map (planned → as-built, all DONE in the runtime):**

| Planned task(s) | As-built realisation | Status |
|---|---|---|
| T011, T022 (recorder) | `TrafficRecorder` (`traffic/record.ts`) — `record`/`snapshot`/`get`/`routes`/`size`/`reset`/`markPrebakeCandidate` | ✅ Done (different package/name) |
| T009, T021 (summary schema) | `TrafficArtifactSchema`/`StrictTrafficArtifactSchema`/`RouteDemandSchema` (`traffic/rollup.ts`) + JSON Schema (003 contract) | ✅ Done (`TrafficArtifact`, not `TrafficSummary`) |
| T013, T014, T025, T026 (aggregate/rollup writer) | `rollup()` + `safeValidateArtifact` (`traffic/rollup.ts`); Git write = `Runtime.rollupTraffic()` via kernel | ✅ Done (returns artifact; commit is kernel's) |
| T015, T016, T027, T028 (rank + head policy) | `selectPrebakeTargets()` + `DEFAULT_PREBAKE_HEAD` (`tiers/tier0-prebake.ts`) | ⚠️ Done as fixed-head; coverage/budget policy = G1 |
| T017, T029 (prebaker) | `selectPrebakeTargets` + `Runtime.warm()` + `assertCommittedOnly` | ✅ Done (no-DB guard via `WarmReachedDbError`) |
| T018, T030 (promotion) | `PromotionEngine` + `PROMOTIONS` (`tiers/promote.ts`) | ⚠️ Tier-transition events; promote/demote diff = G4 |
| T019, T031 (fallback) | Tail = any route not selected; Tier-1 cache-on-first-hit (cache subsystem) | ✅ Done (via the cache layer) |
| T012, T023, T024, T037 (source/normalize/plugins) | `request:served` hook (default) + `deploy-cloudflare` `TrafficIngestAdapter`/`normalizeZoneRow` | ⚠️ Done for CF zone; generic `DemandSource`/access-log = G5 |
| T033 (PERSIST wire) | `request:served` hook fired at Persist → `TrafficRecorder.record` | ✅ Done (hook bus) |
| T034, T035, T036 (CLI build/deploy/rollup verbs) | `apps/cli/src/commands/build.ts` (plan only; `baked:false`) | ⏳ Plan shipped; live bake + verbs = G6 |
| T020, T040, T041, T042, T043 (repro/perf/revert/guardrails) | covered behaviorally (pure-fn selection, `assertCommittedOnly`) | ⚠️ Partial; dedicated fixtures/tests = forward-looking |

---

## Phase A — Setup (package.json, tsconfig, deps, scaffolding)

- **T001** Create the `@ever-zero/traffic` package manifest at `packages/traffic/package.json` — name `@ever-zero/traffic`, `type: module`, `exports` → `./src/index.ts` (and built `./dist`), dependencies: `zod` (summary/config validation via Standard Schema, Appendix L.3), with `@ever-zero/core`, `@ever-zero/kernel`, `@ever-zero/plugin` as workspace/type deps only (the `CacheProvider`/`GitProvider`/`RenderEngine`/`Transformer` seams are consumed by token, never bundled); `vitest` devDep. Assert NO direct render-engine / deploy-target / production-DB dependency (NFR-002, NFR-003, NFR-009, CON Principle 8).

- **T002** [P] Add `packages/traffic/tsconfig.json` extending `../../tsconfig.base.json` with `strict: true`, `exactOptionalPropertyTypes: true`, and `composite` project references to `../core`, `../kernel`, `../plugin` (types only) — so the seam interfaces import as refs without a vendor edge (NFR-009, plan "Technical Context").

- **T003** [P] Add `packages/traffic/vitest.config.ts` wiring Vitest over `packages/traffic/test/`, with a separate `tsc --noEmit` typecheck script, and a fixtures glob so the golden data-repo fixtures (T008) are loadable (NFR-002/005 reproducibility tests run here).

- **T004** [P] Add the empty source-tree scaffolding for `@ever-zero/traffic` — create stub files (each exporting a typed `throw new Error('not implemented')` or `{}`) so imports resolve while tests are written red: `packages/traffic/src/index.ts`, `types.ts`, `record/{demand-recorder,demand-buffer}.ts`, `rollup/{rollup,aggregate,writer}.ts`, `source/{demand-source,request-log.source,normalize}.ts`, `rank/{rank,head-policy}.ts`, `prebake/{prebaker,promotion,fallback}.ts`, and `schema/{summary.schema,config.schema}.ts` (plan "Project Structure").

- **T005** [P] Port the contract schemas into the package as the real validators' home — create `packages/traffic/src/schema/summary.schema.ts` and `packages/traffic/src/schema/config.schema.ts` as typed stubs whose exported names mirror `contracts/traffic-summary.schema.ts` (`Route`, `Tier`, `DemandSourceId`, `RouteDemand`, `TrafficSummary`, `HeadPolicy`, `TrafficConfig` + inferred types), throwing until T021 fills them. Keeps every later import (`schema → rank → prebake`) resolvable. Depends on T004.

- **T006** [P] Port the seam interface surface into the package — create `packages/traffic/src/types.ts` re-declaring the `contracts/demand-source.contract.ts` interfaces (`DemandRecord`, `DemandSource`, `DemandRecorder`, `RollupWriter`, `RankedRoute`, `DemandRanking`, `HeadSet`, `PromotionEvent`, `Ranker`, `Prebaker`, `PrebakeCycle`) plus the `Route`/`Tier`/`DataVersion`/`DemandSourceId` aliases (data-model §1–§8). Type-only; no logic. Depends on T004.

- **T007** [P] Add the two optional `DemandSource` plugin package skeletons — `plugins/demand-cloudflare-zone/package.json` (name `ever-plugin-demand-cloudflare-zone`, `tsconfig.json` extending `../../../tsconfig.base.json`) + `plugins/demand-cloudflare-zone/src/index.ts` stub, and the same for `plugins/demand-access-log/` (`ever-plugin-demand-access-log`). Each is a runtime plugin declaring least-privilege `needs` (CF: network host + a zone-token secret *by name*; access-log: fs read), per constitution §9 (FR-013). Stubs only.

- **T008** Add the shared golden test fixtures under `packages/traffic/test/fixtures/` — a `repo-power-law/` data repo (committed `.ever/traffic/summary@<date>.json` whose top routes carry ~90% of `totalRequests`, a `latest.json` pointer, and a content tree at a known `dataVersion`), a `repo-flat-curve/` (deliberately flat demand to force the cap), a `repo-no-summary/` (cold-start: no `.ever/traffic/`), a `repo-corrupt-summary/` (malformed JSON), a `repo-phantom-route/` (summary references a route whose content was removed), and a `records-stream.json` fixture of raw `DemandRecord`s for the rollup. Depends on T005/T006 so the fixtures type-check against the schema. Gates the integration tests T018–T020.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Schema / contract tests

- **T009** [P] Write `packages/traffic/test/summary-schema.test.ts` validating fixtures against `src/schema/summary.schema.ts` — a well-formed `TrafficSummary` passes; the `Σ routes[].count === totalRequests` refine fails on a tampered total; the unique-by-`route` refine fails on a duplicate row; `share ∈ 0..1`, `tier ∈ {0,1,2,3}`, ISO-8601 datetimes, and non-empty `route` are enforced (FR-002/003/004, data-model §2, contract `traffic-summary.schema.ts`). Must fail (stub schema).

- **T010** [P] Write `packages/traffic/test/config-schema.test.ts` for the `ever.yml` `traffic:` block — defaults resolve (`source: 'request-log'`, `cadence: 'weekly'`, `policy.coverageTarget: 0.9`, `policy.maxRoutes: 200`, `onMissingSummary: 'empty-head'`); a custom `seed` list and `bakeBudgetMs` parse; an unknown `onMissingSummary` value rejects (FR-012, FR-016, research D2/D4/D6, contract `TrafficConfig`). Must fail.

### Recorder / source tests

- **T011** [P] Write `packages/traffic/test/demand-recorder.test.ts` — `record({route,tier,hit,cost})` buffers a `DemandRecord` per call capturing `route`, `count`, `lastSeen`, `tier`, `hit`, `cost`, and the `source` provenance; repeated records for the same route accumulate `count` and advance `lastSeen`; `drain()` returns a **consistent point-in-time snapshot** and clears the buffer so concurrent post-drain records accrue to the next cycle (FR-001, contract `DemandRecorder`, data-model §1, Complexity "concurrent rollup vs serving"). Must fail.

- **T012** [P] Write `packages/traffic/test/request-log.source.test.ts` — the default `request-log` `DemandSource` yields `DemandRecord`s from drained recorder telemetry over a `{start,end}` window with `id === 'request-log'`, available with no host dashboard (FR-012, contract SEAM 1, research D7). Plus `normalize.test.ts` assertions: an arbitrary host-shaped payload is mapped to the *same* `{route,count,lastSeen,tier,hit,cost}` record and **schema-validated at the boundary**, and a payload carrying an injected instruction field is treated as inert data, never executed (FR-013, NFR-007, research D7). Must fail.

### Rollup tests

- **T013** [P] Write `packages/traffic/test/aggregate.test.ts` — aggregating a `DemandRecord[]` produces `RouteDemand` rows with correct `count`, `share = count/totalRequests`, most-recent `lastSeen`, `tierMix` hit/miss distribution, and mean `avgCost`; `totalRequests === Σ count`; rows are unique by route (data-model §2, contract `RollupWriter`). Must fail.

- **T014** [P] Write `packages/traffic/test/rollup-writer.test.ts` — `rollup({records,dataVersion,source,window})` builds a valid `TrafficSummary`, writes `.ever/traffic/summary@<date>.json` + updates `latest.json`, and commits **once** via an injected `GitProvider` mock, returning `{summary, path, commit}`; the written artifact is pure **data** (no executable content) and round-trips through the schema (FR-002/003/004, NFR-003, research D1, contract SEAM 3, quickstart §2). Must fail.

### Ranking & head-policy tests

- **T015** [P] Write `packages/traffic/test/rank.test.ts` — `rank(summary)` returns a `DemandRanking` strictly ordered by descending `count`, ties broken deterministically by `lastSeen` then `route` (NFR-005), 1-based `rank`, and a monotonically non-decreasing `cumulativeShare` whose last value ≈ 1 (FR-005, FR-014, data-model §3, contract `Ranker`). Must fail.

- **T016** [P] Write `packages/traffic/test/head-policy.test.ts` — over `repo-power-law`, the head stops at the `coverageTarget` (~50–200 routes ≈ 90% of traffic); over `repo-flat-curve`, the head is truncated at the `maxRoutes` hard cap (default 200) so a flat curve cannot explode the bake; an optional `bakeBudgetMs` ceiling further truncates; the effective head is the **smallest** set satisfying cap + budget while approaching coverage (FR-006, FR-016, research D2, spec edge case "power-law fails"). Must fail.

### Prebaker / promotion / fallback tests

- **T017** [P] Write `packages/traffic/test/prebaker.test.ts` — `prebake({summary,ranking,policy,dataVersion,presentRoutes,previousHead})` returns a bounded `HeadSet` whose `routes` ⊆ `presentRoutes` (phantom routes for removed content dropped — spec edge case, `repo-phantom-route`), with a deterministic `reproducibleKey = hash(rankingId,dataVersion,policy)` so the same inputs yield the same head (FR-006/008/010); `summary === null` ⇒ **empty head, build still succeeds** (cold-start/missing, research D3/D4); output is described as emitted to `ever.output/`, never committed (NFR-003, contract SEAM 4, data-model §4/§7). Must fail.

- **T018** [P] Write `packages/traffic/test/promotion.test.ts` — diffing `previousHead` vs the new head emits `PromotionEvent`s: a risen route ⇒ `{kind:'promote', reason:'demand-rose'}`, a fallen route ⇒ `{kind:'demote', reason:'demand-fell'}`, a removed-content route ⇒ `reason:'content-removed'`, and a cold-start seed entry ⇒ `reason:'seed'`; promotion is **eventual** (computed at this cycle from committed inputs, never instantaneous), and the event set equals the reviewable repo diff (FR-008, NFR-008, data-model §8, quickstart §5). Must fail.

- **T019** [P] Write `packages/traffic/test/fallback.test.ts` — a route **not** in the head is classified as a `TailRoute` served on demand and cached on first hit (Tier-1): first resolve generates (miss), second is a cache hit with no re-generation, routed through the injected `CacheProvider` seam; the tail absorbs not-yet-promoted demand spikes (FR-007, NFR-001/008, data-model §5, quickstart §4). Must fail.

### Reproducibility / no-DB-coupling integration test

- **T020** Write `packages/traffic/test/reproducible.test.ts` end-to-end over the `Ranker`+`Prebaker` against `repo-power-law` — baking the same committed repo **twice** yields byte-identical `HeadSet.routes` + matching `reproducibleKey`; baking with the production DB made unreachable still produces the **same** head from committed inputs only (FR-009, NFR-002); simulating two deploy presets (the prebake is a pure function of summary + data) yields the same head (FR-010, NFR-005); the `repo-corrupt-summary`/`repo-no-summary` fixtures degrade to an empty head without failing (research D4, quickstart §6). Depends on the fixtures (T008) and the unit specs (T013–T019) existing red.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### Schemas & types (no internal deps — implement first)

- **T021** Implement the Zod/Standard-Schema validators in `packages/traffic/src/schema/summary.schema.ts` and `packages/traffic/src/schema/config.schema.ts` — `Route`, `Tier`, `DemandSourceId`, `RouteDemand`, `TrafficSummary` (with the `Σ count === totalRequests` and unique-`route` refines), `HeadPolicy`, and `TrafficConfig` (with the documented defaults) exactly per `contracts/traffic-summary.schema.ts`, exporting both the schemas and the inferred types. Makes T009 + T010 green. Depends on T005.

### Recorder & sources

- **T022** Implement the demand recorder + buffer in `packages/traffic/src/record/demand-recorder.ts` and `packages/traffic/src/record/demand-buffer.ts` — `record(input)` accumulates per-route counts/recency/tier/hit/cost into an in-memory (edge-safe) buffer tagged with the `source` id; `drain()` returns a consistent point-in-time snapshot and resets so concurrent records accrue to the next cycle (FR-001, contract `DemandRecorder`, data-model §1, Complexity "concurrent rollup vs serving"). Makes T011 green. Depends on T006, T021.

- **T023** [P] Implement the `DemandSource` seam + default source in `packages/traffic/src/source/demand-source.ts` (the interface re-export) and `packages/traffic/src/source/request-log.source.ts` — the default `request-log` source streams normalised `DemandRecord`s from drained recorder telemetry over a window, `id === 'request-log'`, host-dashboard-free (FR-012, contract SEAM 1, research D7). Makes the request-log half of T012 green. Depends on T006, T021, T022.

- **T024** [P] Implement the normalisation boundary in `packages/traffic/src/source/normalize.ts` — map any source payload to the canonical `{route,count,lastSeen,tier,hit,cost}` shape and **schema-validate** each record at ingest; ingested analytics is data only, never executed, never surfaced as content (FR-013, NFR-007, research D7). Makes the normalize half of T012 green. Depends on T021.

### Rollup

- **T025** Implement aggregation in `packages/traffic/src/rollup/aggregate.ts` — fold `DemandRecord[]` into `RouteDemand[]` rows (count, `share`, most-recent `lastSeen`, `tierMix`, `avgCost`) and `totalRequests`, unique by route (data-model §2). Makes T013 green. Depends on T021.

- **T026** Implement the rollup writer in `packages/traffic/src/rollup/rollup.ts` and `packages/traffic/src/rollup/writer.ts` — assemble a schema-valid `TrafficSummary` from aggregated rows + `dataVersion` + `window` + `source`, write `.ever/traffic/summary@<date>.json`, update `latest.json`, and commit once through an injected `GitProvider` (the impl itself is an out-of-scope seam), returning `{summary, path, commit}`; writes **data** only into the data repo (FR-002/003/004, NFR-003, research D1, contract SEAM 3). Makes T014 green. Depends on T025, T021.

### Ranking & head policy

- **T027** Implement the ranker in `packages/traffic/src/rank/rank.ts` — `rank(summary)` sorts routes by descending `count` with deterministic tie-breaks (`lastSeen` then `route`), assigns 1-based `rank`, and computes running `cumulativeShare` (FR-005, FR-014, data-model §3, contract `Ranker`). Makes T015 green. Depends on T021.

- **T028** Implement the head-bounding policy in `packages/traffic/src/rank/head-policy.ts` — select the smallest prefix of the ranking that approaches `coverageTarget`, hard-capped at `maxRoutes`, further truncated by an optional `bakeBudgetMs` ceiling, evaluated in that order; bounds the bake to the hot set regardless of curve flatness (FR-006, FR-016, research D2, spec edge case). Makes T016 green. Depends on T027, T021.

### Prebaker, promotion, fallback

- **T029** Implement the prebaker in `packages/traffic/src/prebake/prebaker.ts` — from `{summary, ranking, policy, dataVersion, presentRoutes, previousHead}` compute a bounded `HeadSet`, intersecting the head with `presentRoutes` to drop phantom routes for removed content, computing `coverage` and a deterministic `reproducibleKey`; on `summary === null` return an empty head (with optional `policy.seed`) and a successful build; describe Tier-0 output as emitted to `ever.output/` outside the repo (FR-006/008/009/010, NFR-002/003, research D3/D4, contract SEAM 4, data-model §4/§7). Makes T017 green. Depends on T028, T021.

- **T030** [P] Implement promotion/demotion diffing in `packages/traffic/src/prebake/promotion.ts` — diff `previousHead` vs the new head into `PromotionEvent[]` with the four `reason`s (`demand-rose`/`demand-fell`/`content-removed`/`seed`) and `from/toRank`; promotion is eventual (this-cycle, from committed inputs) and the event set is exactly the reviewable repo diff (FR-008, NFR-008, data-model §8). Makes T018 green. Depends on T029.

- **T031** [P] Implement tail fallback wiring in `packages/traffic/src/prebake/fallback.ts` — classify non-head routes as `TailRoute`s served on demand and cached on first hit through the injected `CacheProvider` seam (Tier-1 / ISR-style), so repeat tail requests are not re-generated and spikes are absorbed pending promotion (FR-007, NFR-001/008, data-model §5). Makes T019 green. Depends on T029.

- **T032** Implement the public package surface in `packages/traffic/src/index.ts` — export the schemas/types, `DemandRecorder`, the default `request-log` `DemandSource` + `normalize`, the `RollupWriter`, the `Ranker`, the head-policy, and the `Prebaker`, and provide the `PrebakeCycle` orchestrator that, from committed inputs only, runs `rank → head-policy → prebake → promotions` and reports `{head, promotions}` (FR-005/008/009/010, contract `PrebakeCycle`, data-model §7). Makes T020 green. Depends on T021–T031.

---

## Phase D — Integration (wire into runtime / CLI / plugin host)

- **T033** Wire the recorder into the runtime PERSIST stage — update `packages/runtime/src/pipeline/persist.ts` to call `demandRecorder.record({ route: intent.route, tier, hit, cost })` after a request is served, sourcing `tier`/`cost` from the same OTel trace data, with zero change to the request's response (FR-001, plan "minimal touch points", §75.4). Adds an integration test `packages/runtime/test/persist-demand.test.ts` proving a served request produces exactly one buffered record.

- **T034** Wire the prebake phase into `0 build` — update `apps/cli/src/commands/build.ts` so the build runs SEQUENTIALLY `transform (Oxc) → read committed summary (`latest.json`) → rank → prebake(head) → emit ever.output/`, computing `dataVersion` from the tree at HEAD via the `GitProvider`, reaching the production DB **never**, and degrading to an empty head when the summary is missing/corrupt (FR-005/009/010, NFR-002, research D4/D5, contract "0 build", quickstart §3).

- **T035** Surface the deploy reporting line — update `apps/cli/src/commands/` (the `0 deploy` path) to print `+ build · N routes prebaked (X% of traffic)` from `HeadSet.routes.length` and `HeadSet.coverage` (FR-006, contract "0 deploy", quickstart §3, design §4851). Add `apps/cli/test/deploy-report.test.ts`.

- **T036** Add the `0 traffic rollup` command — wire a CLI verb in `apps/cli/src/commands/` that drains the recorder (or runs the configured `DemandSource.collect()` over the cadence window), invokes the `RollupWriter`, and commits `.ever/traffic/summary@<date>.json`; this is the manually-invocable form of the scheduled rollup (the cron/scheduler is out of scope) (FR-002, research D6, quickstart §2). Add `apps/cli/test/traffic-rollup.test.ts`.

- **T037** [P] Implement the optional `DemandSource` plugins behind the seam — `plugins/demand-cloudflare-zone/src/index.ts` queries the Cloudflare GraphQL Analytics API at deploy and normalises each row through `normalize` into `DemandRecord`s (declaring a network host + a zone-token secret *by name*); `plugins/demand-access-log/src/index.ts` parses VPS access logs (declaring fs read). Both are runtime plugins selected by token in `ever.yml`, never build-wired, ingesting data only (FR-013, NFR-007, constitution §9, design ref #10). Add `plugins/demand-cloudflare-zone/test/normalize-zone.test.ts`.

- **T038** Register `@ever-zero/traffic` and the two plugins in the workspace and build pipeline — add `packages/traffic`, `plugins/demand-cloudflare-zone`, `plugins/demand-access-log` to the root workspace config and the build/test/typecheck tasks, confirming `@ever-zero/traffic` resolves from the workspace and the plugins are discoverable as `ever-plugin-*` (quickstart prereqs). Touches root `package.json` / `pnpm-workspace.yaml` / `turbo.json`.

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- **T039** [P] Author `packages/traffic/README.md` from `quickstart.md` — the serve → record → rollup commit → build/prebake → promote/demote → revert loop, the `ever.yml` `traffic:` block, and the reproducibility/revert verifications (FR-004, NFR-004, quickstart §0–§8). Docs-only.

- **T040** [P] Add the bake-bounded performance assertion in `packages/traffic/test/bake-bounded.test.ts` — a 100k-route fixture with a power-law summary bakes only the bounded head (≤ `maxRoutes`), proving Tier-0 generation scales with the hot set and not total route count ("seconds, not 30 minutes") (NFR-001, FR-016, §8.1/§75.4, plan Complexity "power-law fails"). Perf edge case.

- **T041** [P] Add the revert-not-outage guard in `packages/traffic/test/revert-posture.test.ts` — reverting the `summary@<date>` commit (via the `GitProvider` mock) restores the prior `HeadSet` with no rebuild forensics, and `git log .ever/traffic/` reads as the release-over-release demand diff (FR-011, NFR-004, quickstart §7, plan Gate G). Edge case.

- **T042** [P] Add the facts-only / no-vendor guardrail in `packages/traffic/test/facts-only.test.ts` (or a lint rule) — assert nothing under `.ever/traffic/` is executable code (only the `TrafficSummary` data shape is committed), the prebaked head is emitted to `ever.output/` and never committed, and `@ever-zero/traffic` imports no render-engine / deploy-target / production-DB package (NFR-002/003, constitution §1, Principle 8, plan Gate A). Guardrail.

- **T043** [P] Add the cross-source-identical-prebake assertion in `packages/traffic/test/source-parity.test.ts` — a summary produced from the `request-log` source and an equivalent one normalised from a host-analytics payload drive **byte-identical** rankings and head sets, proving prebake logic is identical regardless of source (FR-013, NFR-005, §8.1, research D7). Edge case.

- **T044** [P] Record the open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — exact head-policy default numbers (90% / 200 / budget) in `packages/traffic/src/rank/head-policy.ts` (research D2), the rollup cadence/trigger interval in `packages/traffic/src/schema/config.schema.ts` (research D6), audience attribution / per-audience head in `packages/traffic/src/record/demand-recorder.ts` (the reserved `audience` field, research D8), and stale-data revalidation-vs-rebake interaction in `packages/traffic/src/prebake/prebaker.ts` (research D5) — each linked to `research.md`. Docs/comments.

- **T045** [P] Document the ranking-as-eval-budget seam in `packages/traffic/src/index.ts` — export `DemandRanking` as the canonical "one list, two uses" producer the self-improvement loop (§14, out of scope here) consumes for eval/distillation/review order, with a stub link to `014-*` (FR-014, research D9, §76.6 "effort tracks attention"). Docs/comment + export note.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T007 precede all of Phase B and C. T005/T006 (schema + type stubs) gate every later import; T008 (fixtures) depends on T005/T006 and gates the integration tests T016–T020.
- **TDD ordering:** every Phase B test (T009–T020) is authored *red* before its Phase C counterpart. Specifically: T009/T010→T021, T011→T022, T012→{T023,T024}, T013→T025, T014→T026, T015→T027, T016→T028, T017→T029, T018→T030, T019→T031, T020→T032.
- **Schemas/types before everything that reads them:** T021 (validators) blocks T022–T032; T005/T006 stubs unblock the red tests before T021 fills them.
- **`@ever-zero/traffic` internal chain:**
  - T022 (recorder/buffer) blocks T023 (request-log source) and T033 (runtime wire).
  - T025 (aggregate) blocks T026 (rollup writer).
  - T027 (rank) blocks T028 (head-policy) and T029 (prebaker).
  - T028 (head-policy) blocks T029 (prebaker).
  - T029 (prebaker) blocks T030 (promotion), T031 (fallback), and T032 (index orchestrator).
  - T023, T024, T026, T030, T031 all converge at T032 (the `PrebakeCycle` orchestrator).
- **Integration after core:** T033 depends on T022; T034 depends on T032 + T028; T035 depends on T029/T032; T036 depends on T026 (+ T023/T024); T037 depends on T024 (the `normalize` boundary); T038 (workspace wiring) can land once the package compiles (after T032) but before the full suite runs green.
- **Polish last:** T039–T045 depend on a green Phase C/D (the modules they document, profile, or audit must exist) — T040/T041/T043 reuse the T008 fixtures.

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 package manifest exists):**
```
T002 [P]  packages/traffic/tsconfig.json
T003 [P]  packages/traffic/vitest.config.ts
T004 [P]  packages/traffic/src/* stubs
T005 [P]  src/schema/{summary,config}.schema.ts stubs
T006 [P]  src/types.ts (seam interfaces)
T007 [P]  plugins/demand-{cloudflare-zone,access-log}/* skeletons
```
Different files, no shared state — run together. (T008 follows once T005/T006 exist.)

**Batch 2 — Tests-first, written red in parallel (after T007 + T008):**
```
T009 [P]  test/summary-schema.test.ts
T010 [P]  test/config-schema.test.ts
T011 [P]  test/demand-recorder.test.ts
T012 [P]  test/request-log.source.test.ts + normalize
T013 [P]  test/aggregate.test.ts
T014 [P]  test/rollup-writer.test.ts
T015 [P]  test/rank.test.ts
T016 [P]  test/head-policy.test.ts
T017 [P]  test/prebaker.test.ts
T018 [P]  test/promotion.test.ts
T019 [P]  test/fallback.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T020 follows once these exist.)

**Batch 3 — Independent core modules (after T021 schemas land, while the rank→prebake chain proceeds):**
```
T023 [P]  src/source/request-log.source.ts
T024 [P]  src/source/normalize.ts
```
No shared file with the rank/prebake chain; they converge only at T032 (the orchestrator). Likewise, after T029, `T030 [P]` (promotion) and `T031 [P]` (fallback) run together.

**Batch 4 — Polish (after Phase C/D green):**
```
T039 [P]  packages/traffic/README.md
T040 [P]  test/bake-bounded.test.ts
T041 [P]  test/revert-posture.test.ts
T042 [P]  test/facts-only.test.ts
T043 [P]  test/source-parity.test.ts
T044 [P]  NEEDS-CLARIFICATION TODOs
T045 [P]  ranking-as-eval-budget seam note
```

---

## Phase F — As-built (shipped in `@ever-zero/runtime`) + follow-ups (additive)

These tasks reflect what actually shipped and the remaining forward-looking work. T046–T051 are **DONE** (the realised equivalents of the planned tasks, in the runtime package); T052–T053 are **open follow-ups** mirroring research.md "Known gaps / follow-ups." None of T001–T045 is removed; these supplement them.

- **T046** ✅ DONE — Demand recording shipped as `TrafficRecorder` in `packages/runtime/src/traffic/record.ts` (`record(DemandSignal)`, `snapshot()`, `get`/`routes`/`size`/`reset`, `markPrebakeCandidate`; non-finite/negative cost coerced to 0). Demand atom + hook bus: `packages/runtime/src/hooks.ts` (`DemandSignal`, `request:served`, `createRuntimeHooks`). Realises T011/T022/T033 (FR-001/019/020). Tested in `packages/runtime/test/demand-traffic-improvements.test.ts`.

- **T047** ✅ DONE — The committed artifact + validators shipped as `TrafficArtifact` (`packages/runtime/src/types.ts`), `rollup()` + `TrafficArtifactSchema`/`StrictTrafficArtifactSchema`/`RouteDemandSchema`/`safeValidateArtifact` (`packages/runtime/src/traffic/rollup.ts`), against the authoritative JSON Schema `docs/specs/003-runtime-lifecycle/contracts/traffic-artifact.schema.json`. Realises T009/T013/T014/T021/T025/T026 (FR-002/003/004/018/021). Stable diffable order; opt-out `validate:false`; non-throwing corrupt-artifact branch.

- **T048** ✅ DONE — Ranking + head selection shipped as `selectPrebakeTargets(artifact, manifest, head?)` → `PrebakeTarget[]` (candidates first, then descending `requestCount` tie-broken by route, manifest-intersected to drop phantom routes), with `DEFAULT_PREBAKE_HEAD = 20` (`packages/runtime/src/tiers/tier0-prebake.ts`). Realises T015/T016/T017/T027/T028/T029 (FR-005/006/023). Phantom-route exclusion verified.

- **T049** ✅ DONE — Promotion loop shipped as `PromotionEngine` + `PROMOTIONS` + `isLegalPromotion` + `DEFAULT_PREBAKE_THRESHOLD = 50` (`packages/runtime/src/tiers/promote.ts`); cheaper-only 3→1→2→0 transitions; a route crossing the prebake threshold is marked a candidate. Realises T018/T030 (FR-008/022). Tested in `packages/runtime/test/tiers-and-promotion.test.ts`.

- **T050** ✅ DONE — Warm/prebake + no-DB guard shipped as `Runtime.warm(manifest)` → `WarmResult { prebaked, attempted?, failed? }` and `Runtime.rollupTraffic()` (`packages/runtime/src/runtime.ts`), with `assertCommittedOnly()` → `WarmReachedDbError` (`tiers/tier0-prebake.ts`, `errors.ts`) and `PREBAKE_ORIGIN`/`PREBAKE_USER_AGENT`. A single route failing never aborts the warm. Realises T020/T032/T042 behavior (FR-009/010/024/025, NFR-002/003).

- **T051** ✅ DONE — Host-analytics ingest shipped as the `deploy-cloudflare` `TrafficIngestAdapter` (`cf-zone-analytics`, `requiresCustomDomain`) with `normalizeZoneRow` and the `*.workers.dev`/no-token in-repo-log fallback; token resolved by name (`ZONE_ANALYTICS_SECRET`) (`packages/plugins/deploy-cloudflare/src/zone-analytics.ts`, `contract.ts`). Realises T037 (FR-013/026, NFR-007).

- **T052** ⏳ FOLLOW-UP (gap G1/G4) — Implement the richer head policy and the promote/demote event diff additively in `packages/runtime/src/tiers/tier0-prebake.ts` and `tiers/promote.ts`: a `HeadPolicy` (coverage target → hard cap 200 → `bakeBudgetMs` → optional `seed`) and a deterministic `reproducibleKey`, plus a cross-cycle `PromotionEvent[]` (promote/demote with reason) — all defaulting to today's `DEFAULT_PREBAKE_HEAD = 20` count behavior so nothing regresses. (Realises the unwired half of T016/T028/T030/T040/T041.)

- **T053** ⏳ FOLLOW-UP (gap G2/G6) — Wire the loop end-to-end through the CLI: the dated `summary@<date>.json` write + `latest.json` pointer via the GitProvider, the `0 traffic rollup` verb, the `0 deploy` `N routes prebaked (X% of traffic)` line, and the live `0 build` bake (run plugin `build` hooks → emit `ever.output/`) replacing today's `baked: false` plan in `apps/cli/src/commands/build.ts`. Optionally extend `TrafficArtifact` additively with `windowStart`/`windowEnd`/`source`/`dataVersion`/`totalRequests`. (Realises the unwired half of T034/T035/T036.)
