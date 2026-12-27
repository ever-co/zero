---
title: Migrating to Ever Zero
sidebar_position: 6
description: How to adopt Ever Zero from an existing Next.js or Astro app — auto-migration, shadow mode, in-place init, and the migration benchmark.
---

# Migrating to Ever Zero

Ever Zero does not require a big-bang rewrite, and it does not extend Next.js or Astro — their machinery is mostly irrelevant to the render loop. It coexists with them at the routing edge and is adopted route by route (§24).

## Overview: ways into Ever Zero

| Adoption path | Needs | Best for |
|---|---|---|
| New repo (onboarding) | nothing — start fresh | greenfield sites; the default `create-ever-zero` flow |
| In-place init | your existing app repo | Next / Astro / any app you keep — Ever Zero moves in beside it |
| Autodiscovery | a repo with content | docs / Markdown / JSON you already have |
| Source-based (§24.1) | the codebase | apps you own and want to fully convert |
| Shadow / proxy (§24.6) | only traffic | closed, legacy, or polyglot sites (PHP / .NET / SaaS) |
| Combined | code + traffic | structure from source; priorities + behaviour from traffic |

In the modular framing (§53), migration is a pipeline that fills the swappable provider and contribution slots from what it finds — a `GitProvider` from the detected Git host, `DataSource` adapters from detected data sources, kit schemas from components, tools from services, and secrets-by-reference from env vars. A successful migration is therefore also the strongest evidence the architecture is complete.

## Ever Zero in front (the coexistence pattern)

Run Ever Zero as the edge handler. It serves the model-rendered routes (e.g. `/jobs`, `/`, dynamic surfaces) and proxies everything else to the existing app. Risk is contained to the routes you opt in.

- **Generative islands.** Start by replacing a single high-value dynamic surface — a personalized landing page, a directory — while the rest of the site stays as-is.
- **Tier-0/1 on-ramp.** A new Ever Zero site can launch almost entirely prebaked and cached, so it feels like a normal fast static site, then graduate routes to Tier-2/3 where dynamism earns its cost.

## §24.1 Auto-migration from Next.js / Astro

Point Ever Zero at a Next.js or Astro project and it:

1. Detects `app/` / `pages/`, reads `next.config.js`, and generates a skeleton Ever Zero data repo automatically.
2. Reads your components, entities, and DTOs and strips them down to **schemas** — the shape of what to render — discarding hand-written HTML/CSS/React. Design and implementation fall away; what remains is intent and data.
3. Gives the model access to the same data the old app used, and lets the model work out the queries itself.

For a Next.js site that lists jobs from a PostgreSQL database, the migration produces:

- **A data repo + config**, including a connection to the same database — reusing the app's existing connection string.
- **A `query-postgres` skill** (`SKILL.md` under `.ever/skills/`) — not code, but a skill file that teaches the model how to run SQL over that connection.
- **An `understand-schema` skill** — a second skill file describing where data lives in Postgres and which tables/columns matter for each component.
- **Component schemas** generated from the old `app/` / `pages/` components (a `JobsBoard` shape, etc.) — schemas only, no markup.
- **Preserved environment** — every env var passed to the Next.js process is carried over and made available to the model's tools and skills at run time, so credentials and endpoints keep working.

The database is only an example. If the old app called a third-party service, Ever Zero gives the model a **tool** to call that same service.

:::note Skills and tools, not code
Migration replaces *code the model cannot reuse* with *capabilities it can*: **skills** (how to query this database; what the data model means) and **tools** (call this service). Skills live as `SKILL.md` folders under `.ever/skills/` (§13.1, §16b), loaded by progressive disclosure. Both are refined by the self-improvement loop (§14), and are exactly what the model needs to render the same pages the old app did — without the old code.
:::

Migration is iterative: extract a bit more from the old app, regenerate, and check the data repo now renders the page well — repeat until parity.

### CMS and content import (§24.3)

Ever Zero detects a headless CMS (Contentful, Sanity, Strapi, Hygraph, WordPress) during migration — the CMS client appears in the dependency tree, its API token sits in the environment, its space/project id is in config. Rather than wiring the model up to keep calling that CMS forever, Ever Zero offers to **import the content itself** into the data repo:

- **Detect** — identify the CMS from SDK imports, env vars, and config; read its content model so the import preserves field names and types.
- **Import** — entries become files under conventional folders (§13); assets are fetched; relations become `[[links]]` between files. The content model is reconciled against the component schemas already extracted in §24.1.
- **Retire (or retain)** — in the common case the CMS is now redundant and dropped. If some content must keep flowing from it (a feed you do not own), the connection is kept as a **tool** instead, exactly like any other external service in §24.1.

The **same importer accepts a folder of documents** — PDFs and prose. Ever Zero runs schema-first extraction: the collection's item schema is the JSON target, the model extracts one record per document, fields are **confidence-gated** (high-confidence auto-written, low-confidence flagged in the diff for review), media is pulled in, and cross-references become `[[links]]`. A folder of job PDFs becomes a `jobs/` collection of versioned files.

:::info Content is data, not a service
A headless CMS is a database with an editor bolted on and an API in front. The Ever Zero data repo *is* that database — version-controlled, diffable, reviewable — and the model plus the CLI are the editor. Importing the CMS removes a moving part; it does not lose a capability. Once content lives in the data repo it is first-class grounding data (§12) for every mode — the same facts feed human-facing HTML and agent-facing Markdown/JSON/MCP responses, with no separate content API to keep consistent.
:::

## §24.2 Migration as the benchmark (and the e2e test)

The auto-migration path doubles as Ever Zero's most honest test harness. The end-to-end suite takes a corpus of real Next.js / Astro projects — basic and complex — auto-migrates each, then, page by page, compares the original framework's output against Ever Zero's:

| Dimension | What is measured |
|---|---|
| Content parity | Does Ever Zero render the same information (same jobs, same facts) as the original page? Measured by content diff and coverage. |
| First-request latency | Cold render speed (cache miss, full generation) vs. the original's SSR. |
| Subsequent-request latency | Warm speed once cached and promoted — where Ever Zero should win. |
| Fidelity over time | Does the self-improvement loop (§14) close any initial gaps? |

If an Ever Zero-migrated site matches the original's content and beats it on warm latency across a real corpus, the thesis is proven on the most demanding possible input — someone else's existing production app.

In the §53 modular framing: **Verify** is the explicit step where the migration benchmark runs. It compares Ever Zero's output to the original, route by route, on content parity and latency, before cut-over.

## §53 Migration, in depth (the full pipeline)

Migration fills the swappable layers from what it finds:

1. **Detect** — read the repo: framework (Next / Astro) and Git host → a `GitProvider`; data sources and any CMS → `DataSource` adapters; env vars → secrets-by-reference (§33).
2. **Import** — pull CMS content into `content/` as files (the CMS becomes redundant, §24.3); keep live databases as `query` sources with a generated `query-…` skill (§45).
3. **Map** — turn components into kit schemas (§9.2); turn services into tools; carry the app's intent into `.ever/instructions.md`.
4. **Verify** — the migration benchmark (§24.2) compares Ever Zero's output to the original, route by route, on content parity and latency, until it passes.
5. **Cut over** — run Ever Zero in front, route by route (§24), with the old app as fallback until parity holds everywhere.

:::tip Migration is the proof of completeness
Because migration fills exactly the same provider and contribution slots a from-scratch site uses, a successful migration is also the strongest evidence the architecture is complete: if every real app's Git host, data, components, and services map onto the interfaces, there is nothing left to hard-code.
:::

## §24.6 Shadow mode: learn from live traffic

Shadow mode needs no source at all — so it works for Next.js, Astro, PHP, .NET, Rails, or a closed SaaS site you cannot see inside. Put Ever Zero in front as a transparent **reverse proxy**: it serves the real site unchanged while privately learning an Ever Zero copy from actual request/response traffic, on a shadow domain only the owner sees, until parity is high enough to cut over route by route.

See [Shadow mode](./shadow-mode.md) for the full step-by-step.

### The five-step shadow loop

1. **Proxy & observe.** Ever Zero passes every request through to the origin and records the pair — request (URL, params, headers, visitor class, §56) and response (HTML / JSON, status) — plus any upstream API calls that flow through it (a SPA's XHR / fetch traffic, a headless back-end).
2. **Learn.** From the corpus it infers the routes, the data behind each (extracted from responses), the repeated component shapes (→ kit schemas, §9.2), and the data-source / API call graph — which endpoints back which routes becomes candidate skills and tools (§24.1).
3. **Shadow-render.** It renders those routes with Ever Zero on a private, owner-only domain — a living preview of the migrated site, built from behaviour rather than code.
4. **Continuously evaluate.** Every shadow render is diffed against the real origin response: a live version of the migration benchmark (§24.2) that scores per-route parity over time, rather than a one-shot corpus.
5. **Cut over, route by route.** When a route's parity clears a bar, flip it from shadow to serving (the Ever Zero-in-front coexistence pattern), with the origin as fallback. Cold routes wait until traffic teaches them (§8.1). Routes the origin never had but visitors keep asking for are *synthesized* from the demand ledger (§8.1) — the migrated site can grow past the original rather than merely copy it.

:::info It is the self-improvement loop, aimed at migration
Observe → learn → render → evaluate → promote is exactly the loop of §14 and §8.1 — only here the *origin is the ground truth* and *parity is the eval*. Shadow mode is not a new mechanism; it is the framework's own learning loop pointed at an incumbent site until Ever Zero can replace it.
:::

### What shadow observation can and cannot learn

- **Reads, yes; writes, no.** GET surfaces are learnable; mutations (checkout, login, form posts) have side effects, must never be replayed against the origin, and cannot be inferred from watching — they stay on the origin or become explicit tools (§24.1) you author.
- **Network calls are visible; in-process ones are not.** An edge proxy sees a SPA's API calls but not a monolith's in-process database queries. Where the call graph is invisible, Ever Zero falls back to response-diff inference and the source-based path (§24.1) — the two modes combine.
- **Learned content is a bootstrap, not the goal.** Memorising rendered responses would bake in stale data; the aim is to discover the real data sources *behind* the responses and bind to them (§35), so the copy stays fresh — not frozen.
- **Privacy is non-negotiable.** Personalised and authenticated responses are bucketed by visitor class (§56) and stripped of PII and secrets before anything enters the repo; learning is scoped per request and never crosses tenants (Appendix F).

## §24.7 In-place init and autodiscovery

Two on-ramps cover the common case where you run `0` in a directory that is not empty. See [In-place init](./in-place-init.md) for the full flow.

- **In-place init — Ever Zero moves in beside your app.** Run `0` inside an existing app repo and it detects the framework (a `next.config`, an `astro.config`, the `package.json` deps) and offers to **initialize Ever Zero in place**: it adds a `.ever/` folder and a root `ever.yml` to that same repo, leaving your app untouched, so Ever Zero renders alongside what you have instead of in a separate project.
- **Autodiscovery — start from the content already there.** Run `0` in a repo that already holds content — Markdown, JSON, YAML, a `docs/` tree, front-matter — and the agent reads and indexes it, grounding the site in your existing material from the first render. You do not begin from a blank prompt; you begin from what you have already written.
- **Repo creation becomes opt-in.** Bare `0` branches on what it finds: an empty directory → scaffold a new repo (the `create-ever-zero` flow); a repo with content → autodiscover and ground in it; a detected app → offer in-place init. One command, three sensible defaults.

:::note In-place init vs source migration vs shadow mode
These are three different relationships with an existing app. **In-place init (§24.7)** adds Ever Zero to your own repo and starts grounded in your files — you keep one repo and change nothing else. **Source migration (§24.1)** reads your code to convert it into data + kit. **Shadow mode (§24.6)** needs no source at all and learns from live traffic. Choose by how much you have and how much you want to change: a repo you own and keep → in-place; a codebase to convert → source; a black box → shadow.
:::

## Content operations after migration

After migration there is no CMS dashboard and no React component to open. Editors change content through the Ever Zero CLI using teaching commands (§38.1, §24.4). See [Importing content](./importing-content.md) for the import flow.

```sh
# change a single fact
0 fact "the SF office headcount is now 240"

# bring in a folder of new material
0 learn ./new-jobs/      # e.g. "add the Q2 job openings"

# fix something everywhere it appears
0 correct "the 'Starter' plan is now called 'Basic' — update every reference"

# check the data repo is consistent with its schemas
0 validate
```

The unit of change is a prompt about what to change, plus optional new data. The CLI hands that to the model, which locates the relevant files in the data repo, proposes a concrete **diff to the data**, and writes it as a Git commit (or opens a PR for review). It never edits a component or any rendering code — there is none to edit.

Two kinds of change are kept separate:

- **Content changes** (`0 fact` / `0 correct` / `0 learn`, checked with `0 validate`) are frequent, data-only, and safe for anyone — they touch files in the data repo and nothing else.
- **Capability changes** — how something is rendered, a new data source, a new skill or tool (§13) — are rarer and are engineering work on `.ever/`.

Keeping the two operations distinct is precisely what lets non-engineers own content without being able to break the system.

## Learn more

- [../design/05-product-and-platform.md](../design/05-product-and-platform.md) — §24 Adoption and migration, §24.1–§24.7 (auto-migration, shadow mode, in-place init, content ops, the `0` TUI)
- [../design/13-operating-and-deciding.md](../design/13-operating-and-deciding.md) — §53 Migration, in depth (the full modular pipeline)
