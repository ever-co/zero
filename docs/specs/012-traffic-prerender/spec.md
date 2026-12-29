# Feature Specification: Traffic-aware pre-rendering (TPR)

**Feature Key**: `012-traffic-prerender` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §8 (Rendering tiers), §8.1 (Traffic-aware pre-rendering: the signal lives in the data repo), §45 (The data repo, in full — `.ever/traffic/`), §52 / Table 26 (the loop's signals, p. 67-area), §75.1 / §75.4 (build/warm vs request times; the data's three times), §76.6 (the prebake/promotion loop as live ops), Appendix L (the decided MVP stack), and design references #9–#10 (Cloudflare TPR + zone analytics)

## Summary

Traffic-aware pre-rendering (TPR) treats demand as data. As Ever Zero serves requests, the runtime records per-route demand (request counts, recency, tier hit/miss, generation cost) and, on a schedule, rolls it up into a versioned summary written **back** into the data repo under `.ever/traffic/` alongside content and state. At build/warm time the prebaker reads that committed summary, ranks routes by demand, and prebakes only the head of the curve — the ~50–200 routes that typically carry ~90% of traffic on a large catalogue (the power law) — into the cheapest Tier-0 set; the long tail falls back to on-demand generation cached on first hit (Tier-1). Because the signal and the prebake decision live in the repo, the same hot set bakes identically on a laptop, a VPS, or the edge, demand becomes auditable Git history, and a bad prebake set is a revert rather than an outage.

## User Scenarios & Testing

### Primary user story

As the operator of an Ever Zero site with a large route space, I want the framework to learn which routes are actually hot from real traffic and prebake just those at the next build — without my hand-maintaining a list and without the build reaching into a production database — so that my site is fast and cheap at the head of the demand curve, the rare tail still works, and every change in what gets prebaked shows up as a reviewable, revertible commit in my repo.

### Acceptance Scenarios

1. **Given** the runtime is serving requests, **When** a route is requested, **Then** the runtime records that route's demand signal including at minimum its request count, recency, the tier that served it (hit/miss), and the generation cost.

2. **Given** demand has been recorded over time, **When** the scheduled rollup runs, **Then** a rolled-up demand summary is written back into the data repo under `.ever/traffic/` as a versioned, diffable artifact, and no telemetry remains trapped only in an external vendor dashboard.

3. **Given** a committed traffic summary exists in `.ever/traffic/`, **When** a build/warm occurs, **Then** the prebaker reads that committed summary, ranks routes by demand, and prebakes only the head of the demand curve (≈ the top ~50–200 routes carrying ~90% of traffic) into the Tier-0 set, leaving the tail unbaked.

4. **Given** a route is in the long tail and was not prebaked, **When** it is first requested after a build, **Then** it is served by on-demand generation and its result is cached on first hit (Tier-1 / ISR-style) so repeat requests do not re-generate.

5. **Given** a previously cold route's demand rises sharply between rollups, **When** the next build/warm runs, **Then** that route is promoted into the prebaked set automatically without anyone editing code or hand-maintaining a route list.

6. **Given** a previously hot route's demand falls, **When** the next build/warm runs, **Then** that route drops out of the prebaked set and falls back to the on-demand + cache path.

7. **Given** the same data repo (with the same committed traffic summary and content), **When** it is built on two different deploy targets, **Then** both produce the same hot set, because the prebake decision is computed from the in-repo summary rather than a host-specific analytics source.

8. **Given** a build/warm with a committed traffic summary, **When** the build runs, **Then** it never reaches into the production database to decide what to prebake, and the prebake is reproducible from the committed repo alone.

9. **Given** an operator reviewing repo history, **When** they inspect the history of `.ever/traffic/`, **Then** they can see how demand shifted release over release as a series of diffs, and an unwanted prebake set can be reverted by reverting the corresponding commit.

10. **Given** a host that exposes richer native analytics than the runtime's own request log (e.g. a CDN's zone analytics or a server's access logs), **When** that source is configured, **Then** its data is normalised into the same in-repo `.ever/traffic/` summary so the prebake logic is identical regardless of source.

### Edge Cases

- A brand-new site with **no traffic summary yet**: the prebaker must have a defined behaviour for the first build before any demand has been recorded. [NEEDS CLARIFICATION: cold-start default for the very first build — bake nothing and rely on Tier-1, bake a configured seed/default set, or bake from a heuristic? The doc establishes that a route's first-ever request is the worst case (cold start) covered by Tier-0 prebake at warm plus caching (§75-area), but does not specify the bootstrap prebake set when the summary is empty.] **(Resolved → research D3; as-built: with no recorded demand the recorder snapshot is empty, so `selectPrebakeTargets` returns no head and the tail/Tier-1 path serves everything.)**
- **Traffic summary missing, corrupt, or unreadable** at build time: behaviour must be defined (e.g. proceed with an empty hot set rather than fail the build). [NEEDS CLARIFICATION: required fallback behaviour when `.ever/traffic/` is absent or invalid.] **(Resolved → research D4; as-built: `safeValidateArtifact` returns a non-throwing `{ ok:false }` result so a caller reading a corrupt artifact branches to an empty head rather than throwing.)**
- A route in the prebaked set whose **underlying data has changed** since the last bake — interaction between the demand head and data-version-driven revalidation. [NEEDS CLARIFICATION: how a stale prebaked route is detected and refreshed relative to the build/warm cycle.] **(Resolved → research D5; the warm/data-version interaction is owned by feature 031 watch/reconcile — see `packages/runtime/src/watch/`.)**
- A **traffic spike concentrated between scheduled rollups**: a route that goes viral is promoted only "next cycle," so there is an inherent lag between demand shift and prebake. The acceptance is that promotion is eventual (next build/warm), not instantaneous; the tail path must absorb the spike in the meantime via on-demand + Tier-1 caching.
- The **power-law assumption fails** (demand is unusually flat, so far more than ~200 routes are needed for ~90%): the size of the prebaked head must be bounded so the build stays "seconds, not 30 minutes." [NEEDS CLARIFICATION: the cap/threshold policy that bounds the prebaked set when the curve is flat — fixed count, coverage percentage target, time/cost budget, or operator-configured.] **(Resolved → research D2; as-built: the head is bounded by a fixed count `DEFAULT_PREBAKE_HEAD = 20` (a parameter), and `head` is clamped to a non-negative integer. The richer coverage-target + cost-budget policy from research D2 is a documented forward-looking enhancement not yet wired in `selectPrebakeTargets`.)**
- **Concurrent rollup and serving**: the scheduled write-back happens while the runtime is still serving and recording new demand; the summary must be a consistent point-in-time artifact. **(As-built: `TrafficRecorder.snapshot()` materialises an immutable point-in-time copy that the rollup consumes; new records continue to accumulate into the live accumulator.)**
- **Demand for routes that no longer exist** (content removed) appearing in an old summary: such routes must not be prebaked. **(As-built: `selectPrebakeTargets` intersects the ranking with the route manifest's patterns, so an absent route is skipped.)**

## Requirements

### Functional Requirements

- **FR-001**: While serving, the runtime MUST record per-route demand, capturing at minimum request count, recency, the serving tier and whether it was a hit or miss, and generation cost for each route.
- **FR-002**: The runtime MUST roll up recorded demand into a summary on a schedule (not only at manual request).
- **FR-003**: The rolled-up summary MUST be written back into the data repo under `.ever/traffic/`, versioned alongside content, state, and instructions.
- **FR-004**: The traffic summary MUST be a diffable, human-reviewable artifact whose history can be inspected to see how demand shifted release over release.
- **FR-005**: At build/warm time, the prebaker MUST read the committed traffic summary from `.ever/traffic/` and rank routes by demand.
- **FR-006**: The prebaker MUST prebake only the head of the demand curve into the Tier-0 set — the small set of routes (on the order of ~50–200) that account for ~90% of traffic — rather than the entire route space.
- **FR-007**: Routes not in the prebaked head (the long tail) MUST be served by on-demand generation and MUST be cached on first hit (Tier-1) so repeat requests of a tail route do not re-generate.
- **FR-008**: Every build/warm MUST refresh the prebaked set from the then-current committed traffic summary, so a route whose demand rose is promoted into the set and a route whose demand fell drops out — with no manual editing of a route list or code.
- **FR-009**: The prebake decision MUST be computed solely from committed inputs in the repo (committed traffic + committed data) and MUST NOT reach into the production database at build time.
  When reading committed traffic from a local file URL, decode the pathname once after the source check. Reject encoded path separators and NUL before calling the reader. Leave plain filesystem paths unchanged.
- **FR-010**: The prebake set MUST be reproducible from the committed repo alone, such that the same repo yields the same hot set across builds and across deploy targets.
- **FR-011**: An unwanted prebake set MUST be reversible by reverting the corresponding traffic/state commit (revert, not outage); the system MUST NOT require a forensic rebuild to undo a bad set.
- **FR-012**: The runtime's own request log MUST be the default source of the demand signal, available on any deploy target without relying on a host's analytics.
- **FR-013**: Where a host exposes richer native analytics (e.g. CDN zone analytics queried at deploy, or a server's access logs), the system MUST be able to ingest that source and normalise it into the same in-repo `.ever/traffic/` summary, so downstream prebake logic is identical regardless of source.
- **FR-014**: The ranking that decides what to prebake MUST be the same ranking that prioritises improvement effort (most-visited routes receive the most eval budget and earliest review), so effort tracks attention automatically. (Trace: §8.1, §52/Table 26, §76.6.)
- **FR-015**: The prebake decision and the traffic signal MUST belong to the runtime (travel with the repo), not the deploy platform, so traffic-aware prebake is not forfeited when moving hosts.
- **FR-016**: The size of the prebaked head MUST be bounded so that generating the Tier-0 set is fast (seconds on a large catalogue, not a full-catalogue render). [NEEDS CLARIFICATION: the exact bounding policy — see Edge Cases.]
- **FR-017**: The traffic signal MUST be treated as grounding/demand data committed alongside the content it concerns, never as code, consistent with the facts-only repo invariant.

> **As-built additive requirements (FR-018 – FR-027).** These document seams the shipped code added or refined since the original draft. They are additive: every requirement above remains in force. The canonical implementation lives in **`@ever-zero/runtime`** under `packages/runtime/src/traffic/` (recorder + rollup), `packages/runtime/src/tiers/` (promotion loop + Tier-0 prebake selection), `packages/runtime/src/hooks.ts` (the demand hook bus), and `packages/runtime/src/runtime.ts` (`warm` / `rollupTraffic`). The committed artifact's authoritative schema is `docs/specs/003-runtime-lifecycle/contracts/traffic-artifact.schema.json` (the `TrafficArtifact`). See `data-model.md` §"As-built shapes" and `contracts/` for the as-built field names.

- **FR-018** (as-built): The committed demand artifact MUST be the **`TrafficArtifact`** object `{ version, generatedAt, routes }`, where each `routes[]` row is a **`RouteDemand`** `{ route, requestCount, lastSeen, tierHits, generationCostMs, generationCostUsd?, prebakeCandidate? }`. This is the shipped realisation of FR-002/003/004's "rolled-up summary." (The earlier abstract field set — count/recency/tier/cost — maps onto these names; `tierHits` is the tier hit/miss distribution and `requestCount` the per-route count.) Trace: `docs/specs/003-runtime-lifecycle/contracts/traffic-artifact.schema.json`, `packages/runtime/src/types.ts`.
- **FR-019** (as-built): The per-route demand recorder MUST expose a `record(signal)` fold and a point-in-time `snapshot()` (the rollup snapshot, satisfying the "consistent point-in-time artifact" edge case), plus single-route/`routes()`/`size()`/`reset()` views, and MUST coerce a non-finite or negative generation cost to `0` so a malformed upstream value cannot poison the cumulative total or the diffable artifact. Trace: `packages/runtime/src/traffic/record.ts` (`TrafficRecorder`).
- **FR-020** (as-built): The demand signal MUST flow over a typed hook bus (`hookable`) emitting `request:served` once per served response (hit or miss) at PERSIST, plus `promotion:emitted`, `route:prebake-candidate`, `trace:written`, and `cache:invalidated`; taps MUST be fire-and-forget and MUST NOT block the response. Trace: `packages/runtime/src/hooks.ts` (`DemandSignal`, `RuntimeHooks`, `createRuntimeHooks`).
- **FR-021** (as-built): The rollup MUST emit routes in a **stable, diffable order** (default: ascending by route path via `localeCompare`) so the artifact diffs cleanly release-over-release, and MUST validate the produced artifact against the committed schema by default (a malformed rollup fails loudly), with an opt-out `validate:false` for a trusted hot path and an opt-in stricter ISO-8601 schema for round-tripping artifacts read from disk. Trace: `packages/runtime/src/traffic/rollup.ts` (`rollup`, `RollupOptions`, `TrafficArtifactSchema`, `StrictTrafficArtifactSchema`, `safeValidateArtifact`).
- **FR-022** (as-built): The promotion loop MUST be an across-request engine (never per-request) that observes served-request shapes and emits only cheaper-only transitions (3→1 cache, 1→2 distill, 2→0 prebake); a route crossing the prebake threshold MUST be marked a prebake candidate so the next warm bakes it. The threshold default is `DEFAULT_PREBAKE_THRESHOLD = 50` and is configurable; a non-positive/non-finite override falls back to the default. Trace: `packages/runtime/src/tiers/promote.ts` (`PromotionEngine`, `PROMOTIONS`, `isLegalPromotion`).
- **FR-023** (as-built): Prebake-target selection MUST read the committed artifact, **always bake explicit prebake candidates first** (the promotion loop's 2→0 marks), then fill the head of the demand curve by descending `requestCount` (ties broken by route path for determinism) up to a head bound, intersected with the route manifest so a route that no longer exists is never baked (resolving the "phantom routes" edge case). The default head bound is `DEFAULT_PREBAKE_HEAD = 20` and is a parameter; a negative/fractional value is clamped to a non-negative integer. Trace: `packages/runtime/src/tiers/tier0-prebake.ts` (`selectPrebakeTargets`, `PrebakeTarget`).
- **FR-024** (as-built): The runtime MUST expose `warm(manifest)` — read the committed rollup, select targets, and pre-fill the cache (Tier-0 is a cache outcome, not a `selectTier` choice) — and `rollupTraffic()` to produce the artifact object. A single route failing to prebake MUST NOT abort the warm; `WarmResult` MUST report `{ prebaked, attempted?, failed? }` (the `attempted`/`failed` diagnostics are additive over the prior `{ prebaked }`-only shape). The prebaker renders behind a synthetic origin (`PREBAKE_ORIGIN`) with a marked user-agent (`PREBAKE_USER_AGENT`), never a real host. Trace: `packages/runtime/src/runtime.ts` (`Runtime.warm`, `Runtime.rollupTraffic`, `WarmResult`).
- **FR-025** (as-built): The warm/prebake path MUST fail loud if handed a live-database source rather than a committed file artifact: a guard rejects a non-`file://` URL scheme with a `WarmReachedDbError`, defensively enforcing "the build never reaches the production DB" (FR-009/NFR-002) at the runtime boundary. Trace: `packages/runtime/src/tiers/tier0-prebake.ts` (`assertCommittedOnly`), `packages/runtime/src/errors.ts` (`WarmReachedDbError`).
- **FR-026** (as-built): The optional host-analytics ingestion (FR-013) is realised as a **`TrafficIngestAdapter`** owned by the deploy layer (e.g. `deploy-cloudflare`'s `cf-zone-analytics` adapter), which reads host analytics and emits **normalised partial rows** while the runtime owns the merge and the prebake decision; on a host where zone analytics is unavailable (`*.workers.dev`) or no token is granted, it falls back to the committed in-repo log and returns no enrichment rows so prebake keeps working. The analytics token is resolved by name through the secrets provider, never stored in `ever.yml`. Trace: `packages/plugins/deploy-cloudflare/src/zone-analytics.ts`, `packages/plugins/deploy-cloudflare/src/contract.ts` (`TrafficIngestAdapter`, `TrafficSummary`). *(Note: the deploy-layer `TrafficSummary` is that feature's host-facing normalisation shape; the runtime's committed artifact remains the `TrafficArtifact`.)*
- **FR-027** (as-built): The runtime MUST emit a `route:prebake-candidate` hook and a `prebakeCandidate` artifact flag carrying the promotion loop's marks into the committed rollup, so the rank→prebake decision (FR-005/006) and the improvement-effort ranking (FR-014) read the same signal. Trace: `packages/runtime/src/hooks.ts`, `packages/runtime/src/traffic/record.ts` (`markPrebakeCandidate`), `packages/runtime/src/traffic/rollup.ts`.

### Non-Functional Requirements & Constraints

- **NFR-001 (Cache-first; inference is the exception — Constitution §4)**: TPR MUST serve the head of the demand curve from prebaked, deterministic output and the tail from cache-on-first-hit, so most requests are served without inference. Generating the prebaked head MUST remain a fast operation bounded by the hot set, not by total route count.
- **NFR-002 (Reproducible builds, no build-to-database coupling — Constitution §4)**: The build MUST be reproducible from the repo alone and MUST NOT reach into a production database to decide or perform prebaking.
- **NFR-003 (Data repo is facts, never code — Constitution §1)**: The traffic summary written to `.ever/traffic/` MUST be data (a description of demand), never code; prebaked components and generated output MUST be built and cached **outside** the repo and MUST NOT be committed to it.
- **NFR-004 (Reviewable, reversible, versioned — Constitution §10)**: Demand becoming a prebake decision MUST land as a reviewable, revertible commit; the loop MUST only make responses cheaper/faster or safer and MUST NOT change what the site says.
- **NFR-005 (Portability — Constitution Tech Baseline; §15.3)**: The same repo MUST produce the same hot set on any supported deploy target; the prebake logic MUST be identical across targets because it reads the in-repo summary.
- **NFR-006 (Stable, crawlable URLs — Constitution §11)**: Prebaking and tail fallback MUST preserve a stable, addressable URL space; whether a route is prebaked or served on demand MUST NOT change its address, shareability, or crawlability.
- **NFR-007 (No hallucinated facts / no injected execution — Constitution §5)**: Recorded demand normalised from any source MUST be treated as data; ingesting a host's analytics MUST NOT allow injected instructions to be executed, and demand records MUST NOT be presented as content facts.
- **NFR-008 (Promotion is eventual)**: Promotion of a newly-hot route into the prebaked set is expected at the next build/warm cycle, not instantaneously; the tail path (on-demand + Tier-1 cache) MUST absorb demand for not-yet-prebaked routes in the interim.
- **NFR-009 (TypeScript-first MVP — Constitution §12; Appendix L)**: The capability MUST ship in the single TypeScript runtime; the decided MVP stack (Appendix L: Vite 8 + Nitro v3 substrate, Oxc transformer, unstorage-backed cache via the CacheProvider) is the default behind provider interfaces and MUST NOT be hard-wired in a way that blocks swapping.

### Key Entities

- **Per-route demand record**: the runtime-recorded signal for a single route — request count, recency, the serving tier and hit/miss outcome, and generation cost. The raw observation that the rollup aggregates.
- **Traffic summary artifact**: the rolled-up, versioned demand signal stored under `.ever/traffic/`. A diffable, committed input to the next build; the unit of Git history operators read to see demand shift release over release.
- **Demand ranking**: the ordered list of routes by demand derived from the summary. Drives both what is prebaked and where improvement/eval/review effort is spent (one ranking, two uses).
- **Prebaked (Tier-0) head set**: the small set of highest-demand routes selected to be generated at build/warm and served from the cheapest tier (~SSG).
- **Long tail**: routes outside the prebaked head, served on demand and cached on first hit (Tier-1 / ISR-style).
- **Demand source / analytics adapter**: the origin of the demand signal — the runtime's own request log by default, or a host's richer native analytics (CDN zone analytics, server access logs) normalised into the same in-repo summary.
- **Build/warm prebake cycle**: the point in the build/warm process where the prebaker reads the committed summary, ranks, and bakes the head; refreshed every build so the set tracks current demand.
- **Promotion/demotion event**: a route entering the prebaked set (rose hot) or leaving it (went cold) at a build/warm boundary — observable as a change in the committed set.

> **As-built entity names (additive).** In the shipped `@ever-zero/runtime` code: *Per-route demand record* = `RouteDemand` (rolled-up) and `DemandSignal` (the per-request atom on the hook bus); *Traffic summary artifact* = `TrafficArtifact`; *Demand ranking* + *Prebaked head set* = the output of `selectPrebakeTargets()` (`PrebakeTarget[]`); *Long tail* = any route not in the selected targets (served via Tier-1 on first hit); *Demand source / analytics adapter* = the `request:served` hook (default) plus the deploy-layer `TrafficIngestAdapter` (host analytics); *Build/warm prebake cycle* = `Runtime.warm()`; *Promotion/demotion event* = `Promotion` transitions emitted by `PromotionEngine` (+ the `prebakeCandidate` flag). See the Implementation status table and `data-model.md` §"As-built shapes."

## Out of Scope

- The Tier-2 template distillation and Tier-3 synthesis mechanics, and the eval/quality side of the self-improvement loop (§9.1, §14, §52) — TPR consumes the demand ranking but does not define template distillation or eval gating here.
- The full caching subsystem internals (L1/L2 layout, cache keys, semantic cache) beyond TPR's reliance on "tail is cached on first hit."
- Deploy-target packaging and host primitive mapping (Nitro presets, ISR/Workers KV/Redis/disk drivers) — TPR's outputs feed these but the mapping is the deploy layer's concern (§15.3, §37).
- The request-time render pipeline stages themselves (resolve → ground → cache → generate → project → persist) except insofar as demand is recorded during serving.
- The console/teaching commands that expose the loop as invocable actions (§38.2), and the scheduling/cron mechanism that triggers rollups (the *that* it is scheduled is in scope; the scheduler implementation is not).
- Defining the on-disk schema/format of the traffic summary, ranking algorithm, and exact thresholds — these are HOW, deferred to the plan.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to a design-doc anchor (§8/§8.1, §45, §52, §75, §76.6, Appendix L) and invents nothing.
- [ ] No implementation detail (file formats, algorithms, library APIs, schemas) has leaked into Requirements.
- [ ] All acceptance scenarios are written as testable Given/When/Then.
- [ ] Constitution constraints are reflected: cache-first (§4), facts-only repo (§1), reproducible build with no DB coupling (§4), reviewable/reversible commits (§10), portability across targets, stable URLs (§11).
- [ ] The power-law head (~50–200 routes / ~90% traffic) and the tail fallback (on-demand + Tier-1) are both specified.
- [ ] The write-back target (`.ever/traffic/`, versioned) and the read-at-build flow are both specified.
- [ ] Default source (runtime request log) and optional richer-analytics ingestion are both covered.
- [ ] Every open question is captured in Clarifications, not silently assumed.
- [ ] Scope is product-focused; all HOW is deferred to the plan.

## Clarifications

- [NEEDS CLARIFICATION: Cold-start / first-build behaviour when no traffic summary exists yet — bake nothing (rely on Tier-1), bake a configured seed set, or use a heuristic.] → **Resolved (research D3).** As-built: an empty recorder snapshot yields no head; the tail/Tier-1 path serves everything. An operator seed list is a documented forward-looking option.
- [NEEDS CLARIFICATION: Required fallback when the `.ever/traffic/` summary is missing, corrupt, or unreadable at build time (proceed with empty hot set vs. fail the build).] → **Resolved (research D4).** As-built: `safeValidateArtifact` provides the non-throwing branch so a corrupt artifact degrades to an empty head; the build never fails on absent telemetry.
- [NEEDS CLARIFICATION: The exact policy that bounds the prebaked head size when the demand curve is flatter than the power-law assumption — fixed route count, a target coverage percentage (~90%), a time/cost budget, or an operator-configured cap.] → **Partially resolved (research D2).** As-built bound: a fixed head count `DEFAULT_PREBAKE_HEAD = 20` parameter. The coverage-target + hard-cap (200) + cost-budget policy from D2 is documented as a forward-looking enhancement (not yet wired) — tracked in research.md "Known gaps / follow-ups."
- [NEEDS CLARIFICATION: How a prebaked route whose underlying data changed between bakes is detected and refreshed relative to the build/warm cycle (interaction with data-version revalidation).] → **Resolved (research D5).** Owned by feature 031 (watch/reconcile): a data change reclassifies as revalidate/rebake; TPR reuses the existing `dataVersion` cache key.
- [NEEDS CLARIFICATION: The rollup schedule/cadence and what triggers it (the doc says "on a schedule" but does not fix an interval or trigger).] → **Resolved (research D6).** Weekly default, operator-configurable; the cron/scheduler mechanism remains out of scope. As-built, `rollupTraffic()` / `rollup()` is the invocable rollup action; what *triggers* it on a schedule is the deploy/ops layer's concern.
- [NEEDS CLARIFICATION: Whether the demand record retains enough detail to attribute traffic per audience (human vs. agent), since the same route serves both via one pipeline; the doc records "per-route demand" without specifying audience breakdown.] → **Deferred (research D8).** As-built: demand is recorded per route across all audiences; no audience split. A reserved `audience` field is documented for a future, format-compatible extension. Still open.

## Implementation status (as-built, additive)

This feature is **shipped inside `@ever-zero/runtime`**, not as a standalone `@ever-zero/traffic` package as the original plan sketched. The original plan/structure is preserved below as the *design intent*; the table maps each planned module to where it actually lives so every reference is verifiable. Nothing planned was dropped — the recorder, rollup writer, ranking/head selection, promotion, and the demand-source seam all exist; some advanced policy knobs (coverage/budget head policy, dedicated `DemandSource.collect()` adapter package) remain forward-looking and are tracked in research.md.

| Planned (spec/plan) | As-built location | Notes |
|---|---|---|
| `@ever-zero/traffic` package | `@ever-zero/runtime` (`packages/runtime/src/traffic/`, `tiers/`, `hooks.ts`) | Folded into the runtime package; same seams. |
| `DemandRecord` | `RouteDemand` (per-route) + `DemandSignal` (per-request atom) | `packages/runtime/src/types.ts`, `hooks.ts`. |
| `TrafficSummary` artifact | `TrafficArtifact` `{ version, generatedAt, routes }` | `packages/runtime/src/types.ts`; schema in `docs/specs/003-runtime-lifecycle/contracts/traffic-artifact.schema.json`. |
| `DemandRecorder` (`record`/`drain`) | `TrafficRecorder` (`record`/`snapshot`/`get`/`routes`/`reset`/`markPrebakeCandidate`) | `packages/runtime/src/traffic/record.ts`. |
| `RollupWriter` | `rollup()` (artifact producer) + `Runtime.rollupTraffic()` | `packages/runtime/src/traffic/rollup.ts`, `runtime.ts`. The Git *write/commit* is the kernel/GitProvider's job. |
| `Ranker` / `head-policy` | `selectPrebakeTargets()` + `DEFAULT_PREBAKE_HEAD` | `packages/runtime/src/tiers/tier0-prebake.ts`. Count-based head; coverage/budget policy is forward-looking. |
| `Prebaker` / `promotion` | `Runtime.warm()` + `PromotionEngine` + `selectPrebakeTargets` | `packages/runtime/src/runtime.ts`, `tiers/promote.ts`, `tiers/tier0-prebake.ts`. |
| `DemandSource` adapter | demand hook bus (`request:served`) + deploy-layer `TrafficIngestAdapter` | `packages/runtime/src/hooks.ts`; `packages/plugins/deploy-cloudflare/src/zone-analytics.ts`. A dedicated `DemandSource.collect()` source package is forward-looking. |
| `ever.output/` emit guard | `assertCommittedOnly` + `WarmReachedDbError` | `packages/runtime/src/tiers/tier0-prebake.ts`, `errors.ts`. |
