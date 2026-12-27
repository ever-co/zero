---
title: Part XV · The Render Layer
sidebar_position: 24
description: "The model does not emit arbitrary HTML; it emits into a render kit — a typed, approved vocabulary of components (§9.2). The kit is what makes generation sa"
format: md
---

# Part XV · The Render Layer

## 58. The render kit: a constrained vocabulary

The model does not emit arbitrary HTML; it emits into a **render kit** — a typed, approved vocabulary of components (§9.2). The kit is what makes generation safe, cacheable, and on-brand — and it is itself a swappable provider (§32).

- **Schemas constrain the decode.** Each component is a schema (Zod / Standard Schema); constrained decoding (§9) masks tokens to that grammar, so the model *cannot* produce an invalid component — structural validity is guaranteed, not hoped for.
- **Projection renders the plan.** The model's output is a *plan* (a tree of typed components), which a cheap, deterministic projector turns into HTML for a browser, JSON for an API, or an MCP resource for an agent (§3, §36) — the same plan, many surfaces.
- **The kit is a design system.** Swap the kit and you swap the look and the component set: a default HTML kit, a Solid or React kit for richer interactivity, or your company's design system as a kit. Tokens (color, type, spacing) theme it without touching components.

Because the kit lives in `.ever/kit/` (§45) and is selected by config (§46), a migration can extract a kit from an existing app's components (§24.1), and a redesign is a kit swap rather than a rewrite. A smaller kit is safer and faster to constrain; a larger kit is more expressive. Choosing that boundary is the main craft of authoring a kit.

> **[KEY] What the kit is made of — and why json-render, not A2UI, is the engine**
> 
> The 2026 field converged on one shape: a **catalog of typed components** (Standard Schema, Zod by default) + a **framework-agnostic UI IR** the Agent emits + **renderers** that lower the IR. Two projects embody it, at two different layers, and Ever Zero uses each where it fits. **Zero builds on Vercel json-render** (Apache-2.0) as its **Tier-2 engine and default IR**: it is a *working* engine — a Zod catalog (`defineCatalog`) whose `catalog.prompt()` generates the generation guardrail, a streamable JSON IR (with JSON-Patch streaming), and a family of shipped renderers (React, Vue, Svelte, Solid, Ink, …). Building on it removes the single largest build-it-yourself risk. Zero consumes it **behind a `RenderEngine` provider** (§30), so even the Tier-2 engine is swappable — a future native IR or an A2UI-first engine can replace it without touching the core. **Google A2UI** is a different layer: a portable *cross-agent wire protocol* (v0.9 preview) whose reference renderers are Lit / Angular / Flutter and which references catalogs by URL. Zero therefore **adopts json-render internally and exposes A2UI only at the interop boundary** (§36) — a json-render-to-A2UI translator plugin, never the core IR. Adopting A2UI as the core IR would mean a pre-1.0 format and losing json-render's Zod-catalog ergonomics, for no MVP gain.

> **The two layers — so "Solid vs Lit vs React" stops being confusing**
> 
> **Layer 1, the IR (json-render): framework-independent.** The catalog is Zod, the IR is plain JSON — the same plan can be handed to any renderer. **Layer 2, the renderer runtime: which UI library the IR is *lowered to*** for hydration. That is the *only* place "Solid vs Lit vs React vs Preact" is decided. Zero's MVP default is **Solid** (`@json-render/solid`) — fine-grained signals, no VDOM, **cheap per-island hydration**, a perfect fit for an Agent emitting many small on-demand islands, and its reactivity maps onto json-render's `$state`/`watch` primitives. **React** is the second/ecosystem renderer (RSC, the largest set of specialised json-render renderers). **Lit** is the framework-neutral option — standard web components, and A2UI's renderer, used at the interop boundary. **Preact** is *not* an MVP target — only a React-compat alias if bundle size ever demands it. One IR, swappable rendering backends — Zero is never React-locked.

> **[WARN] Governing generated code: a policy gate before compile**
> 
> When the Agent produces *code* (the Tier-3 path, §9.3) rather than a plan, Zero runs it through a **policy gate before anything is compiled or executed**. The gate enforces profiles (strict / balanced / trusted), static banned-pattern analysis (no `eval`, no `new Function`, no raw `fetch`, no cookie / storage / process access), module + network allowlists, and budgets (max imports, execution time, node count). Dependencies are **pinned with subresource-integrity hashes** into a reviewable manifest — auto-resolve the latest, then freeze. The gate also decides **placement**: server/edge (default), a Vercel Sandbox Firecracker microVM for heavy server-side execution, or — only when the policy profile allows it and a client runtime is detected — a governed client tier (§9.4). The profile carries a `clientExecution` setting (`deny | allow-worker | allow-worker-quickjs`) and an `allowedExecutionProfiles` allowlist; default profiles deny client execution, nothing runs client-side unless the gate explicitly allows it, and disallowed client output falls back to server rendering. Only then does Oxc compile server-side (§9.3); the output ships as inert HTML + Solid islands (§9.4) under CSP + Trusted Types. The rule holds regardless of tier **or placement**: plan or code, server or client, **nothing executes until policy clears.**


### 58.1 Bringing your own CSS, JS & HTML

**This is an advanced escape hatch — hidden by default, and rarely needed.** The whole premise of Zero is that you write *no* code: the model builds the output from your data, the kit, and your connected sources (§35). For the small minority of cases that want pixel control — your exact stylesheet, a JS effect, a snippet of markup — Zero lets you drop those into the data repo and have the model render *with* them. Crucially, it is done **by the model at render time, not by a hardcoded pipeline**: the projector is handed your assets alongside the kit and told, in effect, "here are the component schemas, here is the house CSS, here are the JS effects — now render this plan using all of it."

```
.ever/kit/
  theme.json        design tokens (color · type · spacing) - the model themes the kit
  styles.css        global / house CSS the model applies
  effects.js        optional JS behaviours (run sandboxed, §9.3)
  Hero.css          a file named for a component - a strong hint to scope it there
  JobsBoard.html    a markup snippet the model may weave into that component
```
*Listing 23 — optional style / behaviour assets in the data repo. Presence is opt-in; absence means the kit's default look.*

The hard part — *how do custom styles match the components?* — is answered by the model, not a rule engine. It uses whatever signal is present, strongest first:

- **Tokens** (`theme.json`) — the cleanest knob: the model maps color / type / spacing tokens onto the whole kit. Most control for least effort, and it never breaks structure.
- **Convention by name** — a file named for a component (`Hero.css`, `JobsBoard.js`) is a strong hint the model scopes it to that component.
- **Selectors & annotations** — global `styles.css` is applied by what its selectors target; a comment like `/* ever: Hero */` or a front-matter annotation makes the intent explicit.
- **Plain semantics** — failing all of those, the model reads the CSS / JS and the kit and decides what plausibly applies where, the way a developer would.

> **[KEY] Control without losing the guarantees**
> 
> Custom assets *theme and enrich* the kit; they do not replace its constrained structure. Output still validates against the component schemas (§9), custom JS still runs sandboxed with no ambient authority (§9.3, Appendix F), and the assets are part of the *kit version* in the cache key (§10) so a style change invalidates correctly. You get pixel control where you want it — and the model keeps it safe and cacheable. These assets are *kit-layer build inputs* — versioned and cached with the kit — **not project facts**: the data repo proper stays code-free (§45).


### 58.2 Execution placement & the client tier

Zero executes generated output in one of three policy-selected places: **server/edge** (default), a **Vercel Sandbox** Firecracker microVM (heavy / untrusted server-side runs — ephemeral, egress-firewalled), or a **governed client tier** (Web Worker → QuickJS-WASM / SES, under CSP + Trusted Types + Shadow DOM) when a client runtime is detected. The client tier is opt-in per route / output-mode and gated by the same security profile. Server-side remains the default; the client is an option, never the fallback-of-record for anything the gate has not cleared.

**Decision (default): server-fallback.** The client tier depends on `require-trusted-types-for 'script'` being *enforceable*. On engines where it cannot be enforced (Firefox / Safari / WebKit), Zero refuses client execution and falls back to **server rendering** rather than running un-governed in the browser. Trusted Types is defense-in-depth, not the sandbox; the real client boundary is the Worker → QuickJS-WASM / SES tier (§9.4), and server-fallback is the guarantee when even that tier can't be governed. The client is thus never the fallback-of-record — server is.


### 59. Modeling content as data

If there is no app code, the *data model* is the design surface. Content lives in `content/` as files, shaped by convention and light schema — and that shape is what both the renderer and the interface layer (§36) read.

- **Collections and singletons.** A folder of like files is a collection (`jobs/*.md` → many job pages); a single file is a singleton (`about.md`). A per-folder marker (front-matter or a small `.ever.yml`) declares which, plus the route shape.
- **Schemas and references.** A collection's front-matter follows a schema (a Standard Schema in the kit, or declared inline); references between records (`team: [ada, lin]`) become links in the rendered site and relations in a generated GraphQL / REST schema.
- **Committed vs live.** Slow-changing truth is committed as files (diffable, reviewable, §24.4); fast-changing or large data stays in a `query` source (Postgres, search) read at render through a skill (§35, §45). The model treats both as grounding.

> **[KEY] The schema is the contract for everything**
> 
> One typed data schema drives the render (what the model may show), the cache key (what changed), the migration (what to import), and every protocol the interface layer projects (§36). Modeling the data well is the highest-leverage thing an author does — there is nothing else to model.


### 60. Streaming & progressive rendering

Generated responses must *feel* fast even when the rare Tier-3 synthesis runs. Zero follows the streaming discipline of modern SSR and adds the heal-on-partial behavior a generated stream needs:

- **Stream early, low TTFB.** The shell and cached/known parts flush immediately; synthesized regions stream in as the model produces them — the page is useful before it is complete.
- **Parse-and-heal partial output.** The projector incrementally parses the streaming plan and tolerates incompleteness, so a half-arrived component renders its known fields rather than blocking (a generated analogue of resilient HTML streaming).
- **Sandboxed hydration, no iframes.** Most interactivity is declarative signal-driven islands (Solid), not arbitrary code; the rare dynamic bit runs in a Web Worker with no ambient authority, under strict CSP + Trusted Types (§9.4, Appendix F) — never an iframe.
- **The client can be a tier.** Where policy allows and a client runtime is present, projection (and even a small model, §12.1) runs in the browser via WebGPU under the same policy gate (§58) and the Worker / WASM client boundary (§9.4) — moving the render to the edge of all edges, and serving offline.
- **Instant home, background tail.** The first render the user waits on is the HOME page; remaining routes and Tier-3 components are produced by a background build after the preview URL is live (the per-route analogue of out-of-order Suspense streaming). Short post-response work uses the platform's after-response hook (`waitUntil` / Next `after()`); the durable multi-route tail runs as a retried, resumable workflow so a crash or deploy never loses it. (React 19 streaming SSR shell-then-regions, react.dev/reference/react/Suspense; Vercel Fluid Compute background processing + Workflows durable steps, vercel.com/docs/fluid-compute, vercel.com/docs/workflows.)

The result is the perception the whole architecture is built for: the common request looks like a cached static response (§25), the rare one streams like good SSR, and the rest of the site fills in behind the home page like a background build — neither looks like "waiting for an AI."


## 61. Output modes: from page to web app to mobile

Zero is not only for websites. The same model + data core can drive a static page, a fully interactive web *app*, or a *mobile* app on a web stack — because what the model emits is not HTML but a **framework-agnostic UI plan** (an IR: a typed component tree, per-node interactivity marks, and data bindings — the **json-render** JSON IR, §58). *Renderers* are plugins that lower that plan to a target; the Agent picks the target from the output mode you set (§46).

This keeps the bi-modal projection of §3 and the kit of §58 and adds a second axis — *how interactive* the output is — without forking the framework. A static page and a hydrated SPA are the *same* renderer at different hydration levels (the islands model of Astro): server-render everything, hydrate only the nodes the plan marks interactive.

| Output mode | Renderer lowers the plan to… | Built with |
| --- | --- | --- |
| Site (default) | static HTML, zero islands — Tier-0/1 (§8) | SSR projection |
| App (islands) | HTML + hydrated interactive islands | Solid (default) — cheap fine-grained hydration |
| App (full / RSC) | a hydrated React app with server components | React + @vitejs/plugin-rsc |
| Mobile (wrap) | the web app inside a native shell | Capacitor — fastest reuse |
| Mobile (native) | real native views from the same plan | Expo / React Native (Lynx, experimental) |
| Wasm island | a compute-heavy island compiled to WebAssembly | a Wasm renderer plugin |

*Table 32 — Output modes. The plan is one IR; each mode is a renderer plugin that lowers it. Set output: 'site' | 'app' | 'mobile' globally or per route (§46).*

- **One IR, many lowerings.** Renderers register against the render-kit extension point (§32, §48); adding a target is adding a plugin, never changing the core.
- **Built on the Vite Environment API.** Each renderer is one or more Vite environments (client, SSR, RSC, worker) in one process — the same mechanism vinext uses to keep RSC and SSR as separate module graphs.
- **Generated interactivity is compiled by Oxc** (§9.3): where a mode needs real components, the model emits TS/TSX, Oxc compiles it, and it hydrates sandboxed (§9).
- **Solid first, React second.** Solid's signal-based, no-VDOM reactivity is the cheapest hydration for many small generated islands; React (+RSC) is the second renderer for ecosystem reach. The author rarely cares — the plan is identical.

> **[KEY] Why this is one framework, not three**
> 
> A page, an app, and a mobile build differ only in *which renderer lowers the plan and how much hydrates* — the data, the kit, the grounding, the cache, and the agent surfaces (§3, §36) are identical. "Zero for web apps and mobile" is not a port; it is one more provider on the render layer (§48).

Honest status (2026): Site and App (islands / Solid, and React + RSC) are MVP-grade; *app → mobile* via Capacitor (wrap the web build) is the pragmatic first mobile path, and Expo / React Native the first-class native renderer, while web-stack-native mobile runtimes such as Lynx are promising but still maturing — so mobile ships behind the same renderer interface, lit up as the targets harden.

