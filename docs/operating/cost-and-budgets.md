---
title: Cost & Budgets
sidebar_position: 4
description: "The latency/cost budget, per-route cost as an operational object, and denial-of-wallet defence — the three levers that determine whether Zero's economics hold in production."
---

# Cost & Budgets

Cache hit-rate is the master variable. At high hit-rates Ever Zero's economics approach those of a normal cached site; at low hit-rates they degrade toward per-request inference costs that are non-viable. This page covers the static budget (§25), the operational signal that makes it observable (§76.3), and the defence against adversarial spend (§76.5).

## The latency and cost budget (§25)

Numbers below are order-of-magnitude and illustrative; they show the shape of the argument, not precision estimates.

### Latency

The web budgets tens to a few hundred milliseconds. A model call is 100–2000 ms. Zero survives this only because most requests never call a large model — and the ones that do are streamed, so time-to-first-byte stays low even when full generation is slow.

| Path | Share of traffic (target) | Latency | Calls a large model? |
| --- | --- | --- | --- |
| Cache hit (Tier 0/1) | 90–98% | ~20–60 ms (edge) | No |
| Template-fill (Tier 2) | 2–8% | ~100–400 ms | Small/local only |
| Synthesis (Tier 3) | 0.5–2% | ~0.3–3 s (TTFB ~200 ms, streamed) | Yes (rare) |

*Table 6 — Latency by path. The weighted P50 is dominated by cache hits (tens of ms); the tail is bounded by streaming + budget caps.*

### Cost

In 2026 API output tokens cost roughly 3–8× input (median ~4×): from ~$0.40/1M (cheap models) to $10/1M (frontier). A fully synthesised page might emit a few thousand tokens — cents at frontier prices, sub-cent at cheap/local. Self-hosting beats APIs only above ~10–50M tokens/day, and batch size is the dominant cost lever (batch-1 can be 50–100× worse per token than batched).

The strategy is unambiguous: *don't generate on the hot path; when you must, prefer small/local batched models; reserve frontier synthesis for the rare tail.*

| Scenario (cache hit % / synthesis %) | Effective cost / 1k requests | Verdict |
| --- | --- | --- |
| 98% / 0.5% (mature, promoted) | ~$0.02–0.05 | CDN-like — clearly viable |
| 90% / 2% (healthy) | ~$0.10–0.50 | Viable for most sites |
| 70% / 10% (poor fit) | ~$1–4 | Expensive — reconsider the use case |
| 0% / 100% (naive 'call model every request') | ~$10–50 | Non-viable — the anti-pattern |

*Table 7 — Illustrative economics. The 4 rows are the same framework at different hit-rates; the promotion loop (§8) walks an app from the bottom row toward the top over time.*

:::warning The honest conditional
Zero is economical *if and only if* an app's traffic concentrates enough for caching/promotion to reach high hit-rates. For long-tail, never-repeating, fully-personalised traffic the economics degrade toward the bottom rows — and Zero's own budget tooling should tell you so before you ship.
:::

## The four numbers to watch (§76.2)

The following signals tell you in real time whether the economics of §25 are holding:

| Signal | Healthy | Why it is the one to watch | Reacts to |
| --- | --- | --- | --- |
| Tier mix (share at 0/1 vs 2 vs 3) | >=90% at Tier 0/1 | Tier-3 share *is* the cost curve (§25); a rising tail means money leaking | promotion (§76.4), prebake (§76.6) |
| Cache hit rate (exact + semantic) | 90–98% | The master variable of §25; everything else is downstream of it | data-version churn, traffic shape |
| Faithfulness (p50 and per-route min) | p50 >=0.95, no route <0.85 | The trust signal; a single low-faithfulness route is the §27 risk made concrete | data quality, model drift |
| Cost per route ($/1k requests) | tracks Table 7 | Localises spend to a *route*, so denial-of-wallet and poor-fit pages are visible early | budgets (§76.5), prebake |

Every span in the OTel trace carries `ever.route` and `ever.cost_usd` attributes, making the cost table of §25 a live grouping rather than a static illustration. Example trace:

```
TRACE  GET /careers/staff-engineer          [cache: MISS -> tier 2]   412ms
├─ span  http.request                                                  412ms
│  ├─ span  route.resolve            intent=jobs.detail slug=staff-eng    3ms
│  ├─ span  cache.lookup             exact=miss semantic=miss             9ms
│  ├─ span  ground.snapshot          data@v812 sources=[jobs.md,team]    21ms
│  ├─ span  agent.generate           ── the Agent call ──              331ms
│  │  ├─ event  prompt.tokens=2,104  output.tokens=638
│  │  ├─ event  constrain.backend=xgrammar  grammar=kit@v44
│  │  ├─ event  gateway.provider=anthropic  model=claude-… (fallback=0)
│  │  └─ event  cost.usd=0.0019
│  ├─ span  project.html             plan -> inert HTML + 2 islands       38ms
│  ├─ span  eval.sample              faithfulness=0.97 a11y=pass          7ms
│  └─ span  cache.write              key=(intent,data@v812,kit@v44,seed)  3ms
attributes: ever.tier=2  ever.cache=miss  ever.cost_usd=0.0019  ever.route=/careers/[slug]
```

The `agent.generate` subtree is contributed by the AgentProvider (AI SDK / AI Gateway), which already instruments token counts, provider, fallback hops, and cost natively. Because both subsystems share a trace, "why was this request slow / expensive / wrong?" is one query, not a correlation exercise across two tools.

## Per-route cost as an operational object (§76.3)

Because every trace carries `ever.route` and `ever.cost_usd`, the cost table is a live grouping. The operator's regular ritual is reading cost-per-route descending:

- The **top of that list** is where promotion budget, prebake priority, and human review attention should go.
- A route sitting in the "\$1–4 / 1k" band of Table 7 is a signal, not a failure — it tells you that route's traffic is too long-tailed for caching to help.
- The honest response (§27's "when not to use Zero") may be to hand-build that route rather than fight the economics.

:::tip Effort tracks attention automatically
The ranking that decides what to prebake is the same ranking that decides what to improve first (§8.1, §76.4): the most-visited routes get the most eval budget, the tightest distilled templates, and the earliest review. Traffic sets the priority.
:::

## Budgets and denial-of-wallet (§76.5)

The threat model (Appendix F) names denial-of-wallet — an adversary forcing repeated expensive Tier-3 synthesis — as a first-class concern. §51 lists budgets as the defence. Operating that defence means three layers working together, all observable through the cost-per-route signal of §76.3:

### Layer 1: per-client and per-route budget caps

When a client or route exceeds its cap, the runtime **degrades gracefully to the cheap-tier default** (a Tier-0/1 cached or template response) rather than synthesising — the visitor still gets a page, the wallet stays shut. A cap hit is a traced event and an anomaly signal, not a silent failure.

### Layer 2: single-flight and rate limits

- **Single-flight** collapses a stampede: concurrent identical requests share one generation (shipped in `@ever-zero/runtime`, `runtime/src/concurrency/`).
- **Per-client rate limits** would cap the arrival of *novel* (cache-missing) intents — the only kind that can cost money. Request-rate limiting is not an enforced runtime default today; it is a §37 cross-cutting contribution the model attaches per route (the shipped `@ever-zero/runtime` denial-of-wallet defenses are the cost-based budget caps in Layer 1 plus single-flight and the cheap-tier backstop).

### Layer 3: the cheap-tier default as backstop

Zero's cache-first ordering (§25, §27) means the *expensive* path is the exception that must be earned, so a budget breach simply removes the exception. This is why §25's "non-viable" bottom row — call the model every request — is not even reachable in a correctly-budgeted deployment: the budget forecloses it.

:::note Autonomous loops are bounded too
These same caps are what make `0 loop` (§38.2) and the autonomous self-improvement loop (§76.4) safe to leave running: a loop is bounded by an eval bar *and* a budget, so it cannot run away (§38.2) in either quality or cost terms.
:::

## Risk register entries for cost and latency (§26)

The two highest-severity economic risks, and the design responses:

| Risk | Sev. | Mitigation |
| --- | --- | --- |
| Latency tail on Tier-3 synthesis | High | Instant-home; stream + parse/heal; self-healing compile loop bounded by the per-request budget (§9.3), template fallback on exhaustion; promote to cheaper tiers |
| Inference cost at scale | High | Cache-first ordering; small/local batched models; frontier only for the rare tail; budget tooling (§25) |
| Cost volatility | Med | Self-host option; caching; budget caps; price on value not tokens |

## When not to use Zero (§27)

:::warning
Mostly-static brochure sites (just use SSG). Uniform, ultra-low-latency pages with no personalisation (no upside). Flows that must be exact and audited end to end — finance/medical core transactions — where you should hand-build and use Zero, if at all, only for surrounding dynamic or agent-facing surfaces. Zero is for the *dynamic, personalised, data-grounded, bi-modal* web — not for everything.
:::

## Learn more

- [Part VI · Budgets, Risks, Decisions](../design/06-risks-economics-roadmap.md) — §25 (latency/cost budget), §26 (risk register), §27 (when to use it)
- [Part XXIII · Eval & Operations](../design/23-eval-and-operations.md) — §76.2 (observability signals), §76.3 (cost per route as operational object), §76.5 (budgets and denial-of-wallet)
