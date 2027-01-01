---
slug: /
title: Ever Zero Framework
sidebar_position: 1
---

# Ever Zero

**The AI-native web framework.** Instead of authored pages, a pluggable **Agent** renders each web response on demand — HTML for people; Markdown, JSON, or MCP for agents — grounded in a Git **data repo of facts**, wrapped in a runtime that makes generation fast, safe, and deterministic at the edge. You curate data and teaching, not code.

> **A site without application code.** The data repo holds content, `ever.yml` and reviewable
> `.ever/` guidance. The Agent renders the site from those files.

License: **Apache-2.0** — the whole framework, including the `@ever-zero/plugin-ui` dashboard plugin.

## The thesis

A traditional web framework asks you to *author the response*: you write components, routes, and templates, and ship that code. Zero inverts it. The unit you maintain is a **Git data repo of facts** — true statements about your business as declarative YAML and content — and the **handler of each request is an Agent**, not a route file. At request time the Agent is grounded in those facts and live data, constrained into a typed render kit, and projected to whatever the caller is: a browser, a crawler, or an autonomous agent.

The defensible value is not "AI makes UI." It is the **runtime discipline** that lets a smart model be cheap, fast, and trustworthy in production: cache-first ordering, constrained decoding to deterministic output, grounding with provenance, a policy-before-execution gate, and a reviewable self-improvement loop. Those rules are fixed in the Constitution and are non-negotiable; everything else is a swappable plugin.

## Learn Zero, end to end

These docs are organized as a learning path: **use it -> understand it -> build & extend ->
operate -> the platform -> the full design**. Read top-to-bottom, or jump to what you need.

### 1. Start here (use it)

- [A public site with a private agent](./guides/site-and-agent.md) covers TypeScript and Rust from local startup to private conversations.

- [Getting Started](./getting-started.md) - prerequisites, install, and the quickstart.
- [What You Can Build](./guides/what-you-can-build.md) - the kinds of sites and apps Zero serves.
- [The `0` CLI](./cli.md) - conventional verbs, the ops surface, the agentic console, and teaching commands.
- [Teaching Your Site](./guides/teaching-your-site.md) - editing data is teaching, not CRUD; every change is a reviewable Git diff.
- [Configuration (`ever.yml`)](./guides/configuration.md) - the one declarative config file.

### 2. Understand it (how it works)

- [The Architectural Inversion](./concepts/the-inversion.md) - from authored pages to a model that synthesizes the response.
- [The Constitution](./concepts/the-constitution.md) - the 12 non-negotiable principles.
- [The Data Repo](./concepts/the-data-repo.md) - facts, never code - and its full [structure reference](./reference/data-repo-structure.md).
- [The Request Lifecycle](./concepts/request-lifecycle.md) - route -> ground -> constrain -> project, cache-first.
- [Render Tiers & the Promotion Loop](./concepts/render-tiers.md) - cache-first; inference is the exception.
- [Grounding](./concepts/grounding.md) and [Determinism & Constrained Generation](./concepts/determinism-and-constrained-generation.md) - generated, but true and reproducible.
- [Plugins & the Kernel](./concepts/plugins-and-the-kernel.md) - typed seams, resolved once at boot.
- Browse the full [Concepts](./concepts/the-constitution.md) and [Architecture](./architecture.md) sections for the rest.

### 3. Build & extend

- [Architecture](./architecture.md) - the fixed substrate, the swappable layers, and the whole machine.
- [Extending Zero](./extending/plugin-sdk.md) - the plugin SDK, providers vs. contributions, and worked extensions.
- [Reference](./reference/data-repo-structure.md) - the data repo, [`ever.yml`](./reference/ever-yml.md), the [render kit](./reference/render-kit.md), the [protocol](./reference/the-protocol.md), and the [glossary](./reference/glossary.md).
- [Packages](./packages.md) and [Examples](./examples.md) - the foundation libraries and runnable examples.

### 4. Operate & ship

- [Deploying](./guides/deploying.md) - build a Nitro bundle, pick a target, self-host or go hosted.
- [Migrating to Zero](./guides/migration.md), [Shadow Mode](./guides/shadow-mode.md), and [Importing Content](./guides/importing-content.md) - adoption paths.
- [Operating Zero](./operating/evaluating-and-observing.md) - evaluation, observability, cost & budgets, and the self-improvement loop.

### 5. The platform & the full design

- [Platform & Product](./platform/open-core.md) - labs.ever.co, the hosted app, the workspace, and framework licensing.
- [Design](./design/index.md) - the **full design document** (Parts I-XXIV + appendices), split into Markdown - the deep "why and how it works inside" reading.
- [Specs](./specs/README.md) - the Spec Kit feature specs and the build order.


## Status

**Pre-alpha / spec-driven.** The implementation is being built spec-first: **50** [Spec Kit](https://github.com/github/spec-kit) feature specs (001…055) live under [`docs/specs/`](./specs/README.md) — many now **Implemented**, per the per-spec **Status** column in [`docs/specs/README.md`](./specs/README.md) — with **thousands of vitest tests** passing across 60+ test-bearing packages, all packages typecheck clean, and every package emitting `dist/`. The packages are not on npm yet: the `ever-zero-cli` and `create-ever-zero` names hold placeholder releases that do nothing, and the `@ever-zero/*` packages are not published. The creds-free MVP is implemented: bare `0` and the examples run end-to-end with **no model key** via a deterministic offline provider. (Credentialed integrations — AI gateway, Vercel/Cloudflare deploy, Neon, GitHub App — have live tests that run when credentials are present.)

APIs are pre-alpha and may change until the milestones in the design doc land.

## Framework and hosting

Ever Zero is an **Ever Labs** product — the maker wing of Ever.
You can run the framework and dashboard locally. Ever One provides optional hosting.

- **`ever-co/zero`** (this framework) — **Apache-2.0**, including the `@ever-zero/plugin-ui` dashboard.
- **The hosted platform** (one-app.ever.co) wraps `@ever-zero/plugin-ui` and adds multi-team accounts, billing and hosted execution.
- **now.ever.co** — Ever Now, the open market for time.
