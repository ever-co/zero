# Contract: Synthesis gate & autonomy policy

**Feature**: `028-self-building-routes` · **Spec**: ../spec.md · **Plan**: ../plan.md

This is the **policy shape** every demand-synthesized route/IA change MUST clear before it can
land. It is the operational expression of §8.1 ("eval-gate + preview → commit"), §14 ("Gate:
golden-snapshot evals + A/B; reject regressions; safety invariants hold" and "Bounded autonomy
over shape, not truth"), §52 (shape changes are eval-gated, preview-rendered, reversible), and
Constitution Principle 10 (self-improvement = reviewable, reversible, eval-gated). It is **data
about a policy**, not executable config — the kernel/loop reads it, never a `*.config.ts`
(Principle 1).

> The one-line invariant (§14, §52): **shape grows under a gate; truth changes only under review.**

---

## 1. What the gate applies to

Every proposed change to the site's **shape** — a synthesized route, an IA / internal-linking
restructure, a page-composition change, an island/component change, a rendering/tier change —
passes this gate (FR-008, FR-009, FR-012). A change to **what a page asserts about the data**
(its claims/content) does NOT use this gate: it is a reviewed data diff through the console (§39),
never the loop acting alone (FR-013, Principle 5).

## 2. The eval bar (every proposal)

A proposal is **rejected** if it regresses any gated eval or fails to render cleanly (FR-009):

| Check | Requirement | Source |
|---|---|---|
| Preview render | Renders cleanly into its **own immutable preview URL** (one per proposal) | §8.1; §76.3/§62 |
| Faithfulness | At or above the faithfulness floor; below-floor ⇒ degrade to a **content gap**, never ship | §8.1; §9.1; FR-017 |
| Policy / safety | Passes the policy/sandbox gate (`016-policy-gate`); no bypass, no iframe | Principle 6 |
| Accessibility | Passes a11y checks enforceable by the kit | Principle 11; §9.1 |
| Link integrity | All links in/out resolve against the route manifest (no orphan/dangling) | §14 IA |

A proposal that clears the bar lands as a **reviewable data diff** to the route manifest in
`.ever/`, versioned and reversible (FR-010).

> **Realization (as shipped, FR-009/FR-021).** `gate/gate.ts` enforces this bar: `clearsEvalBar`
> requires `faithfulness >= bar` AND `policy/a11y/linkIntegrity === 'pass'`. It is **fail-closed** —
> if the preview renderer throws / returns no URL (`safeRender`) or the scorer throws (`safeScore`),
> the proposal is scored a full failure and rejected, never admitted. A below-bar-faithfulness reject
> attaches `GateResult.degradedTo` (a `below-faithfulness-floor` content gap) which the pipeline logs
> via `EverStore.appendGap` — the demand stays observable, the page never ships (FR-017).

## 3. Autonomy tiers — route CREATION is stricter

Creating a brand-new public URL is higher-stakes than re-prebaking or tweaking an existing one
(SEO/indexing, brand surface, doorway-page risk). Route **CREATION** is therefore held to a
**stricter** gate than route **prebake / IA tweak** (FR-011, research-brief open question).

| Action | Default review mode | Autonomy |
|---|---|---|
| Prebake an existing route / cache-policy tweak | reviewed-PR | autonomous once evals trusted |
| IA / internal-linking restructure (existing routes) | reviewed-PR | autonomous once evals trusted |
| **Route CREATION (a new public URL)** | **reviewed-PR, human-reviewed at first** | **autonomous only after a distinct, higher eval bar is consistently met** |
| Change to what a page asserts (content/claims) | **reviewed data diff only** | **never autonomous** (Principle 5) |

> [NEEDS CLARIFICATION] The exact "distinct, higher eval bar" for route CREATION (always
> human-reviewed at first? a separate faithfulness threshold? an engagement probation?) is
> recommended by the research brief but not fixed by the design text — route to Governance.

> **Realization (as shipped, FR-011/FR-019).** The SHAPE is fixed in code; the VALUES remain the open
> Governance item above. `gate/autonomy.ts` `faithfulnessBarFor` applies
> `config.routeCreationFaithfulnessBar` (default **0.8**) to `route-set` (route CREATION) vs
> `config.faithfulnessFloor` (default **0.7**) to other dimensions; `reviewModeFor` returns
> `reviewed-pr` for route CREATION unless BOTH `routeCreationAutonomyEarned` (default **false**) AND
> the stricter bar are met. `config.ts` `validateConfig` enforces `routeCreationFaithfulnessBar >=
> faithfulnessFloor` (a stricter gate cannot be lower) and that `route-set` is absent from
> `autonomousDimensions` by default (default `['rendering']`).

## 4. Abuse & privacy gates (pre-synthesis)

Before a cluster can drive creation (FR-016):

- **Anomaly / rate-gating.** A manufactured demand spike MUST NOT by itself trigger route
  creation; cluster weight is anomaly-gated.
- **PII scrub.** The demand ledger is PII-scrubbed before commit; no raw URL/search term bearing
  PII enters the committed ledger.

> [NEEDS CLARIFICATION] The anomaly threshold/detection method and the PII-scrubbing classifier
> are flagged for the security pass (§24 security / §56 visitor classes) — required here, designed
> there.

> **Realization (as shipped, FR-016/FR-022).** A conservative deterministic default is in place
> behind seams that the security pass can replace without changing shapes. `synthesis/anomaly.ts`
> `gateAnomaly` damps a cluster's weight when it looks manufactured (a recency burst, or too few
> distinct exemplars) and blocks it below `minDemand`; the pipeline's `cluster()` step records a
> blocked cluster as a content gap (`anomaly-gated:<reason>`) so manufactured demand stays observable
> but never becomes a route. `ledger/scrub.ts` `DefaultPiiScrubber` redacts emails, phone runs, long
> id/digit runs, UUIDs, and common secret-token prefixes before commit (idempotent over the
> request-path light scrub `normalizeIntent`). The exact thresholds (`config.ts` `AnomalyConfig`) and
> the real classifier remain the Governance/security-pass item above.

## 5. Indexing of a newly created route

> [NEEDS CLARIFICATION] Whether a freshly synthesized grounded route is `noindex` until it clears
> an engagement/eval threshold and is then promoted into the sitemap is an open design question
> (research brief). The `RouteManifestEntry.indexing` field carries this decision per route.

> **Realization (as shipped, FR-020 seam 3).** The decision is behind the `IndexingPromotionPolicy`
> seam (`seams.ts`). The conservative default `noindexUntilThresholdPolicy` makes a synthesized route
> born `noindex` (`indexingForNew → 'noindex'`) and does NOT auto-promote (`promote` keeps the prior
> state); `commit.ts` `entryFromGate` stamps the entry's `indexing` from this seam. The
> engagement-driven promoter (`id: 'engagement-threshold'`) is now **IMPLEMENTED + creds-free**:
> `createEngagementThresholdPolicy` / `engagementThresholdPolicy` (defaults `DEFAULT_PROMOTION_ENGAGEMENT`
> = 10, `DEFAULT_PROMOTION_FAITHFULNESS` = 0.8) flip an existing synthesized route `noindex → index`
> once accrued engagement AND faithfulness both clear their floors, and NEVER demote;
> `promoteManifestIndexing(manifest, signals, policy?, version?)` applies it purely across the manifest's
> synthesized routes. It reads the caller-supplied `RouteEngagement` — the durable per-route engagement
> signal STORE is the caller's seam (TODO(M2)), not vendored (CON-001). Note: genesis routes are born
> `indexing: 'index'` (seed-ia.ts); only SYNTHESIZED routes default to `noindex`. The exact promotion
> THRESHOLD (and whether to promote at all) remains the Governance `[NEEDS CLARIFICATION]` above; a
> working creds-free default is in code.

## 6. Reversibility

Every gate decision is recorded against a versioned manifest; an admitted batch that proves bad is
a **revert** of the data diff, not a forensic exercise (FR-014, §8.1 "Auditable and reversible").
Improvement MUST NEVER override the determinism or safety layer (Principle 10).

> **Realization (as shipped, FR-010/FR-014/FR-020 seam 4).** `gate/commit.ts` `commitGate` REFUSES to
> commit a rejected result, reads the current manifest, replaces an active entry at the same URL or
> appends (growing the missing set), and writes a new versioned manifest via the `ManifestWriter`
> seam. The default `directManifestWriter` writes through the `EverStore` directly — the reviewable
> `.ever/` data diff IS the review surface. The PR-vs-direct write is now ALSO realized at the
> FILESYSTEM level WITHOUT live Git creds via `createFsManifestWriter` (`id: 'fs'`, injectable
> `FsLike`/`nodeFs`): `autonomous` mode writes `.ever/routes/manifest.json` and advances the sink
> (`landed: 'branch'`); `reviewed-pr` mode stages an un-merged `.ever/proposals/<url-slug>.json` and does
> NOT advance the active manifest (`landed: 'pull-request'`, `pullRequest` = staged path) — promoting the
> staged file is the merge step, and the data diff between it and the active manifest is the PR. Only the
> live-Git-creds PR-OPENING writer (`id: 'git-pull-request'`, opening an actual PR against a Git
> data-plane) is TODO(M2) behind this same interface. A RETIRE is a reversible status flip
> (`manifest/route-manifest.ts` `retireRoute`), never a delete, so the URL history stays auditable.

## 7. Per-call gate tuning (additive, FR-027)

The pipeline's `gate` step accepts an OPTIONAL shape `dimension` (defaulting to the configured
`gateDimension`, itself defaulting to `route-set` — the strictest, FR-011), so a host driving a
non-creation shape change (e.g. `rendering`) can gate against that dimension's floor without
re-implementing the gate. An OPTIONAL `maxGapExemplars` (default 5) caps the exemplars a degraded
gap carries. Both are back-compatible — existing callers that pass nothing keep route-creation
gating. This does not relax the route-CREATION bar; it only lets a LOWER-stakes dimension use its
own (lower-or-equal) floor.
