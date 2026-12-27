# Feature Specification: Output modes: site / app / mobile

**Feature Key**: `018-output-modes` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §61 "Output modes: from page to web app to mobile" (Table 32); §46 "Configuration & provider selection" (`output:` in `ever.yml`, Listing 17); Part XV/§58 "The render layer" (the json-render JSON IR / UI plan); §32 & §48 (render-kit extension point); Appendix L "The MVP stack, decided"; Constitution Principles 3, 7, 8, 11.

## Summary

Ever Zero is not only for websites: the same model-plus-data core can drive a static page, a fully interactive web app, or a mobile app. This is possible because what the Agent emits is not HTML but a single framework-agnostic UI plan — a typed component tree with per-node interactivity marks and data bindings (the json-render JSON IR, §58). This feature defines a second axis on top of that one plan — *how interactive the output is* — selected by an `output` setting (`site`, `app`, or `mobile`) in `ever.yml`, globally or per route. Renderer plugins lower the one plan to the chosen target (static HTML for site, hydrated islands for app, a native shell for mobile), so adding or hardening a target is adding a plugin, never forking the framework.

## User Scenarios & Testing

### Primary user story

As an author building on Ever Zero, I want to declare a single output mode (`site`, `app`, or `mobile`) for my project — or override it for specific routes — so that the same facts, kit, grounding, cache, and agent surfaces produce a static website, an interactive web app, or a mobile app without me re-authoring anything for each target. The Agent emits one UI plan; the framework picks the renderer from my setting and lowers the plan accordingly.

### Acceptance Scenarios

1. **Given** an `ever.yml` with `output: site`, **When** a route is served, **Then** the response is static HTML with zero interactive islands hydrated (the SSR projection, Tier-0/1), and the same UI plan (IR) underlies the result.

2. **Given** an `ever.yml` with `output: app`, **When** a route is served, **Then** the response is server-rendered HTML with only the nodes the plan marks interactive hydrated as islands, using the default islands renderer.

3. **Given** the same data, kit, and route definition, **When** `output` is switched from `site` to `app`, **Then** no facts in the data repo change and no route is re-authored — only which renderer lowers the plan and how much hydrates differs.

4. **Given** a global `output: site` and a per-route override setting an interactive mode on one route, **When** each route is served, **Then** the overridden route lowers with its own mode while all other routes use the global mode.

5. **Given** `output: mobile`, **When** the project is built, **Then** the web build is wrapped in a native shell (the pragmatic first mobile path) and the underlying UI plan is identical to the web output.

6. **Given** a new renderer registered against the render-kit extension point for a target, **When** that target's token is selected via configuration, **Then** the target becomes available without any change to the Ever Zero core.

7. **Given** any output mode, **When** a route is also requested by an agent (Markdown/JSON/MCP), **Then** the bi-modal projection still holds — the human surface and the agent surface derive from the same plan and do not diverge into separately authored artifacts.

8. **Given** a route lowered as a static page and the same route lowered as a hydrated app, **When** both are produced, **Then** the URL remains the same stable, addressable, shareable, crawlable resource and the HTML projection stays indexable.

9. **Given** the `hydrationFor` helper (FR-015), **When** it is called with `('site')`, `('app')`, `('app','rsc')`, and `('mobile')`, **Then** it returns `none`, `islands`, `full`, and `none` respectively, matching the hydration each lowering produces.

10. **Given** a renderer registry with a `site` provider and an `app:islands` provider registered (FR-016), **When** `lookup('site')`, `lookup('app','islands')`, and `lookup('mobile')` are called, **Then** the first two return the exact registered provider and the third returns `undefined` (no silent degrade; the caller serves a safe fallback).

11. **Given** the default HTML lowering invoked once with no options and once with custom `hrefProps`/`textProps`/`maxDepth` (FR-017), **When** both run on the same plan, **Then** the no-options call reproduces the prior output exactly and the custom call applies the supplied vocabulary/bound deterministically.

### Edge Cases

- A route is set to a mode whose renderer target is not yet MVP-grade (e.g. a native mobile renderer, or a WASM island target). The system must make the maturity status explicit rather than silently degrading. [NEEDS CLARIFICATION: required behavior when a selected mode maps to a renderer marked experimental / not-yet-shipped — refuse, warn, or fall back to the nearest shipped mode?]
- An invalid `output` value (not one of the recognized modes) is set in `ever.yml`. [NEEDS CLARIFICATION: validation/error behavior for an unrecognized `output` value is not specified in the design doc.]
- A per-route override conflicts with the global mode in a way that is not expressible by the active renderer (e.g. a `site` route nested under a `mobile` shell). [NEEDS CLARIFICATION: precedence and compatibility rules between global and per-route output modes are referenced (§46) but the resolution rule is not stated.]
- A route's plan marks more nodes interactive than the chosen mode supports (e.g. interactive nodes under `site`). [NEEDS CLARIFICATION: behavior when a plan requests interactivity that the selected mode cannot hydrate.]
- The choice between the two distinct `app` lowerings (the default islands lowering vs. the full server-components lowering) when a user simply sets `output: app`. [NEEDS CLARIFICATION: how the specific `app` sub-mode is selected — default vs. opt-in — is shown in Table 32 as two rows but the selection mechanism is not specified.]

## Requirements

### Functional Requirements

- **FR-001**: The system MUST emit a single, framework-agnostic UI plan (a typed component tree with per-node interactivity marks and data bindings) as the one intermediate representation from which every output target is produced.

- **FR-002**: The system MUST support three author-facing output modes — `site`, `app`, and `mobile` — selectable via an `output` setting in `ever.yml`.

- **FR-003**: The system MUST allow the output mode to be set globally for the project and MUST allow it to be overridden per route.

- **FR-004**: In `site` mode, the system MUST lower the UI plan to static HTML with zero interactive islands (the SSR projection at the cheapest render tiers).

- **FR-005**: In `app` mode, the system MUST lower the UI plan to server-rendered HTML plus hydrated interactive islands, hydrating only the nodes the plan marks interactive.

- **FR-006**: In `mobile` mode, the system MUST lower the UI plan to a mobile app, where the pragmatic first path wraps the web build inside a native shell.

- **FR-007**: The system MUST treat a static page and a hydrated interactive app as the same UI plan at different hydration levels — server-render everything and hydrate only the marked nodes — so that switching modes does not require re-authoring the route.

- **FR-008**: Switching the output mode MUST NOT require any change to the data repo's facts; the data, kit, grounding, cache, and agent surfaces MUST remain identical across modes, with only the lowering renderer and the amount of hydration differing.

- **FR-009**: Each output target MUST be provided by a renderer plugin that registers against the render-kit extension point; adding a new target MUST be achievable by adding a plugin and MUST NOT require changing the Ever Zero core.

- **FR-010**: The Agent MUST select the lowering target for a route from the output mode the author has set (global or per-route), rather than from author-written code.

- **FR-011**: Across all output modes, the system MUST preserve the bi-modal projection: the human-rendered surface and the agent surfaces (Markdown / JSON / MCP) MUST derive from the same plan and MUST NOT diverge into separately authored artifacts.

- **FR-012**: Across all output modes, the system MUST keep URLs stable, addressable, shareable, and crawlable, and the HTML projection MUST remain indexable.

- **FR-013**: The system MUST expose, in author-facing terms, the maturity status of each output target so authors can tell which modes are production-grade and which are still hardening. (Design states: site and app — islands and server-components — are MVP-grade; mobile-via-wrap is the pragmatic first mobile path; first-class native and other web-stack-native runtimes ship behind the same renderer interface as they harden.)

- **FR-014**: The system MUST support additional lowering targets beyond the three primary modes (a server-components flavor of app, a first-class native mobile renderer, and a compute-heavy island compiled to WebAssembly) through the same renderer-plugin mechanism, lit up as each target hardens.

- **FR-015** (additive — as-shipped): The system MUST expose a `HydrationLevel` resolution helper that maps a `(mode, subMode)` pair to its hydration level so callers can reason about how much hydrates *before* a renderer runs. As shipped (`hydrationFor` in `packages/plugins/kit-html/src/output-mode/output-mode.ts`): `site → none`, `app(islands) → islands`, `app(rsc) → full`, and `mobile → none` (the kit-html web base it wraps is inert; FR-006 wrap inherits the web build's level).

- **FR-016** (additive — as-shipped): The renderer registry MUST resolve a renderer by an exact `(mode, subMode)` match first and then fall back to the bare-mode default provider when no exact sub-mode entry is registered (so `output: app` resolves to the default islands renderer when registered under `app`, or under `app:islands` if only that is present). As shipped: `createRendererRegistry().lookup(mode, subMode?)` keys entries by `mode` or `mode:subMode`, returns the exact key then the bare `mode` key, and returns `undefined` when neither is registered (the safe-fallback caller policy for Q1 — no silent degrade in the registry itself).

- **FR-017** (additive — as-shipped): The default HTML lowering MUST accept optional, backward-compatible rendering knobs that change nothing when omitted: a configurable href-prop vocabulary (priority-ordered), a configurable visible-text-prop vocabulary, and a defensive maximum recursion depth. As shipped: `RenderHtmlOptions` (`hrefProps`, `textProps`, `maxDepth`) threaded through `renderHtml(plan, kit?, options?)` and `KitRenderer.lower(plan, mode, kit?, options?)`; defaults reproduce the prior behavior exactly. Deterministic href selection uses a fixed priority order rather than object-key insertion order (NFR-001).

- **FR-018** (additive — as-shipped): Each island descriptor a lowering emits for an interactive node MUST carry a stable, deterministic module id so the same plan round-trips to the same island set. As shipped: the `app`/islands lowering emits `IslandRef { nodeId, moduleId }` with a synthetic `moduleId = "ever-island:<nodeId>"` until the server-side Oxc compile assigns the real per-island module id (D5, `// TODO(M2)`); raw model code is never shipped to the client (NFR-007).

- **FR-019** (additive — as-shipped; **day-0 fallback now IMPLEMENTED**): The kit MUST publish a concrete, structural `RenderKit` lowering producer that reusers of the kit (e.g. `@ever-zero/proto-mcp-apps`'s `emitBundle`) DELEGATE to, so a reuser never re-implements a renderer (CON-001; the kit owns the renderer, §36 "reuses the render kit"). This was previously the `TODO(M-render-kit)` "day-0 fallback" seam left as an inline placeholder in the reuser; it is now realized in `packages/plugins/kit-html/src/kit/render-kit.ts`. As shipped:
  - `createRenderKit(options?)` returns a `RenderKit { id, version, renderInertHtml(plan) }`. The default lowering (`lowering: "render"`) runs the SAME real `renderHtml` no-iframe stack used for the human surface (escaped body, declarative island hook points, optional inlined kit `assets`), then wraps it in a self-contained, host-agnostic, inert `<!doctype html>` document carrying the `ui/*` bridge boot marker. Deterministic for fixed input (byte-reproducible — FR-012/NFR-002); never an iframe; no inline executable script (Constitution P6, §9.4 *Scope*; NFR-007).
  - `renderInertDataFallback(plan)` is the kit-owned **day-0 / bare-kit inert-DATA escape hatch** (the canonical "no full render bound yet" path): a render-free, self-contained inert document that carries the plan as inert JSON DATA in a non-executable `<script type="application/json" id="ever-app-plan">`, plus the bridge boot marker. `<`/`>`/U+2028/U+2029 are `\uXXXX`-escaped so the data block cannot break out into live markup, and keys are stably ordered at every depth so the output is byte-identical for a fixed plan. It is selectable through the SAME `RenderKit` shape via `createRenderKit({ lowering: "data-fallback" })`, so a reuser delegates identically.
  - Public surface (exported from `@ever-zero/kit-html` root): `createRenderKit`, `renderInertDataFallback`, the `RenderKit`/`CreateRenderKitOptions`/`RenderKitLowering` types, and the `KIT_HTML_INERT_PLAN_ID` / `KIT_HTML_UI_BRIDGE_BOOT` constants. Both lowering paths are kept; the `"render"` default reproduces the prior behavior exactly (purely additive). A residual `TODO(M-core)` notes the structural `RenderKit` type should move to `@ever-zero/core` once §58/019 publish a canonical version (no call-site change when it does).

### Non-Functional Requirements & Constraints

- **NFR-001 (Determinism — Principle 3)**: For a fixed input, the projected output of any mode MUST be deterministic and reproducible; probabilistic planning is acceptable but probabilistic output is not. The UI plan is the typed contract, and lowering it MUST NOT introduce non-determinism.

- **NFR-002 (One source, every audience — Principle 7)**: One definition (data + kit + route) MUST project to every audience and every output mode; planning (expensive, cached) MUST stay separated from projection/lowering (cheap, per-format/per-target) so one app serves a browser, an agent, and a mobile target without doubling authoring cost.

- **NFR-003 (Swappability — Principle 8)**: Every renderer/output target MUST sit behind the render-layer provider interface and be swappable without touching the fixed substrate (Vite + Nitro/h3 + kernel). No specific renderer or target may be hard-wired into the core; "the Ever Zero way" is the interface, not the vendor list.

- **NFR-004 (Stable URLs & crawlability — Principle 11)**: Generation MUST happen behind a stable URL space in every mode; site and app outputs MUST remain indexable with structured data, and accessibility MUST be enforceable by the component kit regardless of mode.

- **NFR-005 (Cache-first — Principle 4)**: The `site` mode MUST resolve through the cheapest render tiers (static / cached) first; output mode selection MUST NOT bypass the cache-first request pipeline.

- **NFR-006 (Performance posture)**: The default islands lowering for `app` mode is chosen for cheap, fine-grained hydration of many small generated islands; the framework MUST keep hydration scoped to the nodes the plan marks interactive rather than hydrating whole pages by default.

- **NFR-007 (Sandboxed execution — Principle 6)**: Where a mode requires real generated interactivity, that interactivity MUST hydrate under the sandbox/policy gate; output modes MUST NOT be a path that ships ungated generated code to the client or introduces iframe-based isolation.

### Key Entities

- **UI Plan (IR)**: The single framework-agnostic, typed component tree the Agent emits — nodes, per-node interactivity marks, and data bindings. The one source every output mode lowers from. (As shipped this is the `UIPlan` type in `@ever-zero/kit-html`'s `ir/ir-types.ts`, owned by feature 004-render-ir; consumed here, not defined.)
- **Output Mode**: An author-facing setting with the values `site`, `app`, and `mobile`, expressing how interactive the output is. Set globally and overridable per route.
- **Renderer / Lowering Target**: A plugin that lowers the UI plan to a concrete target (static HTML; HTML + hydrated islands; HTML + server components; native shell; native views; WASM island). Registered against the render-kit extension point.
- **Hydration Level**: The degree to which a lowered output activates interactivity, ranging from zero (site) to selectively hydrated islands (app) — the axis that distinguishes modes from the same plan.
- **Route**: An addressable, crawlable URL resource that carries a mode (inheriting the global mode or overriding it) and is the unit at which per-route output is resolved.
- **Maturity Status**: The author-visible production-readiness of each target (e.g. MVP-grade, pragmatic-first-path, experimental), so mode availability is honest.
- **RenderKit (lowering producer)** (as-shipped, FR-019): The structural `{ id, version, renderInertHtml(plan) }` value the kit publishes for reusers to delegate to. Built by `createRenderKit(options?)`; its `renderInertHtml` runs either the full no-iframe render stack (`lowering: "render"`, default) or the kit-owned day-0 inert-DATA escape hatch (`lowering: "data-fallback"`, i.e. `renderInertDataFallback`). The `id`/`version` form a reuser's determinism key; the produced document is deterministic, iframe-free, and host-agnostic.

## Implementation Status (as-shipped, 2026-06)

This section records where the feature actually lives so the spec stays aligned with the code. It corrects the original assumption (a separate `packages/render/` package plus four top-level `plugins/` directories and a foundation `RendererRef` token) to match the shipped MVP. Nothing in the requirements above is withdrawn — the modes, the one-IR-many-lowerings contract, and the plugin mechanism all hold; only their physical home and the registration token differ.

- **Package home**: the output-mode seam ships inside the default render kit **`@ever-zero/kit-html`** (`packages/plugins/kit-html/`), not a standalone `@ever-zero/render` package. The json-render-style IR is also owned by this kit (feature 004-render-ir), so the consumed plan type is `UIPlan` (capital "UI") from `packages/plugins/kit-html/src/ir/ir-types.ts`, not a `UiPlan` imported from `@ever-zero/render`.
- **Seam files (shipped)**:
  - `src/output-mode/output-mode.ts` — `OutputModeSchema`/`AppSubModeSchema`/`GlobalOutputSchema`/`RouteOutputOverrideSchema`, the `OutputMode`/`AppSubMode`/`HydrationLevel`/`MaturityStatus` types, `resolveOutputMode(global, override)` (FR-003/FR-010) and `hydrationFor(mode, subMode?)` (FR-015).
  - `src/output-mode/renderer-plugin.ts` — `RendererPlugin`/`RendererRegistry`/`LowerInput`/`LowerResult`/`IslandRef`/`NativeShellArtifact`/`ResolvedRoute` interfaces and the in-memory `createRendererRegistry()` (FR-009, FR-016).
  - `src/renderer/renderer.ts` — `createRenderer()` (the `KitRenderer` with `lower(plan, mode, kit?, options?)`), `createSiteRendererPlugin()` (`site`, `hydration: 'none'`, `maturity: 'mvp'`), and `createAppIslandsRendererPlugin()` (`app`/islands, `hydration: 'islands'`, `maturity: 'mvp'`).
  - `src/renderer/render-html.ts` — `renderHtml(plan, kit?, options?)`, `planNeedsHydration(plan)`, and `RenderHtmlOptions` (FR-017).
  - `src/kit/render-kit.ts` — `createRenderKit(options?)`, `renderInertDataFallback(plan)`, the `RenderKit`/`CreateRenderKitOptions`/`RenderKitLowering` (`"render" | "data-fallback"`) types, and the `KIT_HTML_INERT_PLAN_ID` / `KIT_HTML_UI_BRIDGE_BOOT` constants (FR-019). This is the concrete `RenderKit` lowering producer a reuser delegates to — the **day-0 fallback seam, now IMPLEMENTED** (previously a `TODO(M-render-kit)` inline placeholder in `@ever-zero/proto-mcp-apps`'s `emitBundle`).
- **Registration token**: the foundation (`@ever-zero/plugin`) exports `RenderEngineRef` (a provider) and `RenderKitPoint` (an accumulating extension point) — there is **no** `RendererRef` provider token in the shipped foundation. `@ever-zero/kit-html` therefore (a) provides `RenderEngineRef` (Layer 1: catalog + IR + validate/stream/project) and (b) `register`s a `RenderKitContribution` on `RenderKitPoint`; the Layer-2 renderer factories and the output-mode registry are exported as plain factories from the package root for callers and sibling plugins to consume. References to "providing `RendererRef`" elsewhere in this spec dir describe the *contract role* (one renderer wins per `(mode, subMode)`), realized here by the registry's one-wins-per-key semantics rather than by a foundation provider token.
- **What is shipped vs. seam-only**: `site` (`kit-html`) and `app`/islands lower for real today (MVP-grade). The concrete **`RenderKit` lowering (FR-019)** — `createRenderKit()` (real no-iframe render) and `renderInertDataFallback()` (the day-0 / bare-kit inert-DATA escape hatch) — is also **shipped and tested**; it closed the previously-deferred `TODO(M-render-kit)` "day-0 fallback" placeholder so a reuser (`@ever-zero/proto-mcp-apps`'s `emitBundle`) delegates to the kit-owned lowering instead of an inline document. `app`/rsc (React + RSC) and `mobile` (Capacitor wrap) remain **seam-only**: the registry, the `RendererPlugin` shape, `AppSubMode = 'rsc'`, and the `mobile` mode are all defined and resolvable, but no concrete `render-rsc-react` or `mobile-capacitor` package ships yet — they "light up" through the same registry with no kit-html change (FR-009, FR-014). See `research.md` "Known gaps / follow-ups".

## Out of Scope

- The internal implementation of any renderer, the specific UI libraries used to build each target, hydration mechanics, compilation of generated interactivity, and the Vite multi-environment wiring — all deferred to the plan (HOW).
- Defining the json-render JSON IR / UI plan schema itself (owned by §58 / the render-layer feature); this feature consumes that plan, it does not specify it.
- Authoring the `ever.yml` configuration system, provider-selection resolution, and the registry mechanics in general (§46) beyond the `output` setting this feature relies on.
- The routing system and per-route configuration mechanism in general (§46); this feature uses per-route override but does not define routing.
- The agent-interop / A2UI translation boundary (§36) and the agent-surface projection internals (§7) beyond requiring that the bi-modal contract continues to hold across modes.
- Deploy targets and environment/preview tooling (§37, §62) — orthogonal to which renderer lowers the plan.
- Final stack/library decisions for renderers (captured in Appendix L as defaults, not specified here as product requirements).

## Review & Acceptance Checklist

- [ ] Every requirement traces to a design-doc anchor (§61 / Table 32 / §46 / §58 / §32 / §48 / Appendix L) or a named constitution principle.
- [ ] Spec is WHAT/WHY only — no stack names, library choices, code, or implementation mechanics in the requirements.
- [ ] The three author-facing modes (`site`, `app`, `mobile`) and their global + per-route selection are covered.
- [ ] The single-UI-plan / one-IR-many-lowerings principle is stated and required.
- [ ] "Switching mode changes no facts and re-authors nothing" is captured as a testable requirement.
- [ ] Renderers-as-plugins (no core change to add a target) is captured.
- [ ] Bi-modal projection and stable/crawlable URLs are required across all modes.
- [ ] Constitution constraints (Principles 3, 4, 6, 7, 8, 11) are reflected in NFRs.
- [ ] Acceptance scenarios are numbered and testable (Given/When/Then).
- [ ] All genuine gaps are marked `[NEEDS CLARIFICATION]` rather than guessed.
- [x] Implementation Status records the real package home (`@ever-zero/kit-html`), the consumed IR type (`UIPlan`), the actual foundation tokens (`RenderEngineRef` + `RenderKitPoint`, no `RendererRef`), and the shipped-vs-seam-only split.
- [x] Additive as-shipped seams (FR-015 `hydrationFor`, FR-016 registry exact-then-bare lookup, FR-017 `RenderHtmlOptions`, FR-018 deterministic island `moduleId`) are documented and traced to code.
- [x] FR-019 concrete `RenderKit` lowering (`createRenderKit` + the day-0 `renderInertDataFallback` escape hatch in `src/kit/render-kit.ts`) is documented as IMPLEMENTED and traced to the kit-html suite (`createRenderKit (§58/025)`, `renderInertDataFallback (025)`, and `createRenderKit lowering: 'data-fallback'` describe blocks).

## Clarifications

- [NEEDS CLARIFICATION: Behavior when a selected mode maps to a renderer marked experimental / not-yet-shipped (e.g. native mobile, WASM island) — refuse, warn, or fall back to the nearest shipped mode? Design states maturity differs but not the runtime handling.]
- [NEEDS CLARIFICATION: Validation/error behavior for an unrecognized `output` value in `ever.yml`.]
- [NEEDS CLARIFICATION: Precedence and compatibility rules between a global output mode and a per-route override (referenced in §46 but the resolution rule is not stated).]
- [NEEDS CLARIFICATION: Behavior when a route's plan marks nodes interactive that the selected mode cannot hydrate (e.g. interactive nodes under `site`).]
- [NEEDS CLARIFICATION: How the specific `app` sub-lowering (default islands vs. full server-components) is selected when an author sets `output: app` — Table 32 lists both as distinct rows but the selection mechanism is unspecified.]
- [NEEDS CLARIFICATION: Whether mobile-mode packaging (native shell wrap) imposes any author-facing constraints on which routes or interactivity levels are permitted inside the shell.]
