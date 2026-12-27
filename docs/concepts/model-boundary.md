---
title: The Model Boundary
sidebar_position: 9
description: Where inference runs in Zero — hosted, local, or in-browser — and the clean seam that makes all three interchangeable.
---

# The Model Boundary

Ever Zero does not assume the model is local, hosted, or anywhere specific. Inference may run on the same machine as the host, behind a remote API, or even inside the visitor's browser — and a single app may use all three simultaneously. The framework defines one adapter contract and routes work to the cheapest capable model for each tier.

## Where inference can run

| Location | How | Good for | Trade-off |
|---|---|---|---|
| Local GPU | vLLM / llama.cpp / candle on the host | Privacy, no per-token fees, full control | Needs a GPU; you operate it |
| Hosted API | OpenAI / Anthropic / OpenRouter / AI Gateway | Zero ops, best models, elastic scale | Per-token cost; data leaves the box; rate limits |
| In-browser | WebLLM / WebGPU (~83% of browsers) | Free classification / personalization; scales infinitely | Weak reasoning at 4-bit; device-dependent |

*Table 4 from §12 — The inference adapter has three backend families; the framework explicitly anticipates both local-GPU and OpenRouter-style hosted models.*

## One contract, many backends

The pluggable inference boundary is the `AgentProvider` (`generate / stream` plus structured `Output`, §16 / §34). The low-level decode surface it wraps is the `DecodeBackend` (`complete / stream / constrain`, Appendix E.3). Local, hosted, and in-browser implementations are interchangeable at that seam: an app declares in `ever.yml` which model handles which render tier.

**Multi-model routing.** A small or cheap model — often local or in-browser — handles intent classification, embeddings, and Tier-2 template-fill. A large hosted model is reserved for the rare Tier-3 synthesis, with gateway-style fallback when a provider is unavailable.

:::note
Zero is not an orchestration library. LangChain, LlamaIndex, and similar can be used *through* an adapter, but Zero's job is serving the web — routing, rendering, caching, projecting. Keeping that boundary crisp is a deliberate scope decision.
:::

## The clean seam

The process-model metaphor from §15 clarifies why the boundary matters: Zero is a host process (networking, caching, routing, sandboxing) that wraps a pluggable renderer (model + DSL + grounding). Swapping the inference backend is like swapping an Apache module or an Nginx upstream — the host contract stays identical.

```
[ Host (net · cache · routing · sandbox) ] ↔ [ Renderer (model · DSL · grounding) ]
```

Because the seam is clean, one app targets local GPU, a hosted model, or the browser without changing anything outside the adapter layer. The same design that makes the deploy target swappable (§15.3) also makes the inference backend swappable.

## Rendering in the browser: the server-optional tier

The most radical option: ship a slice of the data, the component kit, and a small model to the browser and render entirely on the device. With WebGPU now present in approximately 83% of browsers — and browser-native models arriving (Chrome's built-in Prompt API / Gemini Nano, the emerging `window.ai`) — a visitor may not need to reach the server at all for subsequent views.

### How it works

On first load, Zero ships the route manifest, the relevant data slice, the component kit, and a pointer to an in-browser model (loaded via WebLLM, or the browser's built-in model). Further navigation, filtering, and personalization render client-side with no round trip.

This client tier is **policy-gated** like every other (§58): it activates only when the route and output-mode opt in **and** a client runtime (WebGPU / WebLLM or the browser Prompt API) is detected. Otherwise the request falls back transparently to the edge.

### What it is good for

The in-browser tier is best understood as **Tier-2 template-fill, moved to the client** (§8):

- Personalization — re-rendering known components over already-shipped data with visitor context.
- Classification — lightweight intent routing without a server call.
- Offline rendering — the full route manifest and data slice are local; no network required.

Heavy Tier-3 synthesis stays on the server. The model running in the browser is constrained, device-dependent, and weaker at multi-step reasoning — use it for what it is strong at.

### Trade-offs

| Advantage | Limitation |
|---|---|
| Zero per-request server cost | Small 4-bit models reason less well |
| Zero origin latency after first load | Speed varies significantly by device |
| Fully private — data and prompts never leave the device | First load ships more bytes (model + data) |
| Works offline | Capability depends on WebGPU availability |
| Scales infinitely — every visitor brings compute | |

### Progressive enhancement

The in-browser tier is not a replacement for the edge; it is a progressive enhancement. Capable devices render locally; all others fall back to the edge. The **policy gate**, not just device capability, decides whether client execution is permitted for a given output — a route can explicitly prohibit client-side rendering regardless of what the device supports.

:::tip
The client tier joins the full tier story: a request can be served from cache at the edge (Tier 0/1), template-filled at the edge or server (Tier 2), synthesized on the server (Tier 3), or — when the device is capable and policy allows — rendered entirely in the browser from a shipped data slice. The server becomes optional, not mandatory. This capability is unique to a model-as-renderer architecture; a page-tree framework cannot move its server onto the client.
:::

## Interaction with the render tiers

The model boundary and the render tiers (§8) are orthogonal but related. A Tier-2 template-fill request can be answered by a local GPU, a hosted API, or an in-browser model. A Tier-3 synthesis request almost always requires the hosted or local-GPU path.

The promotion loop (§8) compounds this: once a Tier-3 generation is distilled into a reusable template (Tier 2) or prebaked (Tier 0), the inference backend becomes irrelevant for that route — the cached or prebaked artifact is served without calling any model at all.

**The goal is to route as little traffic as possible to inference**, regardless of where inference lives. Backend selection is the fallback when the cache and cheaper tiers cannot serve the request.

:::info
`ever.yml` declares which model handles which tier. A typical configuration routes classification and template-fill to a small local or in-browser model, and synthesis to a hosted large model — so the per-request inference cost tracks Tier-3 miss rate, which the promotion loop continuously reduces.
:::

## Learn more

- [Part III: Architecture From First Principles](../design/03-architecture.md) — §12 (The model boundary) and §12.1 (Rendering in the browser: the server-optional tier), plus §8 (Rendering tiers), §15 (The process model), and §15.3 (Deployment targets).
- [Placement](./placement.md) — how Zero decides where each piece of work runs: edge, server, or client.
