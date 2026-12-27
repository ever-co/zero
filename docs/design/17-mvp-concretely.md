---
title: Part XVII · Minimal Scope, Whole Architecture
sidebar_position: 26
description: "The minimal set is the smallest set of features that still exercises the entire architecture end to end — not a smaller architecture. Every structural commitment i"
format: md
---

# Part XVII · Minimal Scope, Whole Architecture

## 65. Minimal scope, whole architecture

The minimal set is the smallest set of *features* that still exercises the *entire* architecture end to end — not a smaller architecture. No seam is faked and no render tier is missing; what is left out is breadth of features. §43–§44 give the reference stack and the milestones; this section says what is in the minimal set and what installs later.

> **[KEY] Minimal features, zero architectural compromise**
> 
> The fixed substrate is exactly three things — **Vite, Nitro/h3, and the kernel**; everything else is a provider behind an interface (§30). All six seams are typed and live — a single-implementation seam is still a real seam. The four tiers, their promotion, and the two-layer cache ship *working*: they are the speed-and-economics story, not a later optimization. Generated code compiles server-side through Oxc behind a policy-before-execution gate (§58); the data repo holds facts, never code (§45); `ever.yml` stays declarative. Speed is gated from M1 — cold start, HMR, Tier-0/1 latency — against the §24.2 corpus. The same site runs natively on five deploy targets.


### 65.1 In scope

- **The greenfield path (§41A):** `0` in an empty folder, one sentence in, a grounded, styled, navigable site live on a preview URL within seconds — streaming delta → preview → final — **home renders first; the remaining routes build in the background** (durable tail, `waitUntil`/`after()` for short work, a resumable workflow for the route tail).
- **Self-healing Tier-3 codegen:** Oxc/validation failure → re-prompt with the error → bounded retries (N≈3) → template fallback; the heal loop and constrained decoding ship together from M1 (§9.3).
- **One greenfield authoring loop, end to end:** `create-ever-zero` scaffolds a data repo (`ever.yml` + `.ever/`, zero app code); the Ink console teaches and renders; `/deploy` ships.
- **The data repo as the sole source of truth (§45):** content as data, `instructions.md`, one kit's schemas, evals, traffic, the teaching journal, and state — facts and config only.
- **All four render tiers with real promotion (§8)** and dependency-based invalidation: Tier-0/1 the working default; Tier-2 (constrained template-fill via the RenderEngine) and Tier-3 (synthesis, compiled by Oxc) present and reachable.
- **The two-layer cache (§10):** exact-match plus semantic, both live, behind `CacheProvider` on an unstorage driver.
- **The full plugin kernel (§31):** typed lifecycle bus, typed capability registry, config waterfall — all six seams declared and resolved by `ever.yml`.
- **One implementation per seam, each through its interface:** AI SDK 6 + Gateway (`AgentProvider`), server-side Oxc (`Transformer`), json-render (`RenderEngine`), Solid (renderer), GitHub + generic Git (`GitProvider`, via isomorphic-git + Octokit), unstorage (`CacheProvider`) — plus the default HTML kit. GitLab is the second Git host (M3).
- **Deploy on Node 24, Bun, Deno, Vercel, and Cloudflare** (develop on Node).
- **Bi-modal proof (§42):** REST + MCP + llms.txt converging on one pipeline.
- **One migration (§24.2):** convert a Next.js sample, parity-checked route by route.
- **The teaching journal + `0 replay` (§38.1):** learned behaviour as portable, replayable history.


### 65.2 Out of the minimal set

Everything here is a *feature*, reachable through a seam that already exists. Some of it ships today as optional plugins (see the [extension catalog](../reference/extension-catalog.md)):

- Other language runtimes as implementations — Rust (M6) and any Python runtime (§18–§20). The Rust runtime is in the works and [coming soon](../architecture/three-runtimes.md).
- **GraphQL** (`@ever-zero/proto-graphql`) and **tRPC** interfaces; **A2UI** only as an optional interop adapter. MCP Apps (SEP-1865) is in scope, as an agent-targeted projection (§36); §9.4 is scoped to human output.
- Data sources beyond Git + the one migrated sample — Postgres, Contentful, Sanity, S3, search (§35), each a later `DataSource` plugin.
- Agent backends beyond hosted — LangGraph, Mastra, LlamaIndex, vLLM/Ollama/WebLLM (§29), alternative `AgentProvider`s added later.
- Local constrained decoding (XGrammar / llguidance) until a self-hosted tier exists (Appendix L).
- **React and Lit as shipped renderers** — Solid is the default; Preact stays a React-compat alias only.
- In-browser **transpile** and runtime npm resolution are not supported (§4). Governed client-side **execution** of already-compiled/declarative output is supported and policy-gated (§9.4 / §12.1).
- Git hosts beyond GitHub / generic / GitLab — Gitea, Bitbucket, Azure, generic-SSH — later.
- Docker / k8s and the ever.co managed control plane (§37); the `0 ui` dashboard and the hosted platform one-app.ever.co (§67–§68) are product layers on top.
- Auth, MFA, multi-tenant SaaS, and analytics / OpenTelemetry as anything beyond optional Skills (§63).
- Mobile / native targets and design-system marketplaces.


### 65.3 The minimal plugin set

```
apps/
  cli              the 0 binary (oclif) + the Ink agentic console
  create-ever-zero      the scaffolder            e2e   end-to-end tests
packages/
  core             contracts (Agent + render runtime) + data-repo conventions
  kernel           plugin loader - lifecycle - typed registry - config resolver
  runtime          request lifecycle - 4 tiers - two-layer cache - grounding
  plugin           base classes / interfaces every plugin builds on
  plugins/
    provider-ai-sdk   default AgentProvider (AI SDK 6 + AI Gateway) + Output/Zod
    git-github - git-generic     GitProvider (isomorphic-git + Octokit)
    proto-rest - proto-mcp-apps       interface contributions
    llms-txt          the llms.txt output mode
    kit-html          the default render kit (projection + sandbox)
    deploy-node - deploy-vercel - deploy-cloudflare
# wired inside runtime, behind their seams (not separate packages):
#   RenderEngine = json-render (via an Ever Zero adapter)   Transformer = Oxc (+ WASM fallback)
#   renderer = Solid (@json-render/solid)             CacheProvider = unstorage
# Bun & Deno are first-class Nitro deploy PRESETS, not separate packages.
# the 0 ui dashboard (packages/plugins/ui) is an OPTIONAL plugin: 0 add ui (§67).
```
*The minimal package set — runnable apps in apps/, libraries in packages/, vendor plugins in packages/plugins/. Other plugins (proto-graphql, git-gitlab, source-NAME, extra deploy-NAME, auth-NAME, more renderers) install later through the same seams.*

This maps onto the **M0–M6 milestones of §44**: stand up the architecture (M0), make it render (M1), make it usable (M2), prove every seam swaps (M3), prove bi-modal output + migration parity (M4), prove the tier economics + the self-improvement loop (M5), and prove portability across languages with the Rust runtime (M6). The §24.2 migration corpus is the standing test from M1 onward.


## 66. What the minimal set gives a developer

The throughline: **Zero keeps your data and your teaching, not your code.** Because the Agent is the renderer and the repo is the site, these take a sentence, a config line, or a single command.


### 66.1 Start

**One sentence to a living site.** Run `0` in an empty folder and type one sentence — "a careers site for a robotics startup: jobs, about, contact; warm tone". The home page streams to a preview URL first; the rest of the site builds in the background and fills in route by route (§41A). There is no app code to scaffold (§21): the Agent *synthesizes* the first render (Tier-3, §9.3), Oxc compiles any generated component server-side behind the policy gate (§58), and the promotion loop (§8) caches it and distils it toward Tier-1/Tier-0. Every value on the page traces to a file in the data repo (§13).

**Point it at a folder of jobs (MD or PDFs).** Run `0 ./jobs/` over a folder of Markdown or job PDFs and a jobs site is live; drop a PDF in, the card appears; edit a file, the card changes — no CMS, no rebuild. Extraction writes versioned files into the data repo (§24.3), a data push invalidates by tag (§8.1), and the loop distils hot pages to Tier-0/2 (§14, §41F).


### 66.2 Work with it

**The same site serves agents.** Append `.md` to any URL (or send `Accept: text/markdown`) and the same page returns clean Markdown; then `0 add mcp` and the same jobs data is an MCP server an agent can *act* on (§41E, Appendix H). Projection is per-audience and cheap while planning is shared and cached (§3).

**Teach by talking, then replay onto another model.** Teach the site by conversation (`0 fact`, `0 correct`, `0 prefer`, `0 tone`); the intents are recorded in order in `.ever/journal/` (§38.1). Change the Agent's model in `ever.yml` and run `0 replay` to rebuild the learned behaviour on the new model.

**Swap a whole layer with one line.** Change one line in `ever.yml` — the Agent's model route, the Git host (`git: generic`), the render kit, even the build compiler (the `Transformer`, §9.3) — and nothing else moves, because the core only talks to interfaces (§30, §42).


### 66.3 Run it

**0 lines of app code.** Inspect the data repo for application source files (§41B, §21). The repo is content, an `ever.yml`, and `.ever/` guidance, because the Agent is the application (§57).

**The site optimizes itself, as a reviewable commit.** Hot routes prebake to Tier-0, repeated shapes distil into Tier-2 templates, and the traffic-aware prebake summary is written back into the data repo as a Git diff (§8.1). A bad prebake set is a revert, not an outage.

**Per-requester adaptation, no variant matrix.** The same `/jobs` route serves a human a styled page and a reading agent clean Markdown, and adapts by a coarse, privacy-preserving visitor class — locale, device, referrer cohort (§56) — cached per (route, class) (§10). A signed-in profile sets the *class*, never a per-person page (§56).
