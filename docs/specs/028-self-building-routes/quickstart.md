# Quickstart — Self-building site: demand-driven route synthesis

**Feature**: `028-self-building-routes` · **Plan**: ./plan.md

How a developer exercises and verifies the genesis + harvest + synthesis pipeline once
`packages/runtime/src/demand` and `packages/plugins/self-building` are built. Everything here maps to an
acceptance scenario in `./spec.md` and a design-doc section (§8.1, §14, §52). The goal is to prove
the core claim: **demand creates a grounded route — never a thin page — and the site's shape grows
under a gate while its truth changes only under review.**

---

## 0. Prerequisites

- Node ≥ 24 (Active LTS) — Appendix L.1.
- The workspace built: `pnpm -w build`.
- `@ever-zero/plugin-self-building` resolvable (it lives at `packages/plugins/self-building/`); the eval
  harness (`017-eval-harnesses`), the grounding path, and the preview machinery available as
  integration points (they are *consumed*, not reimplemented here).

**Construct the pipeline.** As shipped, the offline pipeline is the `SelfBuildingPipeline` class,
built from its injected seams (`PipelineDeps`) via `createSynthesisPipeline`. For a quick local run
use the in-memory `EverStore`; in production the seams are injected by the kernel/runtime. The
constructed object implements the `SynthesisPipeline` surface
(`genesis`/`harvest`/`rollup`/`cluster`/`groundCheck`/`propose`/`gate`/`commit`) used throughout this
guide.

**Drive the whole offline pass as a loop stage (or the `0 synthesize` command).** The pass is now a
REALIZED, creds-free self-improvement loop stage: `synthesisLoopStage(deps)` returns a concrete
`{ name, run() }` whose idempotent `run()` does the full turn (`rollup → cluster → ground-check →
propose/gap → gate → commit`) and returns the entries committed this turn. A kernel/scheduler can
register and drive it directly; the `0 synthesize` command is a thin manual trigger over the same
stage.

```ts
import { synthesisLoopStage, SYNTHESIS_LOOP_STAGE_NAME } from '@ever-zero/plugin-self-building';

// build the stage from the SAME injected seams (or pass an existing SelfBuildingPipeline):
const stage = synthesisLoopStage({
  store, spool, grounding, evals, preview,   // the §0 seams (store/spool here are the §0 values)
});
expect(stage.name).toBe(SYNTHESIS_LOOP_STAGE_NAME);    // 'self-building:synthesis'
const committed = await stage.run();                    // one offline turn; [] when the spool is unchanged
```

```ts
import {
  createSynthesisPipeline,
  InMemoryEverStore,
  DEFAULT_FAITHFULNESS_FLOOR as FAITHFULNESS_FLOOR,
} from '@ever-zero/plugin-self-building';
import { DemandSpool } from '@ever-zero/runtime';

const pipeline = createSynthesisPipeline({
  store: new InMemoryEverStore(),
  spool: new DemandSpool(),     // the serve-time spool the rollup drains
  grounding,                    // GroundingPath  (consumed seam — Principle 5)
  evals,                        // EvalHarness    (consumed seam — 017-eval-harnesses)
  preview,                      // PreviewRenderer(consumed seam — §62)
  // optional: config, seams, scrubber, now, gateDimension, maxGapExemplars (all have defaults)
});
```

---

## 1. Seed a minimal repo and run genesis (FR-001, FR-018, §14)

Start from almost nothing — a handful of `content/` files, brand tokens, one or two intents. No
human enumerates an `app/` tree.

```ts
import type { SeedData, SynthesisPipeline } from '@ever-zero/plugin-self-building';

const seed: SeedData = {
  content: ['content/jobs/eng-1.md', 'content/jobs/eng-2.md', 'content/about.md'],
  brandTokens: { tone: 'warm', accent: '#0a7' },
  intents: ['a jobs directory'],
};

const manifest = await pipeline.genesis(seed);
```

**Verify (acceptance #1).** Genesis derived the *seed IA* — the routes the data obviously implies
— and committed it to `.ever/` as **data, not code**.

```ts
expect(manifest.routes.map((r) => r.url)).toEqual(
  expect.arrayContaining(['/jobs', '/jobs/eng-1', '/about']),
);
expect(manifest.routes.every((r) => r.origin === 'genesis')).toBe(true);
// the manifest is committed under .ever/routes/ — no app/ tree, no component code
```

---

## 2. Harvest unmet demand on the request path (FR-002, §8.1)

As the site serves, append unmet-demand events. Harvest is a **serve-time side-effect** — cheap,
fire-and-forget — so the cache-first request path is not slowed. The four signals are §8.1's
verbatim list.

```ts
pipeline.harvest({ kind: 'route-miss',            intent: '/compare',                at: now() });
pipeline.harvest({ kind: 'search-no-result',      intent: 'engineering jobs berlin', at: now() });
pipeline.harvest({ kind: 'agent-absent-resource', intent: '/api/pricing.json',       at: now() });
pipeline.harvest({ kind: 'low-faithfulness',      intent: '/pricing',                at: now() });
```

---

## 3. Roll up the `.ever/demand/` ledger (FR-003, FR-016, §8.1)

An **offline** rollup folds spooled events into the versioned, diffable ledger — PII-scrubbed,
committed alongside the traffic rollup.

```ts
const ledger = await pipeline.rollup();
expect(ledger.entries.map((e) => e.signal)).toEqual(
  expect.arrayContaining([
    'route-miss', 'search-no-result', 'agent-absent-resource', 'low-faithfulness',
  ]),
);
// intents are normalized + PII-scrubbed; the ledger is committed under .ever/demand/ as data
```

**Verify portability (FR-015, §15.3).** Re-run the rollup from a different demand source (host
analytics instead of the request log) — it normalizes to the **same** in-repo summary shape, so
synthesis behaves identically.

---

## 4. Cluster the ledger (FR-004, §8.1)

Many near-identical misses coalesce into one candidate cluster.

```ts
const clusters = await pipeline.cluster(ledger);
// e.g. "engineering jobs berlin", "berlin backend roles" -> ONE cluster, not two proposals
expect(clusters.length).toBeLessThan(ledger.entries.length);
```

---

## 5. The decisive branch: viable → route, unviable → gap (FR-005, FR-006, FR-007, §8.1)

For each cluster, ask: **can the real grounding data answer this faithfully?**

**Viable (yes) — propose a grounded route.** The jobs data *can* back "engineering roles in
Berlin":

```ts
const viable = await pipeline.groundCheck(berlinJobsCluster);
expect(viable.canAnswerFaithfully).toBe(true);

const out = await pipeline.propose(viable);
expect(isRouteProposal(out)).toBe(true);
// a route the page tree never had — exactly four fields, asserts NO facts
expect(out).toMatchObject({
  url: '/jobs/berlin',
  intent: expect.any(String),
  groundingQuery: expect.any(String),   // provenance — facts come from here at render time
  layout: { kit: expect.any(String), islands: expect.any(Array) },  // a §9.2 reference, not code
});
```

**Unviable (no) — log a content gap, never a page.** Nothing in the data backs a pricing
comparison the company hasn't published:

```ts
const unviable = await pipeline.groundCheck(pricingCompareCluster);
expect(unviable.canAnswerFaithfully).toBe(false);

const gap = await pipeline.propose(unviable);
expect(isContentGap(gap)).toBe(true);
expect(gap).toMatchObject({ reason: 'no-backing-data' });
// NO route and NO page is generated — the anti-thin-content guardrail (§8.1; Principle 5)
```

This is the load-bearing invariant: **unviable demand never becomes a thin generated page.**

---

## 6. Gate: preview + evals, stricter for route CREATION (FR-008, FR-009, FR-011, §8.1, §14)

Every proposal renders into its **own immutable preview** and is eval-scored.

```ts
const result = await pipeline.gate(out);          // out = the /jobs/berlin proposal
expect(result.previewUrl).toMatch(/^https?:\/\//); // one immutable URL per proposal
expect(result.evals).toMatchObject({
  policy: 'pass', a11y: 'pass', linkIntegrity: 'pass',
});
expect(result.evals.faithfulness).toBeGreaterThanOrEqual(FAITHFULNESS_FLOOR);
```

**Rejection on regression (FR-009, acceptance #8).** A proposal that fails any gated eval or
renders unclean is rejected and not committed:

```ts
const bad = await pipeline.gate(lowFaithfulnessProposal);
expect(bad.decision).toBe('reject');
// the cluster stays in the ledger (or converts to a gap) — the live site is not degraded
```

**Stricter gate for CREATION (FR-011).** A brand-new public URL defaults to a stricter review than
prebake/IA tweak:

```ts
expect(result.reviewMode).toBe('reviewed-pr');     // human-reviewed at first for a NEW url
```

---

## 7. Commit as a reviewable, reversible data diff (FR-010, FR-014, §14, §52)

An admitted proposal lands as a data diff to the route manifest in `.ever/` — reviewed-PR by
default, versioned and reversible.

```ts
const entry = await pipeline.commit({ ...result, decision: 'admit' });
expect(entry.origin).toBe('synthesis');
expect(entry.url).toBe('/jobs/berlin');
expect(entry.indexing).toBe('noindex');   // synthesized routes are born noindex (promoted later, §7a)
// the manifest diff is a normal Git change under .ever/routes/ — a bad batch is a revert
```

**Write modes on disk, creds-free (FR-020 seam 4).** The PR-vs-direct decision is now realized at the
filesystem level WITHOUT live Git creds via `createFsManifestWriter`. Wire it as the
`manifestWriter` seam: `autonomous` mode writes `.ever/routes/manifest.json` directly; `reviewed-pr`
mode stages an un-merged `.ever/proposals/<slug>.json` (the data diff IS the review surface) and does
NOT advance the active manifest.

```ts
import { createFsManifestWriter } from '@ever-zero/plugin-self-building';

const pipelineFs = createSynthesisPipeline({
  store, spool, grounding, evals, preview,
  seams: { manifestWriter: createFsManifestWriter({ everDir: '.ever' }) },
});
// admit in reviewed-pr mode -> a staged .ever/proposals/jobs-berlin.json (un-merged); the active
// .ever/routes/manifest.json is unchanged until a human merges it. autonomous mode -> direct write.
```

> The live-Git-creds, PR-OPENING writer (`id: 'git-pull-request'`) that opens an actual PR against a
> Git data-plane is the only remaining TODO(M2) behind this same `ManifestWriter` interface.

---

## 7a. Promote a synthesized route into the sitemap once it earns it (FR-020 seam 3)

A freshly synthesized route is born `noindex` (the conservative `noindexUntilThresholdPolicy`). The
engagement-driven promoter — now REALIZED creds-free — flips it `noindex → index` once it clears BOTH
an accrued-engagement floor AND still holds its faithfulness, and never demotes. It reads the
`RouteEngagement` signal you supply (the durable traffic rollup is your seam, not vendored).

```ts
import { promoteManifestIndexing, engagementThresholdPolicy } from '@ever-zero/plugin-self-building';

const current = (await store.readManifest())!;          // `store` = the EverStore from §0
const promoted = promoteManifestIndexing(
  current,
  { '/jobs/berlin': { engagement: 42, faithfulness: 0.86 } }, // earned: 42 >= 10 AND 0.86 >= 0.8
  engagementThresholdPolicy,                                  // defaults: 10 engagement / 0.8 faithfulness
);
expect(promoted.routes.find((r) => r.url === '/jobs/berlin')!.indexing).toBe('index');
// a route below either floor stays 'noindex'; an already-'index' route is never demoted here
```

> The exact promotion threshold (and whether to promote at all) remains the Governance
> `[NEEDS CLARIFICATION]`; the integration shape and a working creds-free default are in code today.

---

## 8. Shape grows under a gate; truth changes only under review (FR-012, FR-013, §14, §52)

The continuous loop re-reads all data + demand + traffic + evals and may propose **shape** changes
across the flexible dimensions — each gated, previewed, reversible:

```ts
const change: ShapeChange = await loop.proposeShape();  // route-set | ia-linking | composition | island | rendering
expect(['route-set','ia-linking','composition','island','rendering']).toContain(change.dimension);
expect(change.gate.decision).toBeDefined();             // always gated + preview-rendered
```

**The invariant (acceptance #10).** A change to **what a page asserts about the data** is NOT a
`ShapeChange` — it is a reviewed data diff through the console (§39), never the loop acting alone:

```ts
// attempting to route a content/claim edit through the shape loop is rejected by construction:
expect(() => loop.proposeShape({ kind: 'content-claim' })).toThrow(/reviewed data diff/);
```

---

## 9. Abuse resistance (FR-016, §8.1, security pass)

A manufactured demand spike must NOT by itself create a route.

As shipped, anomaly/rate-gating runs INSIDE `cluster()` (before grounding-check/creation): a blocked
cluster is dropped from the returned clusters and recorded as a content gap (`anomaly-gated:<reason>`)
so the manufactured demand stays observable but never becomes a route (FR-016, FR-022). So the spike
simply does not appear among the clusters the pass would propose:

```ts
// replay 10,000 fabricated misses for one fake intent (a single-source burst)
for (let i = 0; i < 10_000; i++) pipeline.harvest({ kind: 'route-miss', intent: '/evil', at: now() });
const led = await pipeline.rollup();           // PII-scrubbed
const cls = await pipeline.cluster(led);        // anomaly-gating applied here
// the spike was damped + blocked: it is NOT among the clusters that may drive creation
expect(cls.find((c) => c.candidateIntent.includes('evil'))).toBeUndefined();
// it is observable as a content gap instead (store.listGaps() includes an `anomaly-gated:…` entry)
```

> The damping itself is unit-tested directly against `gateAnomaly` (a manufactured burst returns
> `{ allowed: false }` with a damped `effectiveWeight`); see `synthesis/anomaly.ts` and
> `hardening.test.ts`. The exact threshold/classifier remains the security-pass `[NEEDS CLARIFICATION]`.

---

## Done — what you have proven

- **Genesis** derives an initial route manifest from minimal seed data, committed to `.ever/` as
  data — no human page tree (§1).
- The **four unmet-demand signals** are harvested into a versioned `.ever/demand/` ledger (§2–§3).
- Demand **clusters**; viable clusters become **grounded routes** (URL + intent + grounding query +
  kit/island layout); unviable clusters become **content gaps — never thin pages** (§4–§5).
- Every proposal is **preview-rendered + eval-gated**, route CREATION held to a stricter gate, and
  admitted changes land as **reviewable, reversible** manifest diffs (§6–§7) — and the PR-vs-direct
  write is realized creds-free on disk (`createFsManifestWriter`: `reviewed-pr` stages
  `.ever/proposals/<slug>.json`, `autonomous` writes `.ever/routes/manifest.json`).
- A synthesized route is **born `noindex` and promoted into the sitemap** once it earns it, via the
  realized creds-free engagement promoter (`promoteManifestIndexing` / `engagementThresholdPolicy`)
  (§7a).
- The whole offline pass is a **realized creds-free loop stage** (`synthesisLoopStage` —
  `self-building:synthesis`) a kernel/scheduler can drive, with `0 synthesize` as its manual trigger.
- The loop **grows shape under a gate** while **truth changes only under review** (§8) — §52
  reframed: tunes delivery + grows structure + fills gaps, never fabricates truth.
- **Manufactured demand** does not create routes (§9).

These collectively satisfy the spec's Review & Acceptance Checklist for
`028-self-building-routes`.
