# Phase 0 Research — Self-building site: demand-driven route synthesis

**Feature**: `028-self-building-routes` · **Plan**: ./plan.md · **Spec**: ./spec.md

All decisions are grounded in the design doc: the Executive
Summary "self-building" headline + the "A self-building brain vs. a one-shot AI prebuild"
contrast box, §8.1 "Demand-aware rendering: the signal that prebakes *and* grows the
site" — opening framing + "Demand harvesting → new routes" + "Demand is grounding data too", §14 "The self-improvement loop" — genesis + flexible dimensions + "Bounded autonomy
over shape, not truth", and §52 "What 'improves itself' means, concretely" — Table 26
+ the reworded close. It also leans on the design. Nothing here is invented; genuine gaps are marked
`[NEEDS CLARIFICATION]`.

---

## D1 — Harvest signal taxonomy: the four unmet-demand signals

**Decision.** The runtime harvests exactly four unmet-demand signals, each captured at its
natural point on the request path: (a) **404 / route-miss** at routing (the request didn't
resolve to a manifest route); (b) **no-result internal search** at the site-search path (a
query returned no good result); (c) **agent (MCP) request for an absent resource** at the
protocol layer (an agent asked to act on a resource that doesn't exist); (d) **low-faithfulness
render** from the eval scores (a route exists but the data can't satisfy it). Each is appended
as a `DemandEvent` to a spool — fire-and-forget, like the `observe` phase — so the cache-first
request path is not slowed.

**Rationale.** §8.1 names these four verbatim: "unmet demand — 404s / route-misses,
internal-search queries with no good result, agent (MCP) requests for resources that don't
exist, and low-faithfulness renders (a route that exists but the data can't satisfy)." Harvesting
"as it serves" is a serve-time side-effect, so it must be cheap (Constitution Principle 4 —
cache-first; inference is the exception). Maps to FR-002, NFR-005, NFR-006.

**Alternatives considered.** Only 404s (the classic SEO 404-log workflow) — rejected: the design
explicitly widens the signal to four, and the agent/low-faithfulness signals are what make the
ledger AI-native rather than a 404 report. Doing clustering inline on the request path —
rejected: violates cache-first; clustering is offline.

---

## D2 — Ledger shape & rollup cadence: `.ever/demand/`, written on a schedule

**Decision.** The request path appends raw `DemandEvent`s to a spool; an **offline** rollup folds
them into a versioned, diffable `.ever/demand/` ledger committed alongside the traffic rollup. A
ledger entry records a normalized intent, the signal kind, a count, recency, and a few exemplars
(PII-scrubbed). The rollup runs on a schedule (and at build/warm time), not per request.

**Rationale.** §8.1: "It writes a rolled-up summary back into the data repo on a schedule — a
versioned artifact under `.ever/`, with the unmet-demand stream rolled into a `.ever/demand/`
ledger alongside the traffic rollup (§13). Demand stops being ephemeral telemetry trapped in a
vendor dashboard and becomes a first-class, diffable input to the next build." §52 Table 26 cites
the "demand ledger in `.ever/demand/`." Committing it as `.ever/` data makes it portable,
reviewable, and revertible (Principle 1). Maps to FR-003, FR-014, NFR-001.

**Alternatives considered.** Keeping demand in a vendor analytics dashboard — rejected by §8.1's
whole thesis ("Demand stops being ephemeral telemetry trapped in a vendor dashboard"). A live
database table — rejected: not diffable, not portable, couples build to a DB (Principle 4).

---

## D3 — Clustering: semantic clustering of normalized demand intents (backend swappable)

**Decision.** Synthesis clusters semantically related demand entries so that many near-identical
misses for the same missing resource coalesce into a single candidate cluster. Clustering runs
over normalized intents (not raw URLs) using a semantic-similarity backend that is swappable and
deterministic-enough for a reproducible offline pass.

**Rationale.** §8.1: the synthesis pass "clusters semantically related misses, and for each
cluster asks the decisive question." Clustering is what turns a noisy stream into a small set of
real candidates (and is the natural place to absorb a manufactured-demand spike — see D8). Maps
to FR-004.

**Alternatives considered.** Exact-string grouping of URLs — rejected: misses semantically
identical probes phrased differently ("/jobs", "/careers", "/open-roles"). Per-event proposals
(no clustering) — rejected: explodes proposal volume and defeats the power-law focus §8.1 relies
on. The specific embedding/similarity method is a HOW. [NEEDS CLARIFICATION: the design doc names
no specific clustering/embedding backend; the choice must keep the offline pass reproducible.]

---

## D4 — Grounding check: the decisive yes/no that routes a cluster to a route or a gap

**Decision.** For each cluster, synthesis runs the candidate intent against the **real grounding
data** via the existing grounding/retrieval path and uses the faithfulness judge (§9.1) to decide:
*can the data answer this faithfully?* **Yes** → propose a route. **No** → log a content gap. This
feature *consumes* grounding + the judge; it does not reimplement them.

**Rationale.** §8.1: "for each cluster asks the decisive question: can the real grounding data
answer this faithfully? Where the answer is yes, the pass proposes a genuinely new route … Where
the answer is no — there is no backing data — the cluster is logged as a content gap … never
emitted as a thin generated page." This is the anti-thin-content guardrail and the direct
expression of Principle 5 (no hallucinated facts). Maps to FR-005, FR-007, FR-017, NFR-002.

**Alternatives considered.** Proposing a route for every cluster and letting the eval gate catch
unbacked ones later — rejected: wastes preview/eval budget and risks shipping thin pages if the
gate is loose; §8.1 puts the grounding check *before* the proposal. Generating placeholder
content for unbacked demand — rejected outright: that IS the template-injection pattern §8.1 and
the 2026 programmatic-SEO finding forbid.

---

## D5 — Proposal shape: URL + intent + grounding query + kit/island layout (data, not code)

**Decision.** A viable cluster yields a `RouteProposal` carrying exactly four things: a **URL**, an
**intent**, the **grounding query** that backs it, and a **kit/island layout** reference. The
layout references a §9.2 kit/island composition; it is NOT committed component code. The proposal
asserts no facts — the facts come from the grounding query at render time.

**Rationale.** §8.1: synthesis "proposes a genuinely new route — a URL, an intent, the grounding
query that backs it, and a kit/island layout (§9.2)." Keeping the descriptor fact-free is what
makes route growth "shape, not truth" (§14): the loop may add the route (shape) under a gate, but
what the page *asserts* is recomputed from grounding under review (Principle 1, Principle 5).
Maps to FR-006, FR-013, NFR-001.

**Alternatives considered.** Baking rendered content/claims into the descriptor — rejected:
crosses the shape/truth line (the loop would be asserting facts unreviewed). Committing the
generated component for the layout — rejected: code in the data repo (Principle 1).

---

## D6 — Gate & autonomy: per-proposal preview + evals; stricter gate for route CREATION

**Decision.** Every proposal is rendered into its **own immutable preview** (one URL per proposal)
and scored by the eval corpus (faithfulness, policy, accessibility, link integrity). A proposal
that regresses any gated eval or fails to render cleanly is **rejected**. An accepted proposal
lands as a **reviewable data diff** to the route manifest — **reviewed-PR by default**, autonomous
only where evals are trusted. Route **CREATION** (a brand-new public URL) is held to a **stricter**
gate than route **prebake / IA tweak** of an existing route.

**Rationale.** §8.1: "eval-gate + preview → commit." §14 Gate: "Golden-snapshot evals + A/B;
reject regressions; safety invariants hold," and "Ship it as a reviewed pull-request flow first;
graduate to autonomous only where evals are trustworthy." §52: shape changes are "eval-gated,
preview-rendered, and reversible." Constitution Principle 10. The stricter-for-creation stance is
the research brief's recommendation: a brand-new public URL is higher-stakes (SEO/indexing, brand
surface, doorway-page risk) than re-prebaking a known one. Maps to FR-008, FR-009, FR-010, FR-011,
NFR-003.

**Alternatives considered.** One uniform gate for all shape changes — rejected: under-weights the
SEO/brand risk of creating a public URL (research brief). Autonomous-by-default — rejected by
Principle 10 ("ship as a reviewed PR first"). [NEEDS CLARIFICATION: whether the stricter gate is
specifically "always human-reviewed at first + a distinct eval bar" — recommended but not fixed by
the design text.]

---

## D7 — Genesis: the seed IA as the loop's first turn

**Decision.** Genesis derives the **seed IA** — the small set of routes the seed data obviously
implies (a directory index, a few entity pages) — from minimal seed data (a handful of `content/`
files, brand tokens, one or two intents) and commits it to `.ever/` as the initial route manifest.
Genesis is **the same self-improvement loop**, just its first turn before any traffic exists.

**Rationale.** §14: "The same loop also runs at genesis. From minimal initial data … an offline
pass derives a seed IA … committed to `.ever/` as a route manifest. 'Start from almost nothing' is
therefore not a separate bootstrap step but the first turn of this same loop." §8.1 bootstrap:
"A brand-new site has no traffic curve yet, so the first background build prebakes the routes
implied by the intent (the nav/site map) … eager-on-bootstrap, traffic-driven thereafter." Maps to
FR-001, FR-018.

**Alternatives considered.** A separate one-shot scaffolder that enumerates `app/` — rejected:
that is the page-tree framework Ever Zero replaces; §14 explicitly folds genesis into the loop. Waiting
for traffic before any routes exist — rejected: the seed IA is what the site serves on day zero.

---

## D8 — Abuse & privacy posture: anomaly-gating + PII-scrub (security pass owns the detail)

**Decision.** Synthesis is **anomaly/rate-gated** so a fabricated demand spike does not by itself
trigger route creation, and the demand ledger is **PII-scrubbed before commit** (it is versioned
repo data). The *required behavior* is specified here (FR-016); the *exact* anomaly threshold,
detection method, and scrubbing classifier are deferred to the security pass.

**Rationale.** Research brief open questions: "attackers could spam fake demand to force creation
of a malicious-looking route — need a note on scrubbing PII before commit and rate/anomaly-gating
synthesis against manufactured demand. (Possibly defer to §24 security or §56 visitor classes —
flag for the security pass, do not fully design here.)" The stricter route-creation gate (D6) and
clustering (D3) are complementary defenses. Maps to FR-016, and the spec edge cases.

**Alternatives considered.** Designing the full PII classifier and anomaly model here — rejected:
the brief explicitly defers it to the security pass to avoid premature/duplicate design. Skipping
abuse-gating — rejected: route creation is a public-surface action; manufactured demand is a real
attack. [NEEDS CLARIFICATION: thresholds/classifier — security pass (§24/§56).]

---

## D9 — Demand-source normalization: one in-repo summary on every target

**Decision.** The runtime's own request log is the default demand source; OPTIONALLY a host's
native analytics (zone analytics at deploy time, VPS access logs) can be ingested where richer.
Whatever the source, it is normalized into the **same in-repo summary** so harvest/synthesis logic
is identical on every deploy target.

**Rationale.** §8.1: "The runtime's own request log is the default source, but Ever Zero can also ingest
a host's native analytics where they are richer … Whatever the source, it is normalised into the
same in-repo summary, so the prebake logic is identical on every target (§15.3)." This is the
portability guarantee (NFR-007) — demand-driven synthesis is not a CDN feature you forfeit when you
leave. Maps to FR-015, NFR-007.

**Alternatives considered.** Coupling to one host's analytics API — rejected: §8.1 makes the
in-repo summary the portable unit; "traffic-aware prebake is not a Cloudflare feature you forfeit
when you leave" (§15). A per-target synthesis path — rejected: normalization keeps one code path.

---

## D10 — Realize the spec-open decisions as typed swap-points (added post-implementation)

**Decision.** Rather than leave the five `[NEEDS CLARIFICATION]` / model-assisted decisions as prose
TODOs, the implementation realizes each as a TYPED extension seam with a deterministic, vendor-free
DEFAULT adapter (`packages/plugins/self-building/src/seams.ts`): (1) `SemanticSimilarityBackend`
(default token-Jaccard), (2) `NearDuplicateResolver` (default exact-URL collision → gap), (3)
`IndexingPromotionPolicy` (default noindex-until-threshold), (4) `ManifestWriter` (default direct
write), (5) `LoopStage` (the kernel registration shape). `DEFAULT_SEAMS`/`resolveSeams` bundle and
swap them. The SHAPE of each decision is now pinned in code.

**Update (now real, creds-free — what was a prose TODO is now a shipped backend).** Three of the
five seams have had their previously-deferred non-default backends REALIZED creds-free, narrowing
what remains open to "needs an embedder" or "needs live Git creds":

- **Seam 3 (`IndexingPromotionPolicy`) — engagement promoter IMPLEMENTED, creds-free.** The
  noindex-until-threshold-THEN-promote loop step is now real: `createEngagementThresholdPolicy` /
  `engagementThresholdPolicy` (defaults `DEFAULT_PROMOTION_ENGAGEMENT = 10`,
  `DEFAULT_PROMOTION_FAITHFULNESS = 0.8`) flip an existing synthesized route `noindex → index` once it
  clears BOTH the engagement floor AND still holds its faithfulness, and never demote;
  `promoteManifestIndexing` applies it purely across a manifest. It reads the `RouteEngagement` the
  caller supplies (the durable signal store is the caller's seam, not vendored — CON-001).
- **Seam 4 (`ManifestWriter`) — filesystem PR-vs-direct writer IMPLEMENTED, creds-free.**
  `createFsManifestWriter` (`id: 'fs'`, injectable `FsLike`/`nodeFs`) realizes the write-mode decision
  on disk WITHOUT live Git creds: `autonomous` ⇒ `.ever/routes/manifest.json`; `reviewed-pr` ⇒ staged
  un-merged `.ever/proposals/<slug>.json` (the data diff IS the review surface). Only the live-Git-creds
  PR-OPENING writer (`id: 'git-pull-request'`) stays a seam (M2).
- **Seam 5 (`LoopStage`) — IMPLEMENTED, creds-free.** `synthesisLoopStage(deps)` /
  `SYNTHESIS_LOOP_STAGE_NAME` (pipeline.ts) is a concrete `LoopStage` a kernel/scheduler can register
  and drive directly; the `0 synthesize` command is a manual trigger over it. Only the migration to a
  *typed kernel registration point* remains (M1) — a registration change, not a behavior change.
- **Seams 1 + 2 stay embedder-GATED.** The embedding-cosine similarity backend and the semantic-overlap
  near-duplicate resolver each need an injected embedder, which CON-001 forbids vendoring here, so they
  remain seams behind the shipped token-Jaccard / exact-URL defaults.

The SHAPE of every decision is pinned in code; three now ALSO ship a working creds-free backend, and
only the governance VALUES + the embedder-/Git-creds-gated backends remain open.

**Rationale.** CON-001 forbids vendoring an embedding/Git/model backend into this package, and the
design text does not fix the governance values. A typed seam with a deterministic default lets the
pipeline ship and stay reproducible (NFR-006/NFR-009) while a model/live-infra backend slots in
behind the same interface later (Principle 8). Where a richer backend needs NO vendor/creds (the
engagement promoter, the filesystem writer, the loop stage), it is shipped now rather than deferred.
Maps to FR-020.

**Alternatives considered.** Hard-coding one backend now — rejected (vendor lock-in, CON-001). Leaving
prose TODOs only — rejected: a typed seam is testable and makes the M1/M2 migration a swap, not a
rewrite.

---

## D11 — Tunable, validated policy thresholds (added post-implementation)

**Decision.** The faithfulness floor, the stricter route-CREATION bar, and the anomaly knobs are
named exported constants with conservative defaults, merged-overridable, and VALIDATED at
construction (`config.ts` `DEFAULT_CONFIG`/`resolveConfig`/`validateConfig`/`SelfBuildingConfigError`).
The route-CREATION bar must be `>=` the floor.

**Rationale.** The exact values are a security/eval-pass `[NEEDS CLARIFICATION]`; making them named,
documented, validated config keeps the policy "data about a policy" (Principle 1) and fails a typo
loudly instead of silently mis-gating (FR-019). Maps to FR-011, FR-016, FR-017, FR-019.

**Alternatives considered.** Magic numbers inline — rejected: not overridable, not validated, the
governance value can't be tuned without a code edit at each site.

---

## D12 — Fail-closed posture for fallible seams (added post-implementation)

**Decision.** The grounding path, faithfulness judge, preview renderer, and proposal scorer are
injected, possibly-fallible seams. On any error/malformed result they FAIL CLOSED: ground-check
resolves to unviable (a content gap), the gate rejects (an unrenderable/unscoreable proposal "fails
to render cleanly"), the anomaly gate treats a malformed cluster as zero organic demand and blocks,
and the rollup skips a malformed spool record. None crashes the offline pass.

**Rationale.** The anti-thin-page guardrail must hold even under failure — an error must never become
an admitted page (FR-007/FR-009/FR-017), and an offline pass over possibly-corrupt committed data must
never crash (NFR-006). Maps to FR-021, FR-022, NFR-006.

**Alternatives considered.** Propagating the error — rejected: a transient grounding/preview failure
would crash the whole scheduled pass and could, with loose handling, leak an error into a shipped page.

---

## Known gaps / follow-ups (code observations — NOT changed in this docs pass)

This docs-only alignment pass read the shipped code and confirmed it is consistent and correct against
the (corrected) spec. The following are deferred follow-ups recorded for visibility — they are
intentional TODOs in the shipped code, not defects:

1. **M0 shape ownership** — the shared 028 shapes are duplicated structurally between
   `runtime/src/demand/contracts.ts` and `plugin/src/contracts.ts` (re-export). The
   documented plan is to collapse both to a single `@ever-zero/core` contract (`TODO(M0)`). Until then the
   two MUST be kept field-for-field identical (NFR-008). A drift-guard test asserting the runtime and
   plugin shapes are assignable would lock this in.
2. **M1 kernel loop-stage REGISTRATION POINT (only)** — the offline pass is now a REALIZED creds-free
   `LoopStage` (`synthesisLoopStage`/`SYNTHESIS_LOOP_STAGE_NAME`, pipeline.ts) a kernel/scheduler can
   drive directly; the `0 synthesize` command is a manual trigger over the same stage. What remains is
   ONLY the migration to a *typed kernel loop-stage registration point* (`013-self-improvement`) — a
   registration change, no change to the stage/pipeline/seams (FR-024).
3. **M1 model-assisted backends** — embedding-cosine clustering and the semantic near-duplicate
   resolver both need an injected embedder (not vendored here, CON-001); they remain seams behind the
   shipped token-Jaccard / exact-URL defaults.
4. **M2 git data-plane (live-creds remainder only)** — the engagement-driven indexing promoter is now
   REALIZED creds-free (`engagementThresholdPolicy`/`promoteManifestIndexing`, reads caller-supplied
   `RouteEngagement`), and the PR-vs-direct manifest write is now REALIZED creds-free at the filesystem
   level (`createFsManifestWriter`: `autonomous` ⇒ `.ever/routes/manifest.json`, `reviewed-pr` ⇒ staged
   `.ever/proposals/<slug>.json`). What still needs LIVE infra and is TODO(M2): the fully git-backed
   `EverStore` that clones/commits `.ever/routes`/`demand`/`gaps` as Git diffs, the PR-OPENING
   `ManifestWriter` (`id: 'git-pull-request'`), and the durable per-route engagement-signal store the
   promoter consumes (FR-023, FR-020).
5. **Governance values** — the anomaly thresholds, the route-CREATION higher eval bar, the indexing
   promotion threshold, and the near-duplicate reject-vs-merge rule are pinned in SHAPE (config/seams)
   but their VALUES remain the security/Governance `[NEEDS CLARIFICATION]` items below.

---

## Open items routed to Governance / the security pass (genuine gaps)

> Note (post-implementation): each open item below now has its SHAPE realized as a seam or config knob
> (see D10/D11) with a conservative deterministic default; what remains open is the governance VALUE /
> model backend, not the integration point.


- **[NEEDS CLARIFICATION] Indexing/sitemap semantics for a synthesized route.** Should a fresh
  grounded route be `noindex` until it clears an engagement/eval threshold, then be promoted into
  the sitemap? Affects SEO behavior and overlaps with §8.1 tiering. The research brief calls this a
  genuine open design question. **Status: SHAPE + a working creds-free default are IMPLEMENTED** —
  synthesized routes are born `noindex` and the engagement-driven promoter
  (`engagementThresholdPolicy`/`createEngagementThresholdPolicy`/`promoteManifestIndexing`, defaults
  10 engagement / 0.8 faithfulness, never demotes) flips them `noindex → index`. Only the governance
  VALUE (exact threshold / whether to promote at all) remains open.
- **[NEEDS CLARIFICATION] Stricter gate for route CREATION.** The research brief recommends route
  synthesis get a stricter gate (always human-reviewed at first + a distinct eval bar) than
  prebake/IA tweak; the design text only says "autonomous where evals are trustworthy."
- **[NEEDS CLARIFICATION] Demand-ledger privacy/abuse.** The exact PII-scrubbing policy/classifier
  and the anomaly/rate-gating method against manufactured demand are flagged for the security pass
  (§24 security / §56 visitor classes), not designed in the grounding read.
- **[NEEDS CLARIFICATION] Near-duplicate synthesized routes.** Whether a cluster resolving to a URL
  that collides with / substantially overlaps an existing manifest route is rejected, merged, or
  routed to the IA-restructure path is not pinned by the design text.
- **[NEEDS CLARIFICATION] Clustering/embedding backend & unit-test runner.** The doc names no
  specific clustering/embedding method; the choice must keep the offline synthesis pass
  reproducible. Vitest is chosen for substrate consistency (Appendix L.1), not from the doc.
- **[NEEDS CLARIFICATION] Terminology.** "Self-building" umbrella vs headline. This research assumes
  §14-as-umbrella with self-building as its broadened scope (option (a)); one
  may prefer headlining "self-building" (option (b)).
