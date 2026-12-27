---
title: "Shadow Mode: Adopt by Proxy"
sidebar_position: 8
description: "Front an existing site as a transparent reverse proxy, learn an Ever Zero copy from live traffic, and cut over route by route — no source code required."
---

# Shadow Mode: Adopt by Proxy

Shadow mode is the adoption path for sites you **cannot see inside**: a Next.js monolith you do not want to touch, a legacy PHP or .NET app, a closed SaaS, a Rails service — anything that accepts HTTP requests and returns HTML or JSON. You put Zero in front as a transparent **reverse proxy**, learn a working Zero copy from the actual traffic, and flip routes over when parity clears a bar. No source access required.

:::info When to choose shadow mode
Use shadow mode when:
- you do not own the source, or it is too costly to read (see [Source-based migration](../design/05-product-and-platform.md) for the source path, §24.1)
- the existing site is polyglot or legacy (PHP / .NET / Rails / SaaS)
- you want to validate parity with production traffic before committing any route

For apps you own and can read: **in-place init** (§24.7) or **source-based migration** (§24.1) are faster starting points. Shadow mode and source migration can also be combined — structure from source, priorities and behaviour from traffic.
:::

## The five steps (§24.6)

Shadow mode is the framework's own self-improvement loop (§14, §8.1) pointed at an incumbent site, with the origin as ground truth and parity as the eval.

### 1 · Proxy & observe

Zero passes every request through to the origin unchanged. While it does, it records:

- the **request** — URL, query params, headers, visitor class (§56)
- the **response** — HTML / JSON, status code
- **upstream API calls** that flow through it: a SPA's `XHR` / `fetch` traffic, a headless back-end's responses

The origin serves every user normally. Nothing changes for visitors during this phase.

### 2 · Learn

From the corpus of observed request/response pairs, Zero infers:

- the **route graph** — which URL patterns exist and how they are parameterised
- the **data behind each route** — extracted from responses, not from source
- **repeated component shapes** → kit schemas (§9.2)
- the **data-source / API call graph** — which endpoints back which routes; these become candidate skills and tools (§24.1)

:::note Skills and tools, not memorised responses
The goal of this step is to discover the real data sources *behind* the responses and bind to them (§35), so the Zero copy stays fresh — not frozen. Memorising rendered responses would bake in stale data.
:::

### 3 · Shadow-render

Zero renders the inferred routes on a **private, owner-only domain** — a living preview of the migrated site, built from behaviour rather than code. No visitor sees this domain; it exists only for the owner to inspect and evaluate.

### 4 · Continuously evaluate

Every shadow render is diffed against the real origin response. This is a **live** version of the migration benchmark (§24.2), scoring per-route parity over time rather than as a one-shot corpus run. Metrics tracked per route:

- **Content parity** — same information (facts, records, headings) as the origin page
- **First-request latency** — cold render (cache miss, full generation) vs. origin SSR
- **Subsequent-request latency** — warm speed once cached and promoted (§8.1)

### 5 · Cut over, route by route

When a route's parity score clears a configured threshold:

1. Flip that route from shadow-only to **serving** (Zero-in-front coexistence — §24, §24.1), with the origin as fallback.
2. Cold routes — those the origin has not served yet — simply wait until traffic teaches them (§8.1).
3. Routes the origin **never had** but visitors keep requesting are *synthesised* from the demand ledger (§8.1): the migrated site can grow past the original, not merely copy it.

:::tip It is the self-improvement loop, aimed at migration
Observe → learn → render → evaluate → promote is exactly the loop of §14 and §8.1. Only here the origin is the ground truth and parity is the eval. Shadow mode is not a new mechanism; it is the same loop pointed at an incumbent site until Zero can replace it.
:::

## What observation can and cannot learn

Shadow mode is honest about its limits.

| Capability | Can learn | Notes |
|---|---|---|
| GET surfaces | Yes | Safe to observe and replay against the shadow |
| Mutations (checkout, login, form posts) | No | Side effects — never replayed against the origin; must stay on origin or become explicit tools (§24.1) |
| Network calls (SPA XHR / fetch) | Yes | Visible to an edge proxy |
| In-process calls (monolith DB queries) | No | Not visible at the edge; Zero falls back to response-diff inference and §24.1 if combined |
| Personalised / authenticated responses | Partial | Bucketed by visitor class (§56); PII and secrets stripped before entering the repo |

:::warning Privacy is non-negotiable
Personalised and authenticated responses are bucketed by visitor class (§56) and stripped of PII and secrets before anything enters the repo. Learning is scoped per request and **never crosses tenants** (Appendix F).
:::

## Choosing an adoption path

Shadow mode is one of several ways into Zero. All paths co-exist and can be combined.

| Adoption path | Needs | Best for |
|---|---|---|
| New repo (onboarding) | nothing — start fresh | greenfield sites; the default `create-ever-zero` flow |
| In-place init (§24.7) | your existing app repo | Next / Astro / any app you keep — Zero moves in beside it |
| Autodiscovery (§24.7) | a repo with content | docs / Markdown / JSON you already have |
| Source-based (§24.1) | the codebase | apps you own and want to fully convert |
| Shadow / proxy **(§24.6)** | only traffic | closed, legacy, or polyglot sites (PHP / .NET / SaaS) |
| Combined | code + traffic | structure from source; priorities + behaviour from traffic |

:::note In-place init vs source migration vs shadow mode
**In-place init (§24.7)** adds Zero to your own repo and starts grounded in your files — you keep one repo and change nothing else. **Source migration (§24.1)** reads your code to convert it into data + kit. **Shadow mode (§24.6)** needs no source at all and learns from live traffic. Choose by how much you have and how much you want to change: a repo you own and keep → in-place; a codebase to convert → source; a black box → shadow.
:::

## Learn more

- [Part V · Product & Platform](../design/05-product-and-platform.md) — full §24.6 Shadow mode spec, plus §24.1 source migration, §24.2 migration benchmark, §24.4 content operations, §24.5 the `0` CLI, and §24.7 in-place init
