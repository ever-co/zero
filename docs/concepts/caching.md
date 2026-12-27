---
title: The Caching Subsystem
sidebar_position: 7
description: How Ever Zero's two-layer cache (L1 exact + L2 semantic) makes AI-generated responses fast and economically viable.
---

# The Caching Subsystem

The cache is not an optimization — it is load-bearing. The project is explicit: "caching is extremely important because AI models are not instant." Every architectural decision in Ever Zero is arranged so that the overwhelming majority of requests never reach a model at all.

## Why the cache comes first

The request pipeline (§7 of the architecture) is ordered by cost, cheapest first:

```
1 · Ingress → 2 · Resolve → 3 · Ground → 4 · Cache → 5 · Generate → 6 · Validate → 7 · Project → 8 · Persist
```

Stages 1–4, 7–8 are cheap and deterministic. Only stage 5 calls a large model, and only on a cache miss. A cache hit skips straight from stage 4 to stage 7 — no inference, no cost, latency in the tens of milliseconds.

In pseudocode:

```
async function handle(req):
    intent   = resolve(req)                 # URL+headers -> intent, audience, visitor
    data, ver = await ground(intent)        # data-repo context + RAG; version hash
    key      = cacheKey(intent, ver, MODELS.version, KIT.version)
    hit      = await cache.get(key)         # L1 exact, then L2 semantic
    if hit: return project(hit, intent.audience)        # <-- fast path, no model
    plan     = await renderTiered(intent, data)         # Tier 0/1/2/3
    safe     = validate(plan) or fallbackTemplate(intent, data)
    cache.set(key, safe); telemetry.record(intent, safe)
    return stream(project(safe, intent.audience))
```

The model appears once, behind a cache.

## Two-layer architecture

Production LLM systems converge on a two-layer cache, and Ever Zero adopts it directly.

| Layer | Mechanism | Why |
| --- | --- | --- |
| **L1 · Exact match** | Key-value lookup on a deterministic hash | 50–70% of real traffic is exact-repeat; sub-millisecond hits |
| **L2 · Semantic** | Vector similarity above a threshold | Catches rephrasings and near-identical intents; reported hit-rate lift to 60–68% overall, cost reduction 30–70% |

Both layers live at the edge (CDN / edge KV), in front of the model. Most requests are answered at the edge and never traverse to inference.

## The cache key

```
cacheKey = hash(
  route,                # /jobs
  resolvedIntent,       # normalized intent + filters
  audience,             # human-html | agent-md | agent-json | mcp | crawler
  visitorClass,         # anon | segment; NEVER raw PII in shared cache
  dataVersion,          # content hash of the grounding data
  modelVersion,         # invalidates on model/prompt change
  kitVersion,           # invalidates on component-kit change
)
```

Versioning data, model, and kit in the key makes invalidation correct-by-construction. A stale entry cannot be served from a new key — there is no manual flush step required.

### Why `kitVersion` is in the key

Render logic (component definitions) is resolved and frozen before a request; what the model produces per request is an instance — a component filled with data — via constrained decoding. Because a kit change alters what a generation means, `kitVersion` is a cache key field. This is the structural reason kit definitions are never regenerated on the hot path (§9.2).

## Invalidation

Three mechanisms keep cache entries from going stale:

1. **Tag-based invalidation on data push.** A push to the data repo recomputes `dataVersion` and invalidates affected cache keys by tag — analogous to ISR's `revalidateTag`. Only the routes whose grounding data changed are evicted; unaffected routes remain warm.

2. **TTLs bound maximum staleness.** Every entry carries a TTL as a backstop. Entries cannot outlive their TTL regardless of whether a push has been received.

3. **Version-field global invalidation.** A `modelVersion` or `kitVersion` change invalidates globally — all entries built against the old model or kit are superseded. Because these fields are in the key, old and new entries coexist during a rollout; there is no stampede.

:::note
The data-repo watcher (§15.4) classifies each push and chooses the cheapest re-render path. A content-only change triggers on-demand revalidation (Tier-1 / ISR). A structural change — new routes, kit change, `ever.yml` or `instructions.md` change — fires a full rebuild to re-bake the Tier-0 prebaked set.
:::

## Shared vs. per-user entries

| Request class | Cache namespace | Rule |
| --- | --- | --- |
| Anonymous visitors, crawlers | Shared (global) | Maximizes hit-rate; stable for SEO |
| Segmented / personalized | Per-visitor namespace | PII never enters a shared cache layer |

Personalized responses use a per-visitor namespace and must keep PII out of shared layers. The `visitorClass` field in the key encodes the segment (e.g. `anon`, a cohort id) — never raw identity data.

## Stream-and-fill on cold paths

A Tier-3 synthesis is streamed to the first caller while simultaneously being written to cache. The first caller gets low TTFB despite the generation cost; every subsequent caller with the same (or semantically equivalent) key is served from the warm cache. The cold request pays at most once.

## The route manifest

The cache does not operate in isolation — it operates over a stable, versioned URL space. The framework maintains a route manifest: the authoritative set of valid routes, both concrete (`/about`, `/jobs`) and parameterized (`/jobs/:id`, resolved against the data repo). The manifest is derived from data plus declared routes and is itself versioned.

Links in generated output are constrained to manifest-valid routes. This is what prevents the cache from ever serving content for a URL that the framework cannot render — every cached entry corresponds to a real, resolvable route.

:::info
The route manifest and the demand ledger (`.ever/demand/`) together drive the Tier-0 prebake set. The prebaker reads the committed traffic summary and bakes only the head of the demand curve — typically 50–200 routes that carry ~90% of traffic — rather than every possible URL. See the rendering tiers section (§8) for the full promotion loop.
:::

## Risk: semantic-cache false hits

:::warning
A vector cache can serve a subtly wrong response to a query that is similar but not equivalent. Mitigations:

- **Conservative thresholds.** The similarity threshold for an L2 hit is tuned conservatively; borderline matches fall through to generation rather than returning a stale-but-close result.
- **Per-tier policies.** High-stakes routes (checkout, legal pages) can be configured for exact-match only; the semantic layer is bypassed entirely for those routes.
- **Data-version scoping.** A cache entry is keyed on `dataVersion`, so it cannot outlive the data it described. A push that changes the grounding data for a route evicts that route's entries regardless of similarity.
:::

## How the cache fits the render tiers

| Tier | Cache behavior |
| --- | --- |
| **0 · Prebaked** | Generated at deploy/warm; served directly from edge; no cache lookup needed |
| **1 · Cached gen** | L1 exact or L2 semantic hit; revalidated on `dataVersion` change or TTL expiry |
| **2 · Template-fill** | A distilled template exists (produced by the promotion loop) but no cached result for this key; small model fills the template via constrained decoding; result written to L1/L2 |
| **3 · Synthesis** | Miss triggers full model call; streamed to first caller; written to cache (promoting to Tier 1) |

The promotion loop moves responses up this table over time: a Tier-3 generation becomes a Tier-1 cache hit on the next identical (or similar) request. Recurring shapes are distilled into templates (Tier 2), and truly stable high-traffic routes are prebaked at the next warm (Tier 0). Cost and latency decay as a site is used.

## Learn more

- [Part III · Architecture From First Principles](../design/03-architecture.md) — full treatment of §7 (request lifecycle), §8 (render tiers and the promotion loop), §10 (the caching subsystem), §11 (the route manifest), and §15.4 (data-repo change → tier-aware re-render).
