# Feature Specification: Runtime: request lifecycle, render tiers, cache

**Feature Key**: `003-runtime-lifecycle` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §7 The request lifecycle, §8 Rendering tiers + promotion loop, §8.1 Traffic-aware pre-rendering, §10 The caching subsystem, §11 Hyperlinks and navigation, §15 The process model + §15.1 low-level internals, §13 Data grounding, §55 The request lifecycle step by step, §75 worked end-to-end trace, Appendix L MVP stack. Package: `packages/runtime`.

## Summary

The runtime is the fixed band that serves every Ever Zero request through one ordered pipeline: ingress, resolve intent and audience, ground in live data, probe the cache, and — only on a miss — generate at the cheapest viable render tier, validate, project to the requesting audience, and persist. Cheap and deterministic stages handle the overwhelming majority of traffic; a large model is touched only on a cache miss for genuinely novel requests. Four render tiers (prebaked, cached, template-fill, synthesis) plus an automatic promotion loop drive hot paths toward the cheapest tier, while a two-layer exact-plus-semantic cache, link-integrity enforcement, and a stable-URL contract keep the generated web fast, correct, and navigable. The same pipeline serves humans and agents — the agent path is the human path minus the final lowering.

## User Scenarios & Testing

### Primary user story

As a site operator running an Ever Zero app, I want every incoming request (from a human browser or an automated agent) to be served as fast and cheaply as possible while staying correct, so that a generative site behaves like a normal fast website at the median and pays the cost of model generation at most once per novel request, with cost and latency decaying as the site is used.

### Acceptance Scenarios

1. **Given** a request arrives for a route whose `(route, intent, audience, visitor class, data version, model version, kit version)` key already exists in the cache, **When** the runtime probes the cache, **Then** the runtime returns the cached result via projection without invoking the Agent (the fast path), at edge speed.

2. **Given** a request whose exact key is not cached but whose intent is semantically near a cached entry above the configured similarity threshold and within the same data version, **When** the runtime probes the cache, **Then** the semantic layer (L2) serves the near-match without invoking the Agent.

3. **Given** a cache miss, **When** the runtime processes the request, **Then** it grounds the request in data scoped to that request *before* selecting a render tier, and selects the cheapest viable tier — filling a distilled template (Tier-2) if one fits, otherwise full synthesis (Tier-3).

4. **Given** a Tier-3 synthesis is required, **When** the model generates, **Then** the response streams to the first caller while being written to the cache, so the first (cold) caller gets low time-to-first-byte and every later caller of the same intent is served the cached result as Tier-1.

5. **Given** a generated plan, **When** validation runs, **Then** the output is schema-checked and faithfulness-checked against the grounding snapshot; invalid or unsupported output is repaired or falls back to a safe template, and is never served raw.

6. **Given** the same shape of request recurs across many requests, **When** the promotion loop observes it, **Then** the runtime distills a reusable template so future identical-shape requests are served at Tier-2, and truly stable high-traffic routes are prebaked at the next warm so they are served at Tier-0.

7. **Given** a human `GET /jobs?team=robotics` and an agent `list_jobs{team:"robotics"}`, **When** both are processed, **Then** they resolve to the same intent, share the same grounding snapshot and the same cache key family differing in exactly one field (audience), and a synthesis paid once for one audience is reused for the other as Tier-1.

8. **Given** a push to the data repo that changes content, **When** the data version is recomputed, **Then** the affected cache keys are invalidated (tag-based) and stale entries are not served.

9. **Given** a model, prompt, or component-kit change, **When** its version field changes, **Then** the affected cache entries are invalidated globally via that version field.

10. **Given** a generated response contains a link, **When** the link is emitted, **Then** the link resolves to a route the framework can actually render (manifest-valid); a link to a non-valid route is repaired or dropped, never served as a dangling link.

11. **Given** N concurrent identical cache misses arrive at once, **When** the runtime handles them, **Then** they are coalesced into a single shared generation (single-flight), not N generations.

12. **Given** a high-stakes route configured for exact-match-only, **When** a semantically similar but non-equivalent request arrives, **Then** the semantic layer does not serve it and the request is treated as a miss.

### Edge Cases

- **Semantic false hit**: a vector match that is similar but not equivalent must be prevented from serving a subtly wrong response — via conservative thresholds, per-route exact-match-only policies, and data-version scoping so an entry never outlives the data it described.
- **Grounding gap**: when the model lacks grounding for a claim, the correct behavior is to omit or defer, not invent; unsupported assertions are flagged or stripped at validation.
- **Validation failure**: schema-invalid or faithfulness-failing output must be repaired or fall back to a safe template — never shipped raw.
- **Cold start**: the first-ever request to a route is the worst case; prebake at warm and a kept-warm/pooled model path keep it off the hot path.
- **Cache stampede**: a burst of identical misses must trigger one shared generation, not many.
- **Personalized vs. shared**: anonymous and crawler responses use a shared cache; personalized responses use a per-visitor namespace and must keep personally identifying data out of shared cache layers.
- **Prompt injection via data**: grounding data is untrusted input; data must never be allowed to issue instructions to the model, and channels must be kept separate.
- **Denial-of-wallet**: an adversary forcing repeated expensive Tier-3 synthesis must be bounded (per-client budgets, single-flight, rate limits). [NEEDS CLARIFICATION: whether budget enforcement lives in this runtime package or an adjacent security/policy feature — §76.5 references budgets but locates them across multiple layers.]
- **Backpressure**: when a client consumes a stream slowly, buffers must stay bounded and, if needed, generation paused.

## Requirements

### Functional Requirements

- **FR-001**: The runtime MUST process every request through one fixed, ordered pipeline: Ingress → Resolve → Ground → Cache → Generate (miss only) → Validate → Project → Persist.

- **FR-002**: The runtime MUST consult the cache and the cheap deterministic tiers before any large model is invoked; the large model MUST be reached only on a cache miss.

- **FR-003**: At Resolve, the runtime MUST classify the requester as human or agent, derive the resolved intent and visitor context (visitor class), and normalize the request (URL, headers, parameters, or an equivalent agent call) into a render request.

- **FR-004**: At Ground, on a cache miss the runtime MUST retrieve grounding data scoped to the request (no cross-tenant context) and compute a content-hash data version over that grounding data.

- **FR-005**: At Cache, the runtime MUST compute a cache key from `route`, resolved `intent`, `audience`, `visitor class`, `data version`, `model version`, and `kit version`, and MUST probe an exact-match layer (L1) first and a semantic (vector) layer (L2) second.

- **FR-006**: On a cache hit (exact or semantic within the configured threshold and data version), the runtime MUST skip generation entirely and serve the cached result through projection.

- **FR-007**: The runtime MUST support four render tiers — Tier-0 prebaked, Tier-1 cached generation, Tier-2 template-fill, Tier-3 synthesis — and on a miss MUST select the cheapest viable tier for the request (Tier-2 when a distilled template fits, otherwise Tier-3).

- **FR-008**: Tier-3 synthesis MUST stream to the first caller while simultaneously being written to the cache, so the cold request has low time-to-first-byte and warms the cache for subsequent callers.

- **FR-009**: The runtime MUST validate every generated plan: schema-check it against the kit schema and faithfulness-check it against the grounding snapshot, then repair invalid output or fall back to a safe template; raw, unvalidated output MUST NOT be served.

- **FR-010**: When the model lacks grounding for a claim, the runtime MUST omit or defer the claim rather than present an ungrounded assertion as fact; unsupported assertions MUST be flagged or stripped.

- **FR-011**: At Project, the runtime MUST render one validated plan to the format the audience requested — rendered UI for humans and Markdown/JSON/MCP for agents — from a single plan, without maintaining a separate pipeline per audience.

- **FR-012**: At Persist, the runtime MUST write the validated result to the cache (a Tier-3 result becoming Tier-1 for identical intents) and emit a telemetry record of the request.

- **FR-013**: The runtime MUST run a promotion loop that, on observing a recurring request shape, distills a reusable template so future requests of that shape are served at Tier-2, and marks stable high-traffic routes as candidates for prebaking (Tier-0) at the next warm.

- **FR-014**: The runtime MUST record per-route demand (request counts, recency, tier hit/miss, generation cost) and roll it up into a versioned, diffable traffic artifact written back to the data repo on a schedule.

- **FR-015**: At warm/build time, the prebaker MUST read the committed traffic artifact and prebake only the head of the demand curve (the hot routes), leaving the long tail to be generated on demand and cached on first hit (Tier-1).

- **FR-016**: The prebake MUST read only committed traffic and committed data and MUST NOT reach into a production database at build time; builds MUST be reproducible from the repo alone.

- **FR-017**: The two-layer cache MUST be invalidated correctly: a data-repo change recomputes the data version and invalidates affected keys (tag-based); model, prompt, or kit changes invalidate via their respective version fields; configurable TTLs bound staleness.

- **FR-018**: The runtime MUST distinguish a shared cache namespace (anonymous and crawler responses) from a per-visitor namespace (personalized responses), and MUST keep personally identifying data out of shared cache layers.

- **FR-019**: The runtime MUST maintain (or consult) an authoritative, versioned route manifest of valid routes — concrete and parameterized-against-data — and MUST enforce that every link a generated response emits resolves to a manifest-valid route, repairing or dropping any link that does not.

- **FR-020**: Following a link MUST run the same request pipeline (resolve → ground → cache → project), so navigation is just another render request.

- **FR-021**: The runtime MUST coalesce concurrent identical cache misses into a single shared generation (single-flight) rather than generating once per request.

- **FR-022**: The runtime MUST support per-route cache policy, including an exact-match-only policy that disables semantic serving for high-stakes routes.

- **FR-023**: A semantic-cache entry MUST NOT outlive the data it described: semantic matches MUST be scoped to the data version so an entry cannot serve once its underlying data has changed.

- **FR-024**: The runtime MUST persist a replayable generation trace for each response, capturing the resolved intent, grounding snapshot, data/model/kit versions, seed, tier, and cache hit/miss, so any response can be reproduced exactly.

- **FR-025**: The human path and the agent path MUST share the resolve, ground, and cache stages bit-for-bit (same intent, same grounding snapshot, same data version), with the cache key differing only in the audience field, and a generation paid once MUST be reusable across audiences.

- **FR-026**: The runtime MUST allow an app to declare which model handles which tier (e.g. a small/cheap model for classification, embeddings, and Tier-2 template-fill; a large model reserved for Tier-3 synthesis), routing each tier to the cheapest capable backend with gateway-style fallback.

- **FR-027**: The runtime MUST stream responses over the wire incrementally (chunked transfer / SSE / WebSocket) and MUST propagate client backpressure to bound buffers and, if needed, pause generation.

- **FR-028**: The runtime MUST embody the process-model separation: a stable host band owns networking, the two-layer cache, routing, sandboxing boundaries, observability, and lifecycle, while the renderer (model + kit + grounding) is reached through swappable provider interfaces and MUST NOT be hard-wired into the host.

- **FR-029**: Inference MUST NOT block the request-handling event loop; generations MUST be awaited or offloaded so a single host can serve many concurrent connections while a few generations are in flight.

- **FR-030**: The runtime MUST support speculative pre-generation of a likely next route (e.g. on hover, viewport, or traffic pattern) so generation latency can be hidden behind user dwell time. [NEEDS CLARIFICATION: whether speculative pre-generation is in scope for the MVP of this package or deferred — §11 lists it but the MVP scope (§42) does not call it out explicitly.] *Status: carried as a deferred seam; the across-request machinery it would sit on (demand harvest + background tail, FR-038/FR-040) has shipped, but no hover/viewport pre-generation hook is wired into the hot path.*

> The following requirements (FR-031 … FR-041) document ADDITIVE seams and subsystems the shipped
> `packages/runtime` grew during hardening. They extend, and never replace, FR-001 … FR-030; the
> eight-stage core and its invariants are unchanged. Each traces to the design doc and to concrete
> code (see research.md §D12 and the contracts).

- **FR-031**: The runtime MUST expose its `handle`/`warm`/`rollupTraffic` surface PLUS a cache-`invalidate(event)` method and a read-only lifecycle hook bus, so the watch/improvement loop and observers can drive invalidation and tap demand/trace/promotion events WITHOUT the hot path knowing about them (shipped: `Runtime.invalidate`, `Runtime.hooks`; `src/hooks.ts` `request:served` / `trace:written` / `promotion:emitted` / `route:prebake-candidate` / `cache:invalidated`). The base three-method surface from FR-001/FR-012/FR-013/FR-014 is preserved.

- **FR-032**: The runtime MUST reach OPTIONAL provider capabilities through narrowing capability guards rather than assuming them, so an exact-only KV cache (no L2) or a grounding backend that cannot embed is still a valid provider: the runtime checks `hasSemanticLayer(cache)` and `supportsEmbedding(grounding)` and skips L2 (treating the request as a miss) when either is absent (shipped: `src/providers.ts`; `src/cache/two-layer.ts` `resolveSemanticSeam`).

- **FR-033**: The runtime MUST accept declarative construction config that, beyond per-route cache policy and per-tier model selection, MAY additionally carry the route manifest, a model-version override, the validate-stage kit schema + safe-template factory, a telemetry exporter, a trace sink, and promotion thresholds — all OPTIONAL, defaulting to safe in-process behavior (shipped: `RuntimeConfig` in `src/runtime.ts`). Omitting any field preserves the FR-001 baseline behavior.

- **FR-034**: The runtime MUST emit vendor-neutral observability spans around each pipeline stage through a `Telemetry`/`Span` seam that defaults to a zero-overhead no-op, so a deployment can attach an OpenTelemetry (or other) exporter without the runtime importing any telemetry SDK; a misbehaving exporter MUST NEVER affect the wrapped render (shipped: `src/trace/telemetry.ts` `Telemetry`, `NoopTelemetry`, `withSpan`/`withSyncSpan`).

- **FR-035**: The runtime MUST raise a typed, named error for every failure the fixed pipeline can produce — a per-stage `*-failed` code plus `manifest-miss`, `budget-exceeded`, `warm-reached-db`, and a defensive `invariant-violation` — and MUST map them to safe HTTP status codes WITHOUT leaking raw model output (the response body is only the typed error code). A prebake attempt to reach a production database MUST surface as a typed `warm-reached-db` error (shipped: `src/errors.ts`; `src/handle.ts` `errorResponse`).

- **FR-036**: The runtime MUST own the denial-of-wallet *backstop* unconditionally: an injected spend meter and budget caps across client/route/global scopes are evaluated before synthesis, and on a breach the permitted tier is capped (degrade-to-cheap-tier, default Tier-1) rather than synthesising, with the breached scope/key attributed for telemetry (shipped: `src/budget/budget.ts` `evaluateBudget`, `SpendMeter`, `InMemorySpendMeter`, `BudgetDecision`; honoured by `generate.ts` `capTier`). Cap-*policy* ownership remains the open clarification of NFR-010.

- **FR-037**: The runtime MUST derive the cache-key `visitorClass` from coarse personalization cohorts — claims (role/region/seniority/referrer/one-tap) mapped to coarse buckets with an assert-no-identity guard, plus an anonymous canonical class — so a logged-in visitor changes only the coarse class field of the key and never carries raw identity into a shared layer (shipped: `src/personalization/*`, feature 032; adds `region`/`stage` to `VisitorClass`). This extends FR-018/NFR-009.

- **FR-038**: The runtime MUST harvest serve-time unmet-demand signals (route miss, search-no-result, agent-absent-resource, low-faithfulness) into a scrubbed demand ledger that feeds route-synthesis proposals and content-gap detection, so the self-improvement loop can propose new routes/content from real demand (shipped: `src/demand/*`, feature 028; intent scrubbing keeps PII out of the ledger). This extends the telemetry/traffic signal of FR-014.

- **FR-039**: The runtime MUST provide ONE shared data-repo-change decision — classify a push as revalidate (tag-based) vs rebake (structural) and reconcile affected routes — plus a watcher and reconciler, so a `git push` refreshes the site through the SAME invalidation contract as FR-017 without a redeploy (shipped: `src/watch/*`, feature 031; `decide`/`classify`/`Reconciler`/`RuntimeWatcher`).

- **FR-040**: The runtime MUST support a critical-path "instant home + background tail" orchestration — select/render the home (or a skeleton) on the first request while the remaining declared site map is built in the background via a durable, idempotent, single-flighted build step with a retry policy — so a brand-new site serves a live first response immediately and warms its tail off the hot path (shipped: `src/instant-home/*` + `src/background-tail/*`, feature 030). This extends the cold-start edge case and FR-015.

- **FR-041**: For a Tier-3 synthesis that emits genuinely novel code, the runtime MUST run a BOUNDED self-healing loop — attempt → classify compile/validate/sandbox-load error → reprompt within a retry budget with escalation → fall back to a safe artifact when the budget is exhausted — and MUST compile the cleared artifact only AFTER the policy gate clears, caching it outside the repo so it is never recompiled on the hot path (shipped: `src/tiers/synthesis/*`, feature 029; `synthesizeWithHeal`, `HealController`, `DEFAULT_ESCALATION`). This extends FR-009's repair-or-fallback gate for the novel-code path.

- **FR-042**: After the policy gate clears Tier-3 output, the runtime MUST decide WHERE the cleared output runs — a server sandbox vs a client island — based on detected client capabilities, with a server fallback floor when the client is ineligible and a refusal path when no boundary is available (shipped: `src/placement/*`, feature 026; `decidePlacement`, `requiredBoundary`, `fallbackToServer`, `PLACEMENT_FLOOR`). This realizes the sandbox-boundary responsibility named in the process-model (FR-028, Constitution P6).

- **FR-043**: The runtime MUST support agentic primitives AT RENDER for a Tier-3 plan that needs them — Skills (validated manifests with disclosure metadata), a Memory store as a grounding source, and Tools driven by a budgeted tool loop with a stop condition and a policy gate over each primitive — so an agentic render is bounded and gated rather than open-ended (shipped: `src/agentic/*`, feature 027; `ToolLoop`, `runAgenticRender`, `DEFAULT_STEP_BUDGET`, `activateSkill`, `createMemoryStore`).

### Non-Functional Requirements & Constraints

- **NFR-001 (Cache-first economics)**: Most requests MUST be served without inference; the median request MUST resolve at Tier-0/1 and look like a normal edge/SSR response (tens of milliseconds), with only the rare novel request paying generation cost (Constitution §4; design §7, §8). The target is ≥90% of traffic served at Tier-0/1, with Tier-3 share being the cost curve to watch.

- **NFR-002 (Deterministic output)**: Output reaching a client MUST be recovered to determinism at projection; for a fixed `(intent, data-version, seed)` the projected output MUST be reproducible and replayable from the trace (Constitution §3; design §15.2).

- **NFR-003 (Grounded, never hallucinated)**: All served content MUST be grounded in the data repo, a connected data source, or retrieval; grounding data is untrusted and MUST NOT be permitted to inject instructions into the model; channels MUST be separated (Constitution §5; design §13, Appendix F).

- **NFR-004 (Stable, crawlable URLs)**: Generation MUST happen behind a stable URL space; URLs MUST remain addressable, shareable, bookmarkable, and crawlable, and emitted links MUST stay link-integrity-enforced (Constitution §11; design §11).

- **NFR-005 (Bi-modal by construction)**: Planning (expensive, cached) MUST be separated from projection (cheap, per-format) so one definition serves browsers and agents without doubling cost; human and agent surfaces MUST NOT diverge into separately authored artifacts (Constitution §7; design §3, §55, §75).

- **NFR-006 (Swappable providers)**: Grounding, the Agent/model, the cache, the render engine, and the deploy target MUST sit behind typed provider interfaces and be swappable without touching the runtime core; the runtime owns only ordering and tier/cache logic (Constitution §8; design §34–§37, §55).

- **NFR-007 (Reproducible builds)**: The prebake and warm steps MUST be reproducible from the repo alone and MUST NOT couple to a production database at build time (Constitution §4; design §8.1).

- **NFR-008 (Latency envelope)**: Per the design's tier table, Tier-0 ~10–40 ms, Tier-1 ~10–60 ms, Tier-2 ~50–400 ms, Tier-3 ~0.3–3 s with low TTFB via streaming; these are the design's stated targets, not guarantees. [NEEDS CLARIFICATION: which of these latency figures are binding acceptance thresholds vs. illustrative.]

- **NFR-009 (Privacy)**: Visitor classes MUST be coarse privacy-preserving buckets (locale, role, device, referrer cohort), not individual identities, and identity-bearing data MUST be scoped to the request and kept out of shared cache layers (design §10, §56).

- **NFR-010 (Denial-of-wallet defense)**: Repeated expensive synthesis MUST be bounded by per-client budgets, single-flight, and rate limits (design §51, §76.5). See open-scope clarification in Edge Cases. *Status: the runtime owns the backstop unconditionally — single-flight (FR-021) plus a budget guard that degrades to a cheap tier on a cap breach (FR-036). Cap-policy ownership remains the open clarification.*

- **NFR-011 (Host-agnostic, vendor-neutral substrate)**: The runtime core MUST operate over web-standard `Request`/`Response` and MUST NOT hard-depend on a specific HTTP server, telemetry SDK, model SDK, vector DB, Git host, or deploy target; the only runtime dependencies are generic libraries (a KV abstraction, a Standard-Schema validator, a lifecycle-bus, a hashing helper) and the workspace core/kernel (Constitution P8; §15; §75.3). A concrete host binding (e.g. Nitro/h3) and a concrete telemetry exporter (e.g. OpenTelemetry) are ADDITIVE integration seams, not core dependencies. [Status: shipped — `packages/runtime` imports no Nitro/h3/OTel/model SDK; the host binding is a future seam, see research.md G1.]

- **NFR-012 (Optional-capability tolerance)**: The runtime MUST degrade gracefully when a provider lacks an OPTIONAL capability — an exact-only cache (no L2 semantic seam) or a grounding backend that cannot embed MUST still serve correctly, with the missing capability treated as "no semantic layer" (a near-match becomes a miss), never an error (design §10; FR-032). [Status: shipped — `hasSemanticLayer`/`supportsEmbedding` guards.]

### Key Entities

- **Request / Render request**: a normalized request carrying route, resolved intent, audience (human-html / agent-md / agent-json / mcp / crawler), and visitor class — the unit the pipeline operates on.
- **Intent**: the normalized meaning of a request (e.g. a collection plus filters) derived from the URL/headers or an equivalent agent call; the shared key across the human and agent paths.
- **Audience**: the surface the response is projected for; the single cache-key field that differs between an otherwise-identical human and agent request.
- **Visitor class**: a coarse, privacy-preserving bucket (locale, role, device, referrer cohort) used for personalization and as a cache-key field — never an individual identity.
- **Grounding snapshot**: the request-scoped slice of data (data-repo files, query-source rows, retrieved passages) used to render, plus its content-hash data version.
- **Cache key**: the composite of route, intent, audience, visitor class, data version, model version, and kit version.
- **Two-layer cache**: L1 exact-match key-value layer plus L2 semantic vector layer, sitting in the request path before inference, with per-route policy and data-version scoping.
- **Render tier**: one of Tier-0 prebaked, Tier-1 cached generation, Tier-2 template-fill, Tier-3 synthesis — the chosen cost/latency band for serving a request.
- **Promotion**: the automatic movement of hot generations toward cheaper tiers (Tier-3 → Tier-1 via caching → Tier-2 via distilled template → Tier-0 via prebake).
- **Distilled template**: a reusable template extracted from recurring Tier-3 generations that lets future identical-shape requests be served at Tier-2.
- **Traffic artifact**: a versioned, diffable per-route demand summary (counts, recency, tier hit/miss, cost) written back to the data repo and read by the prebaker and the improvement loop.
- **Route manifest**: the authoritative, versioned set of valid routes (concrete and parameterized) against which emitted links are validated.
- **Generation trace**: the replayable record of a response's inputs (intent, grounding snapshot, data/model/kit versions, seed, tier, cache hit/miss).
- **Validation / heal step**: the schema-check + faithfulness-check + repair/fallback gate that recovers determinism and grounding before serving.
- **Process model (host / renderer)**: the host band (networking, cache, routing, sandbox boundary, observability, lifecycle) around a swappable renderer (model + kit + grounding).

> The entities below were added with the additive subsystems (FR-031 … FR-043). They extend the
> entity set; none replaces an entity above.

- **Runtime hook bus**: the read-only lifecycle event bus the runtime exposes (`request:served`, `trace:written`, `promotion:emitted`, `route:prebake-candidate`, `cache:invalidated`) so observers tap demand/trace/promotion/invalidation without touching the hot path (FR-031).
- **Demand signal / demand ledger**: a single served-request atom folded into per-route demand, and the scrubbed serve-time unmet-demand ledger (route miss, search-no-result, agent-absent-resource, low-faithfulness) that feeds route-synthesis proposals and content-gap detection (FR-014, FR-038).
- **Cohort visitor class**: the coarse personalization buckets (role/region/seniority/referrer/one-tap, plus an anonymous canonical class) that derive the cache-key `visitorClass` from claims with an assert-no-identity guard (FR-037).
- **Telemetry span seam**: the vendor-neutral `Telemetry`/`Span` interface the conductor wraps each stage in, defaulting to a no-op (FR-034).
- **Runtime error**: the typed `RuntimeError` taxonomy (per-stage `*-failed`, `manifest-miss`, `budget-exceeded`, `warm-reached-db`, `invariant-violation`) mapped to safe HTTP status without leaking raw output (FR-035).
- **Budget decision / spend meter**: the denial-of-wallet backstop's evaluation result (allow-synthesis vs degrade-cheap-tier, with the breached scope/key) and the injected spend accumulator it reads (FR-036, NFR-010).
- **Watch decision (revalidate / rebake)**: the one shared data-repo-change classification (tag-based revalidate vs structural rebake) plus the watcher and reconciler that apply it on a `git push` (FR-039).
- **Instant-home + background tail**: the critical-path orchestration (select/render home or skeleton now; build the declared site-map tail in the background via a durable, idempotent, single-flighted build step with a retry policy) (FR-040).
- **Heal loop (self-healing Tier-3 codegen)**: the bounded attempt → classify-error → reprompt-with-escalation → safe-fallback loop around Tier-3 novel-code synthesis, gated and budgeted (FR-041).
- **Execution placement**: the post-gate decision of WHERE cleared Tier-3 output runs (server sandbox vs client island) with a server fallback floor and a refusal path (FR-042).
- **Agentic render primitives**: Skills (validated manifests), a Memory store as a grounding source, and Tools driven by a budgeted tool loop with a stop condition and a policy gate (FR-043).

## Out of Scope

- The internals of constrained decoding and the determinism/safety projection layer beyond the runtime calling validate/heal (covered by the determinism & constrained-generation feature, §9).
- The grounding provider's retrieval/RAG implementation and the data-repo format itself (covered by the grounding/data-repo feature, §13).
- The Agent/model adapter implementation, multi-model routing internals, and gateway behavior (covered by the model-boundary/AgentProvider feature, §12/§16/§34).
- The self-improvement loop's review/propose/gate/commit mechanics (covered by the self-improvement feature, §14) — this feature only emits the telemetry and traffic artifact that feed it.
- The policy-before-execution security gate and sandbox/island runtime for generated code (covered by the safety/sandboxing feature, §9.3/§58).
- Concrete deploy-target presets and CacheProvider storage drivers (covered by the delivery/deploy feature, §15.3/§37).
- The render kit / component DSL / IR catalog definition (covered by the render-layer feature, §58).
- Pricing, dashboards, and the managed ever.co platform.

> Note (alignment): several sibling features now physically SURFACE as `@ever-zero/runtime` exports
> because they hang off the request lifecycle — personalization cohorts (032), execution placement
> (026), agentic render primitives (027), demand harvest (028), self-healing Tier-3 codegen (029),
> instant-home + background tail (030), and data-repo watch (031). Their *internals* remain owned by
> those features; this feature documents them as additive FRs (FR-037 … FR-043) and re-exports their
> public surface. The boundary statements above still hold for the owning features' deep logic.

## Review & Acceptance Checklist

- [ ] The fixed pipeline order (Ingress → Resolve → Ground → Cache → Generate → Validate → Project → Persist) is specified with cache-before-model ordering.
- [ ] All four render tiers and the promotion loop (Tier-3 → 1 → 2 → 0) are specified and reachable.
- [ ] The two-layer cache (L1 exact + L2 semantic), its key fields, invalidation, and per-route policy are specified.
- [ ] Stream-and-fill on Tier-3 (cold caller streamed, cache warmed) is specified.
- [ ] Validation/heal (schema + faithfulness, repair or safe fallback, never raw) is specified.
- [ ] Grounding-scoping, omit-or-defer, and the no-injection-from-data constraint are specified.
- [ ] Link-integrity enforcement against a versioned route manifest is specified.
- [ ] The human/agent shared path (one plan, projected per audience; key differs only by audience) is specified.
- [ ] Traffic-as-data artifact, repo-reproducible prebake, and no build-to-database coupling are specified.
- [ ] Single-flight, backpressure/streaming, and non-blocking inference are specified.
- [ ] Shared-vs-per-visitor cache namespacing and PII exclusion are specified.
- [ ] Every functional requirement is testable, implementation-free, and traces to the design § or the constitution.
- [ ] No tech/stack/HOW leaked into requirements (deferred to the plan); stack references are confined to Design refs and constitution citations.
- [ ] All [NEEDS CLARIFICATION] markers are resolved or explicitly deferred before exit from Draft.
- [ ] The additive seams (hook bus, capability guards, broadened config, telemetry seam, typed errors, budget backstop — FR-031 … FR-036) are documented and traced to code.
- [ ] The additive subsystems that surface as runtime exports (cohorts, demand harvest, watch, instant-home/tail, heal loop, placement, agentic primitives — FR-037 … FR-043) are documented as additive and pointed at their owning features.
- [ ] Host-agnostic / vendor-neutral substrate (NFR-011) and optional-capability tolerance (NFR-012) are specified and reflect the shipped dependency set.

## Clarifications

- [NEEDS CLARIFICATION: Denial-of-wallet budget enforcement — does per-client budget capping live in `packages/runtime` or in an adjacent security/policy feature? §76.5 spreads budgets across three layers (request, route, global) without pinning ownership.] *Resolved-in-code (partial): the runtime owns the backstop (FR-036, `src/budget/budget.ts`); cap-policy ownership stays open.*
- [NEEDS CLARIFICATION: Speculative pre-generation (FR-030) — in scope for this package's MVP, or deferred? §11 describes it; the MVP scope statement (§42) does not call it out.] *Status: deferred — carried as a seam; the across-request machinery it would sit on (FR-038/FR-040) has shipped.*
- [NEEDS CLARIFICATION: Which latency figures in NFR-008 (the §8 tier table) are binding acceptance thresholds versus illustrative targets?] *Status: still open — no latency assertion in code; only the cache-first ≥90%-at-Tier-0/1 target is exercised.*
- [NEEDS CLARIFICATION: The semantic-cache similarity threshold and its per-route configurability are described qualitatively ("conservative thresholds"); the doc gives no default numeric value, so the binding default is undecided.] *Resolved-in-code (safe default): `DEFAULT_SEMANTIC_THRESHOLD = 0.92` in `src/cache/policy.ts`, per-route- and globally-overridable, clamped to `[0,1]` at probe; the binding governance value is still to be blessed.*
- [NEEDS CLARIFICATION: Cache TTL defaults and the schedule/cadence for rolling traffic back into the repo are referenced but not given concrete default values in the design.] *Status: open — TTL stays OPTIONAL (no baked numeric default); rollup is pull-based via `rollupTraffic()` for an external scheduler.*
