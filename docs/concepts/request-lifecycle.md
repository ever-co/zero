---
title: The Request Lifecycle
sidebar_position: 4
description: "How an Ever Zero request flows through the fixed route → ground → constrain → project pipeline, consulting cache and cheap tiers before any model is touched."
---

# The Request Lifecycle

The single most important design decision in Ever Zero is the **order of operations**: the cache and the cheap paths are consulted before any large model is touched. The fast path serves a request without inference at all.

An Ever Zero request flows through a **fixed pipeline**. Only one stage — *generate* — is ever expensive, and the pipeline is arranged so that most requests never reach it. This mirrors the framework's own framing: the model analyzes the request URL, maps it to an intent, pulls what it needs from the data repo, renders, and the result is cached so the next caller is served instantly.

## The eight-stage pipeline

| Stage | Name | Role | Cost |
|---|---|---|---|
| 1 | **Ingress** | Terminate HTTP/HTTPS/WS; parse URL, headers, cookies, auth | Cheap |
| 2 | **Resolve** | Classify human vs. agent; derive intent + visitor context → render request | Cheap |
| 3 | **Ground** | Retrieve grounding data (context-load + RAG); compute a data-version hash | Cheap |
| 4 | **Cache** | Exact-match then semantic lookup. HIT → skip to Project **(the fast path)** | Cheap |
| 5 | **Generate** | MISS only: tiered generation (template-fill or full synthesis) | **Expensive** |
| 6 | **Validate** | Schema-check, repair, or fall back to a safe template | Cheap |
| 7 | **Project** | Render to HTML/CSS/JS, Markdown, JSON, or MCP for the audience | Cheap |
| 8 | **Persist** | Stream to client; write to cache; emit telemetry for self-improvement | Cheap |

*Stages 1–4, 7–8 are cheap and deterministic; only stage 5 calls a large model, and only on a cache miss. (§7)*

## The handler in pseudocode

```
async function handle(req):
    intent   = resolve(req)                 # URL+headers -> intent, audience, visitor
    data, ver = await ground(intent)        # data-repo context + RAG; version hash
    key      = cacheKey(intent, ver, MODELS.version, KIT.version)
    hit      = await cache.get(key)         # L1 exact, then L2 semantic
    if hit: return project(hit, intent.audience)        # <-- fast path, no model
    plan     = await renderTiered(intent, data)         # Tier 0/1/2/3 (see §8)
    safe     = validate(plan) or fallbackTemplate(intent, data)
    cache.set(key, safe); telemetry.record(intent, safe)
    return stream(project(safe, intent.audience))
```

*The model appears once, behind a cache. (Listing 2, §7)*

:::info Why this ordering is the whole game
Latency and cost are dominated by stage 5. By making stages 1–4 resolve the overwhelming majority of traffic (cache hits) or routing it to cheap template-fill, the *average* request looks like a normal SSR/edge response (tens of ms), while only the rare, novel request pays the generation cost — and even that is streamed and then cached so it is paid **at most once**.
:::

## Step-by-step trace (§55)

One concrete trace ties tiers, cache, grounding, and modular layers together. A request for a route the model has not served before — the expensive case — flows like this:

1. **Arrive.** The interface layer normalizes the request — an HTTP GET, or an MCP `resources/read` — into a route + intent + audience (human / agent) + visitor class.
2. **Cache probe.** The runtime hashes `{route, intent, audience, visitor class, data/model/kit versions}` and checks the two-layer cache (§10): exact, then semantic. A hit returns at edge speed; most traffic stops here.
3. **Ground.** On a miss, the grounding provider fetches the relevant data — files from the Git data repo, rows from a `query` source, retrieved passages — scoped to this request (no cross-tenant context).
4. **Tier and constrain.** The runtime picks the cheapest viable tier: fill a distilled template (Tier-2) if one fits, else synthesize (Tier-3). Decoding is constrained to the kit schema, so output is structurally valid by construction.
5. **Validate and heal.** Output is schema-checked and faithfulness-checked against the grounding; invalid output is repaired, or falls back to a safe template — never shipped raw.
6. **Cache and serve.** The validated plan is cached (becoming Tier-1 for identical intents) and served through the delivery layer; the trace is recorded, and the route becomes a candidate for promotion and prebake.

Every numbered step touches a swappable layer except the cache and tier logic, which *are* the core. The core orchestrates; the plugins supply.

## How a human GET and an MCP call converge

A human GET and an agent's MCP `resources/read` enter through different interface extensions but converge on the same core pipeline:

```
[ Request (human / agent) ]
        ↓
[ Interface (REST · GraphQL · MCP) ]
        ↓
[ Runtime (route · ground · cache) ]
        ↓
[ Agent (render / tier) ]
```

*Figure 10 (§42) — One pipeline, pluggable at every box. The interface layer normalizes the request; the runtime resolves intent + grounding and consults the cache; the model renders at the cheapest tier.*

Every box is a swap point. The same data repo — behind a GitLab provider, an Ollama model, a GraphQL interface, and a Cloudflare deploy target — produces the same responses as one behind GitHub, a hosted model, REST, and Vercel, because the core only ever talks to interfaces.

## Render tiers: how Ever Zero is fast (§8)

Ever Zero reframes the classic SSG / ISR / SSR spectrum for a world where the expensive operation is *generation*, not *fetching*. The result is four tiers and an automatic promotion loop that drives hot paths toward the cheapest tier.

| Tier | Classic analogue | Mechanism | Typical latency | Cost / determinism |
|---|---|---|---|---|
| 0 · Prebaked | SSG / static | Pre-generated at build/warm; edge-served | ~10–40 ms | Free / fully deterministic |
| 1 · Cached gen | ISR | Exact + semantic cache; revalidate by data-version | ~10–60 ms | Near-free / deterministic replay |
| 2 · Template-fill | SSR + components | Constrained decode into component DSL (small model ok) | ~50–400 ms | Low / bounded by schema |
| 3 · Synthesis | (no analogue) | Full generation, streamed + parse/heal | ~0.3–3 s (TTFB low) | High / probabilistic |

*Table 3 (§8) — Ever Zero's novelty is Tier 2 and the promotion loop; Tiers 0–1 are familiar caching, which is the point.*

Most traffic should resolve at Tier 0/1. Tier 3 is the rare exception you earn your way down from.

### The promotion loop

A response generated at Tier 3 is immediately cached (becoming Tier 1 for identical intents). If the framework observes the same *shape* of request recurring, it distils a reusable template from those generations (promoting future requests to Tier 2). Truly stable, high-traffic routes are prebaked at the next warm (Tier 0). Cost and latency therefore *decay over time* as a site is used — the opposite of a system that calls a model on every hit.

```
[ Tier 3 (synthesize) ] → [ Tier 1 (cache) ] → [ Tier 2 (distill template) ] → [ Tier 0 (prebake) ]
```

*Figure 5 (§8) — Traffic teaches the framework how to serve itself more cheaply.*

## The two-layer cache (§10)

The cache is not an optimization — it is load-bearing. Production LLM systems converge on a **two-layer cache**. Ever Zero adopts it directly:

- **L1: exact-match key-value** — because 50–70% of real traffic is exact-repeat.
- **L2: semantic vector cache** — serves rephrasings and near-identical intents above a similarity threshold.

Reported hit-rates of 60–68% and cost reductions of 30–70% are exactly the regime Ever Zero needs to be economically viable.

### Cache key structure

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

*Listing 3 (§10) — Versioning data, model, and kit makes invalidation correct-by-construction.*

**Invalidation:** a push to the data repo recomputes `dataVersion` and invalidates affected keys (tag-based, like ISR's `revalidateTag`); TTLs bound staleness; model/prompt/kit changes invalidate globally via their version fields.

**Shared vs. per-user:** anonymous and crawler responses use a shared cache (maximizing hit-rate and SEO stability); personalized responses use a per-visitor namespace and must keep PII out of shared layers.

**Edge placement:** L1/L2 live at the edge (CDN / edge KV); the model lives further back. Most requests are answered at the edge and never traverse to inference.

**Stream-and-fill:** a Tier-3 generation streams to the first caller while being written to cache, so even the cold request has low TTFB and warms the cache for everyone after.

:::warning Risk: the semantic-cache false hit
A vector cache can serve a *subtly wrong* response to a query that is similar but not equivalent. Mitigations: conservative thresholds, per-tier policies (exact-match only for high-stakes routes like checkout or legal), and data-version scoping so a cache entry can never outlive the data it described.
:::

## Grounding and the data repo (§13)

Stage 3 (Ground) is what separates Ever Zero from a hallucination engine. On a cache miss, the grounding provider fetches:

- **Context-load data** — small, hot, structural slices (site config, navigation, a collection's items) loaded directly into context.
- **RAG data** — large corpora served via retrieval only when their size demands it.

The split is declared per folder: `use: collection` data is context-loaded; `use: rag` data is indexed for retrieval.

A content hash of the data repo is the `dataVersion` that keys and invalidates the cache. A `git push` refreshes the site with no redeploy.

:::info Grounding is the correctness contract
Ever Zero's promise is "generated, but true." Output is a projection of real, versioned data — never an unverified model assertion. When the model lacks grounding for a claim, the correct behavior is to omit or defer, not invent.
:::

## Constrained generation and validation (§9)

Rather than letting the model emit free-form markup, Ever Zero constrains generation to a grammar/schema using **token-level masking**:

- **The component DSL.** The model emits a typed tree of *approved* components (validated by Zod / pydantic / serde), not arbitrary code. This bounds what can ever appear, enables caching and diffing, and lets accessibility and brand rules be enforced by construction.
- **Validate, then repair, then fall back.** Output is schema-checked; invalid output is healed or re-prompted; persistent failure falls back to a safe hand-written template. The user never sees a broken render.
- **Reproducibility.** A given `(intent, data-version, model-version)` is reproducible via seeding + cache; golden snapshots gate regressions; every generation is versioned for rollback.

For Tier-3 synthesis, the model can emit real TypeScript / JSX compiled by Oxc (the Rust TS/JSX transformer). If compilation fails, the model is re-prompted with the **exact compiler error** and regenerates — looping until it compiles or a retry budget is exhausted, then falling back to the constrained DSL / Tier-2 template rather than shipping broken code.

:::tip The determinism recipe
Probabilistic *planning* + constrained *projection* + validated *component kit* + sandboxed *execution* = output you can cache, test, and trust, even though a model produced it. Without constrained decoding, Ever Zero is a science experiment; with it, Ever Zero is a runtime. (§9)
:::

## Projection: one source, every audience (§7)

Stage 7 (Project) renders the validated plan into the format the caller expects:

- **HTML/CSS/JS** — for human browsers; signal-driven islands hydrate interactivity without generated code reaching the client as raw script.
- **Markdown** — for agent callers that consume structured prose.
- **JSON** — for REST/GraphQL consumers.
- **MCP** — for Model Context Protocol clients (resources + tools).

The `audience` field in the intent drives projection. The same grounding data and the same cached plan serve every audience through format-specific projection — one pipeline, multiple outputs.

## Telemetry and self-improvement (§8.1, §14)

Stage 8 (Persist) does more than cache — it records every generation's inputs, tier, and hit/miss for the self-improvement loop:

- **Demand-aware prebake.** The runtime records per-route demand (request counts, recency, tier hit/miss, generation cost) and **unmet demand** (404s, route-misses, agent requests for absent resources, low-faithfulness renders). A rolled-up summary is written back into the data repo under `.ever/demand/` on a schedule — demand stops being ephemeral telemetry and becomes a first-class, diffable input to the next build.
- **Promotion is auditable.** A Tier-3 render that graduates to Tier-2 (distilled template) or Tier-0 (prebaked) does so through a reviewed, versioned commit to the data repo. "The site got faster" is a commit you can revert.
- **The signal also drives new routes.** The `.ever/demand/` ledger feeds an offline synthesis pass that can propose genuinely new routes where the grounding data can faithfully answer unmet demand — never emitting a thin template-injection page.

## Summary

```
Request
  ↓ resolve (intent + audience)
  ↓ ground  (data-repo context + RAG → dataVersion)
  ↓ cache   (L1 exact → L2 semantic) ──→ HIT: project + return (fast path)
  ↓ MISS: renderTiered (Tier 2 template-fill or Tier 3 synthesis)
  ↓ validate + heal (schema + faithfulness)
  ↓ cache.set + telemetry.record
  ↓ project (HTML | Markdown | JSON | MCP)
  ↓ stream to client
```

The core is the cache and tier logic. Every other box is a swappable plugin.

## Learn more

- [Part III · Architecture From First Principles](../design/03-architecture.md) — the full §7 pipeline, §8 render tiers, §9 constrained generation, and §10 caching subsystem.
- [Part XIV · What Ever Zero Can Do](../design/14-what-ever-zero-can-do.md) — §55 step-by-step lifecycle trace, §56 personalization and visitor classes, and §57 non-goals.
