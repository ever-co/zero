---
title: Part I · The Thesis
sidebar_position: 10
description: "From a tree of authored pages to a model that synthesizes the response — and why that single move reorganizes everything else."
format: md
---

# Part I · The Thesis

## 1. The architectural inversion

From a *tree of authored pages* to *a model that synthesizes the response* — and why that single move reorganizes everything else.

A traditional site is a function from a route to a pre-authored artifact. `/about` maps to a file; `/products/42` maps to a template plus a database row. The author's job is to anticipate every page and write it (or write the template that, filled with data, becomes it). Frameworks exist to make that pipeline fast and ergonomic: file-system routing, build-time pre-rendering, incremental regeneration, hydration, bundling, edge caching.

Ever Zero proposes that the unit is no longer the page but the *response*, and the author no longer writes pages — they curate an **Agent**, its **model**, its **data**, its**components**, and its **policies**, and the framework synthesizes each response on demand. Asking for `/jobs` does not load a hand-built jobs page; it asks the model to render the jobs this company actually has, in this company's design language, for *this* visitor (a candidate, a recruiter, or a crawler agent), grounded in the live jobs data.

> **Figure:** [ Agent (inference core) ] ↔ [ Ever Zero (framework runtime) ] ↔ [ Client (human or agent) ]

*Figure 1 — The inversion. The Agent sits at the core; Ever Zero is the runtime around it, speaking the web's existing protocols outward.*

Crucially, Ever Zero does not throw away the web. HTTP, HTTPS, HTML/CSS/JS, REST, GraphQL, WebSockets, URLs, cookies, the CDN — all of it stays. These are the *outward-facing* protocols; thirty years of work there is not up for renegotiation. What changes is the *inward-facing* half: behind the socket, the thing that used to be "match route -> run handler -> fill template" becomes "resolve intent -> retrieve grounding -> generate (tiered) -> validate -> cache -> stream."

> **What "the page is dead" does and does not mean**
> 
> It does **not** mean every byte is hallucinated per request — that would be slow, costly, and unsafe. Most responses will be cached or assembled from pre-approved components.
> 
> It **does** mean the page is no longer the *authoring* unit or the *caching* unit by default. The model decides what to render; the framework decides how cheaply it can be served.


### 1.1 Deriving the design from first principles

Ever Zero's architecture is not a grab-bag of AI features; each piece is forced by a constraint. Start from the most reduced statement of what a web response is:

> **[KEY] First principle**
> 
> A web response is a function of three things: *intent* (what this caller wants), *data* (what is true right now), and *presentation* (how this site should look and behave). Response = f(intent, data, presentation).

Historically, humans pre-compute f for every anticipated intent — they write the pages and templates. Ever Zero's wager is that a model can compute f at request time. Follow the consequences and the whole architecture falls out, each piece *forced*:

- To compute f you must know the intent -> **intent resolution** (§2).
- f must reflect what is true -> **grounding** in real, versioned data (§13).
- Presentation must be bounded and on-brand -> a **component DSL + constrained decoding** (§9), not free text.
- Generation is slow and costly -> it cannot sit on the hot path -> **caching + render tiers + promotion** (§7, §8, §10).
- Output runs in a browser and must be safe -> **sandboxing + validation** (§9).
- Data changes over time -> **version-keyed invalidation** (§10).
- The same plan must serve humans and agents -> **bi-modal projection** (§3).
- The system can inspect its own output -> an optional **self-improvement loop** (§14).

Every later section is the detailed design of one of these forced consequences. That is what it means to build Ever Zero from first principles, rather than bolting a model onto a page-tree framework.


### 1.2 Why now: the 2026 inflection

Three curves crossed in 2025–26, and Ever Zero is a bet that they stay crossed:

- **Models got good enough to render, not just chat.** Constrained to a component DSL, mid-size models now emit correct, on-brand UI reliably.
- **The generative-UI stack matured.** json-render, A2UI and MCP Apps turned 'model → interface' from research into libraries — the pieces Ever Zero integrates already exist and are battle-tested.
- **The agentic web arrived.** NLWeb, MCP, and llms.txt mean a rising share of traffic is agents, making the bi-modal core a requirement, not a nicety.
- **Inference + caching crossed viability.** Semantic caching (60–68% hit-rates) and constrained decoding (<40 µs/token) make per-request generation affordable — *if* architected cache-first.
- **The browser became an inference target.** WebGPU/WebLLM ship in ~83% of browsers, opening a free client-side tier for classification and light personalization.

None of these alone justifies a new framework; together they make the page-tree assumption — that a human pre-writes every response — look like a historical accident rather than a law of the web.


## 2. What actually changes versus Next.js and Astro

The most useful way to design Ever Zero from first principles is to walk each core concept of a modern framework and ask: *what does this become when a model, not a compiler, produces the output?* Most concepts survive — but their meaning shifts.

| Concept | Next.js / Astro today | Ever Zero analogue |
| --- | --- | --- |
| Routing | File-system map to a handler/page | Intent resolver: URL + headers + visitor + agent-or-human mapped to a render request |
| Components | Hand-written React/Astro components | A typed component DSL the model emits into (constrained), plus hand-written escape hatches |
| Data fetching | `fetch`/ORM inside a loader | Grounding: RAG / data repo / DB retrieval injected into the model's context |
| Build step | Compile + pre-render artifacts | Warm: pre-generate hot routes, pre-embed data, compile components & schemas |
| Rendering | SSR / SSG / ISR of templates | Tiered generation (static / cached / template-fill / synthesis) — see §7 |
| Hydration | Ship JS to make HTML interactive | Same, but the shipped app may itself be model-generated and sandboxed |
| Caching | CDN + ISR by route | Two-layer exact + semantic cache, keyed on intent + data version; tier promotion |
| Links | Static hrefs between known pages | Stable URL space + route manifest; links are generated but integrity-checked (§11) |
| Config | `next.config.js` | Root `ever.yml` + per-folder markers: models, data, kit, policies, cache, routes (§13.1) |

*Table 1 — Concept-by-concept mapping. The vocabulary survives; the implementation inverts.*

Two rows deserve emphasis. **Routing becomes intent resolution**: the same URL may yield different responses for a human versus an agent, or adapt to a visitor's context, so a route is a *request for a render* rather than a pointer to a file. **Rendering becomes constrained generation**: rather than free-form text, the model emits into a typed component DSL or valid HTML under a grammar (see §9), which is what makes the output safe, cacheable, and fast.

> **[WARN] Implication: most of a meta-framework's surface area shrinks**
> 
> Route files, `getStaticProps`/`getServerSideProps`, `generateStaticParams`, most of the bundler config, and much of the component tree are replaced by *a model, a data binding, a component kit, and cache policy*. This is why extending Next.js/Astro is the wrong move (§ Part VI): you would be carrying a large surface you no longer use. Ever Zero is better built lean, reusing the language ecosystem rather than the meta-framework.


## 3. The bi-modal web: humans and agents from one core

A defining property of the 2025–26 moment is that a growing share of requests are not from human browsers at all — they are from agents acting on a user's behalf. Microsoft frames **NLWeb** as potentially "playing a similar role to HTML in the agentic web," and every NLWeb instance is also an **MCP server**. The **MCP Apps**/**MCP-UI** standard (official as of January 2026) lets a server return interactive UI that a host like Claude renders in a sandboxed iframe. Standards like **llms.txt** and **WebMCP** are early attempts to make sites legible and actionable to agents.

In a page-tree world, serving both audiences means building several times over: an HTML site *and* a REST/GraphQL API *and* a Markdown feed for LLMs *and*, increasingly, an MCP server. In Ever Zero they are one thing. The model already holds an internal, structured understanding of the response; *rendering* is just the final projection of that understanding into a target representation.

> **Figure:** [ Intent + data ] → [ Model (structured plan) ] → [ Projection (HTML · JSON · MD · MCP) ]

*Figure 2 — One core, many projections. The expensive step (planning the response) is shared; the cheap step (projecting to a format) is per-audience.*

- **Human → browser**: projected to HTML/CSS/JS (optionally a hydrated, sandboxed app).
- **Reading agent → Markdown**: the same plan projected to clean Markdown — the format an LLM consumes most cheaply and reliably (the format behind `llms.txt` and the `.md` views docs sites now serve), selected by content negotiation (`Accept: text/markdown` or a `.md` URL).
- **Programmatic agent → JSON**: projected to JSON against a published schema, or to GraphQL.
- **Acting agent → MCP / NLWeb**: the same content exposed as MCP tools/resources, so other models can not merely read the site but *act* on it.
- **Crawler → SEO surface**: a deterministic, cacheable HTML projection with structured data, so the generated web stays indexable (a real risk addressed in §24).

The distinction that matters for agents: **Markdown is the format for agents that *read*; MCP is the protocol for agents that *act*** — and both are the very same plan, projected differently. Adding an audience means adding a projection, never rebuilding the app.

> **[KEY] Design principle**
> 
> Separate *planning* (expensive, model-driven, cached) from *projection* (cheap, deterministic, per-format). This separation is what lets one Ever Zero app serve a browser and an agent without doubling cost — and it is the structural reason the bi-modal web is natural here and awkward in a page-tree framework.

