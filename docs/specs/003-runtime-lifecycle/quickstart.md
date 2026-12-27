# Quickstart — exercising the Ever Zero runtime (request lifecycle, render tiers, cache)

**Feature**: `003-runtime-lifecycle` · **Spec**: ./spec.md · **Plan**: ./plan.md

This shows how a developer verifies the runtime once `packages/runtime` exists. It uses **stub
providers** so the pipeline, tiers, cache, link-integrity, and bi-modal behaviour can be
exercised without a real model, vector DB, or deploy target. Every check maps to a design §
and a spec FR/scenario.

> Prerequisites: Node ≥ 24, the workspace built (`@ever-zero/core`, `@ever-zero/kernel`, `@ever-zero/runtime`).
> Run the suite with `vitest` from the repo root.

---

## 0. Construct a runtime with stub providers

The kernel normally resolves providers at boot (§75.3); for a quickstart you inject stubs
directly into `createRuntime`.

```ts
import { createRuntime } from "@ever-zero/runtime";

const calls: string[] = []; // record provider calls to prove the fast path

const runtime = createRuntime(
  {
    agent: {                         // invoked ONLY on a miss (§7)
      async stream(req) { calls.push("agent"); return stubPlanStream(req); },
    },
    grounding: {
      async retrieve(q) { calls.push("ground"); return stubSnapshot(q); }, // request-scoped (§13)
    },
    cache: stubTwoLayerCache(),      // L1 exact + L2 semantic over an in-memory unstorage (§10)
    render: stubRenderEngine(),      // lowers one plan per audience (§55)
    transformer: stubTransformer(),  // only used for Tier-3 novel code (§75.3)
  },
  {
    // Every config field is OPTIONAL (FR-033) — createRuntime(providers) alone is valid.
    cachePolicy: {
      "/checkout": { exactMatchOnly: true, namespace: "shared" }, // high-stakes route (§10)
      "/jobs": { exactMatchOnly: false, namespace: "shared", semanticThreshold: 0.9 },
    },
    tierModels: { 2: "small-model", 3: "large-model" }, // per-tier model selection (§12, FR-026)
    manifest: stubRouteManifest(),   // route manifest for link integrity (FR-033, §11)
    // Optional additive fields: modelVersion, validate { kitSchema, safeTemplate }, telemetry,
    // traceSink, promotion { distillThreshold, prebakeThreshold } — omitted here to use defaults.
  },
);
```

> Note (shipped surface): when a route declares no `semanticThreshold`, the runtime applies the
> conservative SAFE default `DEFAULT_SEMANTIC_THRESHOLD = 0.92` (overridable per-route or globally).
> The returned `runtime` exposes `{ handle, warm, rollupTraffic }` PLUS additive `invalidate(ev)` and a
> read-only `hooks` bus (FR-031). `handle(req)` returns a web-standard `Response`; the per-response
> trace is delivered via the configured trace sink and the `trace:written` hook (not on the Response).

---

## 1. Cold request → Tier-3 streams while the cache fills

Fire a request for a route never served before — the expensive case (§55).

```ts
calls.length = 0;
const res = await runtime.handle(new Request("https://acme.test/jobs?team=robotics"));
```

**Expect:**
- `calls` contains `ground` then `agent` (a miss grounds, then generates) — **FR-001 order**.
- `res` streams: first bytes arrive before generation completes (low TTFB) — **FR-008, §15.1**.
- After the response drains, the cache holds an entry for this key — the Tier-3 result became
  Tier-1 for identical intents — **FR-012, §10 stream-and-fill, scenario #4**.
- The served tier is `3` (Synthesis); the trace records `cacheHit: "miss"` — **§15.2**.

---

## 2. Repeat the same request → the fast path, no model call

```ts
calls.length = 0;
const res2 = await runtime.handle(new Request("https://acme.test/jobs?team=robotics"));
```

**Expect:**
- `calls` contains **neither** `agent` **nor** `ground` — an L1 hit skips generation entirely —
  **FR-002, FR-006, scenario #1, Constitution P4**.
- Served tier is `1` (CachedGen); `cacheHit: "l1"`; latency is edge-speed (tens of ms) — **NFR-001**.

---

## 3. Rephrasing → the L2 semantic layer serves it

Fire a semantically-near intent within the same data version.

```ts
calls.length = 0;
const res3 = await runtime.handle(new Request("https://acme.test/jobs?team=robotics-team"));
```

**Expect:**
- The L2 layer serves the near match (similarity ≥ 0.9) without invoking the Agent — **FR-005,
  scenario #2**; `cacheHit: "l2"`.
- Repeat against `/checkout` (a near match there): it is treated as a **miss** because
  `exactMatchOnly` disables L2 — **FR-022, scenario #12**.

---

## 4. Agent twin of a human request → one synthesis serves both

Fire the agent equivalent of step 1's human request.

```ts
calls.length = 0;
const agentRes = await runtime.handle(
  new Request("https://acme.test/jobs?team=robotics", { headers: { accept: "application/json" } }),
);
```

**Expect:**
- `calls` contains **no** `agent` call — the human Tier-3 synthesis is reused as Tier-1 for the
  agent audience — **FR-025, §75.3, scenario #7**.
- The resolved intent and grounding snapshot are **identical** to the human request; the cache
  key differs **only** in `audience` — **FR-011, NFR-005**.
- The body is JSON (agent surface), not HTML — the agent path is the human path minus the final
  lowering — **Constitution P7**.

---

## 5. Data change → tag-based invalidation; stale entries not served

Simulate a data-repo push that changes `/jobs` content (recomputes `dataVersion`).

```ts
// Shipped: a PUBLIC method on the Runtime surface (FR-031) — no private accessor needed.
await runtime.invalidate({ cause: "data", tags: ["collection:jobs"] }); // tag-based sweep via CacheProvider
calls.length = 0;
const res5 = await runtime.handle(new Request("https://acme.test/jobs?team=robotics"));
```

**Expect:**
- The previously-cached entry is invalidated; this request **re-grounds and re-generates** —
  `calls` contains `ground` + `agent` — **FR-017, scenario #8, §10 Invalidation**.
- A model/kit version bump (`{ cause: "model" }` / `{ cause: "kit" }`) invalidates **globally** —
  **FR-017, scenario #9**.
- An L2 semantic entry written under the old `dataVersion` is never served after the change —
  **FR-023, scenario #2/#12, §10 false-hit risk**.

---

## 6. Cache stampede → one shared generation (single-flight)

Fire N identical cold misses concurrently.

```ts
calls.length = 0;
await Promise.all(
  Array.from({ length: 50 }, () =>
    runtime.handle(new Request("https://acme.test/jobs?team=design")),
  ),
);
const agentCalls = calls.filter((c) => c === "agent").length;
```

**Expect:**
- `agentCalls === 1` — 50 concurrent identical misses coalesce into **one** generation —
  **FR-021, scenario #11, §15.1**.

---

## 7. Generated link → integrity enforced against the route manifest

Make the stub Agent emit a link to a non-existent route.

```ts
stubAgentEmitsLinkTo("/jobs/does-not-exist"); // not in the manifest
const res7 = await runtime.handle(new Request("https://acme.test/jobs"));
```

**Expect:**
- The dangling link is **repaired or dropped**, never served — **FR-019, scenario #10, §11**.
- A link to a manifest-valid route (`/jobs/senior-rust`) survives, and **following it runs the
  same pipeline** (resolve → ground → cache → project) — **FR-020, §11**.

---

## 8. Validation gate → never serve raw

Make the stub Agent emit a plan with an ungrounded claim and a schema violation.

```ts
stubAgentEmitsUngroundedClaim();
const res8 = await runtime.handle(new Request("https://acme.test/jobs"));
```

**Expect:**
- The output is schema-checked + faithfulness-checked; the ungrounded claim is **stripped
  (omit-or-defer)** and the response is **repaired or falls back to a safe template** — never
  shipped raw — **FR-009, FR-010, scenario #5, §13**.
- The trace's `validation.action` is `repaired` or `fallback-template`, never `serve-raw`.

---

## 9. Replay → reproduce a response exactly from its trace

The trace for every response is written to the configured trace sink and emitted on the
`trace:written` hook (FR-031); the in-memory default sink (`InMemoryTraceSink`) keeps a ring buffer.
Replay reconstructs the `RenderRequest` + grounding snapshot from a trace and re-runs the pipeline.

```ts
// Capture the trace for step 1's request via the hook (or read it from the trace sink).
let captured;
runtime.hooks.hook("trace:written", (t) => { captured = t; });
await runtime.handle(new Request("https://acme.test/jobs?team=robotics"));

// Shipped helpers: requestFromTrace / snapshotFromTrace / replayDrift / isReplayable (src/trace/replay.ts).
const replayedReq = requestFromTrace(captured);
const replayed = await runtime.handle(/* a Request equivalent to */ replayedReq);
```

**Expect:**
- For the fixed `(intent, dataVersion, seed)` the projected output is **byte-reproducible**;
  `replayDrift` reports no drift across the replay versions —
  **FR-024, NFR-002, §15.2, Constitution P3**.

---

## 10. Warm/prebake → reads committed traffic + data only

```ts
const { prebaked } = await runtime.warm(stubRouteManifest());
```

**Expect:**
- The prebaker reads the **committed** `.ever/traffic/` artifact + **committed** data and bakes
  only the head of the demand curve (the hot routes) — **FR-015, §8.1**.
- It **never** reaches a production database; the build is reproducible from the repo alone —
  **FR-016, NFR-007, Constitution P4**.
- The long tail is NOT prebaked — it falls back to on-demand generation, cached on first hit
  (Tier-1) — **FR-015**.

---

## 11. Traffic rollup → a diffable repo artifact

```ts
const artifact = await runtime.rollupTraffic();
```

**Expect:**
- A `TrafficArtifact` (validates against `contracts/traffic-artifact.schema.json`) with per-route
  counts, recency, tier hit/miss, and cost — written back under `.ever/traffic/` — **FR-014, §8.1**.
- It is **facts/state**, diffable across deploys; no code is committed — **Constitution P1**.

---

## 12. Additive subsystems (shipped — exercised by their own suites)

Beyond the eight-stage core, the runtime exports additive subsystems (FR-031 … FR-043). Each has its
own test suite under `packages/runtime/test/`; the steps above are backed end-to-end by
`runtime-e2e.test.ts`. To exercise them:

- **Budget backstop (FR-036):** configure `Budget` caps + an `InMemorySpendMeter`; `evaluateBudget`
  returns `degrade-cheap-tier` past a cap and `generate` caps the tier — `budget-backstop.test.ts`.
- **Cohort cache key (FR-037):** derive a `VisitorClass` from `ProfileClaims` via the personalization
  cohorts; the key changes only in the coarse class field — `cohort-cache-key.test.ts`.
- **Demand harvest (FR-038):** a route miss / search-no-result feeds the scrubbed demand ledger —
  `demand-harvest.test.ts`.
- **Data-repo watch (FR-039):** classify a push as revalidate vs rebake and reconcile —
  `watch-decision.test.ts` / `watch-decision-v2.test.ts`.
- **Instant-home + tail (FR-040):** first request serves home/skeleton; the tail builds in the
  background, durable + idempotent + single-flighted — `instant-home-tail.test.ts` /
  `durable-job-driver.test.ts`.
- **Self-healing Tier-3 codegen (FR-041):** a bounded heal loop with escalation + safe fallback —
  `self-healing-codegen.test.ts`.
- **Execution placement (FR-042):** decide server-sandbox vs client-island with a server floor —
  `placement-decision.test.ts`.
- **Agentic primitives (FR-043):** Skills/Memory/Tools driven by a budgeted tool loop —
  `agentic-tool-loop.test.ts`.

---

## What this quickstart proves (acceptance map)

| Step | FR / scenario | Constitution |
|---|---|---|
| 1 cold Tier-3 stream-and-fill | FR-008, scenario #4 | P4 |
| 2 fast path, no model | FR-002/006, scenario #1 | P4 |
| 3 L2 semantic + exact-match-only | FR-005/022, scenarios #2/#12 | — |
| 4 bi-modal, one synthesis | FR-011/025, scenario #7 | P7 |
| 5 invalidation | FR-017/023, scenarios #8/#9 | — |
| 6 single-flight | FR-021, scenario #11 | — |
| 7 link integrity + navigation | FR-019/020, scenario #10 | P11 |
| 8 validate / omit-or-defer | FR-009/010, scenario #5 | P3, P5 |
| 9 replay | FR-024, NFR-002 | P3 |
| 10 prebake (repo-only) | FR-015/016, NFR-007 | P4 |
| 11 traffic rollup | FR-014 | P1 |

Open items deferred to Governance (do not block the quickstart): denial-of-wallet budget
*ownership* (§76.5), speculative pre-generation MVP scope (FR-030), binding-vs-illustrative
latency figures (NFR-008), the semantic-threshold default, and TTL/rollup-cadence defaults.
