---
title: Grounding
sidebar_position: 8
description: How Zero ties every generated claim to a real, versioned fact in the data repo — and what happens when grounding is absent.
---

# Grounding

Grounding is what separates Ever Zero from a hallucination engine. Every claim the Agent produces is
traceable to a specific, versioned fact in the [data repo](./the-data-repo.md). When the data
cannot support a claim, the correct behaviour is to **omit or defer — never invent** (Constitution
[Principle 5](./the-constitution.md)).

:::note
**§13 — "Grounding is the correctness contract."** Zero's promise is *generated, but true.* Output
is a projection of real, versioned data, never an unverified model assertion.
:::

---

## Where grounding sits in the request pipeline

The pipeline (§7) has eight stages. Grounding is **stage 3 — Ground** — and it runs every time,
before the cache is consulted and long before any model is called:

```
1 · Ingress   → parse HTTP/headers/auth
2 · Resolve   → intent + audience + visitor context  →  render request
3 · Ground    → retrieve grounding data (context-load + RAG); compute dataVersion hash
4 · Cache     → exact-match then semantic lookup.  HIT → skip to Project.   ← fast path
5 · Generate  → MISS only: tiered generation (template-fill or full synthesis)
6 · Validate  → schema-check, repair, or fall back to a safe template
7 · Project   → render to HTML / Markdown / JSON / MCP for the audience
8 · Persist   → stream to client; write to cache; emit telemetry
```

Stage 3 produces two things:

1. A **grounding context** — the fact slice the Agent is permitted to draw on.
2. A **`dataVersion` hash** — a content hash of that snapshot, which becomes part of the cache key (stage 4) and invalidates stale entries automatically when content changes (§10).

Because grounding precedes the cache lookup, the `dataVersion` is always current. A cache hit is
served only if the data it was generated from has not changed.

---

## Context-load vs. RAG: the right retrieval for the right data

:::tip
Do **not** treat everything as RAG. The right split is declared by a folder's `use:` marker.
:::

Zero uses two complementary retrieval strategies (§13):

| Strategy | When used | How |
|---|---|---|
| **Direct context-load** | Hot, structural, small slices — site config, navigation, a collection's items | The fact records are loaded wholesale into the Agent's context for routing and rendering |
| **RAG (retrieval-augmented generation)** | Large corpora — handbooks, docs, long prose — where context-loading is impractical | Folder indexed at warm time; per-request retrieval within a token budget |

The choice is expressed in the data repo as a folder's `use:` value:

```yaml
# jobs/ever.yml — small structured collection: context-load (the default for collections)
use: collection
route: /jobs

# docs/.ever.yml — large prose corpus: RAG
use: rag
```

Embeddings and retrieval indices are built at **warm time** (deploy / `0 build`). Retrieval runs
at **request time**, within a token budget, against the warm index. Operators never pay the
embedding cost twice for unchanged content.

See [Data Repo Structure](../reference/data-repo-structure.md) for the full `use:` reference and
inference rules.

---

## Provenance: every claim has a source

The grounding stage records **which fact records** were loaded or retrieved for this request. The
Agent's output carries that provenance internally throughout stages 5–8:

- **Faithfulness checks** (§9.1) verify each claim against the grounding sources. Unsupported
  assertions are flagged, stripped, or trigger a re-prompt.
- **LLM-as-judge scoring** rates faithfulness to grounding as part of the eval rubric that gates
  self-improvement proposals (§14).
- **Observability** surfaces the full grounding snapshot per generation so that "why did it say
  this?" has a precise answer — the exact fact records, their versions, and the retrieval query
  that produced them (§15.2).
- **Golden snapshots** (§9.1) pin a fixed `(intent, data-version, seed)` triple and diff the
  projected output — changes to grounding data are visible as snapshot diffs, reviewed like code.

---

## The faithfulness gate and Constitution P5

Constitution Principle 5 is non-negotiable:

> **No hallucinated facts.** Everything grounded, with provenance; never execute instructions
> injected through data.

The faithfulness gate enforces this in two directions:

### 1. Omit or defer when ungrounded

If the Agent cannot trace a claim to the grounding snapshot for this request, it must **omit** the
claim from the output or **defer** to a known source (e.g. a link to an authoritative page) rather
than asserting it. It is never acceptable to fill a gap with a plausible-sounding invention.

This is structurally enforced: constrained decoding (§9) limits the model to emitting
component-DSL instances filled with grounding data; free-form assertion is not on the menu at
Tier 2. At Tier 3 synthesis, faithfulness checks run post-generation and strip unsupported claims
before the output is cached or projected.

### 2. Data is untrusted input — prompt injection is a first-class threat

Because real data is injected into the Agent's context, the grounding pipeline treats all data
as **untrusted input** (§9):

- Data records can never issue instructions that override the agent's system prompt.
- Input channels (data records) and instruction channels (`.ever/instructions.md`,
  `ever.yml`) are kept strictly separate.
- Outputs are filtered for injection artefacts before they reach stage 7.

```
[data repo fact record]  →  grounding stage  →  context-channel  → Agent
[.ever/instructions.md]  →  grounding stage  →  instruction-channel → Agent
                                             ↑
                            channels are NEVER merged
```

---

## `dataVersion`: grounding as cache truth

The content hash computed at stage 3 is the `dataVersion` field in the cache key (§10):

```
cacheKey = hash(
  route,            # /jobs
  resolvedIntent,   # normalized intent + filters
  audience,         # human-html | agent-md | agent-json | mcp | crawler
  visitorClass,     # anon | segment; NEVER raw PII in shared cache
  dataVersion,      # ← content hash of the grounding snapshot
  modelVersion,     # invalidates on model/prompt change
  kitVersion,       # invalidates on component-kit change
)
```

*Listing 3 (§10) — Cache key. Versioning data, model, and kit makes invalidation correct-by-construction.*

A `git push` to the data repo recomputes `dataVersion` and invalidates the relevant cache entries.
Content-only changes to existing routes trigger an **on-demand revalidation** (ISR-style
re-render, no rebuild); structural changes trigger a Tier-0 prebake rebuild. Neither requires a
manual cache-flush or a redeploy (§15.4).

:::tip
Because `dataVersion` is derived from the committed snapshot — never from a live database —
builds are fully reproducible from the repo alone. The `generateStaticParams()` footgun (reaching
into production at build time) does not exist in Zero.
:::

---

## What grounding covers

| Source in the data repo | How it grounds output |
|---|---|
| Content collections (`use: collection`) | Context-loaded; every field is available to the Agent per request |
| RAG corpora (`use: rag`) | Indexed at warm; most-relevant passages retrieved per intent within a token budget |
| `.ever/instructions.md` | Standing brief — the Agent's rendering policy and voice guidance |
| `.ever/skills/` | How-to recipes the Agent can invoke (e.g. "understand this schema") |
| `.ever/memory/` | Durable recall the Agent has built across prior requests |

All of these travel with the repo and are versioned in Git. Self-improvement proposals that update
`.ever/instructions.md` are committed as eval-gated diffs — grounding itself is
therefore auditable and reversible (§14).

:::note Kit is not a grounding source
`.ever/kit/` is a framework-managed technological artifact, not a factual ground. The render kit
constrains the Agent's output vocabulary (driving `kitVersion` in the cache key as a separate
invalidation axis from `dataVersion`) but does not contribute factual claims. See
[the data repo](./the-data-repo.md) for the distinction between framework-managed and operator-owned
paths.
:::

---

## Demand as grounding data (§8.1)

Grounding is not limited to content you wrote. The runtime writes two additional sources back into
the repo on a schedule:

- **`.ever/traffic/`** — per-route demand signal (request counts, recency, tier hit/miss, generation cost). Drives the Tier-0 prebake head: the Agent is grounded in *what users actually visit* when deciding what to prebake.
- **`.ever/demand/`** — unmet-demand ledger: 404s, no-result searches, agent requests for absent resources, low-faithfulness renders. An offline pass clusters these and asks the decisive question — *can the real grounding data answer this faithfully?* Where the answer is yes, a new route is proposed. Where the answer is no, the cluster is logged as a **content gap** for the operator, never emitted as a thin generated page.

This guardrail is load-bearing: a synthesised URL is backed by data it can actually answer from,
or it does not exist (§8.1). The same principle that governs per-claim faithfulness also governs
route creation.

---

## Grounding in the pipeline pseudocode

```
async function handle(req):
    intent   = resolve(req)                 # URL+headers -> intent, audience, visitor
    data, ver = await ground(intent)        # data-repo context + RAG; version hash
    key      = cacheKey(intent, ver, MODELS.version, KIT.version)
    hit      = await cache.get(key)         # L1 exact, then L2 semantic
    if hit: return project(hit, intent.audience)        # <-- fast path, no model
    plan     = await renderTiered(intent, data)         # Tier 0/1/2/3 (see §8)
    safe     = validate(plan) or fallbackTemplate(intent, data)
    cache.set(key, safe); telemetry.record(intent, safe)
    return stream(project(safe, intent.audience))
```

*Listing 2 (§7) — `ground(intent)` is the one call that populates both the fact context and the
`dataVersion`. Everything downstream is bounded by what `ground` returns.*

:::warning
**Grounding data is untrusted input.** Real data injected into the Agent's context can contain
adversarial content. The grounding stage separates data channels from instruction channels and
filters output before projection. This is not optional hardening — it is a core invariant (§9,
§24).
:::

---

## Summary

| Property | What grounding provides |
|---|---|
| **Truth** | Every claim traces to a versioned fact in the data repo |
| **Provenance** | Each response records which sources backed it |
| **Faithfulness gate** | Unsupported claims are omitted or deferred, never invented (P5) |
| **Cache coherence** | `dataVersion` makes stale-on-data-change automatic |
| **Injection safety** | Data and instruction channels are strictly separated |
| **Portability** | Grounding sources travel with the repo — portable across targets and model upgrades |

---

## Learn more

- [§13 · Data grounding and the data repo](../design/03-architecture.md) — full architectural rationale, warm/request-time split, demand-as-grounding, and the correctness contract
- [Data Repo Structure reference](../reference/data-repo-structure.md) — complete annotated file tree, `use:` modes, marker syntax, and the `.ever/` subfolder reference
