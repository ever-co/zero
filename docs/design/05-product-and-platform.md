---
title: Part V · Product & Platform
sidebar_position: 14
description: "You do not author pages — or even, at first, components. You curate a repo: your data, a root ever.yml, optional per-folder markers, and policies/evals — a"
format: md
---

# Part V · Product & Platform

## 21. Anatomy of an Ever Zero app

You do not author pages — or even, at first, components. You curate a *repo*: your data, a root `ever.yml`, optional per-folder markers, and policies/evals — and Ever Zero generates the components and synthesizes responses. Here is what that looks like end to end, using the project's own `/jobs` example.


#### What you author

- **A data repo** — the company's truth as content folders at the repo root (jobs, docs, contact methods, brand tokens). The framework's own state lives alongside it in `.ever/` (§13.1).
- **A root `ever.yml`** — models per tier, cache, default routes, and improvement policy (Listing 4); per-folder markers refine how each folder is used.
- **(Optionally) a component kit** — you *can* hand-author entries, but Ever Zero seeds the kit and keeps it in `.ever/kit/`; you review and edit rather than write from scratch (§9.2).
- **Policies & evals** — brand/voice rules, safety constraints, and golden snapshots that gate both releases and self-improvement.


#### A request to /jobs, end to end

- **Resolve.** `/jobs` from a browser with a candidate's context resolves to `{intent: list-jobs, audience: human-html}`; the same URL from an agent resolves to `{audience: agent-json}`.
- **Ground.** The framework loads open jobs from the `jobs/` collection (context) and any matching `docs/` passages (RAG), and computes a `dataVersion`.
- **Cache.** L1/L2 are checked first. On a hit, it projects and returns in tens of milliseconds — no model call.
- **Generate (miss).** Tier-2 fills the `JobsBoard` component with the real jobs via constrained decoding — bounded, fast, valid by construction. Only a genuinely novel layout would escalate to Tier-3 synthesis.
- **Project & cache.** The plan projects to HTML for the candidate (and Markdown / JSON / MCP for the agent from the *same* plan); the result is cached and streamed.
- **Invalidate.** When a recruiter pushes a new job to the data repo, `dataVersion` changes and the `/jobs` cache entry is invalidated — the site updates with no redeploy.

> **[PRO] The contrast with a page-tree framework**
> 
> With a page-tree framework you would hand-build a jobs page, a data loader, a Markdown feed, a REST/GraphQL endpoint, and increasingly an MCP server — several artifacts kept in sync. In Ever Zero there is one definition (data + kit + route) and those surfaces are all projections of one plan.


## 22. The managed platform

The framework and protocol run anywhere (§15.3). **ever.co** is a managed platform that runs the same runtime for you:

- **Point it at a data repo.** Given a data repo + its `ever.yml`, it runs the model-as-server loop — inference, the two-layer cache, edge projection, data-repo sync, evals, and the self-improvement review queue.
- **Inference, handled.** The platform routes model calls, applies the tier/cache discipline automatically, and exposes the cost/latency budget (§25).
- **Observability & safety.** Eval dashboards, generation provenance, rollback, and prompt-injection monitoring.


## 23. Scope

**In scope:** the render loop, tiers, caching, constrained decoding, the component DSL, grounding and the data repo, the model-adapter boundary, the self-improvement loop, the protocol/spec, the language runtimes, and hosting.

**Out of scope:** company-operations features, and template authoring or a template marketplace. Tools that build sites from templates can *use* Ever Zero; they are not part of it.


## 24. Adoption and migration

Ever Zero does not require a big-bang rewrite, and it should not try to *extend* Next.js or Astro (their machinery is mostly irrelevant here). It coexists with them at the routing edge and is adopted route-by-route.

- **Ever Zero in front.** Run Ever Zero as the edge handler; it serves the model-rendered routes (e.g. `/jobs`, `/`, dynamic surfaces) and proxies everything else to an existing app. Risk is contained to the routes you opt in.
- **Generative islands.** Start by replacing a single high-value dynamic surface (a personalized landing page, a directory) while the rest of the site stays as-is.
- **Tier-0/1 on-ramp.** A new Ever Zero site can launch almost entirely prebaked + cached, so it *feels* like a normal fast static site, then graduate routes to Tier-2/3 where dynamism earns its cost.


### 24.1 Auto-migration from Next.js / Astro

Adoption gets dramatically easier if Ever Zero can *bootstrap itself from an existing app*. Point it at a Next.js or Astro project and it detects `app/` / `pages/`, reads `next.config.js`, and generates a skeleton Ever Zero data repo automatically. It reads your components, entities, and DTOs and strips them down to *schemas* — the shape of what to render — discarding the hand-written HTML/CSS/React. The design and implementation fall away; what's left is intent and data.

Crucially, the model is given access to the *same data the old app used*, and works out the queries itself. Take a Next.js site that lists jobs from a PostgreSQL database. Ever Zero's migration produces:

- **A data repo + config**, including a connection to the same database — reusing the app's existing connection string.
- **A "query Postgres" skill** — not code, but a *skill file* that teaches the model how to run SQL over that connection.
- **A "understand the schema" skill** — a second skill file describing where data lives in Postgres and which tables/columns matter, so the model knows what to fetch for each component.
- **Component schemas** generated from the old `app/` / `pages/` components (a `JobsBoard` shape, and so on) — schemas only, no markup.
- **Preserved environment** — every env var passed to the Next.js process is carried over and made available to the model's tools and skills at run time, so credentials and endpoints keep working.

The database is only an example. If the old app called a third-party service, Ever Zero gives the model a **tool** to call that same service. Migration is iterative: extract a bit more from the old app, regenerate, and check the data repo now renders the page well — repeat until parity.

> **[KEY] Skills and tools, not code**
> 
> Migration replaces *code the model can't reuse* with *capabilities it can*: **skills** (how to query this database; what the data model means) and **tools** (call this service). The skills live as `SKILL.md` folders under `.ever/skills/` (§13.1, §16b), loaded by progressive disclosure; both are refined by the self-improvement loop (§14), and are exactly what the model needs to render the same pages the old app did — without the old code.


### 24.2 Migration as the benchmark (and the e2e test)

This path doubles as a test harness. The end-to-end suite takes a corpus of real Next.js / Astro projects — basic and complex — auto-migrates each, then, page by page, compares the original framework's output against Ever Zero's:

- **Content parity** — does Ever Zero render the same information (the same jobs, the same facts) as the original page? Measured by content diff and coverage.
- **First-request latency** — cold render speed (cache miss, full generation) vs. the original's SSR.
- **Subsequent-request latency** — warm speed once cached and promoted, which should be the faster path.
- **Fidelity over time** — does the self-improvement loop (§14) close any initial gaps?

The target is a migrated site that matches the original's content and beats it on warm latency across a real corpus.


### 24.3 Importing content into the data repo: CMS, Markdown, and PDFs

Most non-trivial Next.js / Astro sites do not keep their content in the repo — they pair the framework with a headless CMS (Contentful, Sanity, Strapi, Hygraph, WordPress) so that non-engineers can edit copy without a deploy. Ever Zero detects this during migration: the CMS client appears in the dependency tree, its API token sits in the environment, and its space/project id is in config. Rather than wiring the model up to keep calling that CMS forever, Ever Zero offers to **import the content itself** into the data repo.

The importer walks the CMS over its API and writes each entry out as a plain file under the conventional folders (§13) — Markdown with YAML front-matter for prose, structured YAML/JSON for records — pulling media into the repo (or referencing a blob store) and turning entry references into `[[links]]` between files. What was a remote, paginated, rate-limited API becomes a tree of versioned files sitting next to the rest of your data.

- **Detect** — identify the CMS from SDK imports, env vars, and config; read its content model so the import preserves field names and types.
- **Import** — entries become files, assets are fetched, and relations become links; the CMS's content model is reconciled against the component schemas already extracted in §24.1 so the model knows which fields each surface needs.
- **Retire (or retain)** — in the common case the CMS is now redundant and is dropped; if some content must keep flowing from it (a feed you don't own), the connection is kept as a **tool** instead, exactly like any other external service in §24.1.

This is worth doing because a headless CMS exists to solve two problems Ever Zero already solves better. It gives non-engineers an editing surface — Ever Zero replaces that with the CLI below. And it decouples content from deploys — but in Ever Zero content is data, rendered on demand, so there was never a deploy to decouple from. What falls away with the CMS is substantial: a second bespoke schema to keep in sync, per-seat and per-API-call pricing, webhook-and-rebuild plumbing, preview environments, and an availability dependency on someone else's dashboard.

There is a grounding dividend too. Once content lives in the data repo it is first-class grounding data (§12) for *every* mode — the same facts feed the human-facing HTML and the agent-facing Markdown/JSON/MCP responses (§9), with no separate content API to expose or keep consistent.

> **[KEY] Content is data, not a service**
> 
> A headless CMS is, in the end, a database with an editor bolted on and an API in front. The Ever Zero data repo *is* that database — version-controlled, diffable, reviewable — and the model plus the CLI are the editor. Importing the CMS doesn't lose a capability; it removes a moving part.


#### From documents (PDF/Markdown)

The same importer accepts a *folder of documents*, not just a CMS. Front-matter Markdown is already a routed collection (§13.1, zero-config). For PDFs and prose, Ever Zero runs schema-first extraction: the collection's item schema is the JSON target, the model extracts one record per document, fields are **confidence-gated** (high-confidence auto-written, low-confidence flagged in the diff for review), media is pulled in, and cross-references become `[[links]]`. A folder of job PDFs becomes a `jobs/` collection of versioned files — what was a remote, paginated, rate-limited API (or here, a pile of documents) becomes a tree of versioned files — and a later push to that folder invalidates by tag (§8.1).


### 24.4 Content operations: editing data is teaching, not a CRUD verb

After migration there is no CMS dashboard and no React component to open — so how does anyone change a headline? Through the Ever Zero CLI. The installed binary is named **`0`** (the scaffolder package is `create-ever-zero`; the name stands for “Count Lines Of Code → 0”). Editors change content by describing the change in a prompt, optionally pointing at a folder of new source material:

```
# change a single fact — a teaching command (§38.1)
0 fact "the SF office headcount is now 240"

# bring in a folder of new material
0 learn ./new-jobs/      # e.g. "add the Q2 job openings"

# fix something everywhere it appears
0 correct "the 'Starter' plan is now called 'Basic' — update every reference"

# check the data repo is consistent with its schemas
0 validate
```
*Content edits are teaching commands (§38.1) that resolve to data changes, not code changes — there is no separate `0 content update` verb.*

The unit of change is a *prompt about what to change*, plus optional new data. The CLI hands that to the model, which locates the relevant files in the data repo, proposes a concrete **diff to the data**, and writes it as a Git commit (or opens a PR for review). It never edits a component or any rendering code — there is none to edit. Because the change is data under Git, it is reviewable, reversible, and attributable for free, and renders pick it up with no rebuild: Tier-0 entries are re-baked and cached tiers invalidate by data dependency (§7, §8).

- **You change the datum, not the markup.** To change a headline you change the headline, not a `<h1>` in a component. The model owns the rendering; you own the facts.
- **Provenance by default.** Every content edit is a commit with the prompt as its message and a human author.
- **Safe for non-engineers.** A prompt plus a diff-to-approve is a lower-risk editing surface than a CMS form that can still publish straight to production.

> **Two kinds of change, kept apart**
> 
> **Content changes** (the teaching commands §38.1 — `0 fact`/`0 correct`/`0 learn`, checked with `0 validate`) are frequent, data-only, and safe for anyone — they touch files in the data repo and nothing else. **Capability changes** — how something is rendered, a new data source, a new skill or tool (§13) — are rarer and are engineering work on `.ever/`. Keeping the two operations distinct is precisely what lets non-engineers own content without being able to break the system.


### 24.5 The `0` CLI: an agentic TUI for teaching your site

The one-shot commands above (`0 dev`, the teaching verbs `0 fact`/`0 correct`/`0 learn`, `0 validate`) are the scriptable surface. The *primary* one is interactive: running **`0`** with no arguments inside an Ever Zero repo opens a full terminal application — a persistent chat loop. You **teach the model about your site** in natural language, at whatever depth you like — not just a name and a topic, but the tone, the structure, the facts that matter, and what each page should do — and it does the work: it writes and updates **structured data in the right places in the data repo** (§13), regenerates the affected routes on demand (§8), and shows you the result.

- **Intent in, data out.** Each turn, the agent interprets what you asked, locates or authors the relevant files (Markdown / YAML / JSON), and proposes a **diff to the data** — reviewable and revertible, exactly like §24.4 — then applies it.
- **Rebuild on demand.** Accepting a change regenerates only the affected routes and warms their caches (§8, §8.1); nothing rebuilds a 'project'.
- **Live preview in the footer.** The TUI keeps a status footer, like a dev server, showing the local preview URL — e.g. `http://localhost:3000` — that you open in a browser and watch hot-update as you chat. If the repo is deployed (to ever.co or another target, §15.3), the footer also shows the deployed URL, which the remote keeps in sync by watching the data repo — pushing your accepted data diffs re-renders it automatically (§15.4).
- **Teaching is durable.** What you tell it becomes part of the repo — content as data, and lasting guidance as instructions/skills under `.ever/` (§13) — so the knowledge compounds instead of evaporating when the session ends.

```
~/acme $ 0
  ◆ Ever Zero — teach me about your site
  > add a careers page with three open roles
  ✓ wrote data/careers/*.md · regenerated /careers
  ──────────────────────────────
  ▲ preview  http://localhost:3000   ·   deploy → acme.sites.example
```
*Running bare `0` opens a chat TUI; its footer carries the live preview (and deploy) URL.*

This is the day-to-day authoring surface for an Ever Zero site: the “IDE” is a conversation, and the artifact it edits is data, not code. It composes with the rest of the system unchanged — the same skills and tools (§13), the same constrained rendering (§9), the same caches and promotion loop (§8.1).

> **[KEY] Built with Ink**
> 
> The `0` TUI is built with **Ink** (React for command-line interfaces), so the CLI is itself a small React tree. That keeps the chrome thin: the real work is the model plus the data repo, and the terminal is just another rendering target for it.


### 24.6 Shadow mode: adopt by proxy, learn from live traffic

The migration of §24.1 reads your *source*. There is a second, more granular path that needs no source at all — so it works for a Next.js, Astro, PHP, .NET, Rails, or even a closed SaaS site you cannot see inside. Put Ever Zero in front as a transparent **reverse proxy**: it serves the real site unchanged while privately learning an Ever Zero copy from the actual request/response traffic, on a shadow domain only the owner sees, until parity is high enough to cut over route by route.

- **1 · Proxy & observe.** Ever Zero passes every request through to the origin and records the pair — request (URL, params, headers, visitor class, §56) and response (HTML / JSON, status) — plus any upstream API calls that flow through it (a SPA's XHR / fetch traffic, a headless back-end).
- **2 · Learn.** From the corpus it infers the routes, the data behind each (extracted from responses), the repeated component shapes (→ kit schemas, §9.2), and the data-source / API call graph — *which endpoints back which routes* becomes candidate skills and tools (§24.1).
- **3 · Shadow-render.** It renders those routes with Ever Zero on a private, owner-only domain — a living preview of the migrated site, built from behaviour rather than code.
- **4 · Continuously evaluate.** Every shadow render is diffed against the real origin response: a *live* version of the migration benchmark (§24.2) that scores per-route parity over time, rather than a one-shot corpus.
- **5 · Cut over, route by route.** When a route's parity clears a bar, flip it from shadow to serving (the Ever Zero-in-front coexistence of §24.1), origin as fallback. Cold routes simply wait until traffic teaches them (§8.1), and routes the origin never had but visitors keep asking for are *synthesized* from the demand ledger (§8.1), so the migrated site can grow past the original.

> **[KEY] It is the self-improvement loop, aimed at migration**
> 
> Observe → learn → render → evaluate → promote is exactly the loop of §14 and §8.1 — only here the *origin is the ground truth* and *parity is the eval*. Shadow mode is not a new mechanism; it is the framework's own learning loop pointed at an existing site until Ever Zero can replace it.

What observation can and cannot learn:

- **Reads, yes; writes, no.** GET surfaces are learnable; mutations (checkout, login, form posts) have side effects, must never be replayed against the origin, and cannot be inferred from watching — they stay on the origin or become explicit tools (§24.1) you author.
- **Network calls are visible; in-process ones are not.** An edge proxy sees a SPA's API calls but not a monolith's in-process database queries. Where the call graph is invisible, Ever Zero falls back to response-diff inference and the source-based path (§24.1) — the two modes combine.
- **Learned content is a bootstrap, not the goal.** Memorising rendered responses would bake in stale data; the aim is to discover the real data sources *behind* the responses and bind to them (§35), so the copy stays fresh — not frozen.
- **Privacy is non-negotiable.** Personalised and authenticated responses are bucketed by visitor class (§56) and stripped of PII and secrets before anything enters the repo; learning is scoped per request and never crosses tenants (Appendix F).

| Adoption path | Needs | Best for |
| --- | --- | --- |
| New repo (onboarding) | nothing - start fresh | greenfield sites; the default create-ever-zero flow |
| In-place init (§24.7) | your existing app repo | Next / Astro / any app you keep - Ever Zero moves in beside it |
| Autodiscovery (§24.7) | a repo with content | docs / Markdown / JSON you already have |
| Source-based (§24.1) | the codebase | apps you own and want to fully convert |
| Shadow / proxy (§24.6) | only traffic | closed, legacy, or polyglot sites (PHP / .NET / SaaS) |
| Combined | code + traffic | structure from source; priorities + behaviour from traffic |

*Table — Ways into Ever Zero. You can start from nothing, from your existing repo (in place), from content you already have, from source, or from live traffic — and the paths co-exist.*


### 24.7 In-place init & autodiscovery: meet the repo you already have

The on-ramps above assume you are converting *another* site. Two more cover the common case where you simply run `0` in a directory that is not empty — and they make creating a brand-new repo an *optional* onboarding step rather than the only way to begin.

- **In-place init — Ever Zero moves in beside your app.** Run `0` inside an existing app repo and it detects the framework (a `next.config`, an `astro.config`, the `package.json` deps) and offers to **initialize Ever Zero in place**: it adds a `.ever/` folder and a root `ever.yml` to *that same repo*, leaving your app untouched, so Ever Zero renders alongside what you have instead of in a separate project. No new repository is created unless you ask for one.
- **Autodiscovery — start from the content already there.** Run `0` in a repo that already holds content — Markdown, JSON, YAML, a `docs/` tree, front-matter — and the Agent reads and indexes it, grounding the site in your existing material from the first render. You do not begin from a blank prompt; you begin from what you have already written.
- **Repo creation becomes opt-in.** Bare `0` therefore branches on what it finds: an empty directory → scaffold a new repo (the create-ever-zero flow); a repo with content → autodiscover and ground in it; a detected app → offer in-place init. One command, three sensible defaults.

> **In-place init vs source migration vs shadow mode**
> 
> These are three different relationships with an existing app. **In-place init (§24.7)** adds Ever Zero *to your own repo* and starts grounded in your files — you keep one repo and change nothing else. **Source migration (§24.1)** reads your code to convert it into data + kit. **Shadow mode (§24.6)** needs no source at all and learns from live traffic. Choose by how much you have and how much you want to change: a repo you own and keep → in-place; a codebase to convert → source; a black box → shadow.

