---
title: Appendix L · The MVP Stack, Decided
sidebar_position: 51
description: "§43 introduces the reference stack in prose; this appendix is the consolidated, decided list — the single source of truth for what the TypeScript MVP is bu"
format: md
---

# Appendix L. The MVP stack, decided — every library, and why

§43 introduces the reference stack in prose; this appendix is the consolidated, decided list — the single source of truth for what the TypeScript MVP is built on, grouped by layer, each with the reason it won and the main alternative it beat. Everything here is swappable behind the kernel (§31); these are the *defaults*.

> **[KEY] Read every row as a default, not a lock-in**
> 
> Only the **substrate is fixed: Vite, Nitro, and the kernel** (§31). Every other row is reached through a provider interface and can be replaced without forking Ever Zero — the **Agent** behind `AgentProvider` (AI SDK is the default), the **compiler** behind `Transformer` (Oxc default), the **Tier-2 engine** behind `RenderEngine` (json-render default), and the renderer, cache, Git host, auth, and deploy target likewise. The columns below are the *chosen defaults* and the *next-best alternative already considered* — not a hardcoded bill of materials.


## L.1 Foundation — language, build, server, kernel, config

| Layer | Choice (MVP) | Why | Alternative |
| --- | --- | --- | --- |
| Language / runtime | TypeScript on Node 24 (Active LTS) | Latest LTS, above Vite 8's floor; Bun + Deno are first-class deploy runtimes (L.5) | Bun / Deno as runtime |
| Build / dev | Vite 8 (Rolldown + Oxc) | Unified Rust toolchain, fast builds, same compiler as the render path | Rollup / esbuild |
| Server / deploy | Nitro v3 (h3 v2 / Rolldown) | Web-standard, deploy-agnostic substrate; Node/Bun/Deno/edge presets + unstorage; the architecture Ever Zero wants (beta now, see L.5) | Hono on raw runtimes |
| Compile generated code | Oxc (oxc-transform) | Rust-native TS+JSX to JS; same compiler as Vite 8 - zero toolchain drift | SWC / esbuild |
| Plugin kernel | UnJS hookable + typed registry | Already powers Nitro; a typed hook map gives Ever Zero a coherent kernel | tapable / custom bus |
| Config format | ever.yml (declarative YAML) | Declarative, non-executable, diff-friendly, Agent-editable - never code (§45) | ever.config.ts (rejected: executable) |

*Table 34 — Foundation. The substrate is Nitro-only; the compiler is Oxc end to end.*


## L.2 The AI layer — Agent, routing, structured output

| Layer | Choice (MVP) | Why | Alternative |
| --- | --- | --- | --- |
| Agent / model + routing | AI SDK 6 + AI Gateway (hosted-first) | Unified provider API; the Gateway adds routing, failover, and observability per request | Direct provider SDKs |
| Structured output | AI SDK 6 Output.object + Zod | The v6 path (generateObject is deprecated); supports partial streaming of the object | Vendor JSON modes |
| Constrained decode (local) | XGrammar (or llguidance) | Grammar-masked decode gives 100% structural validity on a self-hosted tier | Outlines |

*Table 35 — AI layer. Hosted-first (§29); local constrained decoding only when a self-hosted serving tier is actually built.*


## L.3 The render layer — schema, IR, renderers

| Layer | Choice (MVP) | Why | Alternative |
| --- | --- | --- | --- |
| Kit schema | Zod via Standard Schema | json-render catalogs are Zod; Standard Schema keeps the validator swappable | Valibot / ArkType |
| UI-IR / Tier-2 engine | json-render (Apache-2.0) | A working catalog + IR + renderers engine, model-agnostic and streamable - build on it (§58) | hand-rolled IR (don't) |
| Agent interop wire | A2UI (optional adapter) | Portable cross-agent protocol; expose at the boundary, not the core IR (§36) | AG-UI alone |
| Renderer (default) | Solid (@json-render/solid) | Fine-grained signals + cheap per-island hydration fit on-demand, fact-driven islands | React (@json-render/react) |
| Renderer (2nd / neutral) | React; Lit (neutral) | React = ecosystem / RSC; Lit = framework-neutral web components (A2UI's renderer) | Preact (compat alias) |
| In-browser transpile | None for MVP (server Oxc) | No-iframe + hosted Agent means compile is server-side; do not ship a transpiler | Oxc-wasm / Sucrase later |
| npm in the browser | Not in MVP (defer JSPM) | No client tier needs runtime npm yet | JSPM + import maps |

*Table 36 — Render layer. One IR (json-render), swappable renderer runtimes; Solid is the MVP default, never React-locked (§58).*


## L.4 Platform & integrations — cache, Git, CLI, MCP, auth, telemetry

| Layer | Choice (MVP) | Why | Alternative |
| --- | --- | --- | --- |
| Cache / storage | unstorage (Nitro drivers) | One KV API across memory / FS / Redis / CF-KV; already in Nitro (§43) | Direct Redis / KV SDKs |
| Git provider | isomorphic-git + Octokit | Pure-JS git runs in Node and at the edge; Octokit for hosted GitHub ops | Gitbeaker / simple-git |
| CLI | oclif + Ink | oclif for routing / flags / plugins; Ink (React TUI) for the agentic console (§39) | Clipanion + raw Ink |
| MCP | @modelcontextprotocol/sdk | The official SDK; json-render also ships an MCP integration | custom MCP |
| Auth (default) | Better Auth | Framework-agnostic, TS-first, built-in MFA + multi-tenancy; one line (§63) | Auth.js |
| Analytics / errors | PostHog + Sentry (as Skills) | Pluggable Skills - facts to repo, code to cache (§63), never core coupling | Plausible / Vercel Analytics |
| Observability | OpenTelemetry | Vendor-neutral traces / metrics; AI SDK and Nitro both emit OTel | vendor APM only |

*Table 37 — Platform. Every integration is a plugin (§63); none is hardcoded.*


## L.5 Watch items — what is still genuinely open

- **json-render is pre-1.0 (~v0.19).** Pin versions and wrap its API behind an Ever Zero adapter so churn is absorbed in one place.
- **A2UI is v0.9 preview.** Keep it strictly at the adapter boundary (§36) until it stabilizes; expect format changes.
- **Local constrained decoding (XGrammar vs llguidance)** is decided per serving backend, and only once a self-hosted tier is built — the hosted path needs neither (it uses AI SDK `Output`).
- **Bun / Deno from day 0 — with one split.** *Deploy* on Bun and Deno is first-class now (Nitro `bun`, `deno-server`, and `deno-deploy` presets; every app dependency is runtime-agnostic). The *dev server and build* run best on **Node 24** — Vite does not yet bless Bun/Deno for `0 dev`. Develop on Node, ship on any of the three.
- **Starting on Nitro v3 (deliberately).** Ever Zero targets the **Nitro v3** line — h3 v2, Rolldown, Vite 8, web-standard Request/Response — because it is the architecture Ever Zero wants and what Nuxt 5 targets. v3 is in beta as of mid-2026, so expect churn until 3.0 GA; for a greenfield framework that is an accepted, scoped risk, not a reason to ship on the older v2.
- **Native-binary caveats.** `oxc-transform` is a NAPI binary — bundle its **WASM** build as the fallback for edge / Workers and non-NAPI targets; `isomorphic-git` needs an explicit `fs` and testing on Deno; never use Nitro's `bun` preset on Vercel (use Vercel's own path).
- **Preact** appears only as a React-compat alias if bundle size becomes critical — it is not a first-class renderer, so not an MVP concern.

> **Policy engine and supply-chain pinning**
> 
> The **security policy engine** — the policy-before-execution gate, profiles, banned-pattern analysis, and budgets — governs generated code before Oxc (§58), and **supply-chain pinning** (auto-resolve latest, then freeze to an SRI-pinned manifest) is a good pattern for the out-of-repo code cache. The execution-profile model is credited in `CREDITS.md`. A browser-side materializer (fetch -> lex -> rewrite -> blob -> import) is deferred to a future preview-only client tier — not the MVP.


---


### One line to remember

Next.js made *components* the web's primitive and built a framework around compiling them. Ever Zero bets the next primitive is the **AI-generated, per-requester response** — not code a developer wrote ahead of time, but an answer an *Agent* composes on demand and *tunes to whoever is asking*: this human or that agent, their locale, their intent, their identity. The framework that makes that response fast, correct, safe, and self-improving is the one worth building.

Everything in this document reduces to one engineering commitment: *the Agent is the application, but the runtime is what makes it shippable.* Build the runtime — the cache, the tiers, the constraints, the grounding, the guardrails — and the magic takes care of itself.

