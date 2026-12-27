---
title: The Process Model & Low-Level Internals
sidebar_position: 2
description: "Ever Zero as the Nginx/Apache of the AI web: the worker model, connections, streaming, and the wire."
---

# The Process Model & Low-Level Internals

Ever Zero's process model draws a deliberate analogy with classic web servers: just as Apache hosts a module that renders pages, or Nginx fronts an app server, Ever Zero is a **host process** that provides networking and caching machinery and hosts a *renderer* — the model + DSL + grounding. This architectural seam (§15) is what makes Ever Zero modular and portable.

## The Host / Renderer Split

The host and the renderer have strictly separated responsibilities.

| Side | Owns |
|------|------|
| **Host** | HTTP/HTTPS/WS termination, TLS, routing, two-layer cache, sandboxing, observability, process/lifecycle management |
| **Renderer** | Inference backend, component DSL, grounding assembly |

> **Figure (§15):**
>
> ```
> [ Host (net · cache · routing · sandbox) ] ↔ [ Renderer (model · DSL · grounding) ]
> ```
>
> *Figure 8 — Ever Zero's process model: a stable host shell around a pluggable render core, mirroring the web-server/module pattern.*

The renderer is pluggable: swap the inference backend the way you swap an Apache module or an Nginx upstream. The host contract never changes.

### Deployment topologies

The host/renderer split maps cleanly onto three standard deployment shapes:

- **Single-machine.** Host + local model on one box with a GPU — the simplest deployment. All tiers served locally.
- **Edge fleet + central inference.** Ever Zero host nodes at the edge (cache, routing, projection) calling a central or hosted model. Most requests are resolved at the edge; the model is only reached on a cache miss.
- **Serverless.** Host as a function (e.g. Fluid Compute) with a hosted model and edge KV cache.

In every topology, the seam between host and renderer is the same `AgentProvider` contract (`generate / stream` + structured `Output`). The low-level decode surface it wraps is the `DecodeBackend` (`complete / stream / constrain`, Appendix E.3).

---

## §15.1 Low-Level Internals: Connections, Streaming, and the Wire

One level below the architecture: an Ever Zero host is, concretely, an **async network server with a cache in front of an inference tier**. Its performance properties derive directly from how it handles connections, streaming, and concurrency at the socket level.

### Connection handling

The host accepts HTTP/1.1 keep-alive, HTTP/2, and HTTP/3 on an async runtime:

- **tokio** in Rust
- **uvloop / ASGI** in Python
- **libuv** in Node

Inference never blocks the event loop — it is awaited as a future or offloaded to a model worker / remote endpoint — so one host serves thousands of concurrent connections while a handful of generations are in flight.

### The cache as a network citizen

L1/L2 sit in the request path *before* the inference tier (often a separate process or machine):

- A **cache hit** is a sub-millisecond-to-low-ms lookup.
- Only **misses** traverse to inference.

This is precisely why average latency tracks the cache, not the model. See [the caching subsystem](../design/03-architecture.md#10-the-caching-subsystem) for the full two-layer (L1 exact + L2 semantic) design and the cache key schema.

### Streaming over the wire

Responses use **chunked transfer / SSE / WebSocket**. A Tier-3 generation is piped:

```
token → DSL node → projected HTML fragment → flushed to socket
```

This parse-and-stream pattern means first bytes arrive in ~200 ms even when full generation takes seconds. Client backpressure is propagated to bound buffers and, if needed, pause generation.

### Single-flight and batching

Two mechanisms prevent cost and stampede blowout:

- **Single-flight.** Concurrent identical cache misses are coalesced — a cache stampede triggers one shared generation, not N. The first caller's response is streamed to all waiters.
- **Micro-batching.** Template-fill calls are micro-batched to the model. Batch size is the dominant cost lever: batch-1 can be 50–100x worse per token than a batched call.

### Cold start

The worst-case latency is the first-ever request to a route. Mitigations:

- **Tier-0 prebake at warm** — hot routes are pre-generated before any request arrives (see [rendering tiers](../design/03-architecture.md#8-rendering-tiers-how-ever-zero-is-fast)).
- **Kept-warm / pooled model server** — the inference process stays resident; adapters reuse persistent connections to the inference tier.

Together these remove cold start from the hot path for all routes in the prebake head.

### Why Rust for the host

Language choice bites at this level: a Rust host gives predictable tail latency (no GC pauses) and the tightest control over buffers and backpressure. This is the reason §19 positions Rust as the performance host even when generation happens elsewhere. The same conceptual architecture is implementable in TypeScript, Python, and Rust over their native async servers — the protocol (§16) guarantees identical behavior across runtimes.

---

## §15.2 Observability and Debugging the Generated Web

A non-deterministic site is only operable if every response is explainable after the fact. Ever Zero records full provenance of each generation.

- **Generation trace.** Each response stores its inputs — resolved intent, grounding snapshot, data/model/kit versions, seed, tier, cache hit/miss — so it can be replayed exactly.
- **Provenance on every claim.** Output carries (internally) the data sources it drew from, enabling "why did it say this?" answers and faithfulness audits.
- **Tier & cache analytics.** Live dashboards show hit-rates, tier distribution, promotion events, and the cost/latency budget (§25) — the operator sees exactly where money and milliseconds go.
- **Anomaly detection.** Spikes in Tier-3 rate, eval-score drops, or injection-pattern matches alert before users are affected.
- **Time-travel debugging.** Because generations are versioned and replayable, a bad response is reproduced offline against the exact data and model that produced it.

---

## §15.3 Deployment Targets

Because Ever Zero is a runtime with a clean host/renderer seam, *where* it runs is a packaging concern, not an architectural one. One Ever Zero app — the same data repo, protocol (§16), and component kit — targets four host classes through thin adapters.

:::note
The `0` CLI renders **local previews** (`0 dev`), but the deployed target **watches the data repo** and re-renders automatically on every commit. Local preview and remote serving are distinct roles.
:::

| Target | Cache / ISR layer | Traffic signal | Watch transport |
|--------|------------------|----------------|-----------------|
| **a) ever.co** (first-party managed) | Edge Tier-0/1, hosted or BYOM | Wired by default | Platform GitHub App — no Deploy Hook to configure |
| **b) Vercel** | Static output (Tier-0) + ISR data cache (Tier-1) | Vercel analytics or Ever Zero runtime log | Separate data repo `push` webhook → `revalidatePath` / `revalidateTag` for content; Vercel Deploy Hook for structural changes |
| **c) Cloudflare** | Static Assets (Tier-0) + Workers KV (Tier-1/semantic) | Cloudflare zone analytics at deploy (requires custom domain + Zone-Analytics token) | Worker webhook receiver on data-repo `push`; KV cache invalidated in place |
| **d) Any VPS / container / k8s** | Redis / SQLite / disk | Runtime access log | Runtime webhook receiver; Redis / disk cache invalidated in place |

*Table — Deployment targets and their watch transports. On `*.workers.dev` there is no zone analytics; a custom domain is required for traffic-aware prebake on Cloudflare.*

:::tip
The traffic signal and prebake decision (§8.1) belong to the **runtime**, not the platform. Traffic-aware prebake uses Cloudflare analytics when present and the runtime's own log otherwise. Cache, self-improvement loop, and data-repo watch are portable for the same reason: the model and the data repo are the asset; the host is swappable.
:::

---

## §15.4 Data-Repo Change → Re-Render (Tier-Aware, Not a Full Rebuild)

The deployed target watches the data repo and chooses the **cheapest re-render path per change** — it never blindly rebuilds. The trigger is the data repo's GitHub `push` webhook, whose payload carries the added / modified / removed file list, so the watcher can compute exactly which routes a diff touches.

| Change class | Action | Tier |
|-------------|--------|------|
| Content-only change to existing routes | On-demand revalidation — `revalidateTag` by data key / `revalidatePath` by route; re-render only the affected routes on next request, globally, no build, no redeploy | Tier-1 / ISR (default, common case) |
| Structural change (new routes, kit / `ever.yml` / instructions / skills, or a hot-set shift in the committed traffic summary) | Fire a Vercel Deploy Hook (`POST`) — or ever.co's equivalent — to re-run the build step and re-bake the Tier-0 head | Tier-0 (reserved for changes that genuinely need a new immutable artifact) |

*Table 39 — The data-repo watcher's decision table. Invalidation keys off the data version already in the cache key (§10), so a stale tag is precise, not a blanket purge.*

Because Ever Zero emits its own Build-Output-API bundle (`ever.output/`, §62), on Vercel it owns its revalidation endpoint via the Build Output API's ISR support — the same custom-solution path Vercel documents for non-Next frameworks.

:::warning
**Two secrets to guard.**
The revalidation route is guarded by a secret / `BYPASS_TOKEN` so only an authenticated push can purge a tag. The Deploy-Hook URL is itself a secret (treat it as a revocable token; no other auth is needed). Both live outside the data repo — never committed alongside the content they protect.
:::

The watch edge is a thin adapter per deploy target (§15.3): a GitHub `push` webhook on Vercel/VPS, ever.co's native GitHub App, or the Worker's own receiver — same decision logic, different transport.

---

## Putting It Together

The process model is what turns a probabilistic AI system into something operable at web-server scale:

1. The **host** absorbs connection and lifecycle management, so the event loop is never blocked by inference.
2. The **two-layer cache** in the request path means most requests never reach the renderer at all.
3. **Streaming at the socket level** keeps TTFB low even for Tier-3 synthesis.
4. **Single-flight + micro-batching** prevent stampede costs and maximize batch efficiency.
5. **Tier-aware re-render** on data-repo push means a content edit is a sub-second invalidation, not a multi-minute rebuild.

These are not optimizations bolted on after the fact — they are load-bearing, the same way Nginx's event loop and Varnish's cache are load-bearing for the classic web.

---

## Learn more

- [Part III: Architecture From First Principles](../design/03-architecture.md) — the full §15 process model, §15.1 low-level internals, §15.2 observability, §15.3 deployment targets, and §15.4 tier-aware re-render, plus the surrounding request lifecycle (§7), render tiers (§8), caching subsystem (§10), and model boundary (§12).
