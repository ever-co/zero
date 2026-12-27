# @ever-zero/traffic-prerender

Traffic-aware pre-rendering (TPR, feature **012**) for Ever Zero — the thin **wiring + policy** layer over
the already-shipped `@ever-zero/runtime` TPR engine. It does **not** reimplement the engine; it re-exports
it (one import site) and adds the genuinely-missing glue.

> Demand is data. The runtime records per-route demand while serving, rolls it up into a versioned,
> diffable summary committed under `.ever/traffic/`, and at build/warm prebakes only the **head** of
> the demand curve into Tier-0 — the long tail is served on-demand and cached on first hit. Because
> the signal and the prebake decision live in the repo, the same hot set bakes identically on any
> host, demand becomes auditable Git history, and a bad prebake set is a **revert**, not an outage.

## What this package adds (additive only)

| Piece | Export | FR |
|---|---|---|
| Richer head bound (coverage → cap 200 → bake-budget → cold-start seed) + reproducible key | `selectPrebakeTargetsWithPolicy`, `reproducibleKey` | FR-006/010/016 |
| Dated `.ever/traffic/summary@<date>.json` + `latest.json` write-back, corruption-safe reads | `FsTrafficStore` | FR-003/004/011, D4 |
| Cross-cycle promote/demote diff (the reviewer's enter/leave-the-head list) | `diffHeads` → `PromotionEvent[]` | FR-008 |
| `ever.yml` `traffic:` block validator (vendored from the contract) | `TrafficConfigSchema`, `parseTrafficConfig` | FR-012/016 |
| Runtime-owned host-analytics normaliser (re-exported; deploy-cloudflare delegates to it) | `normalizeHostAnalytics` | FR-013 |
| The plugin object (config schema + least-privilege capability scope) | `trafficPrerenderPlugin` | §31/§32, P8/P9 |

The TPR **engine** (`TrafficRecorder`, `rollup`, `PromotionEngine`, `selectPrebakeTargets`,
`Runtime.warm`/`rollupTraffic`, `assertCommittedOnly`) is re-exported verbatim from `@ever-zero/runtime`.

## The loop

```ts
import {
  FsTrafficStore,
  selectPrebakeTargetsWithPolicy,
  diffHeads,
} from "@ever-zero/traffic-prerender";

// 1. rollup → write the dated, diffable artifact under .ever/traffic/ (the git commit rides 0's git plane)
const store = new FsTrafficStore({ everDir: ".ever" });
await store.writeSummary(await runtime.rollupTraffic());

// 2. build/warm → read the committed summary, bound the head by policy, bake only the head
const artifact = await store.readLatest();           // corrupt/missing → null → empty head (D4)
const { targets, coverage, reproducibleKey } =
  selectPrebakeTargetsWithPolicy(artifact!, manifest, { coverageTarget: 0.9, maxRoutes: 200 });

// 3. cross-cycle → name what entered/left the head for the reviewer
const events = diffHeads(prevHead, targets, { manifestRoutes: manifest.routes.map((r) => r.pattern) });
```

The prebake decision is computed **solely from committed inputs** and never reaches a production DB
(`assertCommittedOnly`); the same repo yields the same head (`reproducibleKey`) on any target.

## CLI

- `0 traffic rollup` — roll up demand and write/validate the dated summary under `.ever/traffic/`.
- `0 build` — reads `latest.json`, ranks the head, bakes only the ranked head (missing/corrupt → empty
  head, build still succeeds).
- `0 deploy` — prints `N routes prebaked (X% of traffic)` from the head + its coverage.

Creds-free by default. The optional Cloudflare zone-analytics ingest is gated on
`CF_ZONE_ANALYTICS_TOKEN` + `CF_ZONE_ID`; absent them (or on `*.workers.dev`) it falls back to the
committed in-repo log.
