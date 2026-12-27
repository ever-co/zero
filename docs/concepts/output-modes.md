---
title: Output Modes
sidebar_position: 14
description: "How one Agent plan projects to page, web app, mobile, and agent surfaces — one IR, many renderer plugins."
---

# Output Modes

Ever Zero is not only for websites. The same model and data core can drive a static page, a fully interactive web app, or a mobile app on a web stack — because what the Agent emits is not HTML but a **framework-agnostic UI plan**: a typed component tree with per-node interactivity marks and data bindings (the **json-render** JSON IR, §58). *Renderer plugins* lower that plan to a target surface; the Agent picks the target from the output mode configured in `ever.yml` (§46).

This keeps the bi-modal projection of §3 (HTML for people; Markdown/JSON/MCP for agents) and the render kit of §58, and adds a second axis — *how interactive* — without forking the framework.

## The output mode table

| Output mode | Renderer lowers the plan to… | Built with |
| --- | --- | --- |
| Site (default) | Static HTML, zero islands — Tier-0/1 (§8) | SSR projection |
| App (islands) | HTML + hydrated interactive islands | Solid (default) — cheap fine-grained hydration |
| App (full / RSC) | A hydrated React app with server components | React + `@vitejs/plugin-rsc` |
| Mobile (wrap) | The web app inside a native shell | Capacitor — fastest reuse |
| Mobile (native) | Real native views from the same plan | Expo / React Native (Lynx, experimental) |
| Wasm island | A compute-heavy island compiled to WebAssembly | A Wasm renderer plugin |

*Table 32 — Output modes. The plan is one IR; each mode is a renderer plugin that lowers it. Set `output: 'site' | 'app' | 'mobile'` globally or per route (§46).*

## How one plan reaches every surface

A static page and a hydrated SPA are the *same* renderer at different hydration levels — the islands model of Astro: server-render everything, hydrate only the nodes the plan marks interactive.

- **One IR, many lowerings.** Renderers register against the render-kit extension point (§32, §48); adding a target is adding a plugin, never changing the core.
- **Built on the Vite Environment API.** Each renderer is one or more Vite environments (`client`, `SSR`, `RSC`, `worker`) in one process — the same mechanism vinext uses to keep RSC and SSR as separate module graphs.
- **Generated interactivity is compiled by Oxc** (§9.3): where a mode needs real components, the model emits TS/TSX, Oxc compiles it, and it hydrates sandboxed under the policy gate (§9).
- **Solid first, React second.** Solid's signal-based, no-VDOM reactivity is the cheapest hydration for many small generated islands. React (+ RSC) is the second renderer for ecosystem reach. The author rarely cares — the plan is identical either way.

:::note
A page, an app, and a mobile build differ only in *which renderer lowers the plan and how much of it hydrates*. The data, the kit, the grounding, the cache, and the agent surfaces (§3, §36) are identical across all modes. "Zero for web apps and mobile" is not a port; it is one more provider on the render layer (§48).
:::

## Setting the output mode

Output mode is declared in `ever.yml` globally or overridden per route:

```yaml
# ever.yml — global default
output: site          # 'site' | 'app' | 'mobile'

routes:
  /dashboard:
    output: app       # per-route override — islands hydration for this route only
```

The Agent reads the mode at request time and selects the matching renderer plugin. No code changes; the plan is the same.

## Renderer details

### Site (default)

The projector emits static HTML with zero client-side JavaScript islands. Requests are served from Tier-0 (prebaked) or Tier-1 (cached) wherever possible (§8), making this the cheapest and fastest surface. Every route is a stable, crawlable URL (Constitution P11).

### App — islands (Solid)

The projector emits server-rendered HTML. Nodes the plan marks interactive are hydrated as fine-grained Solid signal islands — no virtual DOM, cheap per-island cost. This is the **MVP default app mode** and maps directly onto json-render's `$state`/`watch` primitives (§58).

### App — full / RSC (React)

The plan is lowered to a hydrated React application with server components via `@vitejs/plugin-rsc`, running as a separate Vite RSC environment. This is the second renderer for teams that need the broader React ecosystem of specialised json-render renderers.

### Mobile (wrap)

The web app build (islands or RSC) is wrapped in a native shell via **Capacitor** — the fastest path to iOS/Android, reusing 100 % of the web build. No separate mobile plan; the same IR drives it.

### Mobile (native)

**Expo / React Native** is the first-class native renderer. The plan is lowered to real native views rather than a web view. **Lynx** (web-stack-native mobile runtime) is a promising experimental target behind the same renderer interface.

### Wasm island

A Wasm renderer plugin lowers compute-heavy plan nodes to WebAssembly for execution on the client under the governed client tier (§58.2, §9.4). Subject to the same policy gate as all generated output.

## Renderer plugins and the render layer

All renderers — including future targets — register as `RendererRef` providers against the render layer (§32, §48). The Tier-2 engine is **Vercel json-render** (Apache-2.0), consumed behind that provider interface. This means even the default IR engine is swappable: a future native IR or A2UI-first engine can replace it without touching the core (§58).

:::info
**A2UI interop.** Google A2UI is a cross-agent wire protocol, not Zero's internal IR. Zero exposes A2UI only at the interop boundary (§36) via a json-render-to-A2UI translator plugin. The internal plan is always the json-render JSON IR.
:::

## Honest status (2026)

- **Site** and **App (islands / Solid, and React + RSC)** are MVP-grade.
- **Mobile (wrap)** via Capacitor is the pragmatic first mobile path.
- **Mobile (native)** via Expo / React Native is the first-class native renderer target.
- **Lynx** and other web-stack-native mobile runtimes ship behind the renderer interface as those targets mature.

:::warning
Mobile output modes ship behind the renderer plugin interface. They are lit up as individual targets harden — not all modes are production-ready simultaneously.
:::

## Agent surfaces (the other axis)

Output mode controls *how interactive* the UI is. Independently, every route also projects to agent surfaces (§3, §36): Markdown for LLM clients, JSON for REST consumers, and MCP resources for agent-to-agent calls. These are always available regardless of output mode — the bi-modal projection is a property of the plan, not the renderer.

## Learn more

- [Part XV · The Render Layer](../design/15-render-layer.md) — full design deep-dive: the render kit (§58), custom CSS/JS/HTML (§58.1), execution placement and the client tier (§58.2), streaming and progressive rendering (§60), and the complete output-modes section (§61).
