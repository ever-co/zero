---
title: Streaming & Progressive Rendering
sidebar_position: 15
description: How Ever Zero streams generated responses early, heals partial output, and fills remaining routes in the background — so nothing ever looks like "waiting for an AI."
---

# Streaming & Progressive Rendering

Generated responses must feel fast even when a rare Tier-3 synthesis run is needed. Ever Zero follows the streaming discipline of modern SSR and adds the heal-on-partial behavior a generated stream requires (§60).

The result **is** the perception the whole architecture is built for: the common request looks like a cached static response (§25), the rare one streams like good SSR, and the rest of the site fills in behind the home page like a background build — **none of it looks like waiting for an AI.**

## Core streaming behaviors

### Stream early, low TTFB

The shell and all cached or pre-known parts flush immediately. Synthesized regions stream in as the model produces them, so the page is useful before it is complete — the same discipline as HTTP chunked transfer in a traditional SSR framework, applied to model output.

### Parse-and-heal partial output

The projector incrementally parses the streaming plan and tolerates incompleteness. A half-arrived component renders its known fields rather than blocking. This is the generated analogue of resilient HTML streaming: structural parsing does not wait for a closing tag it has not yet seen.

### Sandboxed hydration, no iframes

Most interactivity is declarative signal-driven islands (Solid), not arbitrary code. The rare dynamic bit runs in a Web Worker with no ambient authority, under strict CSP + Trusted Types (§9.4, Appendix F). Iframes are never used — this is a hard constraint (Constitution P6).

### The client as a render tier

Where the security policy allows it and a client runtime is present, projection (and even a small model, §12.1) runs in the browser via WebGPU, under the same policy gate (§58) and the Worker / WASM client boundary (§9.4). This moves the render to the edge of all edges and enables offline serving. The client tier is opt-in per route and output mode; server-side rendering remains the default and the fallback-of-record.

:::note Server-fallback is non-negotiable
The client tier depends on `require-trusted-types-for 'script'` being enforceable. On engines where it cannot be enforced (Firefox, Safari, WebKit), Ever Zero refuses client execution and falls back to **server rendering**. The real client boundary is the Worker → QuickJS-WASM / SES tier (§9.4); server-fallback is the guarantee when even that tier cannot be governed. The client is never the fallback-of-record — server is.
:::

## Instant home and background tail

The first render the user waits on is the **home page**. Remaining routes and Tier-3 components are produced by a background build after the preview URL is live — the per-route analogue of out-of-order Suspense streaming.

| Phase | What happens | Platform primitive |
|---|---|---|
| Request arrives | Shell + cached parts flush immediately (Tier-0/1) | HTTP streaming / chunked |
| Synthesized regions | Model streams plan; projector heals and projects incrementally | json-render JSON-Patch streaming |
| Post-response tail | Short remaining work executes after the response closes | `waitUntil` / Next.js `after()` |
| Background build | Durable multi-route tail renders remaining pages, retried and resumable | Vercel Fluid Compute Workflows (durable steps) |

The durable multi-route tail is a retried, resumable workflow so a crash or deploy never loses in-progress background work. See [Instant Home & Prebake](./instant-home-and-prebake.md) for the full picture of how the home page is primed and the remaining routes are filled.

:::info React and platform references
React 19 streaming SSR (shell-then-regions): [react.dev/reference/react/Suspense](https://react.dev/reference/react/Suspense). Vercel Fluid Compute background processing + Workflows durable steps: [vercel.com/docs/fluid-compute](https://vercel.com/docs/fluid-compute), [vercel.com/docs/workflows](https://vercel.com/docs/workflows).
:::

## How streaming ties to the render tiers

Streaming behavior varies by tier. Cheaper tiers do not stream at all — they return immediately. Only Tier-3 synthesis produces a real streaming response.

| Tier | Mechanism | TTFB profile |
|---|---|---|
| Tier-0 Prebake | Static file, served from CDN edge | Sub-millisecond |
| Tier-1 Cache hit | L1 exact or L2 semantic match, no model call | Very low (cache read) |
| Tier-2 Template-fill | Distilled template filled with grounded data; no model call | Low (template fill) |
| Tier-3 Synthesis | Full generation; shell streams first, regions follow | Streaming SSR profile |

The promotion loop (§8; cost budget §25) distills recurring Tier-3 renders up the cheap chain, so frequently requested pages naturally migrate toward Tier-0/1 over time and the streaming path is exercised less and less.

## The projector as streaming consumer

The projector (§58) receives the model's output as a typed component plan (the json-render JSON IR). Under streaming, it processes the plan incrementally:

1. **Known components render immediately** — the projector does not wait for the full plan before projecting the first components.
2. **Incomplete components render their available fields** — partial state is a first-class input, not an error condition.
3. **JSON-Patch streaming carries deltas** — as the model produces more of the plan, patches arrive and the projector applies them in place rather than re-projecting the entire tree.

This is the same projector that renders HTML for a browser, JSON for an API, or an MCP resource for an agent (§3, §36) — streaming is handled at one layer, all surfaces benefit.

## Learn more

- [Part XV · The Render Layer](../design/15-render-layer.md) — full design for §60 streaming, §58 the render kit, §59 content as data, and §61 output modes.
- [Instant Home & Prebake](./instant-home-and-prebake.md) — how the home page is pre-rendered and remaining routes are filled by the background tail.
