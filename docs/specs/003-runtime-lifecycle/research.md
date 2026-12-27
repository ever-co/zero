# Phase 0 — Research: Runtime: request lifecycle, render tiers, cache

**Feature**: `003-runtime-lifecycle` · **Spec**: ./spec.md · **Plan**: ./plan.md

Every decision below is grounded in the design doc and the
constitution. Section citations (§N) are to the design doc; Appendix L is the decided MVP
stack. Nothing here is invented; genuine gaps are recorded as open clarifications at the end.

---

## D1 — The fixed pipeline order (cache before model)

**Decision.** The runtime serves every request through one immutable, eight-stage ordered
pipeline: **Ingress → Resolve → Ground → Cache → Generate (miss only) → Validate → Project →
Persist**. The stages are typed steps in a single conductor (`handle.ts`); their *order* is not
pluggable. The cache and the cheap deterministic stages are consulted **before** any large
model is touched.

**Rationale.** §7: "The single most important design decision in Ever Zero is the order of
operations: the cache and the cheap paths are consulted before any large model is touched." The
§7 pseudocode (Listing 2) shows the model appearing exactly once, behind a cache. Constitution
Principle 4 makes this non-negotiable. §75.3: "The runtime orchestrates; it owns no policy of
its own … It decides order (cache before model, the whole game of §7)."

**Alternatives considered.** A pluggable/middleware-ordered pipeline where order is configurable
— **rejected**: the cache-before-model ordering is the constitutional invariant, not a tunable;
allowing reorder would let a plugin put inference on the hot path.

---

## D2 — Two-layer cache: L1 exact + L2 semantic, one `CacheProvider`

**Decision.** Probe an **L1 exact-match key-value layer first**, then an **L2 semantic vector
layer** above a similarity threshold, both behind one resolved `CacheProvider`. The composite
cache key is `hash(route, resolvedIntent, audience, visitorClass, dataVersion, modelVersion,
kitVersion)` (Listing 3 verbatim field set). L2 matches are **scoped to the data version** so a
semantic entry can never serve once its underlying data has changed.

**Rationale.** §10: "Production LLM systems converge on a two-layer cache, and Ever Zero adopts it
directly. Layer 1 is an exact-match key-value store — because 50–70% of real traffic is
exact-repeat. Layer 2 is a semantic vector cache that serves rephrasings and near-identical
intents above a similarity threshold." Appendix L.4: `CacheProvider` over `unstorage` (one KV
API across memory/FS/Redis/CF-KV) keeps L1/L2 portable across deploy targets (§10). Constitution
tech baseline: "Two-layer edge cache (L1/L2) sits in the request path before inference."

**Alternatives considered.** Single-layer exact-only cache — **rejected**: leaves the 30–40% of
rephrasing/near-identical traffic uncached (§10 reports 60–68% combined hit-rates), undermining
the economics (§25). Two separate cache providers (one per layer) — **rejected**: §10 places
both behind the single `CacheProvider` so the store is swappable as a unit.

---

## D3 — Tier selection and the promotion loop

**Decision.** On a miss, select the **cheapest viable tier**: **Tier-2 template-fill** if a
distilled template fits the request shape, otherwise **Tier-3 synthesis**. Tier-0 (prebaked) and
Tier-1 (cached generation) are served *before* this selection is reached (they are cache/warm
outcomes, not on-miss choices). The **promotion loop** runs across requests: a Tier-3 generation
is cached (→ Tier-1 for identical intents); a recurring shape is distilled into a reusable
template (→ Tier-2); a stable high-traffic route is prebaked at the next warm (→ Tier-0).

**Rationale.** §8 + Figure 4/5: four tiers cheapest-at-top; Table 3 names Tier-2 and the
promotion loop as Ever Zero's novelty. §8: "A response generated at Tier 3 is immediately cached
(becoming Tier 1 for identical intents). If the framework observes the same shape of request
recurring, it distills a reusable template … and truly stable, high-traffic routes are prebaked
at the next warm (Tier 0)." §55 step 4: "picks the cheapest viable tier: fill a distilled
template (Tier-2) if one fits, else synthesize (Tier-3)." Constitution Principle 4: tiers + the
promotion loop are "first-class from day one, not a later optimization."

**Alternatives considered.** Always synthesise then cache (no Tier-2 distillation) — **rejected**:
forgoes the cheap-model template-fill band that §8 calls the novelty and leaves cost on the tail.
Promotion as a per-request decision — **rejected**: §75.3 places promotion "between request time
and the next build time" (an across-request loop), which is why build and request are separated.

---

## D4 — Stream-and-fill on Tier-3

**Decision.** A Tier-3 synthesis **streams to the first caller while simultaneously being written
to the cache** (a tee'd generation: one source, socket + cache-writer). The cold caller gets low
TTFB; every later caller of the same intent is served the cached result as Tier-1.

**Rationale.** §10 "Stream-and-fill": "A Tier-3 generation streams to the first caller while
being written to cache, so even the cold request has low TTFB and warms the cache for everyone
after." §15.1: "A Tier-3 generation is piped token → DSL node → projected HTML fragment and
flushed to the socket as produced … so first bytes arrive in ~200 ms even when full generation
takes seconds." FR-008, NFR-008.

**Alternatives considered.** Generate-fully-then-cache-then-serve — **rejected**: defeats the low
TTFB the streaming design exists to deliver and wastes the cold generation for concurrent
callers.

---

## D5 — Single-flight, backpressure, and non-blocking inference

**Decision.** Coalesce **N concurrent identical misses into one shared generation**
(single-flight). Propagate **client backpressure** to bound buffers and, if needed, pause
generation. **Inference never blocks the event loop** — it is awaited as a future or offloaded to
a model worker / remote endpoint, so one host serves many concurrent connections while a few
generations are in flight.

**Rationale.** §15.1: "Single-flight + batching. Concurrent identical misses are coalesced
(single-flight), so a cache stampede triggers one shared generation, not N." "Inference never
blocks the event loop — it is awaited as a future or offloaded … so one host serves thousands of
concurrent connections while a handful of generations are in flight." "Client backpressure is
propagated to bound buffers and, if needed, pause generation." FR-021, FR-027, FR-029. §76.5
makes single-flight part of the denial-of-wallet defense.

**Alternatives considered.** One generation per request (no coalescing) — **rejected**: a cache
stampede of identical novel misses becomes N expensive Tier-3 synthses, the denial-of-wallet
failure §76.5 forecloses. Blocking inference on the request thread — **rejected**: §15.1 makes
non-blocking inference the reason a single host scales.

---

## D6 — Invalidation: tag on data-version, global on model/kit version

**Decision.** Invalidation is **correct-by-construction from the cache-key fields**. A push to the
data repo recomputes `dataVersion` and invalidates affected keys **tag-based** (ISR
`revalidateTag` analogue). A model/prompt change invalidates via `modelVersion`; a component-kit
change invalidates via `kitVersion` — both **global** via their version fields. **TTLs bound
staleness.**

**Rationale.** §10 Invalidation: "A push to the data repo recomputes dataVersion and invalidates
affected keys (tag-based, like ISR's revalidateTag); TTLs bound staleness; model/prompt/kit
changes invalidate globally via their version fields." §13.1: "A content hash of the repo is the
dataVersion that keys and invalidates the cache (§10); a git push refreshes the site — no
redeploy." Constitution tech baseline: "kitVersion, intent, data-version, and seed are cache
keys." FR-017, FR-023.

**Alternatives considered.** Manual/explicit cache busting — **rejected**: §10 makes versioning
"correct-by-construction"; manual busting is the class of bug this design eliminates. Time-only
TTL without tag invalidation — **rejected**: would serve stale content between TTL windows after a
data push.

---

## D7 — Link integrity against a versioned route manifest

**Decision.** Maintain/consult an **authoritative, versioned route manifest** of valid routes —
concrete (`/about`, `/jobs`) and parameterized (`/jobs/:id`, resolved against the data repo). The
component DSL's link element accepts **only a manifest-valid route**; every emitted link is
validated against the resolver, and a dangling link is **repaired or dropped**, never served.
**Following a link runs the same pipeline** (resolve → ground → cache → project).

**Rationale.** §11: "A route manifest. The framework maintains the authoritative set of valid
routes … and is itself versioned." "Links are constrained, not free … generated links are
validated against the resolver and dangling links are repaired or dropped. This is the structural
difference from a hallucinated web." "Navigation is just another render request. Following a link
runs the same pipeline." Constitution Principle 11. FR-019, FR-020, NFR-004.

**Alternatives considered.** Trusting model-emitted hrefs — **rejected**: §11 calls this the
hallucinated-link failure the manifest exists to prevent. A separate navigation
pipeline — **rejected**: §11 makes navigation "just another render request."

---

## D8 — Bi-modal projection: one plan, projected per audience

**Decision.** The **Resolve, Ground, and Cache stages are shared bit-for-bit** between the human
and agent paths (same intent, same grounding snapshot, same data version). One validated plan is
**projected per audience** at the cheap Project stage. The cache key differs **only in the
`audience` field**, and a synthesis paid once for one audience is **reused for the other as
Tier-1**. The agent path is the human path **minus the final lowering**.

**Rationale.** §55 step 1 normalizes "an HTTP GET, or an MCP resources/read" into "route + intent
+ audience + visitor class." §75.3: "A Tier-3 synthesis … instantly becoming Tier-1 for identical
intents of either audience." Constitution Principle 7: planning (expensive, cached) separated
from projection (cheap, per-format); "Human and agent surfaces MUST NOT diverge into separately
authored artifacts." Listing 3 lists `audience` as `human-html | agent-md | agent-json | mcp |
crawler` — a single key field. FR-011, FR-025, NFR-005.

**Alternatives considered.** Separate human and agent pipelines — **rejected**: doubles cost and
violates Principle 7's bi-modal-by-construction. Audience baked into intent — **rejected**:
Listing 3 keeps `audience` a distinct key field precisely so one synthesis serves both.

---

## D9 — Generation trace + replay

**Decision.** Persist a **replayable generation trace for every response** (hit or miss) at the
Persist stage, capturing the **resolved intent, grounding snapshot, data/model/kit versions,
seed, tier, and cache hit/miss**, so any response can be reproduced exactly.

**Rationale.** §15.2: "Generation trace. Each response stores its inputs — resolved intent,
grounding snapshot, data/model/kit versions, seed, tier, cache hit/miss — so it can be replayed
exactly." Constitution Principle 3: for a fixed `(intent, data-version, seed)` the projected
output MUST be reproducible and pinnable as a golden snapshot. FR-024, NFR-002.

**Alternatives considered.** Trace only on Tier-3 misses — **rejected**: §15.2 wants every
response explainable after the fact; a hit's trace records the served tier and key for
faithfulness audits and analytics. Sampling traces — **rejected**: golden-snapshot determinism
(Principle 3) needs exact, per-response reproduction.

---

## D10 — Host/renderer separation; providers resolved once at boot

**Decision.** The runtime is the **host band** — networking, the two-layer cache, routing, the
sandbox boundary, observability, and lifecycle — **around a swappable renderer** (model + kit +
grounding) reached through typed provider tokens. Providers are **injected at construction
(boot-resolved by the kernel)**; the runtime **never re-resolves a provider on the request path**
and owns only ordering, tier selection, and cache logic.

**Rationale.** §15: "Ever Zero is a host process that provides the networking and caching machinery
and hosts a renderer … The host owns HTTP/HTTPS/WS termination, TLS, routing, the two-layer
cache, sandboxing, observability, and process/lifecycle management. The renderer is pluggable."
§75.3: "The kernel resolves providers once; the runtime never re-decides … the branching already
happened, once, at boot." Constitution Principle 8: everything except the fixed substrate
(Vite, Nitro/h3, kernel) sits behind a typed interface and is swappable without touching the
core. FR-028, NFR-006.

**Alternatives considered.** Resolving providers per request (e.g. reading `ever.yml` on the hot
path) — **rejected**: §75.3 is explicit that resolution is boot-once. Baking a default model/cache
vendor into the runtime — **rejected**: an architecture defect under Principle 8.

---

## D11 — Denial-of-wallet defense and its ownership

**Decision.** The runtime **always owns single-flight + the cheap-tier-default backstop**: when a
client or route exceeds its budget, the runtime **degrades to a Tier-0/1 cached or template
response rather than synthesising** — the visitor still gets a page, the wallet stays shut, and a
cap hit is a traced anomaly event. Per-client **rate limits** cap the arrival of novel
(cache-missing) intents. **Ownership of the cap *policy*** (per-client / per-route / global) is an
open clarification.

**Rationale.** §76.5: "Per-client and per-route budget caps bound spend before it happens. When a
client or route exceeds its cap, the runtime degrades to the cheap-tier default … rather than
synthesising." "Single-flight + rate limits collapse a stampede." "The cheap-tier default is the
backstop … a budget breach simply removes the exception." §51 lists budgets as the defense.
NFR-010. The doc spreads budgets across three layers (request/route/global) without pinning which
package enforces the caps.

**Alternatives considered.** No budget backstop (rely on rate limits alone) — **rejected**: §76.5
makes the cheap-tier default the thing that makes the "non-viable, call-the-model-every-request"
row unreachable. Putting all budget enforcement in the runtime by fiat — **deferred**: §76.5's
three-layer spread leaves ownership genuinely open → `[NEEDS CLARIFICATION]`.

---

## Cross-check against Appendix L (the decided MVP stack)

| Runtime concern | Appendix L default | Confirmed fit |
|---|---|---|
| Server substrate | Nitro v3 (h3 v2, Rolldown) — Table 34 | The host band of §15; web-standard, deploy-agnostic. Fixed substrate. |
| Cache / storage | `unstorage` (Nitro drivers) behind `CacheProvider` — Table 37 | One KV API across memory/FS/Redis/CF-KV; L1/L2 portable (§10). |
| Agent / model + routing | AI SDK 6 + AI Gateway, hosted-first — Table 35 | Reached behind `AgentProvider` only on a miss; per-tier model selection (§12). |
| Structured output | AI SDK 6 `Output.object` + Zod (Standard Schema) — Table 35 | Validate stage schema-checks the plan against the kit schema; partial streaming supported. |
| Render / projection | json-render (Apache-2.0) behind `RenderEngine`; Solid default — Table 36 | One IR plan lowered per audience at Project (§55, §75.3). |
| Tier-3 novel-code compile | Oxc (`oxc-transform`) behind `Transformer` — Table 34 | Compiled once, cached out-of-repo; only behind the policy gate (§75.3). |
| Observability | OpenTelemetry — Table 37 | Generation trace + tier/cache analytics (§15.2). |

All runtime tech choices are Appendix L defaults reached through provider tokens — none is
hard-wired into `packages/runtime`. Watch items (L.5): json-render pre-1.0 (wrap behind an Ever Zero
adapter), Nitro v3 beta (scoped risk), local constrained decoding only on a self-hosted tier
(hosted path uses AI SDK `Output`).

---

## Open clarifications (carried from the spec; route to Governance before implementation)

1. **Denial-of-wallet budget ownership** — does per-client/per-route cap *enforcement* live in
   `packages/runtime` or an adjacent security/policy feature? §76.5 spreads budgets across
   request/route/global without pinning ownership. **Status (code):** the shipped runtime owns the
   *backstop* unconditionally — `src/budget/budget.ts` exports `evaluateBudget()`, a `SpendMeter`
   contract, and `InMemorySpendMeter`; on a breach it returns `degrade-cheap-tier` capping the
   permitted tier (default Tier-1) and the generate stage honours the ceiling via `capTier`. The
   *cap-policy source* stays injected (`SpendMeter`), so moving ownership later changes only the
   source, not runtime behaviour. The ownership question itself remains open.
2. **Speculative pre-generation (FR-030)** — in scope for this package's MVP or deferred? §11
   describes hover/viewport/traffic-pattern pre-generation; the MVP scope (§42) does not call it
   out. **Status (code):** still a seam — not wired into the hot path. The adjacent demand-harvest
   subsystem (`src/demand/*`) and the background-tail builder (`src/background-tail/*`) provide the
   across-request machinery a future pre-generation hook would sit on. Remains deferred.
3. **Binding vs illustrative latency (NFR-008)** — which §8 tier-table figures (Tier-0 ~10–40 ms
   … Tier-3 ~0.3–3 s) are binding acceptance thresholds versus stated targets? Still open; the code
   carries no latency assertion, only the cache-first share target.
4. **Semantic similarity threshold default** — §10 says "conservative thresholds" with no number;
   the binding *governance* default remains undecided. **Status (code):** the runtime now ships a
   conservative, overridable SAFE default `DEFAULT_SEMANTIC_THRESHOLD = 0.92` in
   `src/cache/policy.ts`, applied by `PolicyResolver.semanticThreshold(route)` and clamped into
   `[0,1]` at probe time (`src/cache/two-layer.ts` `clampSimilarity`). A deployment overrides it
   per-route (`CachePolicy.semanticThreshold`) or globally
   (`PolicyResolverOptions.defaultSemanticThreshold`). The binding value is the safe default 0.92
   pending a Governance decision to bless or change it.
5. **Cache TTL defaults + traffic-rollup cadence** — §10/§8.1 reference TTLs and an "on a
   schedule" rollup without concrete default values. **Status (code):** TTL stays OPTIONAL on
   `CachePolicy` (no binding numeric default — when omitted, entries are bounded only by tag/version
   invalidation). The rollup cadence is exposed as the runtime method `rollupTraffic()` for an
   external scheduler to call; the runtime does not embed a timer. Both remain governance-open for a
   binding default.

---

## D12 — Implementation cross-check (shipped `packages/runtime`)

The implementation landed RICHER than the Phase-1 plan envisioned. This section records where the
shipped code DIFFERS from the plan's projection (corrected additively in the other spec files) and
the additive seams that hardening added. Nothing below removes a requirement; it documents drift so
the spec stays aligned with what runs.

**Substrate / dependencies (corrected drift).** The plan named Nitro v3 / h3 v2 as the host
substrate and `@opentelemetry/api` as a direct dependency. The shipped `packages/runtime/package.json`
depends on `@ever-zero/core`, `@ever-zero/kernel`, `@standard-schema/spec`, `hookable`, `unstorage`, and `zod`
only — **no `nitropack`/`h3`, no `@opentelemetry/api`, and no `src/server.ts`**. The runtime is a
pure conductor over the web-standard `Request`/`Response` types; the Nitro/h3 host binding and an
OTel exporter remain a *future integration seam* (see Known gaps G1). Telemetry is a vendor-neutral
interface (`src/trace/telemetry.ts` `Telemetry`/`Span` + `NoopTelemetry` + `withSpan`/`withSyncSpan`),
defaulting to no-op — the runtime owns only the seam, never an SDK (Constitution P8 honoured by NOT
importing OTel). `unstorage`/`zod`/`hookable` are generic UnJS/standard libraries, not vendors of a
swappable capability.

**Public surface (corrected drift + additive seams).** `createRuntime` and the `Runtime` interface
ship from `src/runtime.ts` (re-exported by `src/index.ts`); the fixed-order conductor is
`makeConductor` in `src/handle.ts`. The `Runtime` surface is `{ handle, warm, rollupTraffic }` PLUS
two additive members: `invalidate(ev)` (exposes data/model/kit invalidation for the watch/improvement
loop) and a read-only `hooks` bus (`RuntimeHookable`, built on `hookable`) carrying the
`request:served` / `trace:written` / `promotion:emitted` / `route:prebake-candidate` /
`cache:invalidated` events. `warm()` returns `WarmResult = { prebaked, attempted?, failed? }` (the
plan's `{ prebaked }` is preserved as the required field). `RuntimeConfig` is broader than the
contract's three fields: `cachePolicy?` is now OPTIONAL and additive fields `manifest?`,
`modelVersion?`, `validate?`, `telemetry?`, `traceSink?`, and `promotion?` are accepted. `handle(req)`
returns `Promise<Response>` (web-standard) — the `RenderResult` shape is retained as an exported type
for callers, now `{ body, tier, cacheHit }` (the trace is delivered via the `traceSink` /
`trace:written` hook rather than on the per-call result).

**Additive subsystems shipped beyond the eight-stage core (all additive — see new FRs).** The
runtime grew several across-request and post-gate subsystems the original spec did not enumerate, each
behind its own `index.ts`: personalization cohorts (`src/personalization/*`, feature 032 — claims →
coarse `VisitorClass` adding `region`/`stage` buckets); post-gate execution placement
(`src/placement/*`, feature 026 — WHERE cleared output runs: server sandbox vs client island);
agentic primitives at render (`src/agentic/*`, feature 027 — Skills/Memory/Tools + a budgeted
`ToolLoop`); serve-time demand harvest (`src/demand/*`, feature 028 — unmet-demand signals →
route-synthesis proposals); data-repo watch (`src/watch/*`, feature 031 — the one shared
revalidate-vs-rebake decision + watcher + reconciler); self-healing Tier-3 codegen
(`src/tiers/synthesis/*`, feature 029 — a bounded heal loop around synthesis with escalation +
safe fallback); and the instant-home + background-tail killer-demo orchestration
(`src/instant-home/*` + `src/background-tail/*`, feature 030). These are documented as additive FRs
and a cross-feature note (they belong to sibling features but surface as runtime exports).

**Capability guards + seams hardening added.** `src/providers.ts` exposes `hasSemanticLayer(cache)`
and `supportsEmbedding(grounding)` type guards so the runtime narrows OPTIONAL L2 seams
(`CacheProvider.searchSemantic`/`indexSemantic`, `GroundingProvider.embed`) before reaching for them
— an exact-only KV driver is a valid `CacheProvider`. `collectAgentStream` accepts an OPTIONAL
`AbortSignal` for prompt cancellation. The `RuntimeError` taxonomy is broader than the plan's four
codes (now twelve: per-stage `*-failed` codes plus `manifest-miss`, `budget-exceeded`,
`warm-reached-db`, `invariant-violation`) with typed subclasses (`ValidationFailedError`,
`ManifestMissError`, `BudgetExceededError`, `WarmReachedDbError`) and `asRuntimeError`/`isRuntimeError`
helpers. The conductor maps error codes to HTTP status (validation/manifest → 502, else 500) and
NEVER leaks raw model output (body is the typed code only).

**Verified-still-present (recent work removed nothing).** Every symbol the contracts reference exists:
`cacheKey()` (`src/cache/key.ts`), the two-layer `probe`/`fill` (`src/cache/two-layer.ts`
`TwoLayerCache`), `selectTier` + `PROMOTIONS` + `observe` (`src/tiers/select.ts`, `src/tiers/promote.ts`
`PromotionEngine`), `invalidate` (`src/cache/invalidate.ts`), the eight stages
(`src/pipeline/*.ts`), `STAGE_ORDER`, the `TrafficArtifact` schema validators
(`src/traffic/rollup.ts` `validateArtifact`/`TrafficArtifactSchema`), trace + replay
(`src/trace/*.ts`). The fixed order and cache-before-model invariant hold in `src/handle.ts`.

---

## Known gaps / follow-ups (DOCS-ONLY — recorded here, NOT fixed in this pass)

These are real implementation observations found while aligning the spec. Per the docs-only rule
they are recorded, not changed in code.

- **G1 — Nitro/h3 host band + OTel exporter not yet shipped.** The plan + tasks (T061, plan
  Technical Context "Server substrate") describe mounting `handle()` over a Nitro v3 / h3 v2 host
  and an OpenTelemetry exporter adapter. Neither has landed: there is no `src/server.ts`, no
  `nitropack`/`h3`/`@opentelemetry/api` dependency, and `Telemetry` defaults to `NoopTelemetry`. The
  runtime is host-agnostic over web-standard `Request`/`Response`, so the binding is purely additive
  when added. Tracked as an open task (see tasks.md T061 note and new T071/T072).
- **G2 — `@ever-zero/core` does not yet export `CacheProvider`/`RenderEngine`/`Transformer`.** `src/providers.ts`
  carries a `TODO(M0)` declaring the STRUCTURAL shapes locally and re-exporting them, so the runtime
  compiles standalone. When feature 002 publishes the named exports, `providers.ts` collapses to a
  re-export with no call-site change. This is intentional and documented in-code; no action needed in
  this pass beyond recording it.
- **G3 — Validate stage's kit schema is optional in M1.** `schemaCheck` (`src/pipeline/validate.ts`)
  treats a present, non-null IR as "unverified-but-present" until feature 004 injects the kit schema
  via `RuntimeConfig.validate.kitSchema`. Faithfulness checking against the grounding snapshot is
  fully live. The structural-schema gate is therefore a no-op until the schema is wired — a known,
  documented M1 limitation, not a defect.
- **G4 — Binding TTL default + rollup cadence still undecided.** As above (clarification 5): no
  numeric TTL default is baked in; the rollup is pull-based via `rollupTraffic()`. A scheduler must
  be wired externally. Governance-open.
