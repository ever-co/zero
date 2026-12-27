---
title: Render Tiers & the Promotion Loop
sidebar_position: 4
---

# Render Tiers & the Promotion Loop

Ever Zero makes a smart model affordable in production by **never reaching for it first**. The runtime serves at the cheapest tier that can answer the request, and a background loop pushes hot routes *up* the cheap chain over time. This is Constitution [Principle 4](./the-constitution.md) — *cache-first; inference is the exception* — made concrete.

## The four tiers

Cheapest first; the runtime stops at the first tier that can serve:

| Tier | Name | What serves | Model call? |
|------|------|-------------|-------------|
| **0** | prebake | committed static output (the hot head of the traffic curve) | none |
| **1** | cached | a prior projection served from the cache | none |
| **2** | template-fill | a distilled template filled with grounded data | none |
| **3** | synthesis | full per-request generation | yes — the earned exception |

Most production traffic should be served by Tiers 0–2 with **no inference at all**. Tier 3 is where a genuinely novel request lands, and it is also what *feeds* the promotion loop.

### Classic analogues and latency budget

Ever Zero reframes the classic SSG / ISR / SSR spectrum for a world where the expensive operation is *generation*, not *fetching* (§8):

| Tier | Classic analogue | Mechanism | Typical latency | Cost / determinism |
|------|-----------------|-----------|----------------|--------------------|
| 0 · Prebaked | SSG / static | Pre-generated at build/warm; edge-served | ~10–40 ms | Free / fully deterministic |
| 1 · Cached gen | ISR | Exact+semantic cache; revalidate by data-version | ~10–60 ms | Near-free / deterministic replay |
| 2 · Template-fill | SSR + components | Constrained decode into component DSL (small model ok) | ~50–400 ms | Low / bounded by schema |
| 3 · Synthesis | (no analogue) | Full generation, streamed + parse/heal | ~0.3–3 s (TTFB low) | High / probabilistic |

*Ever Zero's novelty is Tier 2 and the promotion loop; Tiers 0–1 are familiar caching, which is the point. Most traffic should resolve at Tier 0/1; Tier 3 is the rare exception you earn your way down from.*

:::note Cloudflare TPR — the proof of concept
Cloudflare's *Traffic-aware Pre-Rendering* (TPR) pre-renders the ~50–200 routes that carry ~90% of traffic, serves the rest on demand, and caches via ISR. Ever Zero generalises this — substitute *generate* for *fetch* — and adds Tier 2 so that "on demand" rarely means "call a large model." But TPR can only prebake or bulk-generate enumerated URLs that already exist in the page tree. **Neither TPR nor programmatic SEO can bring a route that was never authored into existence from demand.** §8.1 closes that gap with the demand record.
:::

## The two-layer cache

In front of synthesis sits a two-layer cache:

- **L1 — exact**: a direct hit on a normalized request key.
- **L2 — semantic**: a near-match on intent when the exact key misses.

Both are keyed on `kitVersion`, `modelVersion`, intent (`resolvedIntent`), `audience`, `visitorClass`, and **data-version**. Because the data-version is part of the key, editing a fact **automatically invalidates** the stale renders that depended on it — no manual cache-busting. The seed governs the reproducibility of a generation but is not part of the cache lookup key (Principle 3).

> Personalized renders are cached per `(route, visitorClass)` — a coarse cohort. No identity claim (`email` / `name` / `sub`) ever enters a shared cache key. See [Configuration → personalization](../guides/configuration.md#personalization-optional-provisional).

## The promotion loop

A Tier-3 synthesis is expensive, so the runtime makes sure it rarely happens **twice** for the same shape:

```
[ Tier 3 (synthesize) ] → [ Tier 1 (cache) ] → [ Tier 2 (distill template) ] → [ Tier 0 (prebake) ]
```

A response generated at Tier 3 is immediately cached (becoming Tier 1 for identical intents). If the framework observes the same *shape* of request recurring, it distills a reusable template from those generations (promoting future requests to Tier 2). Truly stable, high-traffic routes are prebaked at the next warm (Tier 0). **Cost and latency therefore decay over time as a site is used** — the opposite of a system that calls a model on every hit.

The loop watches the in-repo demand summary, distils recurring renders into templates, and bakes hot routes down to static output. The steady state serves most traffic from Tiers 0–1.

Crucially, **every promotion lands as auditable Git history** in `.ever/traffic/` (Constitution [Principle 10](./the-constitution.md)) and is **eval-gated**: an improvement must pass the golden snapshots under `.ever/evals/` before it is trusted. You can read the diff and revert any promotion. The loop is opt-in via `selfImprovement` in [`ever.yml`](../guides/configuration.md#improve-optional).

## Demand-aware prebake-and-grow (§8.1)

The promotion loop needs a signal. Ever Zero's answer is to treat demand as data (§8.1).

As it serves, the runtime records per-route demand for routes that resolve (request counts, recency, tier hit/miss, generation cost) **and unmet demand** — 404s / route-misses, internal-search queries with no good result, agent (MCP) requests for resources that don't exist, and low-faithfulness renders. It writes a rolled-up summary back into the data repo on a schedule — a versioned artifact under `.ever/`, with the unmet-demand stream rolled into a `.ever/demand/` ledger alongside the traffic rollup (§13).

At build/warm time the prebaker reads that artifact and bakes **only the head of the demand curve**. The power law does the work: on a 100k-page catalogue, ~50–200 routes typically carry ~90% of traffic, so the Tier-0 set is generated in seconds rather than the 30-minute full prebake a page-tree framework forces (Next.js renders every `generateStaticParams()` entry at build, even pages no one visits). The long tail falls back to on-demand generation and is cached on first hit (Tier 1, ISR-style). Every deploy refreshes the set from current traffic, so a page that goes viral is promoted automatically on the next cycle without anyone touching code.

### Why demand-as-data matters

- **A portable signal.** Because the summary lives in the repo, traffic-aware prebake works on *any* deploy target — not only where a CDN happens to expose analytics. The same repo bakes the same hot set on a laptop, a VPS, or the edge.
- **No build-to-database coupling.** The prebake reads committed traffic and committed data; it never reaches into the production database at build time (the operational footgun `generateStaticParams()` creates). Builds are reproducible from the repo alone.
- **It feeds the self-improvement loop.** The ranking that decides *what to prebake* also decides *what to improve first* (§14): the most-visited routes get the most eval budget, the tightest distilled templates, and the earliest human review. Effort tracks attention.
- **Auditable and reversible.** Traffic is now Git history — you can see how demand shifted release over release, and a bad prebake set is a revert, not a forensic exercise.

:::tip Bootstrapping with no traffic
A brand-new site has no traffic curve yet, so the first background build prebakes the **routes implied by the intent** (the nav/site map) rather than the demand head. This is the "background tail" of the instant-home flow (§41, §60): the home page is served first, then the prebaker walks the remaining declared routes as a durable background job, caching each as it completes. On subsequent deploys the steady-state, traffic-aware ranking takes over — eager-on-bootstrap, traffic-driven thereafter.
:::

### Demand harvesting → new routes

Prebaking the hot set optimises the routes you already have. The `.ever/demand/` ledger does something stronger: it lets the site **grow its own route set from the demand it could not serve.**

An offline synthesis pass runs a short pipeline — *harvest → cluster → check against grounding data → propose a new route → eval-gate + preview → commit.* It harvests the unmet-demand stream (404s/route-misses, no-result searches, agent requests for absent resources, low-faithfulness renders), **clusters** semantically related misses, and for each cluster asks: *can the real grounding data answer this faithfully?*

Where the answer is yes, the pass **proposes a genuinely new route** — a URL, an intent, the grounding query that backs it, and a kit/island layout — and commits it to the route manifest in `.ever/` once it clears evals and a preview render. Where the answer is no (there is no backing data), the cluster is **logged as a content gap for the operator, never emitted as a thin generated page.**

:::warning Rich-dataset routes only
That guardrail is deliberate. Ever Zero synthesises **rich-dataset routes, not template-injection** — every synthesised URL is backed by data it can actually answer from. Thin generated pages built around variable-injection are consistently filtered by search ranking; grounded, data-backed routes are not.
:::

The runtime's own request log is the default source, but Ever Zero can also ingest a host's native analytics where they are richer — querying Cloudflare's zone analytics at deploy time, or a server's access logs on a VPS. Whatever the source, it is normalised into the same in-repo summary, so the prebake logic is identical on every target (§15.3).

:::note Demand is grounding data too
Ever Zero already treats content as versioned data (§13) and code as something the model emits rather than stores. Demand-aware rendering extends that stance to *demand*: the record of what users actually asked for — **and what they asked for but couldn't get** — is committed alongside the content it concerns. The framework optimises its content against the former and **grows its route set against the latter.** The site learns its own shape, grows it where demand exceeds supply, and bakes it in.
:::

## Graceful degradation

If a forced Tier-3 synthesis fails, the runtime does not error the request — it **degrades to a served Tier-2 render** (a real template-filled plan), so a model hiccup never takes a page down. This degrade-don't-fail behavior is part of the fixed pipeline, not a plugin.

## Inspecting tiers

Every response carries diagnostic headers:

```
x-ever-tier: 3        # which tier served this request
x-ever-cache: miss    # exact/semantic cache outcome
```

and `0 inspect` shows a deployment's tier mix and route table. The [hello-ever](../examples.md) example prints `tier=3 cache=miss` on a cold render and would serve `tier=1` on the repeat.

## Learn more

- [Part III · Architecture From First Principles](../design/03-architecture.md) — §8 Rendering tiers, §8.1 Demand-aware rendering, §10 The caching subsystem
