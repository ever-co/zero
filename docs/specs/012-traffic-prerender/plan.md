# Implementation Plan: Traffic-aware pre-rendering (TPR)

**Spec**: ./spec.md · **Repo**: ever

> **Feature key**: `012-traffic-prerender` · **Product**: framework · **Status**: Draft
> **Grounding**: design doc §8 / §8.1, §45 (the data repo), §52 / Table 26, §75.1 / §75.4 (the three times), §76.6 (prebake/promotion loop as live ops), Appendix L (decided MVP stack), design refs #9–#10 (traffic-aware pre-rendering + zone analytics). Every requirement below traces to one of these anchors; nothing is invented. Genuine gaps are carried as **[NEEDS CLARIFICATION]**.

---

## Technical Context

| Aspect | Choice | Why (traced to Appendix L / constitution) |
|---|---|---|
| **Language / runtime** | TypeScript on **Node ≥ 24** (Active LTS) | Appendix L.1: latest LTS, above Vite 8's floor; Bun/Deno are first-class deploy runtimes but dev/build run best on Node 24. Constitution §12: single complete TS runtime; Python/Rust deferred. |
| **Build / dev (fixed substrate)** | **Vite 8** (Rolldown + Oxc) | Appendix L.1 + constitution §8 fixed substrate. The prebake step is a phase inside `0 build`, not a separate tool. |
| **Server substrate (fixed)** | **Nitro v3 / h3 v2** | Appendix L.1 + constitution §8. The runtime that records demand and that the prebaker warms runs on Nitro; web-standard `Request`/`Response`; Node/Bun/Deno/edge presets give portability (NFR-005). |
| **Cache / storage** | **unstorage** (Nitro drivers) behind the `CacheProvider` | Appendix L.4: one KV API across memory / FS / Redis / CF-KV. Tier-1 tail-cache and the prebaked Tier-0 artifact both land via this seam (NFR-001). Not hard-wired (NFR-009). |
| **Transformer** | **Oxc** (`oxc-transform`) behind `Transformer` | Appendix L.1. Used only if a prebaked route's plan lowers TS/JSX; same compiler as Vite 8 → zero toolchain drift. |
| **Git provider** | **isomorphic-git + Octokit** behind `GitProvider` | Appendix L.4: pure-JS git runs in Node and at the edge — needed to commit `summary@<date>` into the data repo (FR-003) and to compute `dataVersion` from the tree at HEAD. |
| **Demand source (default)** | **Runtime request log** via the `PERSIST` stage `telemetry.record(intent, tier, cost)` (§75.4 trace) | FR-012: the request log is the portable default, available on any target without a host dashboard. *(As-built: realised as the typed `request:served` hook on the `hookable` demand bus → `TrafficRecorder.record(DemandSignal)`; see `packages/runtime/src/hooks.ts`.)* |
| **Demand source (optional)** | Host-native analytics behind a `DemandSource` adapter — Cloudflare zone analytics (GraphQL Analytics API, design ref #10), VPS access logs | FR-013: normalised into the *same* in-repo summary so prebake logic is identical (§8.1). |
| **Structured artifact validation** | **Zod via Standard Schema** | Appendix L.3: json-render catalogs are Zod; Standard Schema keeps the validator swappable. The traffic summary and ranking config are validated by a Zod/Standard-Schema sketch (this plan's contract). |
| **Scheduling** | Nitro task / cron trigger fires the rollup; **scheduler implementation is out of scope** (spec §"Out of Scope") | §76.6: "scheduled rollup writes `.ever/traffic/summary@<date>`." Spec scopes *that* it is scheduled, not the cron mechanism. |
| **Observability** | **OpenTelemetry** | Appendix L.4: Nitro + AI SDK emit OTel; the per-request demand record is sourced from the same trace data (`tier`, `cost`). |
| **Testing** | **Vitest** (Vite-native) for unit/contract; golden-fixture repos for reproducibility (NFR-002/005) | Vite 8 substrate → Vitest is the native test runner; reproducibility is asserted by baking the same fixture repo twice and on two presets and diffing the hot set. |
| **Target / runtime** | Portable across Nitro presets (Node, Bun, Deno, Cloudflare Workers, edge) | NFR-005 / §15.3 / Table 19: signal + decision belong to the runtime, not the platform. |
| **Performance & constraints** | Tier-0 generation bounded by the **hot set (~50–200 routes)**, not total route count — "seconds, not 30 minutes" on a 100k-page catalogue (§8.1). Build never reaches the production DB (NFR-002). Prebake reproducible from the committed repo alone (FR-010). | §8.1 + §75.4: build time grows with the hot set, capped by the power law. |

**Non-goals carried from spec**: Tier-2 template distillation / Tier-3 synthesis mechanics and eval gating (§9.1/§14); full cache-subsystem internals (L1/L2 keys, semantic cache); deploy-target packaging / host primitive mapping (Nitro presets, ISR/KV drivers — the deploy layer's concern, §15.3/§37); the request-time render pipeline stages themselves except where demand is recorded; the console/teaching command surface and the cron mechanism that *triggers* rollups.

---

## Constitution Check

One row per core principle. **PASS** = the design honours it; **NA** = principle not exercised by this feature; no **FAIL** is permitted to ship un-justified.

| # | Principle | Verdict | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The summary under `.ever/traffic/` is a *description of demand* — data, never code (FR-017, NFR-003). Prebaked Tier-0 output and any generated components are built into `ever.output/` **outside** the repo and never committed (design §3973–3988). `.ever/` is the framework-owned committed folder the constitution explicitly lists for "rolled-up traffic." |
| 2 | Agent is the request handler, not a codegen step | **PASS** | TPR does not turn Ever Zero into a build-time codegen step. The prebaker only *materialises and caches* the Agent's output for the hot set ahead of time; the tail is still handled by the Agent at request time (FR-007). Prebaking is the cache-warming of an Agent runtime, not a static-export. |
| 3 | Probabilistic planning, deterministic output | **PASS** | TPR consumes a ranking and bakes/caches projected output; it adds no new generation path. Determinism is unchanged — the same `(intent, data-version, seed)` is what makes a prebaked entry pinnable. TPR does not touch the projection/constrained-decode layer. |
| 4 | Cache-first; inference is the exception | **PASS** | This feature *is* the cache-first promotion loop made operable: head served from Tier-0 (no inference), tail from cache-on-first-hit Tier-1 (NFR-001). Build is reproducible from the repo and never reaches the production DB at build time (NFR-002, FR-009). |
| 5 | No hallucinated facts / no injected execution | **PASS** | Ingested host analytics are treated strictly as **data**, normalised through the `DemandSource` adapter; demand records are never presented as content facts and ingestion MUST NOT execute injected instructions (NFR-007). Validation is by schema at the ingest boundary. |
| 6 | Sandboxed execution — no iFrames, ever | **NA** | TPR introduces no client-side execution surface and no isolation boundary; it ranks and bakes. No iframe, no new client script path. |
| 7 | One source, every audience — bi-modal | **PASS** | Demand is recorded per route across audiences via the one pipeline (the human GET and the agent `tools/call` converge to the same intent/cache-key family except audience, §75.2). The ranking is audience-agnostic by default. *(Audience attribution is a [NEEDS CLARIFICATION], see Risks.)* |
| 8 | Everything swappable except fixed substrate | **PASS** | Fixed substrate (Vite/Nitro/kernel) is honoured. `DemandSource`, `CacheProvider`, `GitProvider`, `Transformer` are all provider seams; the MVP defaults (unstorage, isomorphic-git, request-log source) are behind interfaces and swappable (NFR-009). |
| 9 | Plugins install at runtime, never build-wired | **PASS** | The `DemandSource` adapter (e.g. `demand-cloudflare-zone`, `demand-access-log`) is a runtime plugin selected by token in `ever.yml`, declaring its needed resources (network host for the analytics API, a secret name for the zone token) under least privilege — never hard-wired into the build graph. |
| 10 | Self-improvement lands as reviewable, reversible commits | **PASS** | The rollup is a Git commit (`summary@<date>`); the prebake set is reproducible and a bad set is a *revert*, not an outage (FR-011, NFR-004). The loop only makes responses cheaper/faster — it never changes what the site says (§52/Table 26, §3584). |
| 11 | Stable, crawlable URLs | **PASS** | Whether a route is prebaked or served on demand does not change its address, shareability, or crawlability (NFR-006). The URL space is the input the ranking is keyed on; tiering is invisible to the address bar. |
| 12 | TypeScript first; one spec across languages | **PASS** | Ships in the single TS runtime (NFR-009). No agent-orchestration scope is added — TPR is serving discipline (caching/prebake), squarely the framework's job (§12). |

**Violations**: none. No principle is violated or requires written justification.

---

## Project Structure

This feature lives almost entirely in one new framework package plus a small touch-point in the runtime's PERSIST stage and the build pipeline. Real paths under the open-core `ever` repo (`apps/` + `packages/` + `plugins/`):

```
ever/
├─ packages/
│  ├─ traffic/                              # NEW — the TPR package (@ever-zero/traffic)
│  │  ├─ package.json
│  │  ├─ src/
│  │  │  ├─ index.ts                        # public exports
│  │  │  ├─ record/
│  │  │  │  ├─ demand-recorder.ts           # FR-001: per-route demand recorder (hooks PERSIST)
│  │  │  │  └─ demand-buffer.ts             # in-memory/edge buffer flushed by the rollup
│  │  │  ├─ rollup/
│  │  │  │  ├─ rollup.ts                    # FR-002: scheduled rollup → summary object
│  │  │  │  ├─ aggregate.ts                 # count/recency/tier/cost aggregation
│  │  │  │  └─ writer.ts                    # FR-003/004: writes .ever/traffic/summary@<date>.json via GitProvider
│  │  │  ├─ source/
│  │  │  │  ├─ demand-source.ts             # DemandSource interface (the seam)
│  │  │  │  ├─ request-log.source.ts        # FR-012: default source = runtime request log
│  │  │  │  └─ normalize.ts                 # FR-013/NFR-007: normalise any source → in-repo summary
│  │  │  ├─ rank/
│  │  │  │  ├─ rank.ts                      # FR-005: load summary, rank by demand
│  │  │  │  └─ head-policy.ts               # FR-006/FR-016: bound the head (cap policy)
│  │  │  ├─ prebake/
│  │  │  │  ├─ prebaker.ts                  # FR-006/008: bake head into Tier-0 (ever.output/)
│  │  │  │  ├─ promotion.ts                 # FR-008: promote/demote at warm boundary
│  │  │  │  └─ fallback.ts                  # FR-007: tail → on-demand + Tier-1 cache wiring
│  │  │  ├─ schema/
│  │  │  │  ├─ summary.schema.ts            # Zod/Standard-Schema for the summary artifact
│  │  │  │  └─ config.schema.ts             # ever.yml `traffic:` block schema
│  │  │  └─ types.ts
│  │  └─ test/
│  │     ├─ rank.test.ts
│  │     ├─ head-policy.test.ts
│  │     ├─ reproducible.test.ts            # NFR-002/005: same repo → same hot set, twice & cross-preset
│  │     └─ fixtures/                       # golden data repos w/ committed summaries
│  └─ runtime/                              # EXISTING — minimal touch points only
│     └─ src/pipeline/persist.ts            # +call demandRecorder.record(intent, tier, cost) (§75.4)
├─ apps/
│  └─ cli/
│     └─ src/commands/                      # EXISTING — wire prebake into `0 build`; surface `0 deploy` count line
│        └─ build.ts                        # build phase: transform(Oxc) → bake(head) → emit ever.output/
├─ plugins/
│  ├─ demand-cloudflare-zone/               # NEW — optional DemandSource plugin (FR-013, design ref #10)
│  │  └─ src/index.ts                       # queries CF GraphQL Analytics at deploy; needs zone token secret
│  └─ demand-access-log/                    # NEW — optional DemandSource plugin (VPS access logs)
│     └─ src/index.ts
└─ docs/specs/012-traffic-prerender/            # THIS feature's design artifacts
   ├─ spec.md
   ├─ plan.md
   ├─ research.md
   ├─ data-model.md
   ├─ quickstart.md
   └─ contracts/
      ├─ traffic-summary.schema.ts          # Zod/Standard-Schema sketch of the summary + config
      └─ demand-source.contract.ts          # DemandSource + Prebaker TS interface surface
```

**Out-of-repo invariant (NFR-003 / constitution §1)**: the prebaked Tier-0 output is emitted to `ever.output/` (the Build-Output-API analog, never committed). Only the **data** artifact `.ever/traffic/summary@<date>.json` is committed into the data repo. The `packages/`, `apps/`, `plugins/` code above lives in the *framework* repo (`ever`), not in any user's *data* repo.

### As-built project structure (additive — what actually shipped)

The structure above is the *design intent*. The capability shipped **inside `@ever-zero/runtime`** (folded into the runtime package rather than a separate `@ever-zero/traffic` workspace), keeping the same provider seams and the out-of-repo invariant. Verified paths:

```
ever/
├─ packages/
│  └─ runtime/                                  # @ever-zero/runtime — TPR lives here
│     ├─ src/
│     │  ├─ hooks.ts                            # demand hook bus: DemandSignal, RuntimeHooks (FR-001/020)
│     │  ├─ types.ts                            # RouteDemand, TrafficArtifact, Promotion (FR-018)
│     │  ├─ traffic/
│     │  │  ├─ record.ts                        # TrafficRecorder (record/snapshot/get/reset) (FR-001/019)
│     │  │  └─ rollup.ts                        # rollup() + schemas + safeValidateArtifact (FR-002/021)
│     │  ├─ tiers/
│     │  │  ├─ promote.ts                       # PromotionEngine, PROMOTIONS, threshold (FR-008/022)
│     │  │  └─ tier0-prebake.ts                 # selectPrebakeTargets, assertCommittedOnly (FR-006/023/025)
│     │  ├─ runtime.ts                          # Runtime.warm / rollupTraffic, WarmResult (FR-005/024)
│     │  ├─ errors.ts                           # WarmReachedDbError (FR-025)
│     │  └─ index.ts                            # public exports of all of the above
│     └─ test/
│        ├─ demand-traffic-improvements.test.ts # recorder/rollup hardening (FR-019/021)
│        └─ tiers-and-promotion.test.ts         # promotion + prebake selection
├─ packages/plugins/
│  └─ deploy-cloudflare/                        # host-analytics ingest (FR-013/026)
│     └─ src/zone-analytics.ts                  # cf-zone-analytics TrafficIngestAdapter, normalizeZoneRow
├─ apps/cli/
│  └─ src/commands/build.ts                     # `0 build` PLAN (creds-free); live bake = TODO(infra) (FR-006, gap G6)
└─ docs/specs/
   ├─ 003-runtime-lifecycle/contracts/
   │  └─ traffic-artifact.schema.json           # AUTHORITATIVE committed-artifact JSON Schema
   └─ 012-traffic-prerender/                    # THIS feature's design artifacts
```

**Drift note**: the planned `@ever-zero/traffic` package, the dated `summary@<date>.json` filename, the `DemandSource.collect()` source package, and the coverage/budget `HeadPolicy` are *design intent* not yet realised verbatim (see research.md "Known gaps / follow-ups" G1, G2, G5, G6). The committed artifact is `TrafficArtifact { version, generatedAt, routes }` validated against `docs/specs/003-runtime-lifecycle/contracts/traffic-artifact.schema.json`. No planned capability was removed.

---

## Phase 0 — Research → `research.md`

Open questions resolved as Decision / Rationale / Alternatives, each grounded in the doc. Key decisions to settle before design:

1. **Summary on-disk shape & versioning** — JSON object per rollup at `.ever/traffic/summary@<date>.json` (diffable, one commit per cycle per §76.6 `summary@<date>`), vs a single rolling file. Decision: dated, append-style files + a `latest` pointer.
2. **Head-bounding policy (FR-016 / open question)** — coverage-target (~90%) with a hard cap (default 200) and a build-time/cost budget ceiling, operator-overridable in `ever.yml`. Resolves the flat-curve edge case.
3. **Cold-start / first build (open question)** — bake nothing and rely on Tier-1 cache-on-first-hit, with an optional operator-configured seed set; grounded in "first-ever request is the worst case, covered by Tier-0 prebake at warm + caching" (§1597) which establishes the *fallback*, not a bootstrap baked set.
4. **Missing/corrupt summary fallback (open question)** — proceed with an empty hot set (never fail the build); log a traced warning. Reproducibility (NFR-002) forbids fabricating a head.
5. **Stale-data interaction (open question)** — prebake keyed on `dataVersion` (tree-at-HEAD hash, §75.2 GROUND); a baked entry whose `dataVersion` changed is rebaked at the next warm or revalidated as Tier-1 by data-version (§Table 3 "revalidate by data-version").
6. **Rollup cadence (open question)** — default weekly (§76.6 "a concrete weekly cadence"), operator-configurable; the cron mechanism itself is out of scope.
7. **DemandSource normalisation contract** — the minimal common shape every source maps to (count, recency, tier, cost), so CF zone analytics, access logs, and the request log are interchangeable (FR-013).
8. **Audience attribution (open question)** — whether the record splits human vs agent demand; default no split for MVP, flagged for follow-up.

---

## Phase 1 — Design → `data-model.md`, `contracts/`, `quickstart.md`

- **`data-model.md`** — the eight entities from the spec as TS-ish interfaces with fields/validation: `DemandRecord`, `TrafficSummary` (+ `RouteDemand` rows), `DemandRanking`, `HeadSet` (Tier-0), `TailRoute`, `DemandSource` adapter, `PrebakeCycle`, `PromotionEvent`. Relationships: many `DemandRecord` → one `TrafficSummary` (per cycle) → one `DemandRanking` → one `HeadSet` + `TailRoute[]`; cycle-to-cycle diffs yield `PromotionEvent`s.
- **`contracts/traffic-summary.schema.ts`** — Zod/Standard-Schema for the committed `summary@<date>.json` and the `ever.yml` `traffic:` config block (cap, coverage target, source token, cadence). This is the diffable artifact's validated shape.
- **`contracts/demand-source.contract.ts`** — the `DemandSource`, `DemandRecorder`, `Ranker`, and `Prebaker` TypeScript interface surface (the provider seams) + the `0 build` prebake-phase contract and the `0 deploy` reporting line.
- **`quickstart.md`** — how a developer exercises TPR end-to-end on a fixture repo: serve traffic, run the rollup, inspect the committed diff in `.ever/traffic/`, rebuild, observe promotion/demotion and the `N routes prebaked (X% of traffic)` line, and verify reproducibility across two presets.

---

## Complexity & Risks

- **Power-law assumption fails (flat demand)** — head exceeds ~200 → build time blows out. *Mitigation*: head-policy hard cap + cost budget (research item 2); the cap is the bound that keeps "seconds, not 30 minutes" true (FR-016).
- **Promotion lag (NFR-008)** — a viral route is promoted only next cycle. *Accepted*: the tail path (on-demand + Tier-1) absorbs the spike; promotion is eventual by design (§76.6).
- **Concurrent rollup vs serving** — the write-back must be a consistent point-in-time artifact while the runtime keeps recording. *Mitigation*: snapshot the demand buffer at rollup start; new records accrue to the next cycle.
- **Phantom routes** — demand for removed content lingers in an old summary. *Mitigation*: prebaker intersects the ranking with content present at the committed `dataVersion`; absent routes are skipped.
- **Ingest as an injection vector (NFR-007)** — host analytics is untrusted input. *Mitigation*: schema-validate at the `normalize` boundary; demand is data, never executed, never surfaced as content.
- **json-render / Nitro v3 churn (Appendix L.5)** — pre-1.0 deps. *Mitigation*: the prebaker depends only on the `CacheProvider`/`RenderEngine` seams, not on json-render's surface directly; Nitro v3 risk is accepted and scoped.
- **[NEEDS CLARIFICATION] audience attribution** — one route serves human + agent via one pipeline; whether to split demand per audience is unresolved (spec Clarifications). Not blocking MVP.

---

## Progress

> Status updated to reflect the as-built `@ever-zero/runtime` implementation. Checked = honoured by shipped code/tests; unchecked = forward-looking (see research.md "Known gaps / follow-ups"). Nothing was removed.

- [x] **Gate A — Spec read & grounded**: every FR/NFR traces to a doc anchor; no invention. (done in this plan)
- [x] **Gate B — Constitution Check**: all principles PASS/NA, zero un-justified FAIL. (done above)
- [x] **Gate C — Phase 0 research**: all 8 open decisions resolved in `research.md`; `[NEEDS CLARIFICATION]` items either closed or explicitly deferred (D8 audience still open).
- [x] **Gate D — Phase 1 design**: `data-model.md`, `contracts/`, `quickstart.md` written and internally consistent with the schema; an "As-built shapes" mapping reconciles the design-intent names to the shipped `TrafficArtifact`/`RouteDemand`/`TrafficRecorder`/`selectPrebakeTargets`/`PromotionEngine`.
- [x] **Gate E — Reproducibility proof**: `selectPrebakeTargets` is a deterministic pure function of the committed artifact + manifest (descending count, tie-break by route); the same artifact yields the same head across builds/targets. *(Forward-looking: a `reproducibleKey` hash and a cross-preset fixture diff per the planned `HeadSet` — gap G1.)*
- [x] **Gate F — No-DB-coupling proof**: `assertCommittedOnly` rejects a non-`file://` source with `WarmReachedDbError`; `warm`/`selectPrebakeTargets` read only the committed artifact + manifest (FR-009/NFR-002).
- [ ] **Gate G — Revert posture**: reverting the committed artifact restores the prior head (the head is a pure function of the artifact, so this holds in principle). *(Forward-looking: the dated `summary@<date>.json` filename + a materialised promote/demote event diff — gaps G2, G4.)*
