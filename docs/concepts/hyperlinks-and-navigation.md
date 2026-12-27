---
title: Hyperlinks & Navigation
sidebar_position: 11
description: How Zero maintains stable, crawlable URLs and valid hyperlinks across a web that is rendered on demand rather than authored page-by-page.
---

# Hyperlinks & Navigation

"If the framework renders HTML on demand per request, how do hyperlinks work?" — the design's own question, and a genuinely hard one. The answer is a stable URL space plus link-integrity enforcement, so the web stays navigable rather than dissolving into hallucinated links (§11 of the architecture).

Constitution principle P11 states this constraint non-negotiably: **stable, crawlable URLs**. Generation happens *behind* a stable URL space, not instead of one.

## The core problem

A conventional page-tree framework (Next.js, Astro) makes URLs a build-time artifact — every valid route is explicitly authored or enumerated via `generateStaticParams()`. A generative framework renders responses on demand, so it needs a different mechanism to guarantee that every link it emits actually resolves.

Without that guarantee, links become probabilistic: the model might emit an `href` to `/jobs/senior-rust` that looks plausible but was never backed by data. A user or crawler follows it, the framework has no route to resolve, and the address bar becomes meaningless.

Ever Zero closes this gap through three coordinated mechanisms: a route manifest, constrained link generation, and session-aware navigation.

## The route manifest

The framework maintains the **authoritative set of valid routes** — concrete (`/about`, `/jobs`) and parameterized (`/jobs/:id`, resolved against the data repo). The manifest is:

- **Derived from data + declared routes.** The data repo's collection folders and `ever.yml` markers determine what routes exist; the manifest is a projection of that data, not a hand-authored list.
- **Itself versioned.** A change to the data repo (a new job posting added, an old one removed) updates the manifest as part of the same data-version bump that invalidates the cache (§10).
- **Committed under `.ever/`.** Like the component kit and evals, the route manifest lives in the framework's managed folder — reviewable, diffable, reversible Git history.

A brand-new site with no traffic yet bootstraps by prebaking the **routes implied by the intent** (the nav/site map) before any demand data exists (§8.1). From there, the manifest grows as the site serves traffic and the demand-aware rendering loop proposes new routes from unmet demand (§8.1's harvest-cluster-propose pipeline).

## Links are constrained, not free

The component DSL's link element accepts only a **manifest-valid route** or a **typed route builder**. The model cannot emit an arbitrary `href`.

```
// what the DSL accepts at generation time
{ type: "Link", to: "/jobs/senior-rust", label: "Senior Rust Engineer" }
//                   ^ validated against the route manifest resolver

// what is rejected
{ type: "Link", href: "/jobs/wizard-of-oz", label: "..." }
//              ^ free string — invalid; the DSL has no href field
```

Generated links are validated against the resolver at generation time:

- **Valid route** — the link is emitted as-is.
- **Dangling link** — repaired (replaced with the nearest valid route) or dropped. The model never ships a link that returns a 404.

This is the structural difference between Zero and a hallucinated web. The same constrained-decoding layer (§9) that prevents the model from emitting arbitrary markup also prevents it from emitting arbitrary URLs.

## Navigation is a render request

Following a link runs the **same pipeline** as any other request:

```
resolve -> ground -> cache -> [generate] -> project
```

Because of caching and the render tiers (§8), most navigations are edge-fast:

| Navigation to | Typical path | Latency |
|---|---|---|
| A prebaked route (Tier 0) | Edge static | ~10–40 ms |
| A cached-gen route (Tier 1) | L1/L2 cache hit | ~10–60 ms |
| A previously unseen route | Tier 2/3 generate, then cache | ~50 ms – 3 s (TTFB low) |

There is no special "navigation mode" — the address bar, `<a>` clicks, and back/forward all resolve through the same handler, keyed by the same cache (`route + intent + audience + visitorClass + dataVersion + modelVersion + kitVersion`, §10).

## Speculative pre-generation

On hover, viewport intersection, or from observed traffic patterns, Zero can **pre-generate and cache the likely next route**, hiding generation latency behind the user's own dwell time. This is the generative analogue of link prefetching in page-tree frameworks.

The traffic signal that drives Tier-0 prebake (§8.1) applies here too: routes that recur in the demand record are candidates for speculative pre-generation, so the most-followed links in a site become invisible-latency navigations over time.

## Session and app state

Interaction state — a form in progress, a conversation thread, a cart — **persists per session** and is fed back into the model's context on each subsequent request. A Zero site therefore behaves like a coherent app across views, not a series of disconnected generations, even though each response is rendered on demand.

This is what distinguishes Zero's generative navigation from a stateless chatbot: the session is the continuity primitive, and it is threaded through the same resolve → ground → project pipeline that handles every other request.

## Crawlability and SEO

Because every link Zero emits resolves to a real manifest entry, and because crawler traffic is served at the same stable URLs with the same audience-aware projection (§10, audience: `crawler`), the address bar still means something:

- **Shareable** — a URL you copy from the address bar will render the same content for anyone who follows it (subject to the same data version and visitor class).
- **Bookmarkable** — stable routes survive deploys; the cache is keyed on data/model/kit *versions*, so a URL does not silently change meaning on the next push.
- **Crawlable** — search crawlers follow `href` links that are guaranteed resolvable, with consistent responses across crawl sessions (anonymous/crawler traffic uses the shared cache, §10).

:::note
P11 of the Constitution states: **Stable, crawlable URLs — generation happens behind a stable URL space, not instead of one.** This principle is non-negotiable. Any feature that generates links outside the route manifest violates it.
:::

## The invariant

:::info
**Every link a Zero app emits resolves to a route the framework can actually render.** URLs remain shareable, bookmarkable, and crawlable — the address bar still means something. Generation happens *behind* a stable URL space, not instead of one.
:::

This invariant holds because:

1. The route manifest is the single source of truth for what exists.
2. Constrained decoding prevents the model from emitting links outside the manifest.
3. Dangling links are repaired or dropped at generation time, never at serve time.
4. The manifest is versioned alongside the data, so a route that is removed also removes the links that pointed to it (at the next data-version invalidation).

## How the manifest grows

The manifest is not static. It grows through two mechanisms:

**Declared routes** — `ever.yml` markers, collection folders, and explicitly declared intents add routes at author time or build time.

**Demand-synthesised routes** — the `.ever/demand/` ledger (§8.1) collects unmet demand: 404s, no-result searches, agent requests for absent resources, and low-faithfulness renders. An offline synthesis pass clusters these misses, checks whether the grounding data can actually back a new route, and — where the answer is yes — proposes a new manifest entry and commits it once it clears evals and a preview render.

The guardrail is deliberate: if there is no grounding data, the cluster is logged as a content gap for the operator, never emitted as a thin generated page. Only **rich-dataset routes** are added; template-injection is not a growth mechanism.

## Learn more

- [Part III: Architecture From First Principles](../design/03-architecture.md) — full treatment of §11 Hyperlinks and navigation, plus the route manifest's relationship to the rendering tiers (§8), demand-aware rendering (§8.1), constrained decoding (§9), and the caching subsystem (§10).
