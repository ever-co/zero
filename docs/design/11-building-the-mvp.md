---
title: Part XI · The TypeScript Reference Stack
sidebar_position: 20
description: "The TypeScript reference stack, the monorepo layout, and the milestones that TODO markers in the code refer to."
format: md
---

# Part XI · The TypeScript Reference Stack

> **Status: the Rust runtime (M6) is in the works and coming soon**
>
> TypeScript stays the reference. See [One App, Three Runtimes](../architecture/three-runtimes.md).

## 43. The TypeScript reference stack

The reference runtime is TypeScript: the model, the web, the CLI (Ink), the AI SDK, and every protocol and deploy adapter already live in one ecosystem.

| Concern | Default | Alternatives behind the interface |
| --- | --- | --- |
| Language / runtime | TypeScript on Node 24 LTS (Bun / Deno too) | one ecosystem for Agent + web + CLI; web-standard runtime |
| Build / dev | Vite 8 (Rolldown + Oxc) | HMR + Environment API |
| Server / deploy | Nitro v3 (h3 v2, Rolldown) | no Hono — h3 routes; deploy-anywhere (Node/Bun/Deno/CF/Vercel) |
| Plugin kernel | hookable + a typed token registry | tapable; awilix lifetimes; Backstage-style refs |
| Model provider | Vercel AI SDK 6 + AI Gateway | LangGraph, Mastra, vLLM/Ollama, WebLLM |
| Structured output | AI SDK Output + Zod (validate / repair) | XGrammar / llguidance via vLLM·SGLang·Ollama |
| Compile generated TSX | Oxc (oxc-transform) | shares the build transformer — not SWC (§9.3) |
| CLI | oclif (verbs) + Ink 7 (console) | citty if cold-start matters |
| Git data-plane | isomorphic-git | simple-git where a git binary exists |
| Schema | Standard Schema (Zod) | Valibot, ArkType, raw JSON Schema |
| Cache | two-layer (exact + semantic) over unstorage | Redis · KV · disk drivers (§10) |
| Deploy | Nitro presets: Node · Bun · Deno · Vercel · Cloudflare | Docker / k8s; ever.co managed (§37) |

*Table 21 — The reference stack. Every "choice" is the default behind an interface the architecture already defined; none is load-bearing for the design.*

> **Runtimes: develop on Node, deploy on any of the three**
> 
> Zero targets **Node 24 (Active LTS), Bun, and Deno** — with a split. *Deploying* to Bun or Deno is first-class: Nitro ships production `bun`, `deno-server`, and `deno-deploy` presets, and every Zero dependency (unstorage, Better Auth, AI SDK, json-render, isomorphic-git) is runtime-agnostic. The *dev server and build* run best on Node 24, because Vite does not yet bless Bun/Deno for `0 dev`. The one native binary, Oxc (`oxc-transform`), ships a WASM fallback for runtimes where its NAPI build will not load. So the shipped site runs natively on whichever runtime you deploy to; the authoring tool stays on Node.

The repo is a monorepo of small packages, so the core stays minimal and everything else is published independently:

```
apps/
  cli              the 0 binary (oclif verbs) + the Ink agentic console
  create-ever-zero      the scaffolder           e2e   end-to-end tests
packages/
  core             the two contracts (Agent + render runtime) + data-repo conventions
  kernel           plugin loader · lifecycle hooks · typed registry · config resolver
  runtime          request lifecycle · tiers · cache · grounding · self-improvement
  plugin           base classes / interfaces every plugin builds on (kernel loads them)
  plugins/
    ui                 the 0 ui dashboard — OPTIONAL plugin (0 add ui); a Zero app (§67)
    provider-ai-sdk    default AgentProvider (AI SDK 6 + Gateway); -langchain/-claude later
    git-github · git-gitlab · git-generic        GitProvider adapters
    proto-rest · proto-graphql · proto-mcp-apps       protocol extensions
    deploy-node · deploy-vercel · deploy-cloudflare    (Bun/Deno are Nitro presets)
    kit-html         the default render kit (projection + sandbox)
```
*Listing 15 — monorepo layout. Runnable apps in apps/; framework libraries in packages/; every vendor-specific plugin in packages/plugins/. The core carries no vendor dependency; plugins do.*


### 44. Milestones

The milestone ids group the parts of the runtime. `TODO(M…)` markers in the code and the specs use them. The migration corpus of §24.2 is the standing test harness for all of them:

| Milestone | Covers | Proves |
| --- | --- | --- |
| M0 · Spec & kernel | the protocol (Appendix E); plugin kernel, registry, config | the seams are real and typed |
| M1 · Render core | data repo, grounding, Tier-0/1, two-layer cache, one render kit | a static-feeling site from data, no app code |
| M2 · The CLI | create-ever-zero; 0 dev/build; the Ink console + permission model | the end-user authoring loop |
| M3 · Providers | GitHub + GitLab + generic Git; AI SDK Agent + gateway; Node/Bun/Deno/Vercel/CF/Docker deploy | vendor-swappability, for real |
| M4 · Interfaces & migration | REST + MCP + llms.txt; Next/Astro + CMS import; shadow-mode proxy (§24.6) | bi-modal output; parity by converting a Next.js sample |
| M5 · Tiers 2–3 & self-improvement | constrained template-fill, synthesis, promotion, prebake, preview environments (§62) | cost/latency decay; the self-improvement loop (§14, §8.1) |
| M6 · Rust runtime | implement the spec in Rust (the §15 host shell) | the protocol is portable (§20) |

*Table 22 — Milestones. Every step is runnable and tested by migration.*

The spec (Appendix E) is what lets other runtimes follow without diverging (§20): the milestones narrow the *implementation*, never the *protocol*.
