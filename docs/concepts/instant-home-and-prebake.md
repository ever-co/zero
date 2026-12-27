---
title: Instant Home & Prebake Tiers
sidebar_position: 11
---

# Instant Home & Prebake Tiers

When an Ever Zero site is first built — or a whole site is regenerated — **the user waits for exactly one page: home.** The live preview URL returns the moment the home render resolves; the rest of the site is built in the background and is never on the critical path. Over time, hot routes are **promoted down to the prebake tier** so they serve as edge-static output with no inference at all.

This is the runtime side of the instant-home policy in `@ever-zero/runtime` (`packages/runtime/src/instant-home/`), working hand-in-hand with the [render tiers](./render-tiers.md).

## One page on the critical path

`runInstantHomeTurn(...)` (`instant-home/critical-path.ts`) enforces the boundary:

1. **Home is the single render the user waits on.** `resolveHome(home)` synthesizes the home render and yields its **live preview URL** — returned on *home-resolve*, never on whole-site completion.
2. **The rest of the declared site map is enqueued, not awaited.** The remaining routes are pushed to the background-build seam; the response does **not** block on that tail.
3. **A single-route site has an empty tail** — there is no durable background job to run.

Home is still subject to the per-request [budget](./render-tiers.md) and **streams** (delta → preview → final). Instant-home means *"one page on the critical path"*, **not** *"zero latency"* — the preview URL is the contract, returned the instant home is ready.

> The preview URL is returned on **home-resolve only** — never on whole-site completion. Capturing the URL *before* the tail is enqueued is what guarantees the user never waits for the whole site.

## Serving tiers and prebake

The [four render tiers](./render-tiers.md#the-four-tiers), cheapest first, are: **Tier 0 prebake → Tier 1 cached → Tier 2 template-fill → Tier 3 synthesis.** A not-yet-built route is served a **stable, crawlable skeleton** (`instant-home/skeleton.ts`) rather than a 404, so the URL space is live and indexable from the first moment — even before the background tail has rendered it ([Principle 11](./the-constitution.md)).

The serve bands map to familiar caching shapes:

| Tier | Cache policy | Analogue |
|------|--------------|----------|
| **0 — Prebaked** | `edge-static` | deploy/warm from data, edge-served (~SSG) |
| **1 — CachedGen** | `revalidate` | prior generation reused, revalidated on change/TTL (~ISR) |
| **2 / 3** | `on-demand` | generated per request (template-fill / full synthesis) |

## Tier promotion from traffic {#tier-promotion-from-traffic}

A route does not stay at its first tier. The offline **`rendering` shape proposer** in [`@ever-zero/plugin-self-building`](./demand-and-self-building.md) (`shape/propose-rendering.ts`) reads the per-route **traffic rollup** and, for each route whose accrued traffic clears a deterministic floor, proposes moving it to a **cheaper** tier:

- **≥ `DEFAULT_PREBAKE_REQUESTS` (100) requests** → promote to **Tier-0 Prebaked** and add to the **prebake set**;
- **≥ `DEFAULT_CACHE_REQUESTS` (20) requests** → promote to **Tier-1 CachedGen**;
- **colder than that** → left where it is.

Promotions are **always cheaper** — a route is only ever moved to a lower tier, never downgraded. This proposer is creds-free and deterministic (its only inputs are the traffic rollup, the current manifest, the numeric floors, and the gate seams — **no model, no network, no DB**), and it **asserts no facts**: it only reassigns an *existing* route's serving tier / cache policy, never its grounding query and never a new URL ([Principle 1](./the-constitution.md)).

Like every other [self-building shape change](./demand-and-self-building.md#the-gate--eval-gated-never-a-thin-page), a `rendering` proposal is **preview-rendered, eval-gated, and reversible**: a preview or eval failure rejects the tweak, and an admitted change lands as a reviewable `.ever/` data diff ([Principle 10](./the-constitution.md)).

## Related

- [Render Tiers & the Promotion Loop](./render-tiers.md) — the four tiers and the runtime's own promotion loop.
- [Demand & Self-Building](./demand-and-self-building.md) — the offline pipeline the `rendering` proposer is part of.
- [The Constitution](./the-constitution.md) — Principle 11 (stable, crawlable URLs).
