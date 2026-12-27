---
title: Observability
sidebar_position: 5
---

# Observability

Ever Zero is observable along the same seam everything else is: a **swappable contribution** selected by token, no-op until you wire one (Constitution [Principle 8](../concepts/the-constitution.md)). The runtime emits one **correlated trace per served request** — the render pipeline's structural spans plus the [Agent](../concepts/the-agent.md)'s `agent.generate` subtree — and that trace doubles as a **replay recipe**: its provenance keys reproduce the exact response offline (spec 017-eval-harnesses, NFR-005).

This page is honest about shipped-vs-pending. The **in-memory contribution** — traces, operator signals, anomaly alerts, the `0` sink, and the usage/cost attributes on the agent path — is wired and tested today. A **live OTLP exporter** that ships those traces to an external backend is **not yet shipped** — it sits behind a seam, marked `TODO(M7)`. Both states are spelled out below.

## One trace per request

A served request produces a single `GenerationTrace` (`apps/e2e/src/otel/spans.ts`): a `traceId`, the `route`, an array of spans, the agent subtree, and `totalMs`. The render pipeline contributes the **structural spans** — `http.request`, `route.resolve`, `cache.lookup`, `ground.snapshot`, `agent.generate`, `project.html`, `eval.sample`, `cache.write` — and the AgentProvider nests its `agent.generate` subtree *inside the same trace* so the two compose into one (spec 007-provider-ai-sdk, §72.2).

Every span carries the **provenance keys** that make the trace replayable:

| Key | Meaning |
|-----|---------|
| `intent` | the classified request (`name` + params) |
| `groundingSnapshot` | the grounding snapshot id the plan cited |
| `dataVersion` | the data-repo version (`ever.data@vNNN`) |
| `modelVersion` | the routed model |
| `kitVersion` | the render-kit version (`kit@vNN`) |
| `seed` | the determinism seed |
| `tier` | which [render tier](../concepts/render-tiers.md) served (0–3) |
| `cache` | `hit-exact` \| `hit-semantic` \| `miss` |

`replayRecipe(trace)` returns exactly those keys from the trace's first span (every span shares the triple). Because a fixed `(intent, dataVersion, seed)` is reproducible (Principle 3), that recipe re-renders the response — the same mechanism rollback rests on. An **empty trace cannot replay**: `replayRecipe` throws rather than fabricate keys (NFR-005), so a non-replayable trace surfaces loudly.

When the keys are flattened onto OTel span attributes they cluster under a single `ever.` prefix (`PROVENANCE_ATTR_PREFIX`, `apps/e2e/src/otel/provenance.ts`): `ever.intent`, `ever.data_version`, `ever.seed`, `ever.tier`, `ever.cache`, and so on.

## The usage & cost attributes (the C3 set)

The `agent.generate` subtree is the only span that talks to a model, so it carries the **usage and cost** attributes. These are pinned in `packages/plugins/provider-ai-sdk/src/trace.ts` and written on the agent path in `agent.ts` from the AI SDK / AI Gateway's native `LanguageModelUsage`.

| Attribute | Source | Status |
|-----------|--------|--------|
| `gateway.provider` | routed provider (e.g. `anthropic`) | always set |
| `gateway.model` | routed model string | always set |
| `gateway.fallback` | failover hops; `0` when the primary served | always set |
| `cost.usd` | the turn's spend at cost — every billed call (tool-loop steps + repairs), no markup | **required** (FR-012) |
| `prompt.tokens` | `usage.inputTokens` | when reported |
| `output.tokens` | `usage.outputTokens` | when reported |
| `total.tokens` | `usage.totalTokens` | when reported |
| `cache.read.tokens` | cached input tokens read | when reported |
| `cache.write.tokens` | cached input tokens written | when reported |
| `reasoning.tokens` | reasoning/thinking output tokens | when reported |

Per spec Clarification 3 (**C3**), only `cost.usd` is mandated at MVP; the token metrics are **recorded-when-reported** — a gateway that omits a field simply omits the attribute, and **no field is ever invented**. `cost.usd` is what the turn really cost, as each provider reports it: the AI Gateway's `cost` (plus `marketCost` on a BYOK call, which the gateway does not charge), or OpenRouter's usage accounting (`usage.cost`, plus `cost_details.upstream_inference_cost` on a BYOK call); a provider that reports no price (Anthropic direct, a local server) reads `0`. Ever One meters it at cost, with no markup. On the [creds-free offline path](../concepts/the-agent.md#creds-free-by-default) the deterministic agent records this *same* span with `gateway.provider = "offline"`, `gateway.fallback = 0`, and `cost.usd = 0`, so a dev render is unmistakable in a trace while reporting no tokens (no model was called).

The subtree also emits the loop boundary as span **events** — `tool.call`, `tool.result`, `validate`, `repair` — so you can watch the [render-time tool loop](../concepts/the-agent.md) and the validate-or-repair cycle inside a single trace.

## Tracing a non-deterministic web

A generated site is only operable if every response is explainable after the fact (§15.2). The challenge is that a non-deterministic generator produces a different output for every new (intent, data) pair — the classic "why did it say this?" is unanswerable without provenance. Zero solves this structurally: **the trace is the provenance**, and the OTel span tree is the artifact that makes the non-deterministic web debuggable.

The render pipeline and the AgentProvider emit **two distinct OTel subsystems** that share one trace. The operator's first skill is reading them as a single span tree, not correlating two separate telemetry streams. Here is what one cache-miss Tier-2 request looks like end to end (§76.2):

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

Because every span in this tree carries the same provenance triple (data version, kit version, seed), the trace *is* a replay recipe: pin `(intent, data@v812, kit@v44, seed)` and you reproduce the response offline. "Why was this request slow / expensive / wrong?" is one OTel query, not a correlation exercise across two dashboards.

### OpenTelemetry instrumentation

Zero uses OpenTelemetry as the **exporter contract** (§51). Spans are emitted in a standard OTel shape so they land in any compatible collector — Jaeger, Honeycomb, Grafana Tempo, Datadog — without adaptation. The instrumentation surface covers:

- **Pipeline spans** — one span per render-pipeline stage (`route.resolve`, `cache.lookup`, `ground.snapshot`, `project.html`, `eval.sample`, `cache.write`), all nested under a root `http.request` span.
- **Agent subtree** — the `agent.generate` span, instrumented natively by the AI SDK and AI Gateway; carries token counts, provider, fallback hops, cost, and constrained-decoding backend as OTel events.
- **Zero attributes** — all provenance keys flattened under the `ever.` prefix (`ever.tier`, `ever.cache`, `ever.cost_usd`, `ever.route`, `ever.data_version`, `ever.seed`, …) for uniform grouping in any query language.

The `SpanExporter` seam (a thin `export(trace)` interface) is where a concrete exporter or collector endpoint is wired. The `otel:otlp` token resolves to a dep-free OTLP/HTTP exporter (M7 realized) when an endpoint is configured; without an endpoint the in-memory accumulator alone fills that role. That separation is deliberate: the instrumentation and the exporter compile-time-separate, so an app that has not wired an exporter still accumulates traces for signal derivation without any external SDK dependency on the hot path.

:::note
The AI SDK and AI Gateway instrument the `agent.generate` span **natively** — Zero does not wrap or re-instrument them. Token counts, provider, and cost arrive as SDK-emitted attributes that Zero's pipeline promotes into the shared trace. This means provider-level changes (a new AI Gateway fallback tier, a new model's token schema) are picked up without changing the Zero instrumentation layer.
:::

## Operator signals & anomalies

From accumulated traces the contribution derives the four **operator signals** an operator actually watches (`apps/e2e/src/otel/signals.ts`, FR-021/023):

- **Tier mix** — the share of traffic at Tiers 0/1 vs 2 vs 3. Healthy is **≥90% at Tiers 0/1**; a Tier-3 climb means the [promotion loop](../concepts/render-tiers.md) is falling behind.
- **Cache hit-rate** — exact + semantic hits (healthy 90–98%).
- **Per-route faithfulness** — the `validate`-stage score per route (p50 + min).
- **Cost per route** — grouped per route and sorted **descending** (the operator's attention order), each bucketed into a Table-7 USD band (`<$0.04`, `$0.04-1`, `$1-4`, `>=$4`). A band is a *signal*, not a failure.

`detectAnomalies(signals)` (`apps/e2e/src/otel/anomaly.ts`, FR-022) raises typed alerts against a baseline — `tier3-spike`, `eval-score-drop`, `injection-pattern-match` — each stamped with `firedAt` so they fire *before users are affected*. For example, a route whose faithfulness p50 drops below the floor fires an `eval-score-drop` carrying that route.

The four signals map to the §76.2 operator table:

| Signal | Healthy | Why it matters |
|--------|---------|----------------|
| Tier mix (share at 0/1 vs 2 vs 3) | ≥90% at Tier 0/1 | Tier-3 share *is* the cost curve; a rising tail means money leaking |
| Cache hit-rate (exact + semantic) | 90–98% | The master variable; everything else is downstream of it |
| Faithfulness (p50 and per-route min) | p50 ≥0.95, no route <0.85 | The trust signal; a single low-faithfulness route is the §27 risk made concrete |
| Cost per route ($/1k requests) | tracks Table 7 USD bands | Localises spend to a *route*; denial-of-wallet and poor-fit pages are visible early |

## Cost per route as an operational object

Because every trace carries `ever.route` and `ever.cost_usd`, the cost table of §25 is not a static illustration — it is a live grouping derived directly from OTel data (§76.3). The operator's regular ritual is reading **cost-per-route descending**: the top of that list is exactly where promotion budget, prebake priority, and human review attention should go.

A route sitting in the "$1–4 / 1k" band of Table 7 is a signal, not a failure — it tells you that route's traffic is too long-tailed for caching to help. The honest responses are:

1. Invest in promotion — distil a Tier-2 template from recurring Tier-3 generations so future requests stop reaching the model.
2. Adjust the prebake set — add the route to the Tier-0 baked set if demand is high enough and the data is stable.
3. Hand-build it — if the economics genuinely do not fit the generative model (§27's "when not to use Zero"), build a static page instead.

This per-route cost signal feeds directly into the self-improvement loop (§76.4): the loop's proposal priority is sorted by this same descending cost list, so eval budget and human review attention track spending automatically. Cost-per-route is what turns the §25 economic argument into a dial you can turn at the operator layer.

:::tip
Sort the cost table weekly, not per-deploy. Tier-3 generation is normal on new traffic; what you want to catch is a route that *stays* expensive across multiple reporting windows — that is the promotion-loop signal that a template should be distilled.
:::

## Absence never breaks a render

The load-bearing invariant is **`ABSENCE_DOES_NOT_BREAK_RENDER`** (FR-020): with no exporter configured the contribution is a strict no-op. `createOtelObservability()` reports `configured: false`, `record()` accumulates nothing and returns, and `signals()` / `anomalies()` / `replayRecipe()` **never throw** — so an unconfigured deployment renders exactly as before. Observability is something you turn *on*, never something whose absence can take a page down (Principle 9).

The `0` CLI wires the same contribution: the `@ever-zero/e2e` plugin registers a single observability sink (`ever-e2e-otel`) on the kernel's `ObservabilityPoint`. The sink is **fire-and-forget** — its `emit(event)` returns `void`, is never awaited by the kernel, and never throws — and with no exporter it too is a no-op (`apps/e2e/src/plugin.ts`, verified in `apps/e2e/test/plugin-otel.test.ts`).

## Selecting an exporter — and what is not yet shipped

A `SpanExporter` is a deliberately narrow seam — just `export(trace)` — selected by **token in `ever.yml`**, never hard-wired (Principles 8/9):

```yaml
observability:
  exporter: otel:otlp   # selects a SpanExporter token; ABSENT ⇒ no-op (FR-020)
```

When an exporter is wired, `record(trace)` accumulates the trace in memory for signal derivation **and** forwards it to the exporter exactly once.

What ships **today**: the contribution, the in-memory accumulator, signals, anomalies, the replay recipe, the `agent.generate` usage/cost attributes, the `0` sink, and a **dep-free OTLP/HTTP exporter** (`apps/e2e/src/otel/exporter.ts`) that posts OTLP/JSON via `fetch` without requiring `@opentelemetry/sdk-trace-node` — all exercised by `apps/e2e/test/observability.test.ts` and `plugin-otel.test.ts`. The OTLP exporter is annotated **M7 (REALIZED)** in `apps/e2e/src/otel/contribution.ts`.

The `otel:otlp` token resolves to this real sending exporter when an endpoint is configured — via `observability.exporterEndpoint` in `ever.yml`, the `OTEL_EXPORTER_OTLP_ENDPOINT` env var, or an injected factory. Without any endpoint or factory wired, `selectSpanExporter` throws a typed `OtelExporterPendingError` — a loud misconfiguration error, not a silent no-op. Configuring an endpoint in `ever.yml` causes spans to be sent; the in-memory accumulator also continues to run for signal derivation.

What remains **future work**: a standalone plugin package that packages this functionality as a first-class installable plugin. The current implementation lives in `@ever-zero/e2e`; the seam contract (`SpanExporter`) is stable and a plugin written against it now will work without change when the standalone package ships.

:::note
If you configure `observability.exporter: otel:otlp` without providing an endpoint (`observability.exporterEndpoint`, `OTEL_EXPORTER_OTLP_ENDPOINT`, or an injected factory), the runtime throws `OtelExporterPendingError` at boot — a deliberate loud failure so the misconfiguration is never silently swallowed. Set an endpoint to enable live export.
:::

## Related

- [The Agent & the Request Lifecycle](../concepts/the-agent.md) — where `agent.generate` sits and what the validate/repair events mean.
- [Render Tiers & the Promotion Loop](../concepts/render-tiers.md) — the tier mix and cache hit-rate the signals report; the `x-ever-tier` / `x-ever-cache` response headers.
- [Configuration](./configuration.md) — `ever.yml`, token selection, and the `.ever/evals/` snapshots faithfulness scores compare against.
- [Evaluating and Observing](../operating/evaluating-and-observing.md) — the two eval harnesses (render quality vs. trajectory), the self-improvement loop gates, and how cost-per-route drives prebake priority in operations.

## Learn more

- [Part III · Architecture From First Principles](../design/03-architecture.md) — §15.2 Observability and debugging the generated web; §15.3 deployment targets and portability of the traffic signal.
- [Part XXIII · Eval & Operations](../design/23-eval-and-operations.md) — §76.2 Observability: tracing a non-deterministic web (the full OTel span tree walkthrough); §76.3 cost per route as a live operational object; §76.4 operating the self-improvement loop safely.
