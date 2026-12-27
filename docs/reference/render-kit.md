---
title: The Render Kit
sidebar_position: 4
description: "The constrained component vocabulary the model emits into — a Zod catalog, a JSON IR, and swappable renderers — plus BYO CSS/JS/HTML escape hatches and the A2UI interop boundary."
---

# The Render Kit

The model does not emit arbitrary HTML. It emits into a **render kit** — a typed, approved vocabulary of components (§9.2). The kit is what makes generation safe, cacheable, and on-brand, and it is itself a swappable provider (§32).

## What the render kit is

Three responsibilities, each independently swappable:

- **Schemas constrain the decode.** Each component is a schema (Zod / Standard Schema). Constrained decoding (§9) masks tokens to that grammar, so the model *cannot* produce an invalid component — structural validity is guaranteed, not hoped for.
- **Projection renders the plan.** The model's output is a *plan* (a tree of typed components), which a cheap, deterministic projector turns into HTML for a browser, JSON for an API, or an MCP resource for an agent (§3, §36) — the same plan, many surfaces.
- **The kit is a design system.** Swap the kit and you swap the look and the component set: a default HTML kit, a Solid or React kit for richer interactivity, or your company's design system as a kit. Tokens (color, type, spacing) theme it without touching components.

The kit lives in `.ever/kit/` (§45) and is selected by config (§46). A migration can extract a kit from an existing app's components (§24.1); a redesign is a kit swap rather than a rewrite. A smaller kit is safer and faster to constrain; a larger kit is more expressive. Choosing that boundary is the main craft of authoring a kit.

## The engine: json-render, not A2UI

:::note Why json-render is the Tier-2 engine
The 2026 field converged on one shape: a **catalog of typed components** (Standard Schema, Zod by default) + a **framework-agnostic UI IR** the Agent emits + **renderers** that lower the IR. Two projects embody this at two different layers, and Ever Zero uses each where it fits.

**Zero builds on Vercel json-render** (Apache-2.0) as its **Tier-2 engine and default IR**. It is a *working* engine: a Zod catalog (`defineCatalog`) whose `catalog.prompt()` generates the generation guardrail, a streamable JSON IR (with JSON-Patch streaming), and a family of shipped renderers (React, Vue, Svelte, Solid, Ink, …). Building on it removes the single largest build-it-yourself risk.

Zero consumes json-render **behind a `RenderEngine` provider** (§30), so even the Tier-2 engine is swappable — a future native IR or an A2UI-first engine can replace it without touching the core.

**Google A2UI** is a different layer: a portable *cross-agent wire protocol* (v0.9 preview) whose reference renderers are Lit / Angular / Flutter and which references catalogs by URL. Zero therefore **adopts json-render internally and exposes A2UI only at the interop boundary** (§36) — a json-render-to-A2UI translator plugin, never the core IR. Adopting A2UI as the core IR would mean a pre-1.0 format and losing json-render's Zod-catalog ergonomics, for no MVP gain.
:::

## Two layers: IR and renderer runtime

The most common point of confusion is conflating the IR with the renderer. They are independent:

| Layer | What it is | Choices |
|---|---|---|
| **Layer 1 — IR (json-render)** | Framework-independent. Catalog is Zod; the IR is plain JSON. | One IR; the same plan is handed to any renderer. |
| **Layer 2 — Renderer runtime** | Which UI library the IR is *lowered to* for hydration. | Solid (MVP default), React, Lit, others. |

The renderer runtime is the *only* place "Solid vs Lit vs React vs Preact" is decided.

**Solid** (`@json-render/solid`) is the MVP default — fine-grained signals, no VDOM, cheap per-island hydration, a perfect fit for an Agent emitting many small on-demand islands, and its reactivity maps onto json-render's `$state`/`watch` primitives.

**React** is the second/ecosystem renderer (RSC, the largest set of specialised json-render renderers).

**Lit** is the framework-neutral option — standard web components, and A2UI's renderer — used at the interop boundary.

**Preact** is not an MVP target; only a React-compat alias if bundle size ever demands it.

One IR, swappable rendering backends — Zero is never React-locked.

## §58.1 Bringing your own CSS, JS & HTML

:::warning Advanced escape hatch — hidden by default
This is an advanced escape hatch, rarely needed. The whole premise of Zero is that you write *no* code: the model builds the output from your data, the kit, and your connected sources (§35). For the small minority of cases that want pixel control, Zero lets you drop assets into the data repo and have the model render *with* them.

Crucially, this is done **by the model at render time, not by a hardcoded pipeline**: the projector is handed your assets alongside the kit and told, in effect, "here are the component schemas, here is the house CSS, here are the JS effects — now render this plan using all of it."
:::

### Kit asset layout

```
.ever/kit/
  theme.json        design tokens (color · type · spacing) - the model themes the kit
  styles.css        global / house CSS the model applies
  effects.js        optional JS behaviours (run sandboxed, §9.3)
  Hero.css          a file named for a component - a strong hint to scope it there
  JobsBoard.html    a markup snippet the model may weave into that component
```

*Listing 23 — optional style / behaviour assets in the data repo. Presence is opt-in; absence means the kit's default look.*

### How custom styles match components

The hard part — *how do custom styles match the components?* — is answered by the model, not a rule engine. It uses whatever signal is present, strongest first:

1. **Tokens** (`theme.json`) — the cleanest knob: the model maps color / type / spacing tokens onto the whole kit. Most control for least effort, and it never breaks structure.
2. **Convention by name** — a file named for a component (`Hero.css`, `JobsBoard.js`) is a strong hint the model scopes it to that component.
3. **Selectors & annotations** — global `styles.css` is applied by what its selectors target; a comment like `/* ever: Hero */` or a front-matter annotation makes the intent explicit.
4. **Plain semantics** — failing all of those, the model reads the CSS / JS and the kit and decides what plausibly applies where, the way a developer would.

### Guarantees you keep

:::tip Control without losing the guarantees
Custom assets *theme and enrich* the kit; they do not replace its constrained structure:

- Output still validates against the component schemas (§9).
- Custom JS still runs sandboxed with no ambient authority (§9.3, Appendix F).
- Assets are part of the *kit version* in the cache key (§10) so a style change invalidates correctly.

You get pixel control where you want it — and the model keeps it safe and cacheable.

These assets are *kit-layer build inputs* — versioned and cached with the kit — **not project facts**: the data repo proper stays code-free (§45).
:::

## §58.2 Execution placement and the client tier

Generated output executes in one of three policy-selected places:

| Placement | When used |
|---|---|
| **Server / edge** (default) | All cases; inert HTML + Solid islands. |
| **Vercel Sandbox** Firecracker microVM | Heavy or untrusted server-side runs — ephemeral, egress-firewalled. |
| **Governed client tier** (Web Worker → QuickJS-WASM / SES) | Opt-in per route / output-mode; gated by security profile; requires CSP + Trusted Types + Shadow DOM. |

Placement is decided by the security profile: profiles, banned-pattern analysis, module + network allowlists, execution budgets, and SRI pinning. The profile carries a `clientExecution` setting (`deny | allow-worker | allow-worker-quickjs`) and an `allowedExecutionProfiles` allowlist. Default profiles deny client execution; nothing runs client-side unless the gate explicitly allows it, and disallowed client output falls back to server rendering.

**The rule holds regardless of tier or placement: plan or code, server or client, nothing executes until policy clears.**

:::warning Server-fallback is the default, not the client
The client tier depends on `require-trusted-types-for 'script'` being *enforceable*. On engines where it cannot be enforced (Firefox / Safari / WebKit), Zero refuses client execution and falls back to **server rendering** rather than running un-governed in the browser.

Trusted Types is defense-in-depth, not the sandbox; the real client boundary is the Worker → QuickJS-WASM / SES tier (§9.4), and server-fallback is the guarantee when even that tier cannot be governed. The client is never the fallback-of-record — server is.
:::

:::warning Tier-3 code generation: policy gate before compile (§9.3 path only)
When the Agent produces *code* (the Tier-3 path, §9.3) rather than a render plan, Zero additionally runs that code through a **pre-compile policy gate** before Oxc compiles it server-side.

The gate enforces:
- **Profiles**: strict / balanced / trusted
- **Static banned-pattern analysis**: no `eval`, no `new Function`, no raw `fetch`, no cookie / storage / process access
- **Module + network allowlists**
- **Budgets**: max imports, execution time, node count
- **SRI pinning**: dependencies are pinned with subresource-integrity hashes into a reviewable manifest — auto-resolve the latest, then freeze

Only after the gate clears does Oxc compile the code; the output ships as inert HTML + Solid islands (§9.4) under CSP + Trusted Types. This gate is *in addition to* the placement policy above, not a replacement for it.
:::

## A2UI at the interop boundary

A2UI (Google, v0.9 preview) is a portable *cross-agent wire protocol*, not Zero's core IR. Zero exposes A2UI only at the interop boundary (§36) via a json-render-to-A2UI translator plugin. This means:

- The Agent always emits the json-render IR internally.
- A2UI consumers (Lit / Angular / Flutter reference renderers, cross-agent tool surfaces) receive a translated A2UI payload from the boundary plugin.
- Swapping the boundary plugin does not touch the core render pipeline.

See §36 (The Interface Layer) for the full protocol projection surface.

## Learn more

- [Part XV · The Render Layer](../design/15-render-layer.md) — full design deep-dive covering §58–§61: the render kit, output modes (site / app / mobile), streaming and progressive rendering, and modeling content as data.
