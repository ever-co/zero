---
title: Part VI · Budgets, Risks, Decisions
sidebar_position: 15
description: "The numbers below are order-of-magnitude and illustrative, but they show the shape of the argument: cache hit"
format: md
---

# Part VI · Budgets, Risks, Decisions

## 25. The latency and cost budget

The numbers below are order-of-magnitude and illustrative, but they show the shape of the argument: *cache hit-rate is the master variable*, and at high hit-rates Ever Zero's economics approach those of a normal cached site.


#### Latency

The web budgets tens to a few hundred milliseconds. A model call is 100–2000 ms. Ever Zero survives this only because most requests never call a large model — and the ones that do are streamed, so time-to-first-byte stays low even when full generation is slow.

| Path | Share of traffic (target) | Latency | Calls a large model? |
| --- | --- | --- | --- |
| Cache hit (Tier 0/1) | 90–98% | ~20–60 ms (edge) | No |
| Template-fill (Tier 2) | 2–8% | ~100–400 ms | Small/local only |
| Synthesis (Tier 3) | 0.5–2% | ~0.3–3 s (TTFB ~200 ms, streamed) | Yes (rare) |

*Table 6 — Latency by path. The weighted P50 is dominated by cache hits (tens of ms); the tail is bounded by streaming + budget caps.*


#### Cost

In 2026 API output tokens cost roughly 3–8× input (median ~4×): from ~$0.40/1M (cheap models) to $10/1M (frontier). A fully synthesized page might emit a few thousand tokens — cents at frontier prices, sub-cent at cheap/local. Self-hosting beats APIs only above ~10–50M tokens/day, and batch size is the dominant cost lever (batch-1 can be 50–100× worse per token than batched). The strategy that follows is unambiguous: *don't generate on the hot path; when you must, prefer small/local batched models; reserve frontier synthesis for the rare tail.*

| Scenario (cache hit / % synthesis) | Effective cost / 1k requests | Verdict |
| --- | --- | --- |
| 98% / 0.5% (mature, promoted) | ~$0.02–0.05 | CDN-like — clearly viable |
| 90% / 2% (healthy) | ~$0.10–0.50 | Viable for most sites |
| 70% / 10% (poor fit) | ~$1–4 | Expensive — reconsider the use case |
| 0% / 100% (naive 'call model every request') | ~$10–50 | Non-viable — the anti-pattern |

*Table 7 — Illustrative economics. The 4 rows are the same framework at different hit-rates; the promotion loop (§8) is what walks an app from the bottom row toward the top over time.*

> **[RISK] The condition**
> 
> Ever Zero is economical *if and only if* an app's traffic concentrates enough for caching/promotion to reach high hit-rates. For long-tail, never-repeating, fully-personalized traffic, the economics degrade toward the bottom rows — and Ever Zero's own budget tooling should tell you so before you ship.


## 26. Risk register

Each risk, its severity, and the design response. The first four are treated as primary constraints throughout the architecture; the rest are manageable with discipline.

| Risk | Sev. | Mitigation |
| --- | --- | --- |
| Latency tail on Tier-3 synthesis | High | Instant-home (only the home page is on the critical path; the rest builds in the background); stream + parse/heal; self-healing compile loop bounded by the per-request budget (§9.3), template fallback on exhaustion; promote to cheaper tiers |
| Inference cost at scale | High | Cache-first ordering; small/local batched models; frontier only for the rare tail; budget tooling (§25) |
| Hallucinated / wrong content | High | Strict grounding; omit-or-defer when unsupported; provenance; never raw model assertion |
| Prompt injection via data | High | Treat data as untrusted; channel separation; output filtering; sandboxed execution |
| Generated-code security | High | DSL not arbitrary code; Worker/WASM sandbox; no ambient authority (MCP Apps model) |
| Semantic-cache false hit | Med | Conservative thresholds; exact-match for high-stakes; data-version scoping |
| Self-improvement regressions | Med-High | Eval gates; reviewed-PR mode; full versioning + instant rollback; safety layer off-limits |
| SEO / crawlability | Med | Deterministic, cacheable HTML projections + structured data |
| Accessibility | Med | Component kit enforces a11y by construction; audited in evals |
| Non-determinism / QA | Med | Constrained decoding; seeds; golden-snapshot evals; reproducible by (intent, data-version, model-version) |
| Model/provider drift & lock-in | Med | Adapter abstraction; multi-provider + local option; version pinning; evals catch drift |
| Cost volatility | Med | Self-host option; caching; budget caps |
| Debuggability | Med | Trace + version every generation; deterministic replay from cache |
| Legal/brand liability of output | Med-High | Policy constraints; human review on high-stakes routes; provenance + audit log |

*Table 8 — Risk register. Severity is for an unmitigated naive build; the mitigations are what the architecture in Parts III–IV actually implements.*


## 27. When to use it, and when not to

What the design depends on:

- **Cache-first**: the fast path (no model) must work before any generation feature.
- **Constrained decoding from the start**: it is what makes output valid by construction.
- **Grounding**: one confidently wrong generated claim can cost more than the feature is worth.
- **Concentrated traffic**: apps with a low cache hit-rate stay expensive (§25). The promotion loop makes an app cheaper and faster the more its routes repeat.
- **Spec-first**: the protocol keeps the language runtimes consistent.

> **[WARN] When NOT to use Ever Zero**
> 
> Mostly-static brochure sites (just use SSG). Uniform, ultra-low-latency pages with no personalization (no upside). Flows that must be exact and audited end to end — finance/medical core transactions — where you should hand-build and use Ever Zero, if at all, only for surrounding dynamic or agent-facing surfaces. Ever Zero is for the *dynamic, personalized, data-grounded, bi-modal* web — not for everything.


## 28. Build order

The parts depend on each other in this order: the fast path (Tier-0/1 caching), then template-fill (Tier-2 constrained decoding, grounding, invalidation), then synthesis and self-improvement (Tier-3, promotion, sandboxed hydration, agent projections), then the conformance suite that keeps other runtimes on the same protocol (§20).


## 29. Design decisions, and what stays open

- **State lives entirely in the data repo.** Ever Zero takes one Git repo and loads/saves *all* state to it — content, config, guidance, schemas, traffic, promotion state — and never code (§45). There is no separate state store and no forked template.
- **The renderer is a pluggable Agent, not a hardcoded model.** Ever Zero forwards each render to an **Agent provider** — AI SDK (default), or LangGraph / Mastra / LlamaIndex / direct OpenAI or Anthropic SDKs / local vLLM / Ollama / WebLLM — behind one interface (§34).
- **Inference is hosted-first.** The default is a hosted Agent via the gateway (it needs no local GPU); local runtimes are first-class but opt-in, via adapters (§34).
- **Self-improvement ships as reviewed PRs with live previews — on multiple environments.** With production, preview and development environments, every improvement is previewable before promotion (§14, §28).
- **The DSL is validated by conversion.** The kit is tested by converting a real Next.js sample into an Ever Zero data repo and comparing both for end users (§24.2).
- **Runtimes:** TypeScript is the reference; other runtimes implement the same spec (§20).
- **Open:** the default semantic-cache aggressiveness (global threshold + per-route overrides), and the exact eval bar at which a self-improvement may auto-promote without a human in the loop.

