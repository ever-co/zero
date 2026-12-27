---
title: User Journeys, End to End
sidebar_position: 10
description: "Six narrated walkthroughs — greenfield, migration, shadow, authoring, dashboard, and hosted — showing exactly what you type, what streams back, and what fires underneath."
---

# User Journeys, End to End

These transcripts illustrate the intended workflows. For a [source build](../getting-started.md),
replace `0` with `node /path/to/zero/scripts/zero.mjs` and set `ZERO_ROOT` to the
absolute path of the built repository when running the scaffolder.

§41 of the design sketched six journeys in a paragraph each — the silhouette of the experience. §71 extends §41 at eye level — what you *type*, what you *see* come back, and what fires *underneath* — while adding three flows that §41 treats only in passing: shadow mode (§24.6), the local dashboard (§67), and the hosted platform (§68). The journey letters here do not map one-for-one to §41: §41-C (Day-to-day authoring) becomes Journey D below; §41-D (Adding a capability) and §41-E (Going agentic) are covered as sub-sections inside Journey A; §41-F (Self-updating jobs site) is a variant of Journey A; and Journeys C, E, and F below have no lettered equivalents in §41. This page collects both levels into one readable reference.

The throughline: the user always speaks in *intent*, and what changes is always *data* (facts in the data repo, §13) or *guidance* (instructions/skills under `.ever/`). No flow produces a hand-written component — the Agent (§34) owns rendering and projects one UI plan to HTML for humans, Markdown for agents that read, and JSON/MCP for agents that act (§3, §36).

:::info
In every transcript, only the lines a human types are flush-left; everything indented is the console streaming back. Under-the-hood annotations name the exact mechanism — the on-ramp (§24.x), the layer, the tier, and any plugin installed by `0 add NAME` (§40, §47). Nothing is build-wired; every capability arrives at runtime.
:::

---

## Journey A — Greenfield: one sentence to a grounded, agent-ready site

Maya has an empty folder and an idea. She scaffolds and drops into the console:

```
~/ $ node "$ZERO_ROOT/scripts/create-ever-zero.mjs" acme
  ? seed from…  (a) a prompt   (b) a folder of docs   (c) nothing — start blank
  > a
  ? Git host?   github
  ? who serves the model?   hosted (AI Gateway)        ← AgentProvider, hosted-first (§12, §34)
  ✓ created acme/  ·  ever.yml + .ever/  committed       ← data repo, FACTS only — no app code
~/ $ cd acme && 0
  ◆ Ever Zero — teach me about your site.        ▲ preview  http://localhost:3000
```

She types one sentence and watches it build in three visible beats — the *delta → preview → final* cadence of §60:

```
> a careers site for a robotics startup — jobs, about, contact; warm, plain-spoken tone
  · understood: careers site · 4 routes · warm tone           ← (1) intent acknowledged
  · skeleton: hero / nav / jobs / about / contact  ▸ preview   ← (2) inert shell streams in
  + wrote content/{home,about,contact}.md · content/jobs/*.md
  + wrote .ever/instructions.md  (tone: warm, plain-spoken)
  ✓ rendered / · /about · /contact · /jobs    ▲ preview updated ← (3) final render resolves
```

What she *sees* in the browser is a real, styled, navigable site appearing in stages — never a spinner labelled "asking the AI." What fired: the console (§39) ran one agent turn over the AI SDK loop; the model wrote **content** (facts) and **guidance** (the tone rule) as a reviewable diff (§24.4); the RenderEngine projected the UI plan through json-render to inert HTML plus Solid signal islands (no iframes, §9.4); and because this is a cold first render it ran at the expensive end of the tiers (§8) — but only once. The site is **grounded**: every line traces to a fact she gave or the kit (§9.2), not to a hallucination.

:::note Instant home, background tail
Ever Zero renders and serves the home page immediately and continues building the remaining routes as a durable background job. Time-to-live-site is bound to one page, not the whole site: short post-response work runs on the platform's after-response hook (`waitUntil` / Next `after()`), and the durable multi-route tail runs as a retried, resumable workflow so a crash or deploy never loses it (§60, §66.1).
:::

She keeps teaching — the site stays live and improvable in the same chat, each turn a fresh diff to data:

```
> make the hero bolder, and the SF office is 200 people now
  + edited content/home.md (hero) · content/about.md (sf_headcount: 200)
  ✓ re-rendered / · /about                     ▲ preview updated
> /tone "a touch more confident"
  + edited .ever/instructions.md
  ✓ tone applied — affected routes re-rendered
```

Every turn is appended in order to the **teaching journal** at `.ever/journal/` (§38.1). Now she makes it agent-ready and ships:

```
> 0 add mcp
  + installed ever-plugin-proto-mcp · wired to your schema      ← interface layer (§36)
  ✓ /mcp serves resources: page, job · tool: search_jobs
> /deploy --prod
  + build · 31 routes prebaked (94% of traffic)  ← traffic-aware prebake (§8.1)
  ✓ deploy → https://acme.sites.example               ← delivery layer / deploy preset (§37)
  acme · anthropic›openai · accept-edits · main · $0.03 · live → acme.sites.example
```

The same jobs data now renders `/jobs` for humans *and* answers an agent's `search_jobs` call over MCP — one UI plan, three content-negotiation projections (§3). The footer is her dashboard: model + fallback, permission mode, branch, spend, live URL.

### Adding a capability (§41-D)

Every new protocol or integration is a config change — not a code change. `0 add NAME` resolves through `@ever-zero/catalog`, installs the plugin at runtime under least privilege, and wires it into the request pipeline:

```
> 0 add graphql
  + installed ever-plugin-proto-graphql · wired to your schema   ← interface layer (§36)
  ✓ /graphql serves the same routes and content as /mcp and HTML
> 0 add auth
  + installed ever-plugin-auth · requires EVER_AUTH_SECRET in env
```

Switching Git host or model vendor is equally a config change — update `ever.yml` (the `provider` key) and the core re-binds at boot; no code touches the swap (Constitution P8). Every plugin installs at runtime, capability-scoped, least privilege; secrets are referenced by name and never stored in `ever.yml` (Constitution P9).

### Going agentic — MCP Apps (§41-E)

`0 add proto-mcp-apps` projects the site as a host-sandboxed `ui://` app rather than plain HTML. The distinction matters: the no-iframe rule (§9.4, Constitution P6) applies to *human* output — inert HTML with a policy gate, never iframes. For agent hosts that request a projectable interface, the MCP Apps plugin supplies the `ui://` sandboxed app scoped to exactly what the calling agent declared (§9.4 scoping note). One data repo; the Agent chooses the projection by content negotiation.

```
> 0 add proto-mcp-apps
  + installed ever-plugin-proto-mcp-apps
  ✓ /mcp-apps exposes ui:// resource — agent hosts receive Ever Zero's own UI components, sandboxed
```

### The self-updating jobs site (variant)

Point `0` at a folder of job info — Markdown with front-matter or raw PDFs, both are supported import sources (§24.3). Run `0 ./jobs/` and a jobs site is live:

- **Drop a file in.** Drop `senior-rust.pdf` into the folder → it is extracted to a file and `/jobs` shows the new card within seconds, **no rebuild** — a data push recomputes `dataVersion` and tag-invalidates only the affected `/jobs` keys (§8.1).
- **Edit a file.** Edit a salary in a `.md` and the card updates the same way — the change is a reviewable data diff, not a deploy.
- **Leave it running.** Hot job pages prebake to Tier-0 and the repeated job-card shape distils into a Tier-2 template; the traffic-aware prebake summary is written back into the data repo as a Git diff (§14). "The site got faster" is a commit you can revert.

---

## Journey B — Migration: bring an existing app

Theo owns a production Next.js careers site backed by Postgres and a Contentful CMS. Zero offers three different *relationships* with that repo (§24.7); a real adoption usually braids them.

He starts the way most owners do — by letting Zero **move in beside it** (in-place init, §24.7):

```
~/careers-app $ 0
  · detected Next.js (next.config.mjs) · Contentful SDK · DATABASE_URL in env
  ? Ever Zero found an app here. (a) init in place  (b) full source migration  (c) just observe traffic
  > a
  + added .ever/ + ever.yml to THIS repo · your app untouched     ← in-place init (§24.7)
  ✓ Ever Zero now renders alongside what you have
```

No new repository, nothing deleted. Now he asks for the **source migration** (§24.1) — Zero reads the code, keeps the *shapes*, discards the markup:

```
> migrate the careers section
  · read app/jobs/ · app/about/ — extracted component SCHEMAS (JobsBoard, …)  ← shapes, not markup
  · DATABASE_URL → wrote .ever/skills/query-postgres.md + understand-schema.md ← skills, not code
  · carried over env vars → available to tools at run time
  ✓ migrated 3 routes — design & React discarded; intent + data kept
```

What fell away: hand-written HTML/CSS/React. What replaced it: a connection to the same database, plus **skills** that teach the model how to query it, and **tools** for any third-party service the old app called (§24.1). Then Zero notices the Contentful client and offers the **CMS import** (§24.3):

```
  · found Contentful (space cy8…, token in env)
  ? import its content into the data repo, or keep it as a live tool?
  > import
  + walked CMS over its API · 142 entries → files under content/
  + assets fetched · entry references → [[links]] · fields reconciled to schemas
  ✓ Contentful now redundant — dropped from deps
```

The remote, paginated, rate-limited API became a tree of versioned files — and a grounding dividend lands for free: that content now feeds the human HTML *and* the agent Markdown/JSON with no separate content API (§24.3). He verifies parity:

```
> git show --stat HEAD
  # Review the migration commit for unexpected application code.
> 0 eval --migration
  · route-by-route vs the original Next.js output (the §24.2 corpus harness)
  ✓ content parity 0.97 · warm latency 0.4× origin   ← Ever Zero wins where it should: warm (§8.1)
```

| Step | On-ramp | Reads | Produces | Keeps your repo? |
| --- | --- | --- | --- | --- |
| Move in | in-place init §24.7 | framework signals | `.ever/` + `ever.yml` in your repo | yes, untouched |
| Convert | source migration §24.1 | the codebase | content + component schemas + skills/tools | code discarded |
| Absorb CMS | CMS import §24.3 | CMS over its API | content files + `[[links]]` + media | CMS retired (or kept as a tool) |
| Verify | migration eval §24.2 | both outputs | per-route parity + latency scores | — |

---

## Journey C — Shadow mode: adopt by proxy, learn from live traffic

§24.1 needs your source. The legacy site Priya must replace is a closed PHP monolith she cannot see inside — so she uses **shadow mode** (§24.6): Zero fronts the real site as a transparent reverse proxy, serving users the origin unchanged while privately learning a Zero copy from the traffic itself.

```
~/ $ 0 shadow https://shop.acme.example
  + Ever Zero fronting origin as transparent proxy · users see the real site, unchanged
  + recording request/response pairs + upstream API calls    ← step 1: proxy & observe
  ▲ shadow (owner-only) → https://shop-shadow.ever.internal
```

She walks away and lets real traffic teach it. The key insight from §24.6: **shadow mode is not a new mechanism** — it is the self-improvement loop of §14 with the *origin as ground truth* and *per-route parity as the eval*.

```
  · learned 38 routes from 4.1k pairs · inferred data behind each   ← step 2: learn
  · repeated shapes → kit schemas (§9.2) · endpoint→route call graph → candidate skills/tools
  · shadow-rendering all 38 on the owner-only domain               ← step 3: shadow-render
  · live parity eval, per route, vs origin (a running §24.2):       ← step 4: continuously evaluate
      /products 0.96   /product/:id 0.94   /search 0.71  /cart  — (mutation, never replayed)
```

When a route clears the bar she cuts it over — route by route, origin as fallback:

```
~/ $ 0 shadow promote /products /product/*
  ✓ /products, /product/:id now served by Ever Zero · origin = fallback · cold routes wait for traffic (§8.1)
```

:::warning What shadow mode refuses to do
`/cart` is a mutation — a side-effecting POST — so it is never learned by replay and never promoted; it stays on the origin or becomes an explicit tool Priya authors. An edge proxy sees the monolith's outbound API calls but not its in-process queries, so where the call graph is invisible Zero falls back to response-diff inference. Before anything enters the repo, personalised/authenticated responses are bucketed by visitor class (§56) and stripped of PII (Appendix F). Learned content is a *bootstrap* — the goal is to bind to the real data sources behind the responses (§35) so the copy stays fresh, not frozen.
:::

---

## Journey D — Day-to-day authoring and teaching, including `0 replay`

Once a site is live the job stops being "build" and becomes "tend." There are two registers — both are the same model and the same data repo, just the fastest way to say what you mean (§39.1).

A content editor with no engineering background changes a fact non-interactively (scriptable, §24.4):

```
~/acme $ 0 fact "raise the SF office headcount to 240 on the About page"
  + edited content/about.md (sf_headcount: 200 → 240)
  ↳ commit: "raise the SF office headcount to 240…"  (author: editor@acme)  ← provenance, free
  ✓ /about re-rendered — no rebuild         ← Tier-0 re-bake; cached tiers invalidate by data dep (§8.1)
```

She changed the *datum*, not a `<h1>` in a component — the model owns rendering, she owns the facts (§24.4). A maintainer *teaches* rather than edits, coaching the model the way you onboard a teammate (§38.1):

```
~/acme $ 0
> /fact "we opened a Berlin office, 30 people"
  + filed content/about.md (offices) — model decided where it belongs
> /correct "we no longer ship to California"
  + edited the relevant content
> /always "cite a source on any statistic"
  + appended .ever/instructions.md   ← durable GUIDANCE, not content
> /why /about
  · /about ← content/about.md (offices, headcount) + instructions (tone: warm, cite stats)
```

Facts and corrections become **content**; rules, preferences, and tone become **durable guidance** under `.ever/` (§38.1) — and *every* teaching verb is appended in order to the journal at `.ever/journal/`. That ordered history makes the education **portable**. The day a better model ships, she replays (§38.2):

```
~/acme $ 0 replay --model anthropic-next
  · re-running 47 teaching intents from .ever/journal/ over the new model + current kit
  · fact → correct → always → tone …  (in order)
  ✓ reconstructed learned behaviour · golden evals: 0.94 → 0.96 (§9.1)
```

:::tip Why the journal matters
A Zero site is a function of its data *and* its teaching. Keeping only the end state loses *why* the site is the way it is. The journal keeps the ordered intents (§38.1), so `0 replay` can re-derive the site on a new model, a new kit, or a forked repo — the education is portable across models, not trapped in one. The prompts that shaped the site are themselves durable, reviewable data, which is exactly why they live in the repo and not in a vendor's training run.
:::

When she wants the model to keep working rather than answer once, she crosses into automation (§38.2):

```
> /goal "make /careers convert better"           ← loop: works until an eval/budget stop bar (§14, §25)
> 0 workflow weekly-refresh                       ← learn data → regenerate → eval → deploy
> 0 schedule "0 learn https://blog.acme/feed" daily
```

---

## Journey E — The `0 ui` dashboard: local, single-team

Not everyone lives in a terminal. The dashboard is an **optional, runtime-installable plugin** — many users never install it (§67):

```
~/ $ 0 add ui                       ← installs packages/plugins/ui — optional, like any plugin
  + installed ever-plugin-ui
~/ $ 0 ui ./workspace               ← runs over a local ever-workspace repo you own (no database)
  ▲ dashboard → http://localhost:7017
```

In the browser she sees a control surface: a list of projects, a "New project" button, team settings. What she does *not* see is a database behind it — the dashboard's entire state is **facts in Git**, in an `ever-workspace` repo that is a *registry, not a vault* (§67):

```
ever-workspace/                  a Git repo you own — no database
  ever.yml                       workspace settings (team, defaults)
  team.yml                       members + roles (one team, locally)
  projects/
    acme-careers.yml             name · repo pointer · setup · deploy target
    docs-site.yml                …one file per project (a registry)
  .ever/                         the dashboard's own guidance + state
# each project's CONTENT lives in its OWN data repo (project ↔ repo), not here.
```

She clicks a project and the browser does *not* run the model — it shows the **Zero console streamed in**. The Ink agent loop of §39 runs as a local process; its terminal output is streamed to the browser and rendered by **wterm** (Vercel Labs' WASM/DOM web terminal — a generic WebSocket byte-stream client) with real selection, copy, and find. Zero supplies the small relay between the process's PTY and the socket; the browser is only the screen. A teammate who clones and pulls the workspace repo sees the same dashboard. No service to sign up for; local `0 ui` is single-team and serverless.

:::info The dashboard is itself a Zero app
`0 ui` is not a bespoke web app bolted onto the framework — it *is itself a Zero app* (§67): the Agent renders the dashboard from the workspace repo's data, over the same tiers and cache as any site. The plan is to rewrite it as a pure Zero app — no Next.js, no web framework — rendered purely from the `ever-workspace` data plus kit/asset files in the `@ever-zero/plugin-ui` package, never code. Zero rendering its own control surface is the ultimate proof of the thesis (§1).
:::

---

## Journey F — The hosted `one-app.ever.co` flow

The same dashboard, with what a multi-tenant product needs so a user installs *nothing* to start. `one-app.ever.co` is the **managed wrapper** around `0 ui` (§68). Two front doors lead in.

**Start a repo.** From `ever.co`, Devi clicks *Start a repo* and lands in `one-app.ever.co`:

```
[ ever.co ]  "Start a repo" →  [ one-app.ever.co ]
  · Sign in with GitHub  →  Clerk creates account + org + session   ← hosted identity (§68)
  · Create-Project wizard:
      name?  acme-careers   (becomes the repo name)
      visibility?  private
      seed?  ( ) template   (•) prompt: "a careers site, warm tone"
  · creating repo in YOUR GitHub account · registering in your ever-workspace repo
  ▸ opening project…
```

**Import repo** is the other door: connect GitHub, pick a repo, and `one-app.ever.co` creates a Project for it, seeding the setup from the repo's README and metadata (the source signals of §24.1), then opens it — the hosted face of Journey B's in-place path.

Either way she lands on the **project view**, and here is the hosted twist on Journey E: the console she sees is the **server-side Zero console**, running on Zero's infrastructure as a durable background job (Trigger.dev), streamed into the browser with the same **wterm** terminal (§67). The relay from the job's PTY to the browser socket lives on the job or a durable WebSocket service — *not* a plain serverless route, which cannot hold a long-lived socket (§68).

```
[ one-app.ever.co · acme-careers ]
  ◆ console (server-side, streamed via wterm)
  > add a benefits section to the home page
    + edited content/home.md · ✓ re-rendered /        ▲ preview updated
  ────────────────────────────────────────────────
  ⌨  Or do it locally:
      node "$ZERO_ROOT/scripts/create-ever-zero.mjs"
      0 login        ← Better Auth GitHub-OAuth handler + token store (§63)
      0 ui ./acme-careers
```

That **"or do it locally"** panel is the whole open-core philosophy in one footer: the *same* project, *same* ever-workspace repo, *same* data — just driven from her machine instead of the cloud.

What is genuinely hosted-only: multiple teams/orgs, role-based access, usage metering, and billing (Stripe). Local `0 ui` stays single-team and free.

The identity story is one adapter with two backends, never both at once: `@ever-zero/plugin-ui` depends on a small `EverAuthAdapter`; locally that is **Better Auth** behind `0 login`, hosted it is **Clerk** supplying the GitHub token via its social connection — no `/api/auth` collision (§68).

:::note No lock-in
Workspace and project data stay in the user's own Git repos; `one-app.ever.co` adds multi-tenant orchestration *around* them, not a copy *of* them. Its Postgres holds only identities, team membership, and billing (§68). Cancel the subscription and the work is already in GitHub, renderable by `0 ui` locally — no export, no lock-in.
:::

---

## The request pipeline, from any journey

The layers connect on every request, regardless of which journey you are in:

```
[ Request (human / agent) ]
  → [ Interface (REST · GraphQL · MCP) ]      §36
  → [ Runtime (route · ground · cache) ]      §7, §10, §13
  → [ Agent (render / tier) ]                 §8, §34
```

*One pipeline, pluggable at every box. The interface layer normalizes the request; the runtime resolves intent + grounding and consults the cache; the model renders at the cheapest tier, sourcing data through the source layer (§35) and serving via the delivery layer (§37).*

Every box is a swap point. The same data repo — behind a GitLab provider, an Ollama model, a GraphQL interface, and a Cloudflare deploy target — produces the same responses as one behind GitHub, a hosted model, REST, and Vercel, because the core only ever talked to interfaces.

Six flows, one spine. In every one the user spoke intent, the change was data or guidance under Git, the Agent owned the render, capabilities arrived at runtime via `0 add NAME`, and the same definition served humans and agents alike. The on-ramps differ (§24), the front-end differs (terminal, local dashboard, hosted), the tier that runs differs (§8) — but the request always converges on the one core (§42).

---

## Learn more

- [Part X · End to End](../design/10-end-to-end.md) — §41 five journey silhouettes + §42 request pipeline figure
- [Part XX · User Flows in Depth](../design/20-user-flows-in-depth.md) — §71 narrated transcripts with full under-the-hood annotations
