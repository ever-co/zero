---
title: Architecture
sidebar_position: 3
---

# Architecture

## The substrate (fixed) vs. everything else (a plugin)

Exactly **three** things are fixed. Everything else sits behind a typed interface and is selected by token in `ever.yml` — swap it, never fork the core (Constitution Principle 8).

**The fixed substrate**

- **Vite** — build & dev tooling.
- **Nitro v3 / h3** — the portable server + deploy presets (Node, Bun, Deno, edge).
- **The plugin kernel** (`@ever-zero/kernel`) — loads plugins, runs the lifecycle, resolves config, hands out capabilities through one typed registry.

**Everything else is a swappable plugin** — selected by token, resolved once at boot:

| Seam | Interface (token) | Default provider |
|------|-------------------|------------------|
| Agent | `AgentProviderRef` | AI SDK v6 + AI Gateway (hosted-first) |
| Grounding | `GroundingProviderRef` | retrieval over the data repo |
| Decode (optional) | `DecodeBackendRef` | constrained-decoding backend |
| Render engine (IR / Tier-2 engine) | `RenderEngineRef` | `json-render` (bundled in `@ever-zero/runtime`) |
| Renderer | `RendererRef` | `@ever-zero/kit-html` (inert HTML + Solid signal islands) |
| Transformer | `TransformerRef` | Oxc (`oxc-transform`) |
| Git provider | `GitProviderRef` | GitHub / GitLab / generic |
| Cache | `CacheProviderRef` | unstorage two-layer cache |
| Deploy target | `DeployTargetRef` | Node / Vercel / Cloudflare |

"The Ever Zero way" is the *interfaces*, not a vendor list: the core owns interfaces, plugins own choices.

## The request lifecycle

Every request flows through one fixed pipeline that always reaches for the cheapest path before any large model is touched (Constitution Principle 4 — **cache-first; inference is the exception**):

```
route → ground → constrain → project  ·  consult cache + cheap tiers FIRST
```

1. **Route** — classify the requester and audience behind a stable, crawlable URL.
2. **Ground** — gather facts from the data repo, connected sources, or retrieval; nothing is a raw model assertion, and output carries provenance (Principle 5).
3. **Constrain** — when synthesis is unavoidable, the model emits into the typed render kit via constrained decoding, so structural validity is guaranteed by construction, never hoped for (Principle 3).
4. **Project** — lower the one validated UI plan to the caller's format: HTML for humans; Markdown / JSON / MCP for agents (Principle 7 — one source, every audience).
5. **Cache** — the two-layer cache (L1 exact + L2 semantic) sits *in front of* inference, keyed on `kitVersion`, intent, data-version, and seed.

## Render tiers and the promotion loop

The runtime serves at the cheapest tier that can answer:

- **Tier 0 — prebake**: committed static output (the hot head of the traffic curve).
- **Tier 1 — cached**: a prior projection served straight from the cache.
- **Tier 2 — template-fill**: a distilled template filled with grounded data, no synthesis.
- **Tier 3 — synthesis**: full per-request generation — the exception you earn your way down to.

A **promotion loop** watches demand and pushes hot routes *up* the cheap chain: a Tier-3 synthesis is immediately cached (becoming Tier-1 for identical intents); if the same shape of request recurs, the framework distills a reusable Tier-2 template from those generations; truly stable, high-traffic routes are then prebaked at the next warm cycle (Tier-0). The steady state therefore serves most traffic without inference at all. Promotions land as auditable Git history in `.ever/traffic/`.

## The data repo: FACTS, NEVER CODE

This is the load-bearing inversion of the whole framework (Constitution Principle 1):

- The data repo stores **only what is true** about the project — content, configuration, guidance, schemas, and state. It **never** stores code.
- Components, styles, and anything the Agent generates are *technology, not facts*: they are built and cached **outside** the repo and are never committed to it.
- Configuration is **declarative YAML** (`ever.yml`) — never an `ever.config.ts`.
- An Ever Zero repo a person opens reads like a **description of the business**, not a codebase.

That is what makes the repo portable across model and kit changes, reviewable by non-engineers, and the integration bus every subsystem reads from and writes to. The framework-owned `.ever/` folder (instructions, state, kit assets, evals, rolled-up traffic) is committed and reviewable; its kit assets are build inputs versioned with the kit, so the data repo proper stays code-free.

## Going deeper

- The [packages](./packages.md) page maps every seam to its package.
- The [Spec Kit feature specs](./specs/README.md) describe each subsystem in full (e.g. `001-plugin-kernel`, `003-runtime-lifecycle`, `004-render-ir`).
- The complete architecture lives in the **[Design docs](./design/index.md)** - the full design document (Parts I-XXIV + appendices), split into Markdown.
