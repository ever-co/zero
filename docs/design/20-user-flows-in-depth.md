---
title: Part XX · User Flows in Depth
sidebar_position: 29
description: "§41 sketched five journeys in a paragraph each — the silhouette of the experience. This chapter walks the same ground at eye level: what the user types, wh"
format: md
---

# Part XX · User Flows in Depth

## 71. User flows, end to end

§41 sketched five journeys in a paragraph each — the silhouette of the experience. This chapter walks the same ground at eye level: what the user *types*, what they *see come back*, and what fires *underneath* — which on-ramp (§24), which layer (§35–§37), which tier (§8), which plugin gets installed at runtime. Each flow is a narrated transcript, not a feature list. Read §41 first for the shape; read this for the texture.

The throughline to watch for: the user is always speaking in *intent*, and what changes is always *data* (facts in the data repo, §13) or *guidance* (instructions/skills under `.ever/`). No flow ever produces a hand-written component, because there is none to write — the Agent (the core primitive, §34) owns rendering and projects the one UI plan to HTML for humans, Markdown for agents that read, and JSON/MCP for agents that act (§3, §36). Keep that in view and every transcript below reads the same way.

> **Title**
> 
> In every listing, only the lines a human types are typed; everything indented under them is the console streaming back. The under-the-hood annotations in prose name the exact mechanism — the on-ramp (§24.x), the layer (§35 source / §36 interface / §37 delivery), the tier (§8), and any plugin that gets installed by `0 add NAME` (§40, §47). Nothing here is build-wired; every capability arrives at runtime.


### 71.1 Greenfield — one sentence to a grounded, agent-ready site

This is the flow §41-A and the Appendix H session compress; here it is beat by beat, with the *seeing* spelled out.

Maya has an empty folder and an idea. She scaffolds and drops into the console:

```
~/ $ npx create-ever-zero acme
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

What she *sees* in the browser tab is a real, styled, navigable site appearing in stages — never a spinner labelled "asking the AI." What fired: the console (§39) ran one agent turn over the AI SDK loop; the model wrote **content** (facts) and **guidance** (the tone rule) as a reviewable diff (§24.4); the RenderEngine projected the UI plan through json-render to inert HTML plus Solid signal islands (no iframes, §9.4); and because this is a cold first render it ran at the expensive end of the tiers (§8) — but only once. The site is **grounded**: every line traces to a fact she gave or the kit (§9.2), not to a hallucination.

She keeps teaching — and this is the part a demo toy cannot do. The site stays live and improvable in the same chat, each turn a fresh diff to data:

```
> make the hero bolder, and the SF office is 200 people now
  + edited content/home.md (hero) · content/about.md (sf_headcount: 200)
  ✓ re-rendered / · /about                     ▲ preview updated
> /tone "a touch more confident"
  + edited .ever/instructions.md
  ✓ tone applied — affected routes re-rendered
```

Every one of those — the bold hero, the headcount, the tone nudge — is appended in order to the **teaching journal** at `.ever/journal/` (§38.1), so the site is replayable later (see §71.4). Now she makes it agent-ready with one runtime install:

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

> **Title**
> 
> Run-`0`-in-an-empty-folder to a living site is the moment Zero must make feel effortless (§41). The deepening here is the *cadence* (intent → skeleton → final, §60) and the *durability* — it is hers to keep improving in one continuous conversation, and `0 add mcp` flips it agentic without touching a line of code. The fixed substrate (Vite + Nitro + the plugin kernel) never changed; everything she added arrived as a runtime contribution.


### 71.2 Bring an existing app — source migration, CMS import, in-place init

Theo owns a production Next.js careers site backed by Postgres and a Contentful CMS. Zero offers three different *relationships* with that repo (the §24.7 callout draws the lines); a real adoption usually braids them. Here is the braid.

He starts the way most owners do — not by converting *away* from his repo, but by letting Zero **move in beside it** (in-place init, §24.7):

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

What fell away: the hand-written HTML/CSS/React. What replaced it: a connection to the *same* database, plus **skills** that teach the model how to query it and what the schema means, and **tools** for any third-party service the old app called (§24.1). Then Zero notices the Contentful client in the dependency tree and offers the **CMS import** (§24.3):

```
  · found Contentful (space cy8…, token in env)
  ? import its content into the data repo, or keep it as a live tool?
  > import
  + walked CMS over its API · 142 entries → files under content/
  + assets fetched · entry references → [[links]] · fields reconciled to schemas
  ✓ Contentful now redundant — dropped from deps
```

The remote, paginated, rate-limited API became a tree of versioned files sitting next to everything else — and a grounding dividend lands for free: that content now feeds the human HTML *and* the agent Markdown/JSON with no separate content API (§24.3). He checks the result, then verifies parity against the original he came from:

```
> git show --stat HEAD
  # Review the migration commit for unexpected application code.
> 0 eval --migration
  · route-by-route vs the original Next.js output (the §24.2 corpus harness)
  ✓ content parity 0.97 · warm latency 0.4× origin   ← Ever Zero wins where it should: warm (§8.1)
```

> **Title**
> 
> All three appeared in one session and they are *different things* (§24.7): **in-place init** added Zero to his own repo and changed nothing else; **source migration** read the code to turn it into data + skills + tools; **CMS import** pulled Contentful's content into the data repo so the CMS could be retired. The standing test is §24.2 — migration *is* the benchmark, run per route, the same harness that gates quality (§14).

| Step | On-ramp | Reads | Produces | Keeps your repo? |
| --- | --- | --- | --- | --- |
| Move in | in-place init §24.7 | framework signals | `.ever/` + `ever.yml` in your repo | yes, untouched |
| Convert | source migration §24.1 | the codebase | content + component schemas + skills/tools | code discarded |
| Absorb CMS | CMS import §24.3 | CMS over its API | content files + `[[links]]` + media | CMS retired (or kept as a tool) |
| Verify | migration eval §24.2 | both outputs | per-route parity + latency scores | — |


### 71.3 Shadow-mode adoption — adopt by proxy, learn from live traffic

§24.1 needs your source. The legacy site Priya must replace is a closed PHP monolith she cannot see inside — so she uses **shadow mode** (§24.6): put Zero in front as a transparent reverse proxy that serves the real site unchanged while privately learning a Zero copy from the traffic itself.

```
~/ $ 0 shadow https://shop.acme.example
  + Ever Zero fronting origin as transparent proxy · users see the real site, unchanged
  + recording request/response pairs + upstream API calls    ← step 1: proxy & observe
  ▲ shadow (owner-only) → https://shop-shadow.ever.internal
```

She walks away and lets real traffic teach it. The console reports progress as the loop turns — and this is the key insight to carry from §24.6: **shadow mode is not a new mechanism**, it is the self-improvement loop of §14 with the *origin as ground truth* and *per-route parity as the eval*.

```
  · learned 38 routes from 4.1k pairs · inferred data behind each   ← step 2: learn
  · repeated shapes → kit schemas (§9.2) · endpoint→route call graph → candidate skills/tools
  · shadow-rendering all 38 on the owner-only domain               ← step 3: shadow-render
  · live parity eval, per route, vs origin (a running §24.2):       ← step 4: continuously evaluate
      /products 0.96   /product/:id 0.94   /search 0.71  /cart  — (mutation, never replayed)
```

When a route clears the bar she cuts it over — route by route, origin as fallback (step 5):

```
~/ $ 0 shadow promote /products /product/*
  ✓ /products, /product/:id now served by Ever Zero · origin = fallback · cold routes wait for traffic (§8.1)
```

The candor §24.6 insists on shows up right here in what the console *refuses* to do: `/cart` is a mutation — a side-effecting POST — so it is never learned by replay and never flipped; it stays on the origin or becomes an explicit tool Priya authors. An edge proxy sees the monolith's outbound API calls but not its in-process queries, so where the call graph is invisible Zero falls back to response-diff inference and combines with the source path. And before anything enters the repo, personalised/authenticated responses are bucketed by visitor class (§56) and stripped of PII (Appendix F). Learned content is a *bootstrap* — the goal is to bind to the real data sources behind the responses (§35) so the copy stays fresh, not frozen.


### 71.4 Day-to-day authoring and teaching — including `0 replay`

Once a site is live, the job stops being "build" and becomes "tend." §41-C and §38.1 name the surfaces; here is a week of them, narrated. There are two registers — and the §39.1 callout is the point: both are the same model and the same data repo, just the fastest way to say what you mean.

A content editor with no engineering background changes a fact non-interactively (scriptable, §24.4):

```
~/acme $ 0 fact "raise the SF office headcount to 240 on the About page"
  + edited content/about.md (sf_headcount: 200 → 240)
  ↳ commit: "raise the SF office headcount to 240…"  (author: editor@acme)  ← provenance, free
  ✓ /about re-rendered — no rebuild         ← Tier-0 re-bake; cached tiers invalidate by data dep (§8.1)
```

She changed the *datum*, not a `<h1>` in a component — the model owns rendering, she owns the facts (§24.4). A maintainer *teaches* rather than edits, coaching the model the way you onboard a teammate (§38.1) — and crucially, teaching and editing land in different places:

```
~/acme $ 0
> /fact "we opened a Berlin office, 30 people"
  + filed content/about.md (offices) — model decided where it belongs
> /correct "we no longer ship to California"
  + edited the relevant content
> /always "cite a source on any statistic"
  + appended .ever/instructions.md   ← durable GUIDANCE, not content
> /why /about
  · /about ← content/about.md (offices, headcount) + instructions (tone: warm, cite stats)  ← read-only (§15.2)
```

Facts and corrections become **content**; rules, preferences, and tone become **durable guidance** under `.ever/` (§38.1) — and *every* teaching verb is appended in order to the journal at `.ever/journal/`. That ordered history is what makes the education **portable**. The day a better model ships, she does not re-teach by hand — she replays (§38.2):

```
~/acme $ 0 replay --model anthropic-next
  · re-running 47 teaching intents from .ever/journal/ over the new model + current kit
  · fact → correct → always → tone …  (in order)
  ✓ reconstructed learned behaviour · golden evals: 0.94 → 0.96 (§9.1)
```

> **Title**
> 
> A Zero site is a function of its data *and* its teaching. Keeping only the end state loses *why* the site is the way it is. The journal keeps the ordered intents (§38.1), so `0 replay` can re-derive the site on a new model, a new kit, or a forked repo — the education is portable across models, not trapped in one. The prompts that shaped the site are themselves durable, reviewable data, which is exactly why they live in the repo and not in a vendor's training run.

When she wants the model to keep working rather than answer once, she crosses into automation (§38.2) — a **loop** is autonomous work toward a goal bounded by an eval bar and budget; a **workflow** is deterministic steps she defined; a **schedule** runs either on a cadence:

```
> /goal "make /careers convert better"           ← loop: works until an eval/budget stop bar (§14, §25)
> 0 workflow weekly-refresh                       ← learn data → regenerate → eval → deploy
> 0 schedule "0 learn https://blog.acme/feed" daily
```


### 71.5 The `0 ui` dashboard and the ever-workspace flow — local, single team

Not everyone lives in a terminal. §67 introduces the dashboard; here is the local flow end to end. The first thing to internalise: the dashboard is an **optional, runtime-installable plugin**, and many users never install it.

```
~/ $ 0 add ui                       ← installs packages/plugins/ui — optional, like any plugin
  + installed ever-plugin-ui
~/ $ 0 ui ./workspace               ← runs over a local ever-workspace repo you own (no database)
  ▲ dashboard → http://localhost:7017
```

In the browser she sees a control surface: a list of **projects**, a "New project" button, team settings. What she does *not* see is a database behind it — the dashboard's entire state is **facts in Git**, in an `ever-workspace` repo that is a *registry, not a vault* (§67):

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

She clicks a project and the browser does *not* run the model — it shows the **Zero console streamed in**. The Ink agent loop of §39 runs as a local process; its terminal output is streamed to the browser and rendered by **wterm** (Vercel Labs' WASM/DOM web terminal — a generic WebSocket byte-stream client) with real selection, copy, and find. Zero supplies the small relay between the process's PTY and the socket; the browser is only the screen. So the conversation in the dashboard *is* the same agentic console from §71.1 and §71.4 — she teaches a project exactly as she would in a terminal, and a teammate who clones and pulls the workspace repo sees the same dashboard. No service to sign up for; local `0 ui` is single-team and serverless.

> **Title**
> 
> `0 ui` is not a bespoke web app bolted onto the framework — it is *itself a Zero app* (§67): the Agent renders the dashboard from the workspace repo's data, over the same tiers and cache as any site. The plan is to rewrite it as a *pure Zero app* — no Next.js, no web framework — rendered purely from the ever-workspace data plus kit/asset files in the `@ever-zero/plugin-ui` package, never code. Zero rendering its own control surface is the ultimate proof of the thesis (§1).


### 71.6 The hosted one-app.ever.co flow — Start a repo, the web terminal, "or do it locally"

The same dashboard, with what a multi-tenant product needs so a user installs *nothing* to start. one-app.ever.co is the **managed wrapper** around `0 ui` (§68). Two front doors lead in.

**Start a repo.** From ever.co, Devi clicks *Start a repo* and lands in one-app.ever.co:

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

**Import repo** is the other door: connect GitHub, pick a repo, and one-app.ever.co creates a Project for it, seeding the setup from the repo's README and metadata (the source signals of §24.1), then opens it — the hosted face of §71.2's in-place path.

Either way she lands on the **project view**, and here is the hosted twist on §71.5: the console she sees is the **server-side Zero console**, running on Zero's infrastructure as a durable background job (Trigger.dev), streamed into the browser with the same **wterm** terminal (§67). The relay from the job's PTY to the browser socket lives on the job or a durable WebSocket service — *not* a plain serverless route, which cannot hold a long-lived socket (§68). To her it is identical to the local console — she chats with the very same agent.

```
[ one-app.ever.co · acme-careers ]
  ◆ console (server-side, streamed via wterm)
  > add a benefits section to the home page
    + edited content/home.md · ✓ re-rendered /        ▲ preview updated
  ────────────────────────────────────────────────
  ⌨  Or do it locally:
      npx create-ever-zero@latest
      0 login        ← Better Auth GitHub-OAuth handler + token store (§63)
      0 ui ./acme-careers
```

That **"or do it locally"** panel is always offered, and it is the whole open-core philosophy in one footer: the *same* project, *same* ever-workspace repo, *same* data — just driven from her machine instead of the cloud. Hosted and local are two front-ends to one data model.

What is genuinely hosted-only: multiple teams/orgs, role-based access, usage metering, and **billing (Stripe)** — local `0 ui` stays single-team and free. And the identity story is one adapter with two backends, never both at once: `@ever-zero/plugin-ui` depends on a small `EverAuthAdapter` (who is the user + get a GitHub token); locally that is **Better Auth** behind `0 login`, hosted it is **Clerk** supplying the GitHub token via its social connection — no `/api/auth` collision (§68).

> **Title**
> 
> Workspace and project data stay in the user's own **Git** repos; one-app.ever.co adds multi-tenant orchestration *around* them, not a copy *of* them. Its Postgres holds only identities, team membership, and billing (§68). Cancel the subscription and the work is already in GitHub, renderable by `0 ui` locally — no export, no lock-in.

Six flows, one spine. In every one the user spoke intent, the change was data or guidance under Git, the Agent owned the render, capabilities arrived at runtime via `0 add NAME`, and the same definition served humans and agents alike. The on-ramps differ (§24), the front-end differs (terminal, local dashboard, hosted), the tier that runs differs (§8) — but the request always converges on the one core (§42).

