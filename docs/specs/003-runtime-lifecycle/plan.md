# Implementation Plan: Runtime: request lifecycle, render tiers, cache

**Spec**: ./spec.md · **Repo**: ever

> Scope: the fixed orchestration band (`packages/runtime`) that serves every Ever Zero request
> through one ordered pipeline — Ingress → Resolve → Ground → Cache → Generate → Validate →
> Project → Persist — plus the four render tiers, the promotion loop, and the two-layer
> exact+semantic cache. The runtime **owns only ordering, tier selection, and cache logic**;
> every capability it touches (Agent, grounding, cache store, render engine, transformer,
> deploy target) is a *resolved* provider it calls behind a typed token, never a vendor it
> imports (§75.3). The provider *contracts* live in `@ever-zero/core` (feature 002) and are
> resolved once at boot by `@ever-zero/kernel` (feature 001) — both out of scope here. Everything
> traces to the design doc (§7, §8, §8.1, §10, §11, §13, §15/§15.1/§15.2, §55, §56, §75,
> §76.5, Appendix L); nothing is invented. Genuine doc gaps are marked `[NEEDS CLARIFICATION]`.

## Technical Context

| Concern | Choice | WHY (Appendix L / design doc) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L.1 Table 34: latest LTS, above Vite 8's floor; develop on Node, deploy on Node/Bun/Deno/edge (L.5). Constitution Principle 12: the MVP ships one complete TypeScript runtime; Python/Rust deferred and MUST NOT fork the contract. |
| Server substrate | **Nitro v3 (h3 v2, web-standard Request/Response)** | Fixed substrate (Constitution Principle 8; Appendix L.1 Table 34). The runtime is the host band of §15: it owns HTTP/HTTPS/WS termination, routing, the two-layer cache, the sandbox boundary, observability, and lifecycle, around a swappable renderer. Nitro presets give Node/Bun/Deno/edge portability. Watch item L.5: v3 is beta mid-2026 (scoped risk). |
| Cache store (L1 + L2 substrate) | **`unstorage` (Nitro drivers) behind `CacheProvider`** | Appendix L.4 Table 37: one KV API across memory / FS / Redis / CF-KV; already in Nitro. §10: L1/L2 are portable across deploy targets via `CacheProvider` on unstorage. The runtime calls `CacheProvider`; the *storage driver* is out of scope (feature 010). |
| Semantic layer (L2) | **Vector lookup behind `CacheProvider`** (embeddings via the small-model tier) | §10: Layer 2 is a semantic vector cache above a similarity threshold; data-version-scoped. The doc's reference projection/cache note (§43) cites FAISS/Milvus-class vector stores; the concrete vector driver is a `CacheProvider` adapter (feature 010), not runtime-owned. [NEEDS CLARIFICATION: default similarity threshold — §10 says "conservative" but gives no number.] |
| Agent / model | **AI SDK 6 + AI Gateway behind `AgentProvider`** (hosted-first), tiered routing | Appendix L.2 Table 35: unified provider API; the Gateway adds per-request routing, failover, observability. §12/§34: one `AgentProvider` over a `DecodeBackend`; an app declares which model handles which tier (small/cheap for classify + embed + Tier-2 template-fill; large reserved for Tier-3). The runtime *reaches* the Agent only on a miss; the adapter itself is feature 007. |
| Structured output | **AI SDK 6 `Output.object` + Zod via Standard Schema** | Appendix L.2/L.3 Tables 35–36: the v6 path supports partial streaming of the object; the kit schema is Zod via Standard Schema so the validator stays swappable. The runtime *calls* validate against the kit schema; the schema/IR is owned by feature 004. |
| Render / projection (Tier-2 + lowering) | **json-render (Apache-2.0) behind `RenderEngine`; Solid default renderer** | Appendix L.3 Table 36: working catalog + streamable JSON IR + renderers. §55/§75.3: the Agent produces the json-render IR (plan); the `RenderEngine` lowers one plan to the audience surface (Solid islands → inert HTML for humans; JSON/Markdown/MCP for agents) — one plan, projected per format. The catalog/IR definition is feature 004/019. |
| Transformer (Tier-3 novel code) | **Oxc (`oxc-transform`) behind `Transformer`** | Appendix L.1 Table 34; §75.3: if a Tier-3 plan contains genuinely novel TS/JSX, the Transformer compiles it once and the artifact is cached out-of-repo so it is never recompiled on the hot path. The runtime only *invokes* the Transformer behind the policy gate (feature 016); the compile is not runtime-owned logic. |
| Observability | **OpenTelemetry** (traces/metrics) | Appendix L.4 Table 37: vendor-neutral; AI SDK and Nitro both emit OTel. §15.2: the runtime records a generation trace + tier/cache analytics per response. |
| Storage (runtime's own) | **None beyond the resolved `CacheProvider`.** The traffic artifact is written back to the **data repo** via the `GitProvider` on a schedule (§8.1); the runtime persists no private DB. | Constitution Principle 1 & 4: traffic is data, written to `.ever/traffic/` as a diffable artifact; builds reproducible from the repo alone, never reaching a production DB at build time. |
| Testing | **Vitest** (unit + contract + golden-trace replay) | Vite-native runner consistent with the Vite 8 substrate (Appendix L.1). The pipeline-order, single-flight, invalidation, link-integrity, and replay guarantees are exactly what these tests must prove (§7, §10, §11, §15.2). [NEEDS CLARIFICATION: the design doc names no specific unit-test runner; Vitest chosen for substrate consistency, not from the doc.] |
| Target / runtime profile | Host runs as a long-lived async server **or** as a function (Fluid Compute / edge) with hosted model + edge KV (§15). The runtime is pure-JS and runtime-agnostic; Oxc (native) lives in the `Transformer` provider, not the runtime core. | §15: three deployment shapes (single-machine, edge-fleet + central inference, serverless) over the same host band. Appendix L.5 native-binary caveat applies to the Transformer adapter, not the runtime. |
| Performance & constraints | Median request resolves at **Tier-0/1 in tens of ms** (edge cache lookup, no inference); inference is touched **only on a miss**; **inference never blocks the event loop** (awaited/offloaded); Tier-3 **streams** with low TTFB; concurrent identical misses are **single-flighted**. Target ≥90% of traffic at Tier-0/1; Tier-3 share is the cost curve to watch. | §7 (order is the whole game), §8 tier table latencies, §15.1 (non-blocking inference, stream-and-fill, single-flight, micro-batching, cold-start via prebake + kept-warm pool), NFR-001/002/008. |

**Key dependencies (direct, with WHY):**

- `@ever-zero/kernel` (workspace) — resolves every provider token **once at boot**; the runtime holds typed tokens, never vendor names, and never re-resolves on the request path (§75.3). Dependency direction: runtime depends on kernel + core, never the reverse.
- `@ever-zero/core` (workspace, **types only**) — the provider contracts the runtime calls: `AgentProvider`, `GroundingProvider`, `CacheProvider`, `RenderEngine`, `Transformer`, `DeployTarget` (§30, §34–§37). Imported as types so the runtime carries **no vendor dependency**.
- `unstorage` (UnJS) — the KV surface the default `CacheProvider` driver uses; the runtime depends on the *contract*, the driver is feature 010 (Appendix L.4).
- `@standard-schema/spec` + `zod` (Zod default) — to schema-check a generated plan against the kit schema at the Validate stage (Appendix L.3); the kit schema itself is owned by feature 004. The Validate stage accepts any Standard-Schema validator.
- `hookable` (UnJS) — the typed lifecycle-bus the runtime emits its `request:served` / `trace:written` / `promotion:emitted` / `route:prebake-candidate` / `cache:invalidated` events on (the TPR signal, FR-031). The same bus mechanism the kernel uses; not a vendor of a swappable capability.

> **SHIPPED-vs-PLANNED dependency note (corrected drift).** The two rows below were the plan's
> projection; the shipped `packages/runtime/package.json` does NOT carry them, and the runtime stays
> host-agnostic over web-standard `Request`/`Response` (NFR-011). They are ADDITIVE integration seams,
> not landed core dependencies (see research.md §D12 and G1):
> - ~~`nitropack` / `h3` (Nitro v3 line)~~ — **not yet a dependency.** No `src/server.ts` exists. The
>   host band's wire concerns (streaming, backpressure) are implemented over standard streams; a
>   Nitro/h3 binding is a future additive seam (tasks T061/T071). The runtime must not ASSUME a Node-
>   only host either way.
> - ~~`@opentelemetry/api`~~ — **not a dependency.** Telemetry is a vendor-neutral `Telemetry`/`Span`
>   seam (`src/trace/telemetry.ts`) defaulting to `NoopTelemetry`; an OTel exporter is a future
>   additive adapter (feature 015 / task T072), so the runtime imports no telemetry SDK (P8).

The runtime deliberately does **not** depend on: any model/Agent SDK, any vector DB, any Git host, any concrete render renderer, or any deploy target. Those are resolved providers (`AgentProvider` = AI SDK by default, `CacheProvider`, `GitProvider`, `RenderEngine`, `DeployTarget`) the kernel hands it as tokens. Baking any of them in would violate Constitution Principle 8 and §75.3 ("the runtime never re-decides … the branching already happened, once, at boot").

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The runtime writes only *facts/state* back to the repo: the rolled-up traffic artifact under `.ever/traffic/` and the generation trace are data, not code (§8.1, §15.2). Generated components and the Oxc-compiled Tier-3 artifact are cached **outside** the repo via `CacheProvider` (FR-012, §75.3). The runtime never commits code. |
| 2 | Agent is the request handler | **PASS** | The Agent (`AgentProvider`) is invoked at request time on a miss to render — never a build-time codegen step (FR-002, FR-028). The "model" is one swappable field of the Agent, reached behind a token; the runtime band (grounding, caching, projecting) is what serves the request (§7, §75.3, NFR-006). |
| 3 | Probabilistic planning, deterministic output | **PASS** | The runtime calls **Validate** on every generated plan (schema-check + faithfulness-check, repair or safe fallback; never raw — FR-009, NFR-002). It persists a replayable trace so `(intent, data-version, seed)` reproduces the projected output (FR-024, §15.2). The constrained-decoding *grammar/heal internals* are feature 009; the runtime only enforces the gate is crossed. |
| 4 | Cache-first: inference is the exception | **PASS** | The defining invariant: cache + cheap tiers are consulted **before** any large model (FR-001/FR-002). Four tiers + promotion loop are first-class from day one (FR-007/FR-013). Prebake reads only committed traffic + committed data, never a production DB (FR-016, NFR-007). |
| 5 | No hallucinated facts — everything grounded | **PASS** | Ground precedes tier selection; data is request-scoped, no cross-tenant context (FR-004). Faithfulness-check against the grounding snapshot; omit-or-defer when unsupported (FR-010, §13). Grounding data is untrusted and MUST NOT inject instructions; channels kept separate (NFR-003). The *RAG implementation* is feature 013/grounding; the runtime enforces scoping + the validate gate. |
| 6 | Sandboxed execution — no iframes, ever | **PASS (boundary)** | The runtime owns the **sandbox boundary** as part of the host band (§15) and routes any Tier-3 novel code through the Transformer **only after the policy gate clears** (feature 016) — never an iframe, ever. Projection ships inert HTML hydrated by islands (§75.3). The runtime introduces no client-side eval path and no iframe. The policy-gate internals are feature 016; the runtime calls it. |
| 7 | One source, every audience — bi-modal | **PASS** | One plan is projected per audience at the cheap **Project** stage; Resolve/Ground/Cache are shared bit-for-bit between human and agent paths, the cache key differing only in `audience`, and a synthesis paid once is reused across audiences (FR-011, FR-025, NFR-005, §55/§75). Planning (expensive, cached) is separated from projection (cheap, per-format). |
| 8 | Everything swappable except the fixed substrate | **PASS** | The runtime is the host band *around* swappable providers; it owns **only ordering + tier/cache logic** and reaches the Agent, grounding, cache, render engine, transformer, and deploy target through typed tokens, never hard-wired (FR-028, NFR-006, §75.3). Its substrate (Nitro/h3) is one of the three fixed parts; no other vendor is baked in. |
| 9 | Plugins install at runtime, never build-wired | **PASS (consumer)** | The runtime consumes providers the kernel resolved at boot from `ever.yml`; it adds nothing to the build graph and re-decides nothing per request (§75.3). Per-route cache policy and per-tier model selection are declarative `ever.yml` settings (FR-022, FR-026). |
| 10 | Self-improvement = reviewable, reversible commits | **PASS (producer of signal only)** | The runtime **only emits** telemetry + the diffable traffic artifact that feed the improvement loop (FR-014, §8.1); it does not review/propose/gate/commit (that is feature 013). It never overrides the determinism/safety layer. |
| 11 | Stable, crawlable URLs | **PASS** | Generation happens behind a stable URL space; the runtime maintains/consults a versioned **route manifest** and enforces that every emitted link resolves to a manifest-valid route, repairing or dropping dangling links (FR-019, NFR-004). Following a link runs the same pipeline (FR-020, §11). |
| 12 | TypeScript first; one spec across languages | **PASS** | The runtime ships as part of the single complete TypeScript MVP; the pipeline/tier/cache contract is authoritative and MUST NOT be forked by later Python/Rust runtimes (Constitution Principle 12). It takes on no agent-orchestration scope — its job is serving the web: routing, rendering, caching, projecting. |

**Violations / gates:** none. No principle is violated. The open items are clarifications (denial-of-wallet budget *ownership*; speculative pre-generation scope; binding-vs-illustrative latency figures; semantic threshold + TTL/cadence defaults), not constitutional conflicts — see Complexity & Risks.

## Project Structure

Real paths this feature creates in the `ever` monorepo (per §43/§65.3 layout). The runtime is one workspace package; it imports `@ever-zero/kernel` and `@ever-zero/core` (types) and nothing vendor-specific.

```
packages/
  runtime/                          # @ever-zero/runtime — the fixed orchestration band (§7, §15, §75.3)
    package.json
    src/
      index.ts                      # public surface: createRuntime(resolved) → { handle, warm, rollup }
      handle.ts                     # the fixed pipeline conductor (Listing 2): the one ordered path
      pipeline/
        ingress.ts                  # 1 · terminate HTTP/HTTPS/WS; parse URL/headers/cookies/auth
        resolve.ts                  # 2 · classify human|agent; derive intent + visitor class → RenderRequest
        ground.ts                   # 3 · call GroundingProvider (request-scoped); compute data-version hash
        cache-probe.ts              # 4 · L1 exact then L2 semantic; HIT → skip to project (the fast path)
        generate.ts                 # 5 · MISS only: select cheapest viable tier, call AgentProvider
        validate.ts                 # 6 · schema-check + faithfulness-check; repair or safe-template fallback
        project.ts                  # 7 · lower one plan to the audience surface via RenderEngine
        persist.ts                  # 8 · stream to client; write to cache; emit trace + telemetry
      cache/
        key.ts                      # cacheKey(route,intent,audience,visitorClass,dataVersion,modelVersion,kitVersion)
        two-layer.ts                # L1-exact-then-L2-semantic orchestration over a resolved CacheProvider
        policy.ts                   # per-route cache policy (exact-match-only; TTLs; shared|per-visitor namespace)
        invalidate.ts               # tag-based (data-version) + global (model/kit version) invalidation
        namespace.ts                # shared (anon/crawler) vs per-visitor namespacing; PII exclusion guard
      tiers/
        select.ts                   # pick cheapest viable tier: Tier-2 if a distilled template fits, else Tier-3
        tier0-prebake.ts            # read committed traffic artifact at warm; bake the head of the demand curve
        tier1-cached.ts             # serve prior generation; revalidate by data-version/TTL
        tier2-template-fill.ts      # constrained template-fill via the small-model tier (calls AgentProvider)
        tier3-synthesis.ts          # full synthesis; stream-and-fill (stream to first caller while caching)
        promote.ts                  # promotion loop: Tier-3 → 1 (cache) → 2 (distill template) → 0 (prebake)
        distill.ts                  # extract a reusable template from recurring Tier-3 generations
      concurrency/
        single-flight.ts            # coalesce N identical misses into one shared generation
        backpressure.ts             # bound buffers; pause generation when the client consumes slowly
        offload.ts                  # await/offload inference so it never blocks the event loop
      links/
        manifest.ts                 # consult the versioned route manifest (concrete + parameterized)
        integrity.ts                # validate every emitted link; repair or drop dangling links
      audience/
        classify.ts                 # human|agent classification + audience derivation (human-html|agent-md|…)
        visitor-class.ts            # coarse privacy-preserving bucket (locale, role, device, referrer cohort)
      tier-routing/
        model-routing.ts            # per-tier model selection (small for classify/embed/Tier-2; large for Tier-3)
      traffic/
        record.ts                   # per-route demand: counts, recency, tier hit/miss, generation cost
        rollup.ts                   # roll demand into a versioned diffable artifact written to .ever/traffic/
      trace/
        trace.ts                    # replayable generation trace (intent, snapshot, versions, seed, tier, hit/miss)
        replay.ts                   # reproduce a response from its trace
        telemetry.ts                # OpenTelemetry spans + tier/cache analytics
      budget/
        budget.ts                   # per-client/per-route budget caps → degrade to cheap-tier default (see risk)
      types.ts                      # RenderRequest, Intent, GroundingSnapshot, CacheKey, RenderPlan, RenderTier …
      errors.ts                     # RuntimeError taxonomy (validation-failed, manifest-miss, budget-exceeded …)
    test/
      pipeline-order.test.ts        # the fixed order holds; cache is probed before any model call
      fast-path.test.ts             # L1/L2 hit returns via projection with no AgentProvider invocation
      tier-select.test.ts           # cheapest-viable-tier selection (Tier-2 when template fits, else Tier-3)
      promotion.test.ts             # Tier-3 → 1 → 2 → 0 promotion reachable and observable
      single-flight.test.ts         # N concurrent identical misses → one generation
      invalidation.test.ts          # data-version (tag) + model/kit (global) invalidation
      semantic-scope.test.ts        # a semantic entry never outlives its data version; exact-match-only policy
      link-integrity.test.ts        # dangling link repaired/dropped; valid link survives
      bimodal.test.ts               # human GET vs agent call share intent/snapshot; key differs only by audience
      replay.test.ts                # a response reproduces exactly from its trace

docs/specs/003-runtime-lifecycle/
  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    runtime-api.ts                  # @ever-zero/runtime public surface (createRuntime / handle / warm / rollup)
    pipeline.ts                     # the ordered Stage contract + RenderRequest → RenderResult types
    cache-key.ts                    # CacheKey shape + cacheKey() + per-route CachePolicy (Listing 3)
    render-tier.ts                  # RenderTier enum + TierDecision + promotion transitions
    traffic-artifact.schema.json    # the .ever/traffic/ rolled-up demand artifact, as JSON Schema
```

Notes:
- The runtime imports the provider **interfaces** from `@ever-zero/core` (feature 002) as types and the resolved **tokens** from `@ever-zero/kernel` (feature 001). It owns no provider *implementation* — `tier2-template-fill.ts` and `tier3-synthesis.ts` *call* the resolved `AgentProvider`; `cache/*` *calls* the resolved `CacheProvider`; `project.ts` *calls* the resolved `RenderEngine`.
- `cache/key.ts` mirrors design Listing 3 verbatim in field set; the data-version comes from `ground.ts`, and the model/kit versions come from the resolved providers, so invalidation is correct-by-construction.
- `budget/budget.ts` is included as the **enforcement seam** but its ownership is an open clarification (§76.5 spreads budgets across request/route/global) — see Complexity & Risks; the runtime at minimum honours single-flight + the cheap-tier-default backstop even if cap *policy* lands in an adjacent feature.

> **SHIPPED-LAYOUT alignment (corrected drift; the tree above is the core, what shipped is a superset).**
> The eight-stage core, `cache/*`, `tiers/*`, `concurrency/*`, `links/*`, `audience/*`, `tier-routing/*`,
> `traffic/*`, `trace/*`, `budget/*`, `types.ts`, `errors.ts` all exist as planned. What the plan's tree
> did NOT anticipate, but the shipped `packages/runtime/src/` carries (all additive — see spec FR-031 …
> FR-043, research.md §D12):
> - **Public surface split out of `index.ts`:** `createRuntime` + the `Runtime`/`RuntimeConfig`/
>   `RenderResult`/`WarmResult` types live in `runtime.ts`; the fixed-order conductor is `handle.ts`
>   (`makeConductor`); the provider tokens + capability guards live in `providers.ts`; the lifecycle
>   hook bus in `hooks.ts`; the pipeline context + `STAGE_ORDER` in `pipeline/context.ts`. `index.ts`
>   is the aggregate re-export.
> - **`cache/unstorage-cache.ts`** — the default in-memory/unstorage `CacheProvider` reference impl
>   (with `cosineSimilarity` for L2), used by tests/quickstart; the storage driver proper is feature 010.
> - **`util/hash.ts`** — the shared deterministic FNV-1a hashing primitive (cache key, seed, family).
> - **`tiers/synthesis/*`** — the self-healing Tier-3 codegen heal loop (feature 029, FR-041).
> - **`personalization/*`** (032, FR-037), **`placement/*`** (026, FR-042), **`agentic/*`** (027,
>   FR-043), **`demand/*`** (028, FR-038), **`watch/*`** (031, FR-039), **`instant-home/*`** +
>   **`background-tail/*`** (030, FR-040) — the additive across-request / post-gate subsystems that
>   surface as runtime exports.
> - **NOT yet present:** `src/server.ts` (the Nitro/h3 host binding, task T061/T071) and an OTel
>   exporter adapter (task T072) — both remain additive seams (research.md G1, NFR-011).

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §7/§8/§8.1/§10/§11/§15/§55/§75/§76.5/Appendix L):

1. **Pipeline shape** — the fixed eight-stage order (Ingress → Resolve → Ground → Cache → Generate → Validate → Project → Persist) and the cache-before-model invariant as the non-negotiable contract (§7 Listing 2). Decision: one immutable ordered conductor; stages are typed steps, not pluggable order.
2. **Two-layer cache** — L1 exact KV + L2 semantic vector, both behind one `CacheProvider`; key field set from Listing 3; data-version scoping of L2 so a semantic entry never outlives its data (§10). Alternatives: single-layer exact only (rejected — leaves 30–40% rephrasing hits on the table per §10).
3. **Tier selection + promotion** — cheapest-viable-tier rule (Tier-2 when a distilled template fits, else Tier-3) and the promotion transitions (Tier-3 → 1 via cache → 2 via distill → 0 via prebake) (§8). Decision: tier selection is deterministic given (template-fit, prebake-status); promotion is an across-request loop, not per-request.
4. **Stream-and-fill on Tier-3** — stream to the first caller while writing to cache, low TTFB, warm for everyone after (§10, §15.1). Decision: a tee'd stream — socket + cache-writer share one generation.
5. **Single-flight + backpressure + non-blocking inference** — coalesce concurrent identical misses; propagate client backpressure to bound buffers / pause generation; await-or-offload inference so it never blocks the event loop (§15.1). Alternatives: per-request generation (rejected — denial-of-wallet, §76.5).
6. **Invalidation model** — tag-based on data-version (ISR `revalidateTag` analogue), global on model/kit version fields, TTL bound (§10). Decision: invalidation is correct-by-construction from the key fields; no manual cache busting.
7. **Link integrity** — a versioned route manifest (concrete + parameterized-against-data); emitted links validated against the resolver; dangling repaired or dropped; navigation = another pipeline run (§11). Decision: the link element accepts only a manifest-valid route.
8. **Bi-modal projection** — Resolve/Ground/Cache shared bit-for-bit across human/agent; one plan projected per audience; key differs only in `audience`; a synthesis paid once reused across audiences (§55/§75). Decision: audience is a projection input, never a separate pipeline.
9. **Generation trace + replay** — capture intent, grounding snapshot, data/model/kit versions, seed, tier, cache hit/miss so any response replays exactly (§15.2, NFR-002). Decision: trace is written at Persist for every response, hit or miss.
10. **Host/renderer separation** — the runtime is the host band (net/cache/routing/sandbox/observability/lifecycle) around the swappable renderer reached via tokens; the runtime never re-resolves a provider per request (§15, §75.3). Decision: providers are injected at construction (boot-resolved), held as typed tokens.
11. **Denial-of-wallet defense + ownership** — single-flight + per-client rate limits + the cheap-tier-default backstop; budget caps degrade to Tier-0/1 rather than synthesise (§76.5). Decision: the runtime *always* owns single-flight + the cheap-tier backstop; *cap policy* ownership is `[NEEDS CLARIFICATION]`.

Each entry written as **Decision / Rationale / Alternatives considered**, citing the design-doc section.

## Phase 1 — Design

- **`data-model.md`** — the entities of §7/§8/§10/§11/§15.2 as TS-ish interfaces: `RenderRequest`, `Intent`, `Audience`, `VisitorClass`, `GroundingSnapshot` (+ `dataVersion`), `CacheKey` (Listing 3), `CachePolicy`, `RenderTier` + `TierDecision`, `RenderPlan`, `ValidationResult`, `RouteManifest` + `RouteEntry`, `Promotion`, `DistilledTemplate`, `TrafficArtifact`, `GenerationTrace`, `Budget`, plus validation rules (data-version scoping, PII-out-of-shared-cache, manifest-valid links, exact-match-only policy, omit-or-defer).
- **`contracts/`**:
  - `runtime-api.ts` — the `@ever-zero/runtime` public surface (`createRuntime(resolved)`, `handle(req)`, `warm()`, `rollupTraffic()`), demonstrating boot-injected providers and a single fixed pipeline.
  - `pipeline.ts` — the ordered `Stage` contract and the `RenderRequest → RenderResult` type flow, with the cache-before-model invariant expressed in types.
  - `cache-key.ts` — the `CacheKey` shape, `cacheKey()` (Listing 3 verbatim field set), and per-route `CachePolicy` (exact-match-only, TTL, namespace).
  - `render-tier.ts` — `RenderTier` enum, `TierDecision`, and the promotion transition map (3 → 1 → 2 → 0).
  - `traffic-artifact.schema.json` — JSON Schema for the `.ever/traffic/` rolled-up demand artifact (per-route counts, recency, tier hit/miss, cost), so it is diffable and the prebaker can read it.
- **`quickstart.md`** — how a developer exercises the feature once built: construct a runtime with stub providers, fire a cold request (watch Tier-3 stream + cache write), fire it again (watch the fast path with no Agent call), fire a rephrasing (watch L2), fire the agent-twin of a human request (watch one synthesis serve both), push a data change (watch tag invalidation), force N concurrent misses (watch one generation), emit a bad link (watch repair/drop), and replay a response from its trace.

## Complexity & Risks

- **The pipeline order is the load-bearing invariant.** §7 is explicit that order of operations — cache before model — is "the whole game." The risk is any code path that reaches the Agent before probing the cache, or that re-resolves a provider on the request path. Mitigation: `pipeline-order.test.ts` and `fast-path.test.ts` must prove no `AgentProvider` call occurs on a hit; providers are injected at construction, never resolved inside `handle()`.
- **Semantic false hit is a correctness hazard, not a perf one.** §10: a vector match that is similar-but-not-equivalent can serve a subtly wrong page. Mitigations are three layers (conservative threshold, per-route exact-match-only policy, data-version scoping) — all three must be live, and `semantic-scope.test.ts` must prove an entry cannot serve once its data version moves. The **default threshold is undecided** in the doc → `[NEEDS CLARIFICATION]`.
- **Determinism is recovered at projection, not assumed.** The runtime *calls* validate/heal (FR-009) but the constrained-decoding grammar + heal internals are feature 009. Risk: confusing "the runtime guarantees structural validity" (it does not — it enforces the gate is crossed and falls back to a safe template) with "the decode backend guarantees it" (it does, feature 009). The plan keeps the seam clean.
- **Stream-and-fill + backpressure interaction.** A tee'd stream that feeds both the socket and the cache-writer must not let a slow client stall the cache write (or vice versa). §15.1 wants bounded buffers and, if needed, paused generation. Risk: an unbounded cache-side buffer under client backpressure. Mitigation: cache-writer consumes the full generation independent of socket pace; the socket side applies backpressure only to its own buffer.
- **Open clarifications (genuine doc gaps), routed to Governance before implementation** *(with shipped-code status):*
  - *Denial-of-wallet budget ownership* — does per-client/per-route cap **enforcement** live in `packages/runtime` or an adjacent security/policy feature? §76.5 spreads budgets across request/route/global without pinning ownership. The runtime at minimum owns single-flight + the cheap-tier backstop; *cap policy* placement is `[NEEDS CLARIFICATION]`. **Status:** the backstop is SHIPPED (`evaluateBudget`/`SpendMeter`/`InMemorySpendMeter`, degrade-cheap-tier honoured by `capTier`); the *meter source* is injected so cap-policy ownership can move later without changing runtime behaviour. Ownership question still open.
  - *Speculative pre-generation (FR-030)* — §11 describes hover/viewport/traffic-pattern pre-generation, but the MVP scope (§42) does not call it out. In-scope-for-MVP vs deferred is `[NEEDS CLARIFICATION]`; the plan carries the seam (a pre-generation hook on the navigation path) but does not commit it to MVP. **Status:** deferred — the across-request machinery it would sit on (demand harvest `demand/*`, background tail `background-tail/*`) shipped, but no hover/viewport hook is wired to the hot path.
  - *Binding vs illustrative latency (NFR-008)* — the §8 tier-table figures (Tier-0 ~10–40 ms … Tier-3 ~0.3–3 s) are "the design's stated targets, not guarantees." Which are binding acceptance thresholds is `[NEEDS CLARIFICATION]`. **Status:** still open — no latency assertion in code; only the cache-first ≥90%-at-Tier-0/1 share is exercised.
  - *Semantic similarity threshold default* — §10 says "conservative thresholds" with no number; the binding default is undecided `[NEEDS CLARIFICATION]`. **Status:** a SAFE, overridable default `DEFAULT_SEMANTIC_THRESHOLD = 0.92` shipped (`cache/policy.ts`), clamped to [0,1] at probe; the binding governance value is still to be blessed.
  - *Cache TTL defaults + traffic-rollup cadence* — §10/§8.1 reference TTLs and an "on a schedule" rollup without concrete default values `[NEEDS CLARIFICATION]`. **Status:** still open — TTL stays OPTIONAL (no baked numeric default); rollup is pull-based via `rollupTraffic()` for an external scheduler.
- **Beta substrate risk (accepted, scoped).** Nitro v3 / h3 v2 are beta as of mid-2026 (Appendix L.5); native-binary caveats (oxc-transform NAPI → WASM fallback at the edge; never Nitro's bun preset on Vercel) apply to the `Transformer`/deploy adapters, not the runtime core, but the runtime must not assume a Node-only host.

## Progress

- [ ] Spec read; all FR/NFR/Key-Entities traced to design-doc § or constitution principle
- [ ] Phase 0 research complete (`research.md`) — 11 decisions recorded with rationale + alternatives
- [ ] Constitution Check passed (no unjustified violations; Principles 4, 7, 8 explicitly honoured)
- [ ] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [ ] Fixed pipeline order proven; no Agent call on a cache hit (`pipeline-order` + `fast-path` tests)
- [ ] Two-layer cache: L1 exact + L2 semantic, data-version-scoped, per-route policy contracted
- [ ] Invalidation correct-by-construction from key fields (tag on data-version; global on model/kit)
- [ ] All four tiers + promotion (3 → 1 → 2 → 0) reachable and observable
- [ ] Stream-and-fill, single-flight, backpressure, and non-blocking inference proven
- [ ] Link integrity enforced against a versioned route manifest; navigation = another pipeline run
- [ ] Bi-modal: human/agent share resolve/ground/cache; key differs only by audience; one synthesis serves both
- [ ] Generation trace persisted for every response; replay reproduces exactly
- [ ] Traffic rolled up to a diffable `.ever/traffic/` artifact; prebake reads committed traffic + data only (no prod DB)
- [x] No vendor dependency present in `packages/runtime` (providers reached only via boot-resolved tokens) — verified: deps are `@ever-zero/core`, `@ever-zero/kernel`, `@standard-schema/spec`, `hookable`, `unstorage`, `zod` only; no model SDK / vector DB / Git host / render renderer / deploy target / Nitro / OTel
- [ ] Five `[NEEDS CLARIFICATION]` items routed to Governance before implementation — partial: budget backstop + semantic-threshold safe default landed in code (cap-policy ownership, latency-binding, TTL/cadence still open); FR-030 pre-generation carried as a deferred seam

**Additive (shipped seams + subsystems — FR-031 … FR-043, NFR-011/012):**

- [x] Public surface ships `{ handle, warm, rollupTraffic }` + additive `invalidate` + read-only `hooks` bus (`runtime.ts`, `hooks.ts`)
- [x] Capability guards `hasSemanticLayer` / `supportsEmbedding` narrow OPTIONAL provider seams (`providers.ts`)
- [x] Vendor-neutral `Telemetry`/`Span` seam, no-op default, exporter never breaks the render (`trace/telemetry.ts`)
- [x] Typed `RuntimeError` taxonomy mapped to safe HTTP status without leaking raw output (`errors.ts`, `handle.ts`)
- [x] Denial-of-wallet backstop: `evaluateBudget` + `SpendMeter`, degrade-cheap-tier cap honoured by `capTier` (`budget/budget.ts`, `generate.ts`)
- [x] Conservative safe semantic-threshold default (0.92), per-route/global overridable, clamped to [0,1] (`cache/policy.ts`, `cache/two-layer.ts`)
- [x] Additive subsystems surface as runtime exports: cohorts (032), placement (026), agentic (027), demand (028), watch (031), instant-home + tail (030), heal loop (029)
- [ ] Host binding (Nitro/h3, `src/server.ts`) and OTel exporter adapter — deferred additive seams (G1, T061/T071/T072)
```
