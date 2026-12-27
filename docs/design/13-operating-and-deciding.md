---
title: Part XIII · Operating & Deciding
sidebar_position: 22
description: "Parts VII–XII described the pieces; this is the whole, in one picture. A request enters through a pluggable interface, flows through the fixed core, is ren"
format: md
---

# Part XIII · Operating & Deciding

## 49. The architecture at a glance

Parts VII–XII described the pieces; this is the whole, in one picture. A request enters through a pluggable interface, flows through the fixed core, is rendered by a pluggable model over pluggable sources, and is served by a pluggable target — with the kernel and CLI wrapping all of it.

> **Figure (layered):**
>
> - **Kernel + 0 CLI** — loads plugins, resolves providers, drives the loop (§31, §38)
> - **Interface  ·  REST · GraphQL · MCP · tRPC** — contributions — one schema, many protocols (§36)
> - **Core runtime  ·  route · ground · constrain · cache · tier** — the only fixed part — humans & agents (§7–§10)
> - **Model & agent** — provider — AI SDK · LangGraph · vLLM/Ollama (§34)
> - **Source  ·  Git data repo + data sources** — providers — GitHub/GitLab/…, Postgres/CMS (§35)
> - **Delivery  ·  Vercel · Cloudflare · Node · Docker** — providers — one app, many targets (§37)

*Figure 11 — The stack. Only the core runtime is fixed; every band above and below it is a provider or a contribution, selected in ever.yml (§46).*

Read it top-to-bottom for a request and bottom-to-top for a deploy. The same diagram describes a hobby site on GitHub + a hosted model + Vercel and an enterprise site on self-hosted GitLab + a local vLLM cluster + Kubernetes — only the band contents differ.


### 50. Decision guides: which provider, when

Modularity means choices; here is how to make the load-bearing ones. None is permanent — each is a line in ever.yml (§46).

| If you… | Model backend | Why |
| --- | --- | --- |
| want zero ops, best quality | hosted via AI Gateway | managed; multi-provider fallback (§34) |
| have privacy / cost constraints | self-hosted vLLM or SGLang | data stays in; constrained decoding (§9) |
| want offline / edge / no server | in-browser WebLLM | renders in the visitor's tab (§12) |
| need a graph / long-running agent | LangGraph or Mastra runtime | durable state; human-in-the-loop |

*Table 24 — Choosing the model layer.*

| If you… | Deploy target | Why |
| --- | --- | --- |
| want the least ops | ever.co (managed) | every loop on by default (§37) |
| already use Vercel | Vercel adapter | Build Output API + ISR (§37) |
| want cheap global edge | Cloudflare Workers | Static Assets + KV cache (§8.1, §37) |
| need full control / on-prem | Node or Docker / k8s | any reverse proxy; your infra |

*Table 25 — Choosing the delivery layer. The Git host and data source are chosen the same way — by constraint, not by lock-in.*


### 51. Operating a generated, modular site

A site whose responses are generated and whose capabilities are plugins needs an operational story as concrete as the architecture. It has one, and it reuses primitives already defined (§9.1, §15.2, Appendix F):

- **Everything is traced.** Each response stores its inputs — intent, grounding snapshot, data/model/kit versions, seed, tier, cache hit/miss — so any production issue replays exactly (§15.2); OpenTelemetry (a contribution, §37) exports it to your stack.
- **Evals are the CI gate.** Golden (intent, data, seed) → expected-output cases in `.ever/evals/` (§9.1) run on every change to data, model, kit, or plugin; a regression blocks promotion, not users.
- **Budgets cap spend and abuse.** Per-client and per-route budgets, single-flight, and a cheap-tier default bound cost and defuse denial-of-wallet (§25, Appendix F).
- **Rollback is a version pin.** Because data, model, and kit are versioned (§10), a bad release is reverted by pinning the previous triple — content via Git, model/kit via config — with no code redeploy.
- **Plugins are isolated.** A failing extension is attributed and contained (§33): its capability degrades, the renderer does not. Plugin versions pin like everything else.

> **[KEY] The operability invariant**
> 
> Non-determinism is acceptable only because every response is explainable, replayable, and reversible after the fact. Modularity is acceptable only because every plugin is isolated, versioned, and least-privileged. Operations is where those two promises are kept.


### 52. What "improves itself" means, concretely

The self-improvement loop (§14) is not magic; it is a set of measured signals feeding gated actions, all over data and config the modular layers already expose.

| Signal | Source | Action |
| --- | --- | --- |
| What is visited | traffic rollup in `.ever/traffic/` (§8.1) | prebake the hot set; demote cold routes |
| What is correct | eval scores in `.ever/evals/` (§9.1) | block regressions; flag low-faithfulness routes |
| What recurs | generation traces (§15.2) | distill a Tier-2 template; promote toward Tier-0 (§8) |
| What was wanted but missing | demand ledger in `.ever/demand/` (§8.1) | synthesize a new grounded route (gated) |
| How the site is organized | link graph + IA analysis (§14) | propose IA / internal-linking restructure (gated) |

*Table 26 — The loop. Signals are data in the repo; actions are bounded promotions, prebakes, and gated growth of the site's shape — never an unreviewed change to what the site says.*

Crucially, the loop makes responses *cheaper and faster* (promotion) or *safer* (blocking a regression) **and grows the site's shape to meet demand** — adding a grounded route or restructuring IA is improving *shape*, which is eval-gated, preview-rendered, and reversible. The one thing the loop never does unreviewed is change **what a page asserts about the data**: that is always a human or agent acting through the console (§39), a reviewable data diff. "Improves itself" now means: **it tunes its delivery, grows its structure, and fills its gaps — never fabricates its truth.**


### 53. Migration, in depth

Adoption usually starts from an existing app (§24). In the modular framing, migration is a pipeline that fills the swappable layers from what it finds:

- **Detect** — read the repo: framework (Next / Astro) and Git host → a `GitProvider`; data sources and any CMS → `DataSource` adapters; env vars → secrets-by-reference (§33).
- **Import** — pull CMS content into `content/` as files (the CMS becomes redundant, §24.3); keep live databases as `query` sources with a generated `query-…` skill (§45).
- **Map** — turn components into kit schemas (§9.2); turn services into tools; carry the app's intent into `.ever/instructions.md`.
- **Verify** — the migration benchmark (§24.2) compares Zero's output to the original, route by route, on content parity and latency, until it passes.
- **Cut over** — run Zero in front, route-by-route (§24), with the old app as fallback until parity holds everywhere.
- **Or learn from traffic.** With no source — a closed, legacy, or polyglot site — run the same loop in *shadow mode* (§24.6): Zero proxies the live site and learns a copy from real requests until parity allows cut-over.

> **[PRO] Migration is the proof of completeness**
> 
> Because migration fills exactly the same provider and contribution slots a from-scratch site uses, a successful migration is also the strongest evidence the architecture is complete: if every real app's Git host, data, components, and services map onto the interfaces, there is nothing left to hard-code.

