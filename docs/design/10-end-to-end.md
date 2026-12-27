---
title: Part X · End to End
sidebar_position: 19
description: "Architecture is only real if the end-user experience is coherent. Here is Zero from the outside, for the five things people actually do."
format: md
---

# Part X · End to End

## 41. What it feels like: five user journeys

Architecture is only real if the end-user experience is coherent. Here is Ever Zero from the outside, for the five things people actually do.


#### A · Greenfield — from idea to live site

- `npx create-ever-zero` → answer a few prompts (name; seed from a prompt or a folder of docs; Git host; who serves the model) → a data repo with `ever.yml` + `.ever/` is created and committed. No app code.
- `cd acme && 0` opens the console. You *teach* it: "a careers site — jobs board, about, contact; warm, plain-spoken tone." It writes data, renders, and prints a preview URL.
- Keep chatting to refine; `/deploy` ships to the configured target. The site serves humans now — and agents the moment you `0 add mcp`.

> **[KEY] The killer demo: one prompt to a living site**
> 
> This is the experience to nail. You run `0` in an empty folder, type one sentence — "a careers site for a robotics startup: jobs, about, contact; warm tone" — and within seconds a real, styled, navigable site is live on a preview URL. It streams in as it builds (the intent is acknowledged, a skeleton previews, then the finished render resolves — the delta → preview → final cadence, §60). **The HOME page renders first and is live within seconds; the rest of the site keeps building in the background** — the user never waits for the whole site. Other routes preview as skeletons and resolve as the background build completes (delta → preview → final, applied per-route). It is *yours to keep improving in the same chat*: "make the hero bolder," "add a benefits section," "the SF office is 200 people now." Every turn edits data, re-renders, and is captured in the teaching journal (§38.1). The difference from a demo toy: the site is **grounded** — built from your facts and the kit, not hallucinated — and it stays live and improvable, not a throwaway. Run-`0`-to-living-site is the moment Zero must make feel effortless.

> **[KEY] KEY FEATURE — Instant home, background tail**
> 
> Zero renders and serves the home page immediately and continues building the remaining routes/components as a durable background job. Time-to-live-site is bound to one page, not the whole site: short post-response work runs on the platform's after-response hook (`waitUntil` / Next `after()`), and the durable multi-route tail runs as a retried, resumable workflow so a crash or deploy never loses it (§60, §66.1).


#### B · Migration — bring an existing app

- `npx create-ever-zero` → *start from an existing codebase* → point it at the repo. Zero detects the framework (Next / Astro), the data sources, and any CMS (§24.1, §24.3).
- It imports CMS entries into the data repo as files (the CMS becomes redundant), extracts component schemas, and keeps the env vars and data connections as skills / tools.
- Review the files produced by the migration for application code. The migration benchmark (§24.2) checks parity against the original, route by route.


#### C · Day-to-day authoring

- Editors change content by intent — in the console, or non-interactively via a teaching command: `0 fact "the SF office is now 240 people"` (§38.1). The change is a reviewable diff to *data*, committed to Git: attributable, revertible.
- Renders pick it up with no rebuild — Tier-0 re-bakes, cached tiers invalidate by data dependency (§8.1).


#### D · Adding a capability

- Need a public API? `0 add graphql` installs the extension; the console asks what to expose and wires it to your schema. Same for `0 add rest`, `0 add mcp`, `0 add auth`.
- Switching Git host or model vendor is a config change — `git: gitlab`, `model: anthropic` — resolved by the registry (§32). No code moves.


#### E · Going agentic

- `0 add mcp` exposes the same data the site renders as Model Context Protocol resources and tools; agents read and act through it. (MCP Apps hands them Zero's own UI components as a host-sandboxed `ui://` app — §36; §9.4's no-iframe rule is scoped to human output.)


#### F · The self-updating jobs site

Point `0` at a folder of job info — and that folder can be **Markdown with front-matter or raw PDFs**, both are supported import sources (§24.3). Run `0 ./jobs/` and a jobs site is live: the front-matter Markdown is already a routed collection (zero-config, §13.1), and each job PDF is run through schema-first extraction into one versioned file per job (confidence-gated fields, §24.3).

- **Drop a file in.** Drop `senior-rust.pdf` into the folder → it is extracted to a file and `/jobs` shows the new card within seconds, **no rebuild** — a data push recomputes `dataVersion` and tag-invalidates only the affected `/jobs` keys (§8.1).
- **Edit a file.** Edit a salary in a `.md` and the card updates the same way — the change is a reviewable data diff, not a deploy.
- **Leave it running.** Hot job pages prebake to Tier-0 and the repeated job-card shape distils into a Tier-2 template; the traffic-aware prebake summary is written back into the data repo as a Git diff (§14). "The site got faster" is a commit you can revert.

> **[KEY] Repo of job info → a jobs website that auto-updates**
> 
> This is the *always-improving brain* made literal: point Zero at a folder of jobs (MD or PDFs) and it serves a jobs site; drop a PDF in, the card appears; edit a file, the card changes — no CMS, no rebuild. It can't be faked because extraction writes versioned files into the data repo (§24.3), a data push invalidates by tag (§8.1), and the self-improvement loop distils hot pages to Tier-0/2 (§14).


### 42. How a request flows through the layers

The layers of Parts VII–IX connect on every request. A human GET and an agent's MCP call enter through different interface extensions but converge on the same core:

> **Figure:** [ Request (human / agent) ] → [ Interface (REST·GraphQL·MCP) ] → [ Runtime (route·ground·cache) ] → [ Agent (render / tier) ]

*Figure 10 — One pipeline, pluggable at every box. The interface layer (§36) normalizes the request; the runtime resolves intent + grounding (§7, §13) and consults the cache (§10); the model renders at the cheapest tier (§8), sourcing data through the source layer (§35) and serving via the delivery layer (§37).*

Every box is a swap point. The same data repo — behind a GitLab provider, an Ollama model, a GraphQL interface, and a Cloudflare deploy target — produces the same responses as one behind GitHub, a hosted model, REST, and Vercel, because the core only ever talked to interfaces.

