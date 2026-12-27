---
title: Part XXII · The Whole Machine
sidebar_position: 31
description: "The earlier parts defined the pieces one at a time: a request pipeline (§7), four render tiers (§8), a two-layer cache (§10), a data repo (§13), a self-imp"
format: md
---

# Part XXII · The Whole Machine

## 75. How it all connects

The earlier parts defined the pieces one at a time: a request pipeline (§7), four render tiers (§8), a two-layer cache (§10), a data repo (§13), a self-improvement loop (§14), a plugin kernel (§31), seven swappable layers (§34–§37), and a stack diagram (§49). Each is sound in isolation. This chapter answers the question the design has been circling: *how do they run as one machine?* The trick to holding Zero in your head is to stop thinking about it as boxes and start thinking about it on two axes at once — **when** things happen (three distinct times, with different work at each) and **where** a single request goes (one path, naming the provider that fires at every step). Get those two right and the interlock — kernel, runtime, Agent, transformer, renderer, cache, self-improvement — falls out as the obvious consequence.

> **[KEY] The one-sentence mental model**
> 
> The **kernel** wires the providers once at boot; the **runtime** orchestrates every request through a fixed pipeline; the **Agent** renders only on a miss; the **cache and promotion loop** make sure that miss is paid at most once; and the **self-improvement loop** writes what it learned back into the repo — so the next boot starts smarter. Everything else is which provider got plugged into which socket.


### 75.1 Three times things happen

The single biggest source of confusion about a generative framework is conflating *build*, *request*, and *deploy* — because in a page-tree framework like Next.js they blur together (the build renders pages, the deploy ships them, a request just fetches). Zero separates them cleanly, because the expensive operation is generation, and you want as little of it as possible on the hot path. Three times, three different jobs, three different sets of providers firing.

| Time | Trigger | What runs | Providers that fire | Output |
| --- | --- | --- | --- | --- |
| **Build / warm** | `0 build`, a process warm, or a deploy | Vite + Oxc compile; kit compile; embed/index; prebake the head of the demand curve | Transformer (Oxc), RenderEngine, GroundingProvider, GitProvider (read), CacheProvider (write) | Tier-0 set + indices + warm caches |
| **Request** | A human GET or an agent MCP call | route → ground → cache → (miss) Agent → tier → project → serve → persist | Interface, runtime, GroundingProvider, CacheProvider, AgentProvider, Transformer, RenderEngine | A projected response + a cache write + telemetry |
| **Deploy** | `0 deploy` / `/deploy` | Package the build-output for one target; map tiers to that target's primitives | DeployTarget (Nitro preset), CacheProvider (driver choice), AuthProvider | A running host on Vercel / CF / Node / Bun / Deno / Docker |

**Build / warm time — make the rare path rarer.** This is the only time the *substrate* compiler runs. Vite 8 (Rolldown + Oxc) bundles the framework and the chosen plugins; the same Oxc transformer behind the `Transformer` provider (§9.3) compiles the component kit from `.ever/kit/` into renderable modules. The `GroundingProvider` reads the data repo through the `GitProvider` and builds embeddings and retrieval indices for any `use: rag` folder (§13.1) — this is the work §13's "embeddings build at warm" refers to. Then the **prebaker** reads the committed traffic summary under `.ever/` (§8.1), ranks routes by demand, and generates only the Tier-0 head — seconds of work on a 100k-page catalogue, not a 30-minute full render. The crucial discipline: build reads *committed* data and *committed* traffic, never the live database, so a build is reproducible from the repo alone. Warm time is the cheaper sibling of build time — a cold process re-derives indices and the Tier-0 set into memory/edge KV without a full rebuild, which is what removes cold-start from the request path (§15.1).

**Request time — the pipeline of §7, now with providers named.** Every request, human or agent, runs the same eight stages (ingress, resolve, ground, cache, generate, validate, project, persist). The discipline that makes this affordable is the ordering: stages 1–4 and 7–8 are cheap and deterministic, and only stage 5 ever touches the Agent — and only on a cache miss. What N.2 adds to §7 is *which provider owns each stage*, and the observation that the human and agent paths are the **same** pipeline diverging only at ingress (which Interface contribution received the bytes) and projection (which audience the same plan is lowered for).

**Deploy time — Nitro presets, and nothing architectural.** Deploy is deliberately the least interesting of the three (§15.3): "where it runs is a packaging concern, not an architectural one." The `DeployTarget` provider is a Nitro v3 preset that maps the build-output contract onto one host's primitives — Tier-0 to Vercel static output or Cloudflare Static Assets, Tier-1's two-layer cache to ISR / Workers KV / Redis / disk via the `CacheProvider`'s unstorage driver, and the request pipeline to Functions / Workers / a long-running process. Because the **traffic signal and the prebake decision live in the runtime, not the platform**, traffic-aware prebake and the self-improvement loop travel with the repo to every target — they are Zero features that *use* a host's analytics when present, not host features you forfeit by leaving (§8.1, §15.3).

> **Why the separation is load-bearing**
> 
> A page-tree framework renders at build and serves at request, so its build time grows with page count and its request time is a fetch. Zero inverts both: build time grows with the *hot set* (the power law caps it), and request time is a cache lookup that *decays toward Tier-0* as traffic teaches the framework its own shape (§8). The three times are not an implementation detail — they are the reason Zero can be generative and still feel like SSG.


### 75.2 One request, every layer — two traces

Here is the connective tissue made concrete: a single human `GET /jobs?team=robotics` and a single agent `tools/call list_jobs(team: "robotics")`, each traced through every band of the §49 stack, naming the provider that fires at each step. They enter through different Interface contributions and they leave projected for different audiences — but between ingress and projection they are *the same request*, resolving to the same intent, the same grounding, the same cache key family, the same UI plan / IR. That convergence is the bi-modal thesis (§3) reduced to a code path.

```
                          0 CLI · KERNEL (booted once — providers already resolved)
                          ───────────────────────────────────────────────────────
  HUMAN                                                  AGENT
  GET /jobs?team=robotics                                tools/call list_jobs{team:"robotics"}
      │                                                      │
  ┌───▼──────────────── INTERFACE (contributions, §36) ─────▼───┐
  │  kit-html / proto-rest receives                proto-mcp receives the JSON-RPC call,    │
  │  the GET, Accept: text/html                    maps the tool to the same typed intent   │
  └───┬──────────────────────────────────────────────────────┬─┘
      └───────────────────────────► same intent ◄─────────────┘
                                       │
  ┌────────────────────────────── RUNTIME (the only fixed band, §7) ───────────────────────┐
  │  RESOLVE   classify audience (human-html | agent-json) + visitorClass; normalize        │
  │            "/jobs?team=robotics" → intent{ collection: jobs, filter: team=robotics }     │
  │  GROUND    GroundingProvider: context-load the jobs collection slice + RAG if needed;    │
  │            GitProvider (git-github) reads the tree at HEAD → dataVersion hash             │
  │  CACHE     CacheProvider: key = hash(route, intent, AUDIENCE, visitorClass, dataVersion, │
  │            modelVersion, kitVersion). L1 exact → L2 semantic.                            │
  │            ── the two traces share every key field EXCEPT audience ──                    │
  └───────────────────────────────────────┬─────────────────────────────────────────────────┘
            HIT ──────────────► project (skip the Agent entirely — the fast path)
            MISS │
  ┌──────────────▼─────────────── AGENT (provider, §34) ───────────────────────────────────┐
  │  AgentProvider (provider-ai-sdk): plan→act→observe over the grounding; the render-time   │
  │  loop may load Skills, read/write Memory, and fire tools (a DataSource query, a declared  │
  │  action) under the policy gate (§16b). Ends in a structured Output —                      │
  │  ONE UI plan / IR (json-render catalog), tier chosen by route policy:                    │
  │    Tier 2  constrained template-fill into JobsBoard  (most misses)                       │
  │    Tier 3  novel synthesis; if it emits TS/JSX → Transformer (Oxc) compiles it           │
  └──────────────┬─────────────────────────────────────────────────────────────────────────┘
                 │  VALIDATE  schema-check the IR (Zod); repair or fall back to a safe kit template
  ┌──────────────▼─────────────── PROJECT (RenderEngine, §36 seam) ─────────────────────────┐
  │  ONE plan, lowered for the audience that asked:                                          │
  │   HUMAN → RenderEngine lowers IR → Solid signal islands → inert HTML + CSP/Trusted Types │
  │   AGENT → same IR projected to JSON (MCP tool result) / Markdown (Accept: text/markdown) │
  └──────────────┬─────────────────────────────────────────────────────────────────────────┘
                 │  PERSIST   stream to caller; CacheProvider.set(key) (Tier-3 result → Tier-1);
                 │            telemetry.record(intent, tier, cost) → feeds §8.1 + §14
  ┌──────────────▼─────────────── DELIVERY (provider, §37) ─────────────────────────────────┐
  │  DeployTarget serves the stream; edge KV / ISR holds the new cache entry for the next    │
  │  caller of EITHER audience.                                                              │
  └──────────────────────────────────────────────────────────────────────────────────────────┘
```

Read that as one story. The kernel did its work *before* either request arrived — it already resolved `provider-ai-sdk` as the `AgentProvider`, `git-github` as the `GitProvider`, json-render as the `RenderEngine`, Oxc as the `Transformer`, and the unstorage driver as the `CacheProvider` (§75.2). So neither trace ever asks "which Git host?" or "which model?"; the runtime only ever talks to the resolved interface. The two paths share the resolve, ground, and cache stages bit-for-bit — same intent, same grounding snapshot, same `dataVersion` — and the cache key differs in exactly **one** field, `audience`. That is why an agent's `list_jobs` and a human's `/jobs` can warm each other's neighbours in the cache, and why a Tier-3 synthesis paid once is reused for both audiences thereafter as Tier-1. The single point where they truly diverge is the last lowering: the RenderEngine emits Solid-hydrated inert HTML for the human and projects the *same IR* to JSON/Markdown for the agent. One plan, four projections — HTML for humans, JSON/MCP and Markdown for agents, and an MCP-Apps ui:// resource for agent hosts (§3, §36) — not four renderers.

> **[KEY] The agent path is the human path minus the lowering**
> 
> An MCP `tools/call` is not a second pipeline bolted on. It is the human GET with a different doormat (proto-mcp instead of proto-rest) and a different exit ramp (JSON instead of HTML). Everything load-bearing — intent resolution, grounding, the cache key family, the Agent, the IR — is shared. This is what "humans and agents from one core" means operationally: you do not maintain two backends, you maintain one and project it twice.


### 75.3 How the pieces interlock

With the temporal axis (§75.1) and the spatial trace (§75.2) in hand, the interlock is just naming who hands what to whom. Five couplings hold the system together.

- **The kernel resolves providers once; the runtime never re-decides.** At boot the kernel (§31) runs its config waterfall, deep-merges plugin contributions with `ever.yml`, and fires the first/bail `:resolve` hooks so that exactly one implementation wins each provider socket — one `AgentProvider`, one `GitProvider`, one `Transformer`, one `RenderEngine`, one `CacheProvider`, one `DeployTarget` — while contributions (protocols, middleware, exporters) all accumulate (§32). The runtime then holds typed tokens, not vendor names. This is why §75.2's trace never branches on a vendor: the branching already happened, once, at boot.

- **The runtime orchestrates; it owns no policy of its own.** The fixed band (§7) is a conductor. It classifies audience, resolves intent, calls the `GroundingProvider`, consults the `CacheProvider`, and — only on a miss — invokes the `AgentProvider`. It decides *order* (cache before model, the whole game of §7) and *budget* (single-flight, tier ceilings), but it delegates every *capability* to a provider. Swap any provider and the orchestration is byte-identical (§42).

- **The Agent renders; the transformer compiles Tier-3; the renderer lowers the IR.** These three are a relay, not a stack of equals. The `AgentProvider` produces a *plan* (the json-render IR) — for Tier-2 by constrained template-fill, for Tier-3 by synthesis. If a Tier-3 plan contains genuinely novel code (TS/JSX), the `Transformer` (Oxc) compiles it to browser-safe JS once, and the compiled artifact is cached so it is never recompiled on the hot path (§9.3). The `RenderEngine` then *lowers* the finished IR to the audience's surface — Solid islands → inert HTML for humans, JSON/Markdown for agents (§36, §58). The Agent decides *what*; the renderer decides *how it is expressed*; the transformer is only the escape hatch when "what" includes real code.

- **The cache + promotion loop close the loop on cost.** A Tier-3 synthesis is written to cache as it streams (§10), instantly becoming Tier-1 for identical intents of *either* audience. If the same request *shape* recurs, the promotion loop distils a reusable template (future hits become Tier-2), and stable high-traffic routes are prebaked at the next warm (Tier-0). Cost and latency therefore decay as the site is used (§8) — the loop runs *between* request time and the next build time, which is exactly why the two are separated (§75.1).

- **Self-improvement writes back to the repo.** The slowest loop runs offline (§14): an agent reviews telemetry against goals, proposes edits to prompts, the kit, or cache policy, gates them on golden evals (§9.1), and commits the survivors to `.ever/` — instructions, the grown kit, updated state. Because that write lands in the data repo, the *next* build/warm picks it up automatically (§75.4). The loop's output is the next loop's input. This is the longest arc in the system and the reason "the site improves itself" is a durable property and not a one-shot trick.

> **Three loops, three clocks**
> 
> Zero runs three feedback loops at three timescales, and keeping them distinct is the key to reasoning about it. **Per request:** cache-or-generate, milliseconds. **Across requests:** promotion (Tier 3→1→2→0), minutes to a deploy cycle, driven by traffic. **Across deploys:** self-improvement, hours to days, gated and committed to the repo. Each faster loop feeds the slower one its signal; each slower loop hands the faster one a cheaper starting point.


### 75.4 The data repo is the bus that connects everything

The deepest reason the pieces cohere is that they all read from and write to **one shared artifact**: the Git data repo, with `ever.yml` at its root and a framework-owned `.ever/` folder beside the content (§13.1). The repo is not just where content lives — it is the **integration bus**. Code is never stored there (the data repo is facts only; generated code is cached *outside*), and config is declarative YAML, never `ever.config.ts`. Everything that one part of the system learns, it leaves in the repo for the others to find.

Trace one fact through all three times to see the bus at work:

```
ever.yml          → KERNEL reads it at boot to resolve providers (git: github,
                    model: <gateway string>, deploy: vercel, cache driver, tiers,
                    brand, improvement policy). The model can also read it to reason
                    about installed capabilities BEFORE one is added.

content folders   → GROUNDING reads them at WARM (build indices) and at REQUEST
  jobs/*.md         (context-load the hot slice). A content hash = dataVersion,
                    the cache-truth field (§10): a `git push` recomputes it and
                    invalidates exactly the affected keys — no redeploy (§13.1).

.ever/
  instructions.md → AGENT reads at request time as standing guidance; SELF-IMPROVE
                    rewrites it offline (§14).
  state.json      → learned preferences + A/B outcomes; read by the Agent, written
                    by the loop.
  kit/            → TRANSFORMER (Oxc) compiles it at WARM into the RenderEngine's
                    components; SELF-IMPROVE promotes invented Tier-3 components
                    into it (§9.2) — an ad-hoc render graduates into the frozen kit.
  journal/        → the replayable teaching history (§38.1); `0 replay` re-applies it.
  evals/          → golden snapshots + rubrics; the CI gate for every change (§9.1)
                    and the eval budget the loop spends most on the hottest routes.
  traffic summary → written by the RUNTIME on a schedule (§8.1); read by the PREBAKER
                    at the next WARM to bake the demand head. Demand becomes diffable
                    Git history.
```

Notice that every arrow either *reads at build/warm* or *reads at request* or *writes back* — the same three times of §75.1, now seen from the data's point of view. The kernel reads `ever.yml` once at boot. Grounding reads content twice (indexed at warm, sliced at request). The Agent reads `.ever/instructions.md` and `state.json` every request. The runtime writes traffic on a schedule; the self-improvement loop writes instructions, state, and the kit offline; the prebaker reads traffic at the next warm. Because every cross-component handoff goes *through committed files*, the whole system is portable (any runtime can pick up a repo and continue — §13), auditable (every change is a diff), and reversible (a bad release is a `git revert` plus a config pin of the previous data/model/kit triple — §10, §51). The repo is what lets the three loops of §75.3 hand work to each other without any of them holding a private, unrecoverable in-memory state.

> **[KEY] Why "facts only, code outside" is the keystone**
> 
> If generated code lived in the data repo, every render would mutate your source of truth and the three times would re-entangle — build, request, and self-improvement would all be writing code into the same tree, and reproducibility would die. Keeping the repo to *facts plus framework state*, with generated code cached *outside* and keyed by dataVersion/modelVersion/kitVersion, is precisely what keeps the loops independent and the bus clean. The repo records *what is true and what was learned*; the cache holds *what was rendered*; the two never contaminate each other.


### 75.5 The whole machine, in one breath

Boot: the kernel loads plugins and resolves one provider per socket from `ever.yml`. Build/warm: Vite + Oxc compile the framework and the kit, grounding indexes the data, the prebaker bakes the demand head from committed traffic. A request arrives — human GET or agent MCP, same pipeline — resolves to an intent, grounds against the repo, optionally loads skills/memory and runs a budgeted tool loop (§16b), and hits the cache; on the rare miss the Agent renders one IR, the transformer compiles any real code, the renderer lowers the plan for the asking audience, and the result streams out *and* into the cache, decaying the next identical request toward Tier-0. On a schedule the runtime commits traffic back to `.ever/`; offline, the self-improvement loop reviews, gates, and commits better instructions and a richer kit. The next boot starts from that improved repo. The fixed substrate (Vite + Nitro + the kernel) never moved; every vendor was a provider plugged in once; and the data repo carried every fact and every lesson between the three times. That is how it all connects — not as boxes, but as three loops turning at three speeds over one shared repo.

> **[KEY] A self-building brain vs. a one-shot AI prebuild**
> 
> One-shot generators produce a site **once** from a prompt and then have no standing memory of who visited, what they failed to find, or whether their claims held up; improving such a site means regenerating it from scratch. Zero is the website *as* an always-on brain that holds the full, versioned context — data + demand + traffic + evals + journal — and edits the live site incrementally and safely: it accretes routes as demand reveals them (§8.1) and re-researches itself as data and best practice move (§14). The site is never "done."

