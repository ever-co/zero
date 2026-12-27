# Phase 0 Research: Traffic-aware pre-rendering (TPR)

**Feature**: `012-traffic-prerender` · **Plan**: ./plan.md · **Spec**: ./spec.md

Each decision is grounded in the design doc (§ refs) and the decided MVP stack (Appendix L). Where the doc does not fix an answer, the gap is carried as **[NEEDS CLARIFICATION]** and a default is proposed, never silently assumed.

---

## D1 — On-disk shape & versioning of the traffic summary

**Decision**: Each scheduled rollup writes one dated JSON file, `.ever/traffic/summary@<date>.json`, plus a `.ever/traffic/latest.json` pointer, committed via the `GitProvider`. One commit per rollup cycle.

**Rationale**: §76.6 names the artifact literally — "scheduled rollup writes `.ever/traffic/summary@<date>` (a Git commit)" — and stresses that `git log .ever/traffic/` must show "how demand shifted release over release" as a series of diffs (§8.1 "Auditable and reversible", §6242). A dated file per cycle makes each rollup an atomic, diffable, individually-revertible commit (FR-004, FR-011). JSON because the artifact must be data and human-reviewable (NFR-003), and Zod/Standard-Schema is the MVP validator (Appendix L.3).

**Alternatives considered**:
- *Single rolling `summary.json` overwritten each cycle* — loses the per-release diff history the doc demands; a revert would not cleanly restore a prior set. Rejected.
- *YAML* — `ever.yml` is YAML for human/agent-edited config, but the summary is machine-rolled telemetry, not hand-authored config; JSON is the natural rolled artifact and still diffable. Either is acceptable; JSON chosen for write-path simplicity.

---

## D2 — Head-bounding policy (resolves FR-016 + the flat-curve edge case)

**Decision**: The head is bounded by **three composable limits**, evaluated in order, operator-overridable in `ever.yml`:
1. a **coverage target** — include routes by descending demand until ~90% of recorded traffic is covered;
2. a **hard route cap** — default `200`, never exceeded regardless of coverage;
3. a **build/cost budget** — a ceiling on bake time/cost; the head is truncated when the budget would be exceeded.
The effective head is the *smallest* set satisfying the cap and budget while approaching the coverage target.

**Rationale**: §8.1 fixes the target shape — "~50–200 routes typically carry ~90% of traffic, so the Tier-0 set is generated in seconds rather than the 30-minute full prebake." The cap is what keeps build time bounded by the hot set, not the catalogue (§75.4 "build time grows with the hot set; the power law caps it"). The flat-curve edge case (spec) is exactly where the coverage target alone would explode the head, so the cap + budget are the bound (FR-016).

**Alternatives considered**:
- *Fixed count only (e.g. always top-200)* — ignores sites where 50 routes already cover 90%, wasting bake on cold routes. Rejected as the sole policy; kept as the cap.
- *Coverage % only* — unbounded when demand is flat; violates the "seconds, not 30 minutes" constraint. Rejected as the sole policy.
- *Budget only* — opaque to operators reasoning about coverage. Rejected as the sole policy; kept as the ceiling.

**[NEEDS CLARIFICATION]** Exact default numbers (90% / 200 / budget value) are proposed defaults; the doc fixes the *order of magnitude* (~50–200, ~90%) but not the precise cap.

---

## D3 — Cold-start / first build with no summary (resolves open question)

**Decision**: When no summary exists, the prebaker bakes **nothing** and relies entirely on Tier-1 cache-on-first-hit; an operator MAY configure a `seed` route list in `ever.yml` to pre-warm. The first request to any route is served on-demand and cached.

**Rationale**: The doc establishes the fallback, not a bootstrap baked set: "the first-ever request to a route is the worst case; Tier-0 prebake at warm plus a kept-warm/pooled model server removes it from the hot path" (§1597). With no demand recorded yet, there is no demand-ranked head to bake; reproducibility (NFR-002) forbids fabricating one. Tier-1 (ISR-style, cache-on-first-hit, FR-007) is precisely the tail path that absorbs not-yet-prebaked routes (NFR-008).

**Alternatives considered**:
- *Heuristic head (e.g. bake the route tree breadth-first)* — fabricates a head not derived from committed demand; breaks reproducibility-from-repo and the facts-only stance. Rejected.
- *Bake the whole route space on first build* — this is exactly the 30-minute Next.js footgun §8.1 rejects. Rejected.

---

## D4 — Missing / corrupt / unreadable summary at build (resolves open question)

**Decision**: Proceed with an **empty hot set** and emit a traced warning; the build **never fails** on a missing or invalid `.ever/traffic/`. The tail path serves everything until a valid summary returns.

**Rationale**: A build must be reproducible from the repo alone (NFR-002) and must degrade to a safe cheap default rather than an outage — consistent with the cache-first backstop posture (§76.5 "the cheap-tier default is the backstop") and the "revert, not outage" stance (§76.6). Failing the build on absent telemetry would make a deploy hostage to an optional, regenerable artifact.

**Alternatives considered**:
- *Fail the build* — turns a non-fatal, regenerable data file into a deploy blocker; contradicts portability and the backstop posture. Rejected.
- *Fall back to the previous valid `summary@<date>`* — attractive, but a corrupt `latest` pointer should not silently resurrect stale demand without an operator signal; deferred as an optional enhancement.

---

## D5 — Stale prebaked route vs data-version revalidation (resolves open question)

**Decision**: Every prebaked Tier-0 entry is keyed on `dataVersion` (the tree-at-HEAD hash computed at GROUND, §75.2). At a warm, the prebaker rebakes any head route whose `dataVersion` differs from the baked artifact; between warms, a baked route whose underlying data changed is revalidated as Tier-1 by data-version (Table 3: "revalidate by data-version").

**Rationale**: The doc already makes `dataVersion` a cache key (§10, §75.2 CACHE key includes `dataVersion`) and defines Tier-1 as "revalidate by data-version" (Table 3). TPR reuses this existing mechanism rather than inventing a freshness scheme — the head is just Tier-0 entries that also carry the same data-version contract.

**Alternatives considered**:
- *Time-to-live only on Tier-0* — ignores the repo's existing content-versioning; would refresh on a clock rather than on actual data change. Rejected in favour of data-version, with TTL as an optional add-on.

---

## D6 — Rollup cadence & trigger (resolves open question)

**Decision**: Default cadence is **weekly**, operator-configurable in `ever.yml` (`traffic.cadence`). The rollup is fired by a scheduled trigger (Nitro task / cron); the **scheduler implementation is out of scope** (spec). The contract is only *that* it is scheduled and that it writes a point-in-time artifact.

**Rationale**: §76.6 describes "a concrete weekly cadence" as the operating loop. The spec explicitly scopes in *that it is scheduled* and scopes out the scheduler/cron mechanism. Weekly is the doc's named cadence; exposing it as config honours "every other row is a default, not a lock-in" (Appendix L).

**[NEEDS CLARIFICATION]** The doc says "on a schedule" and illustrates weekly but does not mandate an interval; weekly is the proposed default.

---

## D7 — DemandSource normalisation contract (FR-013)

**Decision**: Define a single `DemandSource` interface that yields a stream of normalised `DemandRecord`s `{ route, count, lastSeen, tier, hit, cost }`. The default `request-log` source emits these from the runtime's PERSIST telemetry; optional plugins (`demand-cloudflare-zone`, `demand-access-log`) map their native shape into the *same* record before rollup. Normalisation is schema-validated at the boundary.

**Rationale**: §8.1: "Whatever the source, it is normalised into the same in-repo summary, so the prebake logic is identical on every target." The runtime request log is the default (FR-012); CF zone analytics (design ref #10, queried at deploy) and VPS access logs are richer optional sources (FR-013). Validating at the ingest boundary satisfies NFR-007 (ingested analytics is data, never executed). The recorded fields trace to §76.6 / Table 26: "count, recency, tier, cost."

**Alternatives considered**:
- *Source-specific prebake paths* — would fork the ranking logic per host; directly contradicts "prebake logic is identical regardless of source." Rejected.

---

## D8 — Audience attribution (human vs agent) in the demand record

**Decision**: For the MVP the demand record is **not** split by audience; demand is recorded per route across all audiences. Audience-split is flagged as a follow-up.

**Rationale**: §75.2 shows the human GET and the agent `tools/call` converging to the same intent and cache-key family, differing only by audience at projection. The doc records "per-route demand (count, recency, tier hit/miss, cost)" without specifying an audience breakdown. Adding a split now would be invention. Keeping it un-split is faithful; the `DemandRecord` shape leaves room to add an optional `audience` field later without a format break.

**[NEEDS CLARIFICATION]** Whether the prebake head should ever be computed per-audience (one route hot for agents, cold for humans) is unresolved in the doc.

---

## D9 — Ranking is one list with two uses (FR-014)

**Decision**: The same `DemandRanking` produced for prebake is the canonical input the self-improvement loop uses to prioritise eval budget / template distillation / review order. TPR *produces* the ranking; it does not implement the eval side (out of scope).

**Rationale**: §8.1 "It feeds the self-improvement loop … the ranking that decides what to prebake also decides what to improve first," restated in §76.6 "Effort tracks attention, automatically." One ranking, two consumers — TPR owns the producer, §14 owns the eval consumer.

---

## Summary of resolved open questions

| Spec clarification | Resolution | As-built status |
|---|---|---|
| Cold-start / first build | D3 — bake nothing, Tier-1 fallback, optional seed list | ✅ Shipped (empty snapshot ⇒ no head); seed list forward-looking. |
| Missing/corrupt summary | D4 — empty hot set, never fail the build | ✅ Shipped (`safeValidateArtifact` non-throwing branch). |
| Head-bounding policy (flat curve) | D2 — coverage target + hard cap (200) + cost budget | ⚠️ Partial — shipped bound is a fixed head count (`DEFAULT_PREBAKE_HEAD = 20`); coverage/cap-200/budget policy is forward-looking (see Known gaps G1). |
| Stale prebaked route vs data change | D5 — keyed on dataVersion; rebake at warm / Tier-1 revalidate between | ✅ Owned by feature 031 watch/reconcile (`packages/runtime/src/watch/`). |
| Rollup cadence/trigger | D6 — weekly default, configurable; scheduler out of scope | ⚠️ Rollup *action* shipped (`rollup()` / `Runtime.rollupTraffic()`); cadence config + cron trigger are out of scope / forward-looking (see Known gaps G2). |
| Audience attribution | D8 — not split for MVP; field reserved; **[NEEDS CLARIFICATION]** | ⏸️ Deferred — no `audience` split shipped; field reserved (see Known gaps G3). |

---

## As-built reconciliation (additive)

The feature shipped inside **`@ever-zero/runtime`** rather than a standalone `@ever-zero/traffic` package (plan "Project Structure"). The decisions above hold; the realisation differs in packaging and field names. See spec.md "Implementation status" and data-model.md "As-built shapes" for the full mapping. Authoritative code:

- Recorder + rollup: `packages/runtime/src/traffic/{record,rollup}.ts`
- Promotion + Tier-0 selection: `packages/runtime/src/tiers/{promote,tier0-prebake}.ts`
- Demand hook bus: `packages/runtime/src/hooks.ts`
- Warm / rollup surface: `packages/runtime/src/runtime.ts`
- Committed artifact schema: `docs/specs/003-runtime-lifecycle/contracts/traffic-artifact.schema.json` (JSON Schema; the runtime mirrors it with Zod in `rollup.ts`)
- Host-analytics ingest (FR-013/FR-026): `packages/plugins/deploy-cloudflare/src/zone-analytics.ts` (+ `contract.ts` `TrafficIngestAdapter`)

---

## Known gaps / follow-ups (docs-only; no code changed in this pass)

These are accurate, non-blocking gaps between the resolved research decisions and the shipped code. Recorded here per the docs-only review rule — **no code or tests were edited**.

- **G1 — Head-bounding policy is a fixed count, not the full D2 policy.** `selectPrebakeTargets` bounds the head by `DEFAULT_PREBAKE_HEAD = 20` (a parameter) rather than the D2 coverage-target (~90%) + hard cap (200) + `bakeBudgetMs` budget + `seed`. The richer `HeadPolicy` and `reproducibleKey` from `contracts/traffic-summary.schema.ts` / data-model §4 are not yet wired. *Follow-up*: implement `HeadPolicy` selection (coverage→cap→budget) and a deterministic `reproducibleKey` in `tier0-prebake.ts`, defaulting to today's behaviour so nothing regresses. Tracked by tasks.md T028/T029 (forward-looking).
- **G2 — Rollup cadence config + scheduled trigger not present.** The artifact has no `windowStart`/`windowEnd`/`source`/`dataVersion`/`totalRequests` top-level fields, and there is no `traffic.cadence` config block parsed (the `ever.yml` `traffic:` schema in the contract is not yet a shipped validator). The rollup *action* exists; the *schedule* is out of scope by design. *Follow-up*: if/when the windowed summary is desired, extend `TrafficArtifact` additively (new optional fields) and add the `TrafficConfig` validator — without breaking the `{ version, generatedAt, routes }` shape.
- **G3 — Audience attribution deferred.** No `audience` field is recorded; `DemandSignal`/`RouteDemand` are audience-agnostic. The planned reserved `audience?: 'human'|'agent'` (data-model §1) can be added later as an optional field without a format break. Still **[NEEDS CLARIFICATION]** per D8.
- **G4 — Promote/demote *event* diff not materialised.** The shipped `Promotion` records cheaper-only tier transitions; the planned `PromotionEvent { kind, reason, from/toRank }` cross-cycle diff (data-model §8) — the explicit reviewable promote/demote list — is not produced. Demotion is implicit (a route simply not selected next cycle). *Follow-up*: optionally compute a `PromotionEvent[]` diff between two warm cycles for the reviewer-facing `git log .ever/traffic/` story (FR-008).
- **G5 — Dedicated `DemandSource.collect()` source package not present.** FR-012/013's `DemandSource` seam is realised by the `request:served` hook (default) and the deploy-layer `TrafficIngestAdapter` (host analytics), not a standalone `DemandSource` interface with `collect(window)`. The two planned optional plugins (`demand-cloudflare-zone`, `demand-access-log`) exist conceptually as the deploy-cloudflare zone-analytics adapter; a generic access-log source is forward-looking.
- **G6 — `0 build` live bake is a plan, not a bake.** `apps/cli/src/commands/build.ts` computes a deterministic, creds-free build *plan* and returns `baked: false` with a `TODO(infra)` for the live bake (run plugin `build` hooks → emit `ever.output/`). The prebake engine (`Runtime.warm`) exists; wiring it into `0 build`/`0 deploy` with the booted kernel + render engine is the remaining integration. Tracked by tasks.md T034/T035.
