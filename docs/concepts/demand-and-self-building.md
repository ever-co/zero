---
title: Demand & Self-Building
sidebar_position: 9
---

# Demand & Self-Building

An Ever Zero site can **notice what visitors want that it cannot yet answer**, and grow to meet that demand — by proposing new routes (and richer shapes for existing ones) as **eval-gated, reviewable Git commits**. Nothing ships autonomously that has not passed a faithfulness bar and a set of evals, and every change lands as a data diff you can read and revert (Constitution [Principle 10](./the-constitution.md)).

This splits cleanly across two packages:

- **`@ever-zero/runtime`** owns the serve-time **demand harvest** (`packages/runtime/src/demand/`) — append-only, fire-and-forget, so the request path stays cache-first.
- **`@ever-zero/plugin-self-building`** owns the **offline synthesis pipeline** (`packages/plugins/self-building/src/`) that turns harvested demand into reviewable proposals.

## The full demand signal

The demand record is not only traffic on routes that exist. §8.1 of the architecture defines it as two complementary streams that together describe both **what the site can serve** and **what it is being asked for but cannot yet answer**.

### Resolved demand (supply side)

For every request that resolves to a known route, the runtime records:

- **Request count and recency** per route.
- **Tier hit/miss** (prebaked Tier-0, cached Tier-1, template-fill Tier-2, or synthesized Tier-3) and the generation cost of each.
- **Data-version** at the time of the render, so a re-ground event can be correlated.

This stream lives in the traffic rollup committed under `.ever/demand/` (§8.1). The prebaker reads it and bakes only the **head of the demand curve** — typically the 50–200 routes that carry ~90% of traffic — rather than every enumerated URL, so a full Tier-0 prebake takes seconds instead of the minutes a page-tree framework pays for `generateStaticParams()`.

### Unmet demand (the gap side)

At serve time the runtime also records **unmet-demand signals** — never blocking the response. The closed signal set (`UNMET_SIGNALS` in `demand/signals.ts`) is:

- `route-miss` — a request for a URL that does not exist (404 / no-match);
- `search-no-result` — an on-site search that returned nothing useful;
- `agent-absent-resource` — an agent or MCP crawler asked for a resource that is not exposed;
- `low-faithfulness` — a route that *does* exist but whose render grounded poorly against the data (a route the site nominally covers but cannot actually answer faithfully).

Signals are normalized and **PII-scrubbed** (`normalizeIntent`, `INTENT_SCRUB_PATTERNS`) and spooled into a versioned, append-only ledger under `.ever/demand/`. The store seam (`EverStore`) ships two creds-free implementations: an in-memory default and a **durable filesystem store** whose writes survive the process — both written as **data, not code** ([Principle 1](./the-constitution.md)).

:::note Why low-faithfulness renders belong in the unmet-demand signal
A route that exists but cannot be answered from real data is functionally a gap — the user asked for something the site cannot support, even though a URL matched. Treating it as unmet demand means it feeds the same offline pipeline that decides whether to synthesize a better-backed route or log a content gap. It also provides the honest signal for §14 self-improvement: the most-visited routes with the lowest faithfulness scores earn the most eval budget.
:::

### How the two streams are stored

Both streams roll up into the same `.ever/demand/` ledger on a schedule and become a **versioned, diffable artifact committed to the data repo** (§8.1). Because the summary lives in the repo:

- Traffic-aware prebake works on any deploy target, not just where a CDN exposes analytics.
- Builds are reproducible from the repo alone — no build-to-database coupling, no reaching into a production database at build time.
- Traffic is Git history: you can see how demand shifted across releases, and a bad prebake set is a revert, not a forensic exercise.

The runtime's own request log is the default source. Ever Zero can also ingest a host's native analytics where they are richer — Cloudflare zone analytics at deploy time, or a server's access log on a VPS — but whatever the source it is normalized into the same in-repo summary (§15.3).

:::tip Demand is grounding data too (§8.1)
Ever Zero already treats content as versioned data and code as something the model emits rather than stores. Demand-aware rendering extends that stance to *demand itself*: the record of what users asked for — and what they asked for but couldn't get — is committed alongside the content it concerns. The framework optimises its content against the former and **grows its route set against the latter.**
:::

## How the demand signal drives the site — two jobs

The single `.ever/demand/` ledger does two distinct jobs:

| Job | Signal consumed | Output |
|-----|-----------------|--------|
| **Prebake the hot set** (supply-side) | Resolved traffic rollup | Tier-0 prebake list for the next warm/deploy |
| **Grow the missing set** (unmet-demand) | Unmet-demand stream | New route proposals (or logged content gaps) |

**Bootstrapping with no traffic.** A brand-new site has no demand curve yet. The first pass prebakes the routes implied by the declared site map (nav, intent) instead of the demand head — this is the "background tail" of the instant-home flow (§41, §60). After the first deploy, the steady-state, traffic-aware ranking takes over: eager-on-bootstrap, traffic-driven thereafter.

## The offline synthesis pipeline

The self-building plugin runs **offline** (build/warm time and on a schedule) — it is surfaced as the `0 synthesize` command and also registers on the kernel's loop point so a scheduler can drive it. One turn is a fixed pipeline:

```
genesis → rollup → cluster → ground-check → propose-route | log-content-gap → gate → commit
```

1. **Genesis** — seed an initial route manifest from the declared site map.
2. **Rollup** — fold the append-only `.ever/demand/` ledger into a versioned, PII-scrubbed summary.
3. **Cluster** — group similar intents (token-Jaccard by default; an opt-in OpenAI-embedding cosine backend clusters synonyms when credentials are present), anomaly-gated so a single spike does not manufacture demand.
4. **Ground-check** — ask whether the **real data can answer this intent faithfully** before proposing anything.
5. **Propose or gap** — if the data supports it, emit a `RouteProposal`; if it does not, **log a content gap** instead of shipping a thin page (the anti-doorway-page guardrail).

### What the pipeline harvests

The rollup feeds on all four unmet-demand signal types together. Concretely, across one pipeline turn:

- **404s and route-misses** become candidate URL intents — clustered, ground-checked, and either proposed as new routes or logged as content gaps.
- **No-result searches** surface what the corpus lacks and, when the grounding data can back them, become new collection or RAG-indexed routes.
- **MCP resource requests for absent resources** (agent-absent-resource) are promoted into new `proto-mcp` / `proto-mcp-apps` route proposals when the grounding data supports them, letting the site grow its agent-facing surface from actual agent demand.
- **Low-faithfulness renders** are re-evaluated: if better grounding data now exists, a re-synthesis proposal is raised; if not, the route is logged as a content gap for the data team.

:::note The guardrail: no thin pages, ever
Google's 2026 updates consistently filter programmatic sites built around variable-injection / template-fill, while leaving rich-dataset programs intact. Ever Zero synthesises **rich-dataset routes, not template-injection** — every synthesised URL is backed by data it can actually answer from (§8.1). A cluster with no backing data becomes a content gap, observable in `.ever/demand/`, never an admitted route.
:::

## The gate — eval-gated, never a thin page

Every proposal must clear the gate before it can be committed (`gate/gate.ts`). The gate **renders the proposal into its own immutable preview** (one URL per proposal) and scores it on **four evals**:

| Eval | Must be |
|------|---------|
| `faithfulness` | ≥ the dimension's bar |
| `policy` | `pass` |
| `a11y` | `pass` |
| `linkIntegrity` | `pass` |

It is **fail-closed**: if the preview cannot render or the scorer throws, the proposal is **rejected** (an unrenderable proposal "fails to render cleanly") — an error never becomes an admitted page, and never crashes the offline pass.

A proposal whose faithfulness sits just under the bar does **not** ship as a thin page — it **degrades to a logged content gap**, so the underlying demand stays observable for when the data improves.

## Autonomy — route creation is stricter

Creating a brand-new public URL is higher-stakes than re-prebaking or tweaking an existing one (SEO, brand surface, doorway-page risk), so the autonomy policy (`gate/autonomy.ts`) holds **route creation** to a **stricter faithfulness bar** *and* **reviewed-PR by default**. It goes autonomous only once that higher bar is consistently met (`routeCreationAutonomyEarned`). Anything not explicitly trusted stays a reviewed PR — the safe default.

Other **shape dimensions** for existing routes are proposed the same way and gated the same way:

- `rendering` — move a hot route to a cheaper [serving tier / prebake](./instant-home-and-prebake.md);
- `ia-linking` — internal links between co-demanded routes;
- `composition` — propagate a kit's common section to routes missing it;
- `island` — promote interactivity where engagement warrants it.

Each is a typed `ShapeChange`, preview-rendered, eval-gated, and reversible like any other change. (See the supply-side promotion thresholds in [Instant Home & Prebake Tiers](./instant-home-and-prebake.md#tier-promotion-from-traffic).)

## Reviewable, reversible commits

Admitted changes are written to `.ever/` as a **reviewable data diff** — never code ([Principle 1](./the-constitution.md), [Principle 10](./the-constitution.md)). The manifest writer ships several creds-free implementations: an in-memory default, a filesystem writer, and a **live-Git pull-request writer** that clones, writes, branches, commits, pushes, and opens a PR through an injected [`@ever-zero/git-*`](../packages.md) control-plane seam. You read the diff and revert any growth decision.

## The shape proposers, in detail

Spec 028 (`@ever-zero/plugin-self-building`) realizes all four non-creation **shape dimensions** as *deterministic, creds-free* proposers, each a pure heuristic over the demand/traffic rollups and the current manifest — **no model required** (`shape/propose-*.ts`, FR-012). Each enumerates candidates, gates every one through the same preview-plus-four-evals machinery route creation uses, drops a candidate the gate does not admit, and returns the admitted set as typed `ShapeChange`s (`asShapeChange` in `shape/propose-shape.ts`). Because every one of these dimensions only *re-shapes existing routes* — it never mints a URL and never asserts a fact — there is no thin-page risk, so a rejected candidate is simply dropped, never degraded to a content gap.

| Dimension | Signal | Heuristic (the model-free floor) | Default floor |
|-----------|--------|----------------------------------|---------------|
| `rendering` | traffic rollup | move a route to the cheapest tier its accrued requests earn; join the prebake set | prebake ≥ 100 requests, cached-gen ≥ 20 |
| `ia-linking` | demand rollup | link two active routes whose intents are **co-demanded** (demand-weighted token overlap) | similarity ≥ 0.3, demand ≥ 1 per endpoint |
| `composition` | manifest | propagate a section a **majority of a kit's routes** already carry to the kit's routes missing it (additive only) | reuse ratio ≥ 0.5, kit ≥ 2 routes |
| `island` | traffic rollup | promote one interactivity island onto a busy route that carries **no interactive island yet** | engagement ≥ 25 requests |

The richer model-driven backends — a semantic IA link graph, a model reasoning over §9.2 kit/island analysis — stay gated seams behind these same method signatures (`TODO(M1)`); wiring one in returns the same typed proposal and is gated identically, so neither the shape-vs-truth boundary nor the output types change.

### `rendering` — the offline counterpart of the promotion loop

`propose-rendering.ts` is the **demand-driven, offline** mirror of the runtime's own [tier promotion](./render-tiers.md): instead of distilling a hot render up the chain at serve time, it folds the **traffic rollup** (`shape/traffic-rollup.ts`, the supply-side `resolved-hit` stream §8.1) and, for each route whose accrued traffic clears a deterministic floor, proposes moving it to a *cheaper* serving tier. `currentTierOf` infers the route's present band from the plurality of its tier hits (defaulting to the most expensive `Synthesis` when there is no signal — the conservative reading that leaves the most room to promote); `targetTierFor` returns the cheaper tier its requests earn, and moves are **always cheaper** (no downgrade), matching the runtime's "always cheaper" promotion direction. A proposal carries the target `RenderTier`, whether the route joins the prebake set, the implied `CachePolicy` (`edge-static` / `revalidate` / `on-demand`), and the request count + recency as its provenance. See the supply-side thresholds in [Instant Home & Prebake Tiers](./instant-home-and-prebake.md#tier-promotion-from-traffic).

### `ia-linking`, `composition`, `island` — co-demand, section-reuse, engagement

These three read different signals but share the shape. `propose-ia-linking.ts` scores each active route's **accrued demand** against the ledger (the same token-Jaccard the clusterer uses), then links the pair whose endpoints are both demanded *and* token-similar — the model-free stand-in for "people who came for X also wanted Y." Both endpoints come from `activeRoutes`, so a proposed link can never dangle into a dead URL. `propose-composition.ts` counts, within each kit family, how many routes carry each island; a section carried by a majority becomes a reuse candidate and is **added** (composition here is additive — the loop never proposes removing a section it did not add) to the kit's routes missing it. `propose-island.ts` treats a route's request count as its engagement: a route over the floor whose layout carries none of the known-interactive islands (`directory-filter` / `search-box` / `sort-control` by default) earns one promoted interactivity island. All three walk candidates strongest-signal-first and break ties on stable orderings, so an offline pass is reproducible (NFR-006).

## Model-backed synthesis seams

The package's *defaults* are creds-free; its `synthesis/embedding.ts` and `synthesis/judge.ts` add **opt-in, injected** backends that a caller wires when a live key is present. None vendors a model SDK — each talks to the provider's REST endpoint over `fetch` directly (CON-001).

### The embedder + embedding-cosine clustering

`createOpenAIEmbedder` is an `IntentEmbedder` that POSTs intents to OpenAI `text-embedding-3-small` and **caches each vector by its (normalized) intent string**, so a pass comparing the same intent many times pays for it once; `embedMany` batches the uncached intents into one request. `createEmbeddingCosineBackend` wraps it as a `SemanticSimilarityBackend` (`id: 'embedding-cosine'`) whose `score(a, b)` is the cosine similarity of the two embeddings — and drops into `clusterLedger({ similarity })` via `similarityFnOf` to **replace** the token-Jaccard default, so synonym intents that share *no tokens* ("jobs" vs "careers", which Jaccard scores 0) still cluster. Because the clusterer calls `score` synchronously while embedding is async, the backend exposes `warm(intents)` to pre-embed a turn's intents once; an un-warmed comparison fail-safes to `0` ("not similar") rather than throwing inside the clusterer. The default cosine join threshold is `0.45`.

### Semantic near-duplicate dedup — merge to existing route

The same embedder backs `createSemanticNearDuplicateResolver` (`id: 'semantic-overlap'`), the swappable `NearDuplicateResolver` behind `proposeOrGap` (default: the exact-URL resolver). It compares a proposal's intent embedding against every active route's intent and, when any clears the duplicate threshold (`0.74` by default — calibrated so a near-paraphrase merges but a merely-related same-domain intent stays its own route), returns a `duplicate` outcome: a **content gap that carries the existing route's URL** (`semantic-overlap-with:<url>` plus the cosine score) rather than minting a thin near-duplicate page. The demand stays real and observable, but it merges into the existing route's IA — the model-backed realization of "grow the *missing* set, never re-propose what exists" (FR-006). An exact-URL collision is still treated as a duplicate regardless of embedding, preserving the default's guarantee; an un-warmed comparison fail-safes to *novel* so a proposal is never silently dropped.

### The faithfulness judge + four-eval proposal scorer

`createOpenAIEvalHarness` realizes the `EvalHarness` the grounding check and the gate *consume* (they never re-implement it — CON-001), backed by an OpenAI or **Vercel AI Gateway** chat model (`gpt-4o-mini` by default; the same harness works with either `OPENAI_API_KEY` or `AI_GATEWAY_API_KEY`). Its two methods map to the two decision points the pipeline already wires:

- **`judgeFaithfulness(intent, refs)`** — the model scores how well the retrieved grounding refs *support* answering the intent, returning a `[0,1]` faithfulness. `ground-check.ts` feeds this its retrieval refs; **no refs at all scores 0**, below any floor. A companion `createCorpusGroundingPath` ships a tiny real retrieval corpus so a backed intent gets refs and an unbacked one gets the empty array the grounding contract promises.
- **`scoreProposal(proposal, previewUrl)`** — the model scores the **four gated evals** (faithfulness + policy + a11y + linkIntegrity) of a rendered proposal, so the admit/reject decision *and* the stricter route-creation bar are driven by a real scorer. Both methods parse a strict JSON reply at `temperature: 0` and clamp to the harness contract.

The deterministic mock harness stays the creds-free default everywhere; these are additive, injected harnesses the live tests use.

## Growing and retiring the manifest

The authoritative route set is plain `.ever/` data, and `manifest/route-manifest.ts` mutates it with **pure, deterministic helpers** that always return a *new versioned manifest* (never mutating the input). `upsertRoute` adds or replaces an entry at its URL; `retireRoute` flips a route's status to `retired` — a **reversible status change, not a delete**, so the URL stays in the versioned manifest, the change is revertible, and the URL contract stays auditable ([Principle 11](./the-constitution.md), FR-014). `activeRoutes` is the live URL space every proposer filters to; `synthesizedRoutes` (`origin === 'synthesis'`) is the loop's own footprint. `commitGate` (`gate/commit.ts`) is the seam that turns an *admitted* gate result into one of these diffs — it refuses to commit a rejected result, reconciles non-destructively (re-grows an active URL but preserves retired history at other URLs), and stamps the new entry `origin: 'synthesis'`, born `noindex`.

### The three manifest writers

How that diff *lands* is the `ManifestWriter` seam (`seams.ts`), and the package ships three creds-free tiers behind one interface, selected by the gate's `reviewMode` (`reviewed-pr` vs `autonomous`):

| Writer | `id` | Where the diff lands |
|--------|------|----------------------|
| In-memory direct | `direct` | writes straight to the store both modes — the `.ever/` data diff *is* the review surface |
| Filesystem | `fs` | `autonomous` ⇒ direct write to `.ever/routes/manifest.json`; `reviewed-pr` ⇒ stage an un-merged `.ever/proposals/<slug>.json` and **do not** advance the active manifest (the staged-vs-active diff is the PR) |
| Live-Git pull-request | `git-pull-request` | clone → write → branch → commit → push → open a PR through an injected control-plane seam |

The **live-Git writer** (`createGitPullRequestManifestWriter`) lands the proposed manifest in the data repo itself over real `git`: in `reviewed-pr` mode it clones the base branch, writes the manifest, commits on a *new* proposal branch, pushes it, and calls the injected `openPullRequest` (prod wires `@ever-zero/git-github`'s opener) — the PR is the review gate, and the active manifest is *not* advanced until it merges; in `autonomous` mode it fast-forwards the base branch instead and advances the in-process sink. The git transport is the `git` CLI against any URL (a local bare repo proves the full path with no credential — the same transport a hosted origin serves); only the PR-opening call needs a control-plane provider, and that is **injected**, not vendored (CON-001). The temp clone is always removed. Every tier honors the same `EverStore` surface, so swapping writers never changes the pipeline — this is [Principle 10](./the-constitution.md) all the way down: growth is a reviewable, reversible commit ([the data repo](./the-data-repo.md) stays facts, never code).

## Related

- [Render Tiers & the Promotion Loop](./render-tiers.md) — the runtime's own demand-driven promotion of hot renders.
- [Instant Home & Prebake Tiers](./instant-home-and-prebake.md) — how the `rendering` dimension lands a route in the prebake set.
- [The Data Repo](./the-data-repo.md) — why every grown artifact is facts, never code.
- [Configuration → `selfImprovement`](../guides/configuration.md) — the opt-in that turns the loop on.

## Learn more

- [Part III · Architecture From First Principles](../design/03-architecture.md) — §8.1 covers the demand record in full: the resolved traffic stream, the unmet-demand ledger, how the prebaker consumes both, and the offline synthesis pass that turns the gap signal into new grounded routes. §14 covers the self-improvement loop that the demand signal feeds.
