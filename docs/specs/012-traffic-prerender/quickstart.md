# Quickstart: Traffic-aware pre-rendering (TPR)

**Feature**: `012-traffic-prerender` · **Plan**: ./plan.md · **Contracts**: ./contracts/

How a developer exercises and verifies TPR once built. This walks the full loop from the design doc (§76.6): **serve → record → rollup commit → warm/prebake → promote/demote → revert**. It also proves the two load-bearing invariants — reproducible-from-repo (NFR-002/005) and revert-not-outage (FR-011).

> Prereqs: Node ≥ 24 (Appendix L.1), an Ever Zero data repo with a route space (e.g. a jobs catalogue), `0` CLI installed. The framework defaults are in play: `request-log` demand source, unstorage cache, isomorphic-git writer.

> **As-built note (read first).** The steps below are the *intended* end-to-end CLI walkthrough. The capability shipped inside **`@ever-zero/runtime`**; the programmatic surface that exists today is: the `request:served` hook + `TrafficRecorder` (record), `rollup()` / `Runtime.rollupTraffic()` (produce the `TrafficArtifact`), `selectPrebakeTargets()` + `Runtime.warm()` (prebake the head). Some CLI verbs in the walkthrough (`0 traffic rollup`, the `0 deploy` count line, the live `0 build` bake) are not all wired yet — `0 build` currently prints a deterministic *plan* (`baked: false`) with the live bake marked `TODO(infra)`. See "As-built API walkthrough" at the end and research.md "Known gaps / follow-ups" (G2, G6). The committed artifact is `TrafficArtifact { version, generatedAt, routes }` (not a dated `summary@<date>.json` yet — gap G2).

---

## 0. Configure (optional)

In the data repo's `ever.yml` (declarative, never code — §45):

```yaml
traffic:
  source: request-log        # default; FR-012
  cadence: weekly            # research D6 / §76.6
  policy:
    coverageTarget: 0.90     # ~90% of traffic (§8.1)
    maxRoutes: 200           # hard cap keeps bake "seconds, not 30 minutes" (FR-016)
  onMissingSummary: empty-head   # never fail the build (research D4)
```

---

## 1. Serve traffic and confirm demand is recorded (FR-001)

Start the runtime and drive some requests, skewing them so a few routes dominate (simulating the power law):

```bash
0 dev
# in another shell — hit a hot route many times, a tail route once:
for i in $(seq 1 500); do curl -s localhost:3000/jobs/robotics > /dev/null; done
curl -s localhost:3000/jobs/obscure-role-12345 > /dev/null
```

**Verify**: the PERSIST stage recorded per-route demand (§75.4). Inspect the in-memory buffer (dev endpoint) and confirm each record carries `route, count, lastSeen, tier, hit, cost`.

---

## 2. Run the rollup → a committed, diffable artifact (FR-002/003/004)

Trigger the scheduled rollup manually for the demo (the scheduler itself is out of scope; the rollup action is in scope):

```bash
0 traffic rollup        # aggregates the buffer, writes .ever/traffic/summary@<date>.json
git -C <data-repo> log --oneline .ever/traffic/
```

**Verify**:
- A new file `.ever/traffic/summary@<date>.json` exists and validates against `contracts/traffic-summary.schema.ts`.
- It is a single Git commit (FR-003).
- `/jobs/robotics` has a far higher `count`/`share` than `/jobs/obscure-role-12345` (FR-004).
- No telemetry is trapped only in a vendor dashboard — the signal is in the repo (acceptance scenario 2).

---

## 3. Build/warm → prebake only the head (FR-005/006, FR-009/010)

```bash
0 build         # transform (Oxc) -> rank -> prebake(head) -> emit ever.output/
```

**Verify**:
- Output reports something like `+ build · N routes prebaked (X% of traffic)` (§4851) — `N` is small (head ≈ 50–200, bounded by `maxRoutes`), `X` ≈ coverage target.
- `/jobs/robotics` is in the baked head; `/jobs/obscure-role-12345` is **not** (FR-006).
- Baked output landed in `ever.output/` and **nothing** was committed to the data repo by the build (NFR-003 — only the summary from step 2 is in the repo).
- Build time scaled with the **head**, not the full catalogue (§75.4) — confirm a 100k-route fixture still bakes in seconds.

---

## 4. Tail route falls back to on-demand + Tier-1 cache (FR-007)

```bash
curl -s localhost:3000/jobs/obscure-role-12345   # first hit: generated on demand
curl -s localhost:3000/jobs/obscure-role-12345   # second hit: served from Tier-1 cache
```

**Verify**: first request is a Tier-1/2/3 generate (miss); the second is a cache hit with no re-generation (FR-007, NFR-001).

---

## 5. Promotion / demotion across cycles (FR-008, NFR-008)

Make the obscure route go viral, then re-roll and rebuild:

```bash
for i in $(seq 1 2000); do curl -s localhost:3000/jobs/obscure-role-12345 > /dev/null; done
0 traffic rollup
0 build
```

**Verify**:
- `/jobs/obscure-role-12345` is now **promoted** into the baked head — no code edit, no hand-maintained list (FR-008, acceptance scenario 5).
- A route whose demand fell is **demoted** and now uses the tail path (acceptance scenario 6).
- Promotion was **eventual** (it appeared at the next build, not instantly) — the tail path covered it in the interim (NFR-008).

---

## 6. Reproducible-from-repo, no DB coupling (FR-009/010, NFR-002/005)

```bash
# (a) same repo, build twice — identical head:
0 build && cp ever.output/.head head-A
0 build && diff head-An ever.output/.head      # expect: no difference

# (b) cut off the production DB, build again — still correct from committed inputs:
DATABASE_URL=unreachable://nope 0 build       # succeeds; head identical
diff head-An ever.output/.head

# (c) build on a second deploy preset — same head:
0 build --preset node    && cp ever.output/.head head-node
0 build --preset cloudflare && diff head-node ever.output/.head
```

**Verify**: all diffs are empty. The head is computed solely from the committed summary + committed data (`reproducibleKey` matches); the build never reached the production DB (FR-009, NFR-002), and the same repo yields the same hot set across targets (NFR-005).

---

## 7. Revert a bad prebake set (FR-011, NFR-004)

```bash
git -C <data-repo> revert <summary-commit>     # revert the summary commit, not a rebuild
0 build
```

**Verify**: the prior hot set is restored by reverting the `summary@<date>` commit — a revert, not an outage, with no forensic rebuild (FR-011). `git log .ever/traffic/` reads as the demand history release-over-release (§6242).

---

## 8. (Optional) Ingest richer host analytics (FR-013, NFR-007)

On a Cloudflare deploy, switch the source to zone analytics — same downstream logic:

```yaml
traffic:
  source: cloudflare-zone    # plugin token (design ref #10); needs a Zone-Analytics token by name
```

```bash
0 traffic rollup            # queries CF GraphQL Analytics at deploy, normalises into the SAME summary
0 build                     # identical ranking/prebake path (§8.1)
```

**Verify**: the resulting `.ever/traffic/summary@<date>.json` has the same shape regardless of source (FR-013); ingested analytics was treated as data and validated at the boundary, never executed (NFR-007).

---

## Acceptance cross-check

| Step | Spec acceptance scenario / requirement |
|---|---|
| 1 | Scenario 1 · FR-001 |
| 2 | Scenario 2, 9 · FR-002/003/004 |
| 3 | Scenario 3, 7, 8 · FR-005/006/009/010 |
| 4 | Scenario 4 · FR-007 · NFR-001 |
| 5 | Scenario 5, 6 · FR-008 · NFR-008 |
| 6 | Scenario 7, 8 · FR-009/010 · NFR-002/005 |
| 7 | Scenario 9 · FR-011 · NFR-004 |
| 8 | Scenario 10 · FR-013 · NFR-007 |

---

## As-built API walkthrough (additive — what works today)

The shipped surface is programmatic (`@ever-zero/runtime`). This mirrors the CLI walkthrough above using the real exports, and is what the suites in `packages/runtime/test/demand-traffic-improvements.test.ts` and `tiers-and-promotion.test.ts` exercise.

```ts
import {
  TrafficRecorder, rollup, safeValidateArtifact,
  PromotionEngine, selectPrebakeTargets, assertCommittedOnly,
  RenderTier, DEFAULT_PREBAKE_HEAD, DEFAULT_PREBAKE_THRESHOLD,
  createRuntime,
} from "@ever-zero/runtime";

// 1. Record demand (FR-001) — the runtime folds each `request:served` DemandSignal:
const recorder = new TrafficRecorder();
recorder.record({ route: "/jobs/robotics", routeKeyFamily: "/jobs/robotics::::::",
  intent: { locale: "en-US" }, tier: RenderTier.Synthesis, cacheHit: "miss",
  generationCostMs: 120, at: new Date().toISOString() });

// 2. Roll up into the committed, diffable TrafficArtifact (FR-002/003/004):
const promotion = new PromotionEngine(); // stamps prebakeCandidate on stable hot routes (FR-008)
const artifact = rollup(recorder, promotion); // { version, generatedAt, routes } — routes sorted, validated
const check = safeValidateArtifact(artifact); // non-throwing branch for corrupt artifacts (D4/FR-021)

// 3. Select the head (FR-005/006/023) — candidates first, then top-N by requestCount,
//    intersected with the manifest so phantom routes are skipped:
const targets = selectPrebakeTargets(artifact, manifest, DEFAULT_PREBAKE_HEAD /* = 20 */);

// 4. Warm/prebake from committed inputs only (FR-009/024); never a live DB:
assertCommittedOnly("file://.ever/traffic/"); // throws WarmReachedDbError on a db:// URL (FR-025)
const runtime = createRuntime(/* providers + config */);
const result = await runtime.warm(manifest); // { prebaked, attempted?, failed? } — a failure never aborts
```

**Verify**: `artifact.routes` is ordered by route path (diffable); `/jobs/robotics` ranks above a one-hit tail route; `selectPrebakeTargets` returns at most `DEFAULT_PREBAKE_HEAD` routes (bounded bake); `assertCommittedOnly("db://prod")` throws `WarmReachedDbError` (no-DB-coupling, FR-009/NFR-002). For host-analytics ingest (FR-013/026), see `packages/plugins/deploy-cloudflare/src/zone-analytics.ts` (`cf-zone-analytics` adapter, `normalizeZoneRow`, `*.workers.dev` fallback).

> Steps not yet wired end-to-end (research.md G2/G6): the dated `summary@<date>.json` write, the `0 traffic rollup` verb, the `0 deploy` count line, and the live `0 build` bake. The engine they would call (`rollup`, `selectPrebakeTargets`, `Runtime.warm`) exists today.
