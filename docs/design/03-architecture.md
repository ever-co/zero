---
title: Part III · Architecture From First Principles
sidebar_position: 12
description: "The single most important design decision in Ever Zero is the order of operations: the cache and the cheap paths are consulted before any large model is touched"
format: md
---

# Part III · Architecture From First Principles

## 7. The request lifecycle

The single most important design decision in Ever Zero is the order of operations: *the cache and the cheap paths are consulted before any large model is touched.* The fast path serves a request without inference at all.

An Ever Zero request flows through a fixed pipeline. Only one stage — *generate* — is ever expensive, and the pipeline is arranged so that most requests never reach it. This mirrors the project's own framing: the model analyzes the request URL, maps it to an intent, pulls what it needs from the data repo, renders, and the result is cached so the next caller is served instantly.

> **Figure (layered):**
>
> - **1 · Ingress** — Terminate HTTP/HTTPS/WS; parse URL, headers, cookies, auth.
> - **2 · Resolve** — Classify human vs agent; derive intent + visitor context -> render request.
> - **3 · Ground** — Retrieve grounding data (context-load + RAG); compute a data-version hash.
> - **4 · Cache** — Exact-match then semantic lookup. HIT -> skip to Project. (the fast path)
> - **5 · Generate** — MISS only: tiered generation (template-fill or full synthesis).
> - **6 · Validate** — Schema-check, repair, or fall back to a safe template.
> - **7 · Project** — Render to HTML/CSS/JS, Markdown, JSON, or MCP for the audience.
> - **8 · Persist** — Stream to client; write to cache; emit telemetry for self-improvement.

*Figure 3 — The request pipeline. Stages 1-4, 7-8 are cheap and deterministic; only stage 5 calls a large model, and only on a cache miss.*

```
async function handle(req):
    intent   = resolve(req)                 # URL+headers -> intent, audience, visitor
    data, ver = await ground(intent)        # data-repo context + RAG; version hash
    key      = cacheKey(intent, ver, MODELS.version, KIT.version)
    hit      = await cache.get(key)         # L1 exact, then L2 semantic
    if hit: return project(hit, intent.audience)        # <-- fast path, no model
    plan     = await renderTiered(intent, data)         # Tier 0/1/2/3 (see 8)
    safe     = validate(plan) or fallbackTemplate(intent, data)
    cache.set(key, safe); telemetry.record(intent, safe)
    return stream(project(safe, intent.audience))
```
*Listing 2 — The handler, in pseudocode. The model appears once, behind a cache.*

> **[KEY] Why this ordering is the whole game**
> 
> Latency and cost are dominated by stage 5. By making stages 1-4 resolve the overwhelming majority of traffic (cache hits) or routing it to cheap template-fill, the *average* request looks like a normal SSR/edge response (tens of ms), while only the rare, novel request pays the generation cost — and even that is streamed and then cached so it is paid at most once.


## 8. Rendering tiers: how Ever Zero is fast

Ever Zero reframes the classic SSG / ISR / SSR spectrum for a world where the expensive operation is *generation*, not *fetching*. The result is four tiers and an automatic promotion loop that drives hot paths toward the cheapest tier.

Cloudflare's *Traffic-aware Pre-Rendering* (TPR) is the proof of concept for the shape: it pre-renders the ~50–200 routes that carry ~90% of traffic, serves the rest on demand, and caches via ISR. Ever Zero generalizes this — substitute *generate* for *fetch* — and adds tiers below full synthesis so that 'on demand' rarely means 'call a large model.' This is exactly the hybrid the project envisions: pre-build from data at build time, periodically refresh, and generate-then-cache on demand. But note the ceiling TPR (and programmatic SEO) share: they only ever act over routes that *already exist in the page tree* — they prebake or bulk-generate enumerated URLs. "Pages that go viral get picked up automatically" — *but only if they already exist.* **Neither can bring a route that was never authored into existence from demand.** §8.1 makes the signal that drives this loop a first-class, portable artifact, and then closes that gap: the same demand record that ranks the hot set also *creates the missing set.*

> **Figure (layered):**
>
> - **Tier 0 · Prebaked** — Generated at deploy/warm from data; served from edge. (~ SSG)
> - **Tier 1 · Cached gen** — Prior generation reused; revalidated on data change/TTL. (~ ISR)
> - **Tier 2 · Template-fill** — Model fills a typed component DSL via constrained decoding.
> - **Tier 3 · Synthesis** — Novel UI generated from scratch, streamed, then promoted down.

*Figure 4 — The four render tiers, cheapest at top. Most traffic should resolve at Tier 0/1; Tier 3 is the rare exception you earn your way down from.*

| Tier | Classic analogue | Mechanism | Typical latency | Cost / determinism |
| --- | --- | --- | --- | --- |
| 0 · Prebaked | SSG / static | Pre-generated at build/warm; edge-served | ~10–40 ms | Free / fully deterministic |
| 1 · Cached gen | ISR | Exact+semantic cache; revalidate by data-version | ~10–60 ms | Near-free / deterministic replay |
| 2 · Template-fill | SSR + components | Constrained decode into component DSL (small model ok) | ~50–400 ms | Low / bounded by schema |
| 3 · Synthesis | (no analogue) | Full generation, streamed + parse/heal | ~0.3–3 s (TTFB low) | High / probabilistic |

*Table 3 — Render tiers vs. classic rendering. Ever Zero's novelty is Tier 2 and the promotion loop; Tiers 0–1 are familiar caching, which is the point.*


#### The promotion loop

A response generated at Tier 3 is immediately cached (becoming Tier 1 for identical intents). If the framework observes the same *shape* of request recurring, it distills a reusable template from those generations (promoting future requests to Tier 2), and truly stable, high-traffic routes are prebaked at the next warm (Tier 0). Cost and latency therefore *decay over time* as a site is used — the opposite of a system that calls a model on every hit.

> **Figure:** [ Tier 3 (synthesize) ] → [ Tier 1 (cache) ] → [ Tier 2 (distill template) ] → [ Tier 0 (prebake) ]

*Figure 5 — Promotion: traffic teaches the framework how to serve itself more cheaply. (Worked latency/cost budget in §25.)*


### 8.1 Demand-aware rendering: the signal that prebakes *and* grows the site

The promotion loop needs a signal — but the right signal is not just *which existing routes are hot enough to earn a prebake*. It is the full **demand record**: the signal that says both which routes to prebake **and which routes to bring into existence.** Ever Zero's answer is to treat demand as data. As it serves, the runtime records per-route demand for routes that resolve (request counts, recency, tier hit/miss, generation cost) **and unmet demand — 404s / route-misses, internal-search queries with no good result, agent (MCP) requests for resources that don't exist, and low-faithfulness renders** (a route that exists but the data can't satisfy). It **writes a rolled-up summary back into the data repo** on a schedule — a versioned artifact under `.ever/`, with the unmet-demand stream rolled into a `.ever/demand/` ledger alongside the traffic rollup (§13). Demand stops being ephemeral telemetry trapped in a vendor dashboard and becomes a first-class, diffable input to the next build.

At build/warm time the prebaker reads that artifact and bakes only the head of the demand curve. The power law does the work: on a 100k-page catalogue, ~50–200 routes typically carry ~90% of traffic, so the Tier-0 set is generated in seconds rather than the 30-minute full prebake a page-tree framework forces — Next.js renders every `generateStaticParams()` entry at build, even pages no one ever visits. The long tail falls back to on-demand generation and is cached on first hit (Tier 1, ISR-style). Every deploy refreshes the set from current traffic, so a page that goes viral is promoted automatically on the next cycle without anyone touching code, and a page that goes cold drops back out.

- **A portable signal.** Because the summary lives in the repo, traffic-aware prebake works on *any* deploy target (§15.3) — not only where a CDN happens to expose analytics. The same repo bakes the same hot set on a laptop, a VPS, or the edge.
- **No build-to-database coupling.** The prebake reads committed traffic and committed data; it never reaches into the production database at build time (the operational footgun `generateStaticParams()` creates). Builds are reproducible from the repo alone.
- **It feeds the self-improvement loop.** The ranking that decides *what to prebake* also decides *what to improve first* (§14): the most-visited routes get the most eval budget, the tightest distilled templates, and the earliest human review. Effort tracks attention. The background tail-build (§41, §60) and this prebake loop are the *same machinery* — kicked eagerly on the first render of a new site, then traffic-driven on every deploy thereafter.
- **Auditable and reversible.** Traffic is now Git history — you can see how demand shifted release over release, and a bad prebake set is a revert, not a forensic exercise.

**Bootstrapping with no traffic: prebake the declared site map.** A brand-new site has no traffic curve yet, so the first background build prebakes the **routes implied by the intent** (the nav/site map) rather than the demand head. This is the 'background tail' of the instant-home flow (§41, §60): the home page is served first, then the prebaker walks the remaining declared routes as a durable background job, caching each as it completes. On subsequent deploys the steady-state, traffic-aware ranking (above) takes over — eager-on-bootstrap, traffic-driven thereafter.


#### Demand harvesting → new routes

Prebaking the hot set optimises the routes you already have. The `.ever/demand/` ledger does something stronger: it lets the site **grow its own route set from the demand it could not serve.** An offline synthesis pass runs a short pipeline — *harvest → cluster → check against grounding data → propose a new route → eval-gate + preview → commit.* It harvests the unmet-demand stream (404s/route-misses, no-result searches, agent requests for absent resources, low-faithfulness renders), **clusters** semantically related misses, and for each cluster asks the decisive question: *can the real grounding data answer this faithfully?*

Where the answer is yes, the pass **proposes a genuinely new route** — a URL, an intent, the grounding query that backs it, and a kit/island layout (§9.2) — and commits it to the route manifest in `.ever/` once it clears evals and a preview render. This is the reflex of *demand creates a page*, made grounded and persistent rather than ephemeral. Where the answer is no — there is no backing data — the cluster is **logged as a content gap for the operator, never emitted as a thin generated page.** That guardrail is deliberate: Google's 2026 updates consistently filter programs built around variable-injection / template-fill while leaving rich-dataset programs intact (seomatic.ai/blog/is-programmatic-seo-dead), so Ever Zero synthesises **rich-dataset routes, not template-injection** — every synthesised URL is backed by data it can actually answer from.

The runtime's own request log is the default source, but Ever Zero can also *ingest* a host's native analytics where they are richer — querying Cloudflare's zone analytics at deploy time (the approach Cloudflare's experimental TPR pioneered), or a server's access logs on a VPS. Whatever the source, it is normalised into the same in-repo summary, so the prebake logic is identical on every target (§15.3).

> **[KEY] Demand is grounding data too**
> 
> Ever Zero already treats content as versioned data (§13) and code as something the model emits rather than stores. Demand-aware rendering extends that stance to *demand*: the record of what users actually asked for — **and what they asked for but couldn't get** — is committed alongside the content it concerns. The framework optimises its content against the former and **grows its route set against the latter.** The site learns its own shape, **grows it where demand exceeds supply,** and bakes it in.

**The signal also travels outward.** Because the demand summary and the content both live in the committed data repo, a commit to that repo is the event the remote watches. The deployed runtime subscribes to the data repo's `push` webhook and re-renders the routes the diff touched — the same in-repo artifact that drives prebake at build also drives re-render at runtime (the tier-aware watch loop is specified in §15.4).


## 9. Determinism, safety, and constrained generation

Probabilistic planning is acceptable; probabilistic *output* is not. Ever Zero recovers determinism and safety at the projection layer, so that what reaches the browser is always valid, bounded, and sandboxed.


#### Constrained decoding is the keystone

Rather than letting the model emit free-form markup, Ever Zero constrains generation to a grammar/schema using token-level masking. This is now fast and mainstream: **XGrammar** runs at under 40 microseconds per token and is the default structured backend for vLLM, SGLang, and TensorRT-LLM as of 2026; Microsoft's **llguidance** uses a Rust Earley parser at ~50 µs/token; **Outlines** and **Guidance** are widely used. Constraint *improves* reliability (one report: post-processing errors from 32% to 0.4%) and is frequently *faster* than free generation, because the model never wanders off the valid path. Constrained decoding guarantees the output *parses*; it cannot guarantee generated TS/TSX *compiles*. The self-healing compile loop (§9.3) closes that gap — together they make code-gen stable enough to cache, test, and trust.

- **The component DSL.** The model emits a typed tree of *approved* components (validated by Zod / pydantic / serde), not arbitrary code. This is the json-render pattern, made native. It bounds what can ever appear, enables caching and diffing, and lets accessibility and brand rules be enforced by construction.
- **Sandboxed execution, no iframes.** Generated code runs server/edge-side and ships as inert HTML hydrated by signal-driven islands; the rare bit of dynamic client logic runs in a **Web Worker** (no DOM, no cookies, CSP-locked), hardened by strict CSP + Trusted Types and Shadow-DOM encapsulation. The framework owns the trust boundary so generated code is never trusted — and never an iframe (§9.4).
- **Validate, then repair, then fall back.** Output is schema-checked; invalid output is healed (A2UI-style incremental parsing) or re-prompted; persistent failure falls back to a safe hand-written template. The user never sees a broken render.
- **Grounding data is untrusted input.** Because real data is injected into the model's context, prompt-injection is a first-class threat: data can never issue instructions, channels are separated, and outputs are filtered. (Expanded in §24.)
- **Reproducibility.** A given (intent, data-version, model-version) is reproducible via seeding + cache; golden snapshots gate regressions; every generation is versioned for rollback.

> **[KEY] The determinism recipe**
> 
> Probabilistic *planning* + constrained *projection* + validated *component kit* + sandboxed *execution* = output you can cache, test, and trust, even though a model produced it. Without constrained decoding, Ever Zero is a science experiment; with it, Ever Zero is a runtime.


### 9.1 Evaluating and trusting a generative site

If output is generated, testing shifts from "assert the DOM" to "continuously evaluate the generator." Ever Zero treats evaluation as a first-class subsystem, not an afterthought — and the same corpus that gates releases fuels self-improvement.

- **Golden snapshots.** For a fixed (intent, data-version, seed) the projected output is pinned; diffs are reviewed like code. Constrained decoding makes these stable enough to be meaningful.
- **Schema & policy assertions.** Every generation is checked against the DSL schema, accessibility rules, brand/voice policy, and link integrity — on every request in dev, on samples in prod.
- **LLM-as-judge.** A separate model scores generations against a rubric (faithfulness to grounding, tone, completeness); scores feed both release gates and the improvement loop.
- **Faithfulness checks.** Claims are verified against the data they cite; unsupported assertions are flagged or stripped — the core defense against hallucination.
- **A/B + canaries.** Prompt/kit/model changes roll out to a traffic fraction; engagement and eval scores decide promotion or rollback.

> **[KEY] Test the generator, not the page**
> 
> You no longer assert that `/jobs` contains a specific string; you assert that the *generator*, given this data, produces output that is valid, grounded, on-brand, and accessible — across a corpus of intents. That corpus is both the regression suite and the training signal for §14.

> **Two things to evaluate, two harnesses**
> 
> Keep the *render* eval and the *CLI* eval separate. **Render quality** (this section) is faithfulness + policy + golden snapshots, scored by an LLM-judge — the gate for §14. The **agentic CLI's behaviour** is a different thing: does the `0` agent stay under a tool-call budget, touch the right files, and not thrash? For that, Ever Zero uses a *trajectory* model (tool-call counts, files touched, turns, errors, run in a sandbox with a pass-rate gate) in the `@ever-zero/e2e` app — a pattern to learn from, not the render-quality harness. The same trajectory budget bounds the *render-time* tool loop (§16b), not just the `0` console agent: a generative render is capped on tool-call count, turns, and errors via `stopWhen: stepCountIs(N)`, so it can never thrash unbounded.


### 9.2 Where the component kit comes from

A natural question: who writes a component definition like `JobsBoard` — a human, the framework at build time, or the model per request? Resolving it removes a common confusion. A *definition* (a component type + its props schema + its render logic) is resolved and *frozen before* a request; what the model produces per request is an *instance* — `JobsBoard` filled with this data — via constrained decoding. Render logic is never regenerated on the hot path, which is exactly why `kitVersion` is a cache key (§10).

A definition can be created at one of three times — a spectrum Ever Zero supports as a single 'seed-then-grow' lifecycle:

- **Authored (build time).** A developer writes it, or imports it from an existing library (shadcn, their design system). Safest; the realistic starting point; the 'reuse, don't rebuild' path.
- **Model-bootstrapped, then frozen.** The model proposes an initial kit from brand tokens + data shapes offline; a human reviews; it is committed to the repo as code. Generation, but gated — by request time it behaves like the authored case.
- **Model-invented, then promoted.** When a request needs a component the kit lacks, the model synthesizes one (this *is* Tier-3 synthesis); the promotion loop (§8) distils it into a reusable entry and self-improvement (§14) commits it — so an ad-hoc invention graduates into the frozen, reviewed kit over time.

> **[KEY] Seed it, then let it grow**
> 
> The kit is neither a static file nor a per-request invention: it is a *versioned, living artifact* you seed (authored or model-bootstrapped + reviewed) and the promotion + self-improvement loops grow. How much is fixed vs. model-grown is Ever Zero's core product dial — mostly-fixed leans safe and fast (json-render-like); freely-grown leans magical but risky. Ever Zero's stance: *start fixed, grow through gated promotion.*


### 9.3 Beyond HTML: generating real code, compiled by Oxc

Constrained generation into a component DSL covers most responses. But truly novel interactivity needs more than markup — it needs *code*. For Tier-3, the model can emit real TypeScript / JSX, and a fast compiler turns it into browser-safe JavaScript before it is sandboxed and served. This is what lets Ever Zero build genuinely dynamic experiences rather than only static HTML/CSS.

The right tool is **Oxc** (`oxc-transform`) — the Rust TypeScript/JSX transformer that is already the default in Vite 8 / Rolldown (~4x faster than SWC, a fraction of the install size). Using it means the *same* transformer compiles Ever Zero's own build and the model's generated components — one toolchain, consistent output. (SWC was the right call in the Next.js era; a Vite-native framework picks Oxc.) Crucially, Oxc sits **behind a `Transformer` provider** (parse / transform / codegen), so the compiler is swappable — SWC or esbuild can drop in without touching the core (§30).

```
model emits TS/JSX  ->  Oxc transpile  ->  validate  ->  sandbox  ->  cache
      (Tier-3)          (Rust, ~ms)       (AST check)  (Worker/WASM)  (-> Tier 1)
      ^
      └─── ↺ on failure: re-prompt with the exact error  (bounded retry, N≈3) ──┘
```
*The compile substep: generated code is transpiled to cross-browser JS, checked, sandboxed, and cached so it is compiled at most once (and healed at most once — the retry loop runs only on the cold, novel path).*

- **Why it fits.** It elevates Tier-3 from "render some HTML" to "generate a working component" — the difference between a brochure and an app.
- **The guardrails (non-negotiable).** Generated code is untrusted: AST-validated, stripped of escape/ambient capabilities, run sandboxed (§9, §24), and the *compiled* artifact is cached and promoted so it is never recompiled on the hot path.
- **Default to the DSL.** Most responses stay constrained template-fill; code-gen + Oxc is the escape hatch for the rare, genuinely novel interaction — not the common path.


#### 9.3 — Self-healing on compile failure

Generation is not single-shot. If Oxc transpile, AST/policy validation (§58), or sandbox load fails, Ever Zero re-prompts the model with the **exact compiler/validator error** (message, location, offending span) and regenerates — looping until it compiles or a retry budget is exhausted. **Decision (default): the retry stays on the *same* model, raising only temperature** — so the `(intent, data-version, model-version, seed)` reproducibility / golden-snapshot key (§9.1) is preserved across the heal loop. A stronger-model final attempt is **opt-in**; when enabled it records the escalated `model-version` *in the cache key*, so the golden snapshot stays pinned (now to the escalated model) — reproducibility is never silently broken. This is the highest-yield reliability step in LLM codegen: feeding compiler errors back lifts pass@10 from ~76% to ~90% (LLMloop, arxiv.org/abs/2603.23613) and beats 10× brute-force resampling on cost (Self-Debug, Chen et al. 2023, arxiv.org/abs/2304.05128). **It complements constrained decoding (§9): the grammar makes output structurally valid; the heal loop fixes the semantic residue that only surfaces at compile time.** The loop runs inside the per-request budget (§25); on exhaustion it falls back to the constrained DSL / Tier-2 template rather than shipping broken code. The healed artifact is cached and promoted — healed at most once.


### 9.4 Interactivity without iframes

Ever Zero renders interactive output but **never uses an iframe**. Safety comes from a different, layered stack:

Interactivity is served one of two ways: as server-rendered signal islands (the default), or — when a client runtime is available and policy allows — by governed client-side execution. Both pass the same policy gate (§58); placement is a policy choice, not a fork.

- **Run generated code server/edge-side; ship inert HTML.** The default path executes the Agent's output on the trusted server (Nitro / Oxc, §43) and sends the browser already-rendered markup plus serialized state — the *generated* code never reaches the client as script.
- **Hydrate as declarative signal islands.** With Solid's fine-grained signals, most interactivity (toggles, filters, tabs, derived state) is *reactive data flow, not arbitrary code* — so the surface for "model code in the browser" shrinks to near-zero (§61).
- **Harden every response.** Strict CSP with nonces + `require-trusted-types-for 'script'` (Chromium-enforced; not *enforceable* on Firefox / Safari / WebKit) neutralizes DOM-XSS sinks; Shadow DOM encapsulates styles and markup. Trusted Types is defense-in-depth, **not the sandbox** — the real client boundary is the Worker → QuickJS-WASM / SES tier below. **Decision (default): server-fallback.** When `require-trusted-types-for 'script'` cannot be *enforced* by the browser, Ever Zero refuses client execution and falls back to **server rendering** — server-fallback is the guarantee when even the Worker / WASM tier can't be governed.
- **The client boundary is a Web Worker, not an iframe.** When execution runs client-side, it runs in a Web Worker (separate global, no DOM, no cookies, CSP-locked `connect-src`, postMessage allow-list); for untrusted generated code, a QuickJS-in-WASM interpreter inside that Worker (the guest gets no injected host capabilities — no host `fetch`), or an SES Compartment / `lockdown()` for in-realm OCap isolation. ShadowRealm would be ideal but is not yet shipping cross-browser.

> **[KEY] Why no iframe**
> 
> An iframe is the easy sandbox, but a heavy, awkward boundary for *embedded* UI — and it is banned here by design. Moving execution to the server and shipping declarative, signal-hydrated HTML, with CSP + Trusted Types + Shadow DOM as portable defense-in-depth and a Worker as the only client-eval path, gives the same safety with none of the iframe baggage.

**Scope.** This rule governs the *human* projection — the markup Ever Zero renders into a browser it controls. The agent-targeted MCP-Apps projection (§36) is different: Ever Zero emits a self-contained `ui://` HTML resource that a foreign agent host (Claude, ChatGPT, Goose) frames in its own sandboxed iframe per SEP-1865. There Ever Zero honors the host's iframe-sandbox contract; the no-iframe stack above (server-side execution, signal islands, CSP + Trusted Types) is precisely what keeps that emitted bundle inert and safe to hand off.


## 10. The caching subsystem

If tiers are how Ever Zero is fast in principle, the cache is how it is fast in practice. The project is explicit that "caching is extremely important because AI models are not instant" — the cache is not an optimization, it is load-bearing.

Production LLM systems converge on a **two-layer cache**, and Ever Zero adopts it directly. Layer 1 is an exact-match key-value store — because 50–70% of real traffic is exact-repeat. Layer 2 is a semantic vector cache that serves rephrasings and near-identical intents above a similarity threshold. Reported hit-rates of 60–68% and cost reductions of 30–70% are exactly the regime Ever Zero needs to be economically viable.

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
*Listing 3 — Cache key. Versioning data, model, and kit makes invalidation correct-by-construction.*

- **Invalidation.** A push to the data repo recomputes `dataVersion` and invalidates affected keys (tag-based, like ISR's `revalidateTag`); TTLs bound staleness; model/prompt/kit changes invalidate globally via their version fields.
- **Shared vs. per-user.** Anonymous and crawler responses use a shared cache (maximizing hit-rate and SEO stability); personalized responses use a per-visitor namespace and must keep PII out of shared layers.
- **Edge placement.** L1/L2 live at the edge (CDN / edge KV); the model lives further back. Most requests are answered at the edge and never traverse to inference.
- **Stream-and-fill.** A Tier-3 generation streams to the first caller while being written to cache, so even the cold request has low TTFB and warms the cache for everyone after.

> **[RISK] Risk: the semantic-cache false hit**
> 
> A vector cache can serve a *subtly wrong* response to a query that is similar but not equivalent. Mitigations: conservative thresholds, per-tier policies (exact-match only for high-stakes routes like checkout or legal), and data-version scoping so a cache entry can never outlive the data it described.


## 11. Hyperlinks and navigation in a generated web

"If the framework renders HTML on demand per request, how do hyperlinks work?" — the project's own question, and a genuinely hard one. The answer is a stable URL space plus link-integrity enforcement, so the web stays navigable rather than dissolving into hallucinated links.

- **A route manifest.** The framework maintains the authoritative set of valid routes — concrete (`/about`, `/jobs`) and parameterized (`/jobs/:id`, resolved against the data repo). The manifest is derived from data + declared routes, and is itself versioned.
- **Links are constrained, not free.** The component DSL's link element accepts only a manifest-valid route (or a typed route builder). The model cannot emit an arbitrary href; generated links are validated against the resolver and dangling links are repaired or dropped. This is the structural difference from a hallucinated web.
- **Navigation is just another render request.** Following a link runs the same pipeline (resolve -> ground -> cache -> project). Because of caching/tiers, most navigations are edge-fast.
- **Speculative pre-generation.** On hover/viewport (or from traffic patterns), Ever Zero can pre-generate and cache the likely next route, hiding generation latency behind the user's own dwell time — the generative analogue of link prefetching.
- **Session and app state.** Interaction state (a form in progress, a conversation, a cart) persists per session and is fed back into the model's context, so an Ever Zero site behaves like a coherent app across views, not a series of disconnected generations.

> **[KEY] The invariant**
> 
> Every link an Ever Zero app emits resolves to a route the framework can actually render. URLs remain shareable, bookmarkable, and crawlable — the address bar still means something. Generation happens *behind* a stable URL space, not instead of one.


## 12. The model boundary: where inference runs

Ever Zero must not assume the model is local. Inference may run on the same machine, behind a network API, or even in the user's browser — and a single app may use all three. The framework defines one adapter contract and routes work to the cheapest capable model.

| Location | How | Good for | Trade-off |
| --- | --- | --- | --- |
| Local GPU | vLLM / llama.cpp / candle on the host | Privacy, no per-token fees, control | Needs a GPU; you operate it (the project notes this) |
| Hosted API | OpenAI / Anthropic / OpenRouter / AI Gateway | Zero ops, best models, elastic | Per-token cost; data leaves the box; rate limits |
| In-browser | WebLLM / WebGPU (ships in ~83% of browsers) | Free classification / personalization at the edge of all | Weak on reasoning at 4-bit; device-dependent |

*Table 4 — The inference adapter has three backend families; the project explicitly anticipates both local-GPU and OpenRouter-style hosted models.*

- **One contract, many backends.** The pluggable inference contract is the `AgentProvider` (`generate / stream` + structured `Output`, §16 / §34); the low-level decode surface it wraps is the `DecodeBackend` (`complete / stream / constrain`, Appendix E.3). Local, hosted, and in-browser implementations are interchangeable; an app declares which model handles which tier.
- **Multi-model routing.** A small/cheap (often local or in-browser) model does intent classification, embeddings, and Tier-2 template-fill; a large hosted model is reserved for rare Tier-3 synthesis — with gateway-style fallback if a provider is down.
- **Ever Zero is not LangChain.** Orchestration libraries (LangChain, LlamaIndex, etc.) can be used *through* an adapter, but Ever Zero's job is *serving the web* — routing, rendering, caching, projecting — not agent orchestration. Keeping that boundary crisp is a scope decision, not an accident.


### 12.1 Rendering in the browser: the server-optional tier

The most radical option deserves its own treatment: ship a slice of the data plus a small model to the browser and render *on the device*. With WebGPU now in ~83% of browsers — and browser-native models arriving (Chrome's built-in Prompt API / Gemini Nano, the emerging `window.ai`) — a visitor may not need to hit the server at all for subsequent views.

- **How it works.** On first load, Ever Zero ships the route manifest, the relevant data slice, the component kit, and a pointer to an in-browser model (loaded via WebLLM, or the browser's built-in one). Further navigation, filtering, and personalization render client-side, with no round trip. This client tier is policy-gated like every other (§58): it activates only when the route / output-mode opts in and a client runtime (WebGPU / WebLLM or the browser Prompt API) is detected; otherwise the request falls back to the edge.
- **Why it's powerful.** Zero per-request server cost and zero origin latency; fully private (data and prompts never leave the device); works offline; and it scales infinitely because every visitor brings their own compute.
- **What it's good for.** Personalization, classification, and re-rendering known components over already-shipped data — essentially Tier-2 template-fill, moved to the client. Heavy Tier-3 synthesis stays on the server.
- **The trade-offs.** Small 4-bit models reason less well; speed varies by device; and the first load ships more bytes (model + data). So it is a *progressive enhancement* — capable devices render locally, everyone else falls back to the edge — and the policy gate, not just device capability, decides whether client execution is permitted for a given output.

> **[KEY] A fourth place to render**
> 
> The client joins the tier story: a request can be served from cache (edge), template-filled (edge/server), synthesized (server), or — when the device is capable — rendered entirely *in the browser* from a shipped data slice. The server becomes optional, not mandatory. This is unique to model-as-renderer; a page-tree framework cannot move its server onto the client.


## 13. Data grounding and the data repo

Grounding is what separates Ever Zero from a hallucination engine — and the data repo is where Ever Zero's biggest bet lives: you do not build an app, you commit a repo of content plus a little intent, and the framework does the rest.

> **[KEY] The wedge**
> 
> Other frameworks make you *build an app* — you write React/Next/Astro code. Ever Zero makes you *describe a repo*: drop your content into a Git repo with light conventions, and Ever Zero grounds on it, generates the initial components, writes them back, indexes it for retrieval, and serves humans and agents from it. **Convention over code.**

Do *not* treat everything as RAG. A small, hot, structural slice (site config, navigation, a collection's items) is **loaded directly into context**; a large corpus is **served via retrieval (RAG)** only when its size demands it. As §13.1 shows, that split is simply a folder's declared `use:` — `collection` data is context-loaded for routing and rendering; `rag` data is indexed for retrieval.


### 13.1 The data repo: structure by convention

The repo *is* the site. There is no `src/` of application code and no wrapper `data/` folder — content folders sit at the repo root, and Ever Zero infers what each one is. Marker files are optional overrides, never required boilerplate.

```
acme-careers/              # the repo IS the site — content + intent, no app code
  ever.yml                 # root config (also .ever.yml | ever.json | .ever.json | ever)
  jobs/                    # a content folder...
    ever.yml               #   ...optional marker: use=collection, route=/jobs
    senior-rust.md         #   one entity per file (front-matter + body)
  docs/
    .ever.yml              # marker: use=rag (indexed for retrieval, not routed)
    handbook.md
  media/                   # zero-config: a folder of images -> inferred as assets
  .ever/                   # framework-managed (committed, reviewable) — NOT your data
    instructions.md        #   the agent's standing instructions
    state.json             #   learned preferences, A/B outcomes
    skills/                #   SKILL.md folders — the Agent's know-how (open format, §16b)
    memory/                #   the Agent's durable recall (memory-tool interface, §16b)
    kit/                   #   the component kit Ever Zero generated/curated (see 9.2)
    journal/               #   the replayable history of teaching prompts (§38.1)
    evals/                 #   golden snapshots + rubrics
```
*Figure 6 — An Ever Zero repo. Domain folders at the root; a `.ever/` folder for everything the framework owns and writes back.*

- **Zero-config first.** Ever Zero infers a folder's role from its contents — front-matter `.md` → a routed *collection*, prose/PDFs → a *rag* corpus **by default, or a routed collection if an item schema is present or inferable** (e.g. a folder of job PDFs becomes a routed `jobs/` collection via schema-first extraction, §24.3), images → *assets*. Most folders need no marker at all.
- **Markers override inference.** Any of `ever.yml` / `.ever.yml` / `.ever.json` / `ever` / `.ever` (with or without the leading dot — all equal) inside a folder declares `use:` (collection | rag | assets | singleton | ignore), `route:`, an item `schema:`, and an optional natural-language `describe:` the model reads as guidance.
- **Root `ever.yml`** holds global settings — models per tier, cache, brand, default route base, improvement policy. (This is the old `everfile`, renamed.)
- **`.ever/` is the framework's folder.** Committed and reviewable, but clearly not your data: the agent's `instructions.md` and `state.json`, the generated `kit/`, and `evals/`. This is where self-improvement (§14) writes back.

> **[WARN] Two naming rules worth pinning down**
> 
> **Collision:** a file and a directory can't share a name, so where the `.ever/` *folder* lives (the repo root) the root *config* must use a non-colliding name — `ever.yml` is canonical; bare `.ever` as a *file* is only used inside subfolders.
> 
> **Duplicates & format:** if two accepted config names appear in one folder, Ever Zero fails fast rather than guessing. Extensionless `.ever` / `ever` is parsed as YAML — and since YAML is a JSON superset, one parser handles every variant.

- **Data-version = cache truth.** A content hash of the repo is the `dataVersion` that keys and invalidates the cache (§10); a `git push` refreshes the site — no redeploy.
- **Agent state lives in `.ever/`.** Instructions, learned improvements, and state are versioned with the repo, so any runtime can pick it up and continue — self-improvement is portable.
- **Capabilities become actions.** A folder/marker can declare capabilities — an owner's WhatsApp, a booking integration — which the model surfaces as actions (tools) the framework executes under controlled auth, not just static UI.
- **Skills and memory are facts too.** `SKILL.md` recipes and the memory directory are committed under `.ever/` (`skills/`, `memory/`), so the Agent's know-how and recall travel with the repo — portable, like state (§16b).
- **Warm vs. request-time.** Embeddings/indices build at warm; retrieval and context assembly happen per request within a token budget.

> **[KEY] Grounding is the correctness contract**
> 
> Ever Zero's promise is "generated, but true." Output is a projection of real, versioned data — never an unverified model assertion. When the model lacks grounding for a claim, the correct behavior is to omit or defer, not invent.


## 14. The self-improvement loop

The most distinctive — and most dangerous — idea in the project: the site improves itself. Even when the data is unchanged, the agent periodically reviews what it produced and improves *how* it generates, and those improvements persist in the repo so they compound.

In the project's words, this is "a self-improvement agent that runs this whole thing": it gets access to the data, reviews what it produced, considers what modern improvements exist, and updates the generation — without a human touching it. The agent's evolving instructions and state are kept in the data (or template) repo, so the improvement is durable and portable.

The same loop also runs at **genesis**. From minimal initial data — a handful of `content/` files, brand tokens, one or two intents — an offline pass derives a *seed IA*: the small set of routes the data obviously implies (a directory index, a few entity pages), committed to `.ever/` as a route manifest. "Start from almost nothing" is therefore not a separate bootstrap step but the first turn of this same loop, before any traffic exists. From there the loop's job widens: not only *how* the site generates, but *what routes exist and how they are organised.*

> **Figure (layered):**
>
> - **Observe** — Engagement, errors, latency, eval scores, user signals -> telemetry.
> - **Review** — An offline agent compares outputs to goals and current best practice.
> - **Propose** — Edits across route set, IA, pages, islands, content & rendering — or the model.
> - **Gate** — Golden-snapshot evals + A/B; reject regressions; safety invariants hold.
> - **Commit** — Versioned write to the repo; reversible; optional human approval.

*Figure 7 — The self-improvement loop. Every change is eval-gated, versioned, and reversible — improvement never overrides determinism or safety.*


#### What the loop may propose — the flexible dimensions

"Improves itself" is broader than tuning prompts and cache policy. Reading all data + demand + traffic + evals, the loop proposes changes across the dimensions that actually shape a site:

- **The route set / URL structure** — add demand-synthesised routes (§8.1) for what users tried to reach, and retire dead ones.
- **Information architecture & internal linking** — re-derive the site's semantic structure as a knowledge graph of entity/topic relationships rather than a frozen folder tree; modern "Deep Agents" do exactly this by scanning the whole corpus for orphan pages and contextual gaps (clickrank.ai/site-structure).
- **Page composition** — which sections a page carries and in what order.
- **Island / component selection & promotion** — which interactive islands a route uses, and when a recurring shape is promoted into the kit (§9.2).
- **Content** — fill gaps surfaced by unmet demand and correct stale or low-faithfulness claims (the latter always as a reviewed data diff, below).
- **Rendering & performance** — tier assignment, the prebake set, and cache policy.

> **[KEY] Bounded autonomy over shape, not truth**
> 
> Broadening the scope does not loosen the safety stance — it sharpens where the line sits. The loop may now *propose* changes to the site's **shape** — routes, IA, layout, island choice, rendering — precisely because each is eval-gated, preview-rendered, versioned, and reversible. But changing **what a page asserts about the data** is never the loop acting alone; it remains a reviewed data diff (preserving the §52 invariant) even as route and IA growth are explicitly authorised. The arc, in one line: **seed IA → demand-synthesised routes → continuous re-research** — shape grows under a gate; truth changes only under review.

> **[RISK] Promise vs. peril**
> 
> No framework offers a built-in improvement loop — this is real differentiation. But auto-modifying a production site is hazardous: it must be opt-in, eval-gated, fully versioned for instant rollback, and forbidden from touching the safety/determinism layer. Ship it as a reviewed pull-request flow first; graduate to autonomous only where evals are trustworthy.


## 15. The process model: the Nginx/Apache of the AI web

A useful mental model from the project: just as Apache hosts a module that renders pages, or Nginx fronts an app server, Ever Zero is a host process that provides the networking and caching machinery and hosts a *renderer* — the model + DSL + grounding.

This separation — *transport/cache/policy* on one side, *render* on the other — is the architectural seam that makes Ever Zero modular and portable. The host owns HTTP/HTTPS/WS termination, TLS, routing, the two-layer cache, sandboxing, observability, and process/lifecycle management. The renderer is pluggable: swap the inference backend the way you swap an Apache module or an Nginx upstream.

> **Figure:** [ Host (net · cache · routing · sandbox) ] ↔ [ Renderer (model · DSL · grounding) ]

*Figure 8 — Ever Zero's process model: a stable host shell around a pluggable render core, mirroring the web-server/module pattern.*

- **Single-machine.** Host + local model on one box with a GPU — the simplest deployment.
- **Edge fleet + central inference.** Ever Zero host nodes at the edge (cache, routing, projection) calling a central or hosted model — most requests resolved at the edge.
- **Serverless.** Host as a function (e.g. Fluid Compute) with a hosted model and edge KV cache.


### 15.1 Low-level internals: connections, streaming, and the wire

One level below the architecture: an Ever Zero host is, concretely, an async network server with a cache in front of an inference tier. Its performance properties come from how it handles connections, streaming, and concurrency at the socket level.

- **Connection handling.** The host accepts HTTP/1.1 keep-alive, HTTP/2, and HTTP/3 on an async runtime (tokio in Rust, uvloop/ASGI in Python, libuv in Node). Inference never blocks the event loop — it is awaited as a future or offloaded to a model worker / remote endpoint — so one host serves thousands of concurrent connections while a handful of generations are in flight.
- **The cache is a network citizen.** L1/L2 sit in the request path *before* the inference tier (often a separate process or machine). A hit is a sub-millisecond-to-low-ms lookup; only misses traverse to inference. This is precisely why average latency tracks the cache, not the model.
- **Streaming over the wire.** Responses use chunked transfer / SSE / WebSocket. A Tier-3 generation is piped token -> DSL node -> projected HTML fragment and flushed to the socket as produced (the parse-and-heal pattern), so first bytes arrive in ~200 ms even when full generation takes seconds. Client backpressure is propagated to bound buffers and, if needed, pause generation.
- **Single-flight + batching.** Concurrent identical misses are coalesced (single-flight), so a cache stampede triggers one shared generation, not N. Template-fill calls are micro-batched to the model, because batch size is the dominant cost lever (batch-1 can be 50–100x worse per token than batched).
- **Cold start.** The first-ever request to a route is the worst case; Tier-0 prebake at warm plus a kept-warm/pooled model server removes it from the hot path; adapters reuse connections to the inference tier.

This is where language choice bites: a Rust host gives predictable tail latency (no GC pauses) and the tightest control over buffers and backpressure — the reason §19 positions Rust as the performance host even when generation happens elsewhere.


### 15.2 Observability and debugging the generated web

A non-deterministic site is only operable if every response is explainable after the fact. Ever Zero records the full provenance of each generation, so production issues are reproducible rather than mysterious.

- **Generation trace.** Each response stores its inputs — resolved intent, grounding snapshot, data/model/kit versions, seed, tier, cache hit/miss — so it can be replayed exactly.
- **Provenance on every claim.** Output carries (internally) the data sources it drew from, enabling "why did it say this?" answers and faithfulness audits.
- **Tier & cache analytics.** Live dashboards show hit-rates, tier distribution, promotion events, and the cost/latency budget (§25) — the operator sees exactly where money and milliseconds go.
- **Anomaly detection.** Spikes in Tier-3 rate, eval-score drops, or injection-pattern matches alert before users are affected.
- **Time-travel debugging.** Because generations are versioned and replayable, a bad response is reproduced offline against the exact data and model that produced it.


### 15.3 Deployment targets: run Ever Zero anywhere

Because Ever Zero is a runtime wrapped around a model with a clean seam, *where* it runs is a packaging concern, not an architectural one. One Ever Zero app — the same data repo, protocol (§16), and component kit — targets four classes of host through thin adapters, much as Next.js targets Node, Vercel's build-output API, and Workers through adapters today.

The `0` CLI renders **local previews** (`0 dev`, §62), but the deployed target **watches the data repo** and re-renders automatically on every commit — local preview and remote serving are distinct roles, not one machine. Each target below notes the watch transport it uses.

- **a) Ever Zero (ever.co).** The first-party managed platform (§22): push the repo and get edge-served Tier-0/1, a hosted or bring-your-own model, the self-improvement loop, and traffic capture wired in by default — and the platform **watches the data repo as its GitHub App**, so a commit re-renders the affected routes (on-demand revalidation) or re-bakes the Tier-0 head (build), with **no Deploy-Hook URL to wire by hand**. The 'Vercel for Ever Zero' path — zero-config, and the only target where every loop is on out of the box.
- **b) Vercel.** Ever Zero emits a Build Output API bundle and runs its server on Vercel Functions (Fluid Compute — full Node, reused instances, low cold-start). Prebaked routes ship as static output, Tier-1 uses ISR / the data cache, and the traffic signal comes from Vercel analytics or Ever Zero's own log. The deployed project is git-bound to one repo, so the **separate data repo watches via a GitHub `push` webhook** → an Ever Zero revalidation route (`revalidatePath` / `revalidateTag`, on-demand ISR — re-render, no rebuild) for content changes, or a **Vercel Deploy Hook** (`POST` to the project's hook URL) when a structural change needs a new build. (Yes — you can deploy the Next.js alternative to Vercel.)
- **c) Cloudflare.** Ever Zero runs as a Worker, with Static Assets serving Tier-0 and **Workers KV** holding the Tier-1 / ISR cache and the semantic cache (§10). This is the target where traffic-aware prebake (§8.1) can read **Cloudflare zone analytics at deploy** directly — the model vinext's TPR proved out (a custom domain and a Zone-Analytics token are required; `*.workers.dev` has no zone analytics). The Worker's own webhook receiver catches the data-repo `push` and invalidates the KV cache for the affected keys, re-rendering in place.
- **d) Any VPS / instance / container / k8s.** A plain long-running process — the Nginx/Apache analogy of §15 — behind any reverse proxy, in Docker or a Kubernetes Deployment, with the cache in Redis / SQLite / disk and traffic from the runtime's own log. The runtime's own webhook receiver catches the data-repo `push` and invalidates the Redis / disk cache for the affected keys, re-rendering in place. No vendor required: the OSS escape hatch that keeps the framework honest.

Crucially, the traffic signal and the prebake decision (§8.1) belong to the runtime, not the platform — they travel with the repo. Traffic-aware prebake is therefore not a Cloudflare feature you forfeit when you leave; it is an Ever Zero feature that *uses* Cloudflare's analytics when present and the runtime's own log otherwise. The cache and the self-improvement loop are portable for the same reason: the model and the data repo are the asset, and the host is swappable. The **data-repo watch** is likewise a runtime feature, not a platform lock-in: it uses Vercel Deploy Hooks / ever.co's GitHub App where present and the runtime's own webhook receiver otherwise, and the decision of *which* tier to re-run is identical on every target.

> **Portable along two axes**
> 
> An Ever Zero app moves across deploy targets (this section) and across language runtimes — TypeScript, Python, Rust (Part IV) — at once. The protocol (§16) is what guarantees the same repo behaves identically on a Worker in TypeScript and on a VPS in Rust.


### 15.4 Data-repo change → re-render (tier-aware, not a full rebuild)

The deployed target watches the data repo and chooses the **cheapest re-render path per change** — it does not blindly rebuild. The trigger is the data repo's GitHub `push` webhook, whose payload carries the added / modified / removed file list, so the watcher can compute exactly which routes a diff touches. It then classifies the diff and picks a tier-aware action, mirroring the render tiers of §8:

| Change class | Action | Tier |
| --- | --- | --- |
| Content-only change to existing routes | on-demand revalidation — revalidateTag by data key / revalidatePath by route; re-render only the affected routes on next request, globally, no build, no redeploy | Tier-1 / ISR (the default, common case) |
| Structural change (new routes, kit / ever.yml / instructions / skills, or a hot-set shift in the committed traffic summary) | fire a Vercel Deploy Hook (POST) — or ever.co's equivalent — to re-run the build step and re-bake the Tier-0 head | Tier-0 (reserved for changes that genuinely need a new immutable artifact) |

*Table 39 — The data-repo watcher's decision table. Invalidation keys off the data version already in the cache key (§10), so a stale tag is precise, not a blanket purge.*

Because Ever Zero emits its own Build-Output-API bundle (`ever.output/`, §62), on Vercel it owns its **revalidation endpoint via the Build Output API's ISR support** rather than relying on a Next.js app — the same custom-solution path Vercel documents for non-Next frameworks. The watch edge is a thin adapter per deploy target (§15.3): a GitHub `push` webhook on Vercel/VPS, ever.co's native GitHub App, or the Worker's own receiver — same decision logic, different transport.

> **Two secrets to guard**
> 
> The revalidation route is guarded by a secret / `BYPASS_TOKEN` so only an authenticated push can purge a tag; the Deploy-Hook URL is itself a secret (treat it as a revocable token, no other auth needed). Both live outside the data repo, never committed alongside the content they protect.

Because the seam is clean, the same conceptual architecture is implementable in three languages over their native servers — which is the subject of Part IV.

