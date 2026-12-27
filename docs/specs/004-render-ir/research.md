# Phase 0 Research: Presentation: json-render IR, catalog & renderers

**Feature**: `004-render-ir` · **Spec**: ./spec.md · **Plan**: ./plan.md
Every decision below traces to the design doc. Primary anchors: §58, §58.1, §60, §61, §72.4, §75.2, Appendix L.3 Table 36.

---

## D1 — Build on Vercel json-render; do not hand-roll the IR

- **Decision**: Adopt Vercel **json-render (Apache-2.0)** as the Tier-2 engine and default IR, consumed behind a `RenderEngineRef` provider. The engine owns the Zod catalog (`defineCatalog`), the `catalog.prompt()` guardrail, the streamable JSON IR (with JSON-Patch streaming), and the shipped renderers.
- **Rationale**: §58 — "Ever Zero builds on Vercel json-render … a working engine — a Zod catalog (`defineCatalog`) whose `catalog.prompt()` generates the generation guardrail, a streamable JSON IR (with JSON-Patch streaming), and a family of shipped renderers … Building on it removes the single largest build-it-yourself risk." Appendix L.3 Table 36 lists the alternative bluntly as "hand-rolled IR (don't)."
- **Alternatives considered**: Hand-rolled IR (rejected — largest build-it-yourself risk, Table 36); MCP-UI (not adopted as the engine).
- **AS SHIPPED (additive — drift recorded, not erased):** the MVP **does not depend on Vercel json-render**. `@ever-zero/kit-html` implements a *json-render-STYLE* engine in plain TypeScript: the `defineCatalog` API, `catalog.prompt()` guardrail, plain-JSON `UIPlan` tree, JSON-Patch streaming heal, validate/repair/project — all hand-rolled, with NO `json-render`/`@json-render/*` dependency. This is the opposite of D1's "build on it, do not hand-roll" decision. Rationale (post-hoc): the json-render surface Ever Zero needs is small and the open-core repo keeps the foundation dependency-light; the json-render-style shape preserves the design intent (Zod catalog + streamable plain-JSON IR) so a later swap *to* upstream json-render behind `RenderEngineRef` stays compatible. **Consequence:** D5's adapter-wrap obligation is presently moot (nothing to wrap); it re-activates if/when upstream json-render is adopted (spec FR-024). Listed in "Known gaps / follow-ups" below.

## D2 — Two-layer split: IR (framework-agnostic) vs renderer runtime (UI library)

- **Decision**: Keep **Layer 1 (the IR: Zod catalog + plain-JSON IR)** strictly framework-independent, and isolate **Layer 2 (the renderer runtime: which UI library the IR is lowered to)** as the only place a UI framework is chosen. `RenderEngineRef` (engine) and `RendererRef` (renderer) are separate provider sockets.
- **Rationale**: §58 "The two layers — so 'Solid vs Lit vs React' stops being confusing": "Layer 1, the IR (json-render): framework-independent. The catalog is Zod, the IR is plain JSON — the same plan can be handed to any renderer. Layer 2, the renderer runtime: which UI library the IR is lowered to … That is the only place 'Solid vs Lit vs React vs Preact' is decided." §72.4 names both tokens.
- **Alternatives considered**: A single coupled engine+renderer (rejected — would React-lock or framework-lock the core, violating Constitution P8 and §58 "Ever Zero is never React-locked").
- **AS SHIPPED (additive):** the two-layer *separation* is preserved, but both layers ship in ONE package (`@ever-zero/kit-html`) rather than a separate `@ever-zero/render-engine` + `@ever-zero/kit-html`. Layer 1 (no UI-framework dependency) lives under `src/catalog`,`src/ir`,`src/engine`,`src/projection`; Layer 2 under `src/renderer`,`src/output-mode`; they are wired by independent factories (`createRenderEngine`, `createRenderer`). The decision's intent (engine independent of renderer; never framework-locked) holds — the renderer could be swapped without touching the catalog/IR — it is simply not split across package boundaries. See spec FR-026.

## D3 — Solid is the MVP default renderer; React second; Lit neutral; Preact not MVP

- **Decision**: Ship **`kit-html`** (inert HTML + Solid signal islands) as the default `RendererRef`, plus **`kit-solid`** (richer interactive Solid). **React (`@json-render/react`)** is the ecosystem renderer (`kit-react`); **Lit** is the framework-neutral / A2UI renderer (`kit-lit`). **Preact** is only a React-compat alias if bundle size demands it — not an MVP target.
- **Rationale**: §58 "Ever Zero's MVP default is Solid (`@json-render/solid`) — fine-grained signals, no VDOM, cheap per-island hydration, a perfect fit for an Agent emitting many small on-demand islands, and its reactivity maps onto json-render's `$state`/`watch` primitives. React is the second/ecosystem renderer (RSC …). Lit is the framework-neutral option … Preact is not an MVP target — only a React-compat alias." §72.4 table lists `kit-html`, `kit-solid`, `kit-react`, `kit-lit`, `design-system kits`. Table 32 (output modes) and Table 36 confirm "Solid (default)."
- **Alternatives considered**: React-default (rejected — Ever Zero is "never React-locked," §58); Preact as first-class (rejected — Appendix L.5 "not a first-class renderer, so not an MVP concern").

## D4 — A2UI is an interop-boundary translator only, never the core IR

- **Decision**: Support **A2UI (v0.9 preview)** solely as an optional `json-render → A2UI` translator plugin at the agent-interop boundary (separate `render-a2ui` package). It is NOT registered as a `RenderEngineRef`; the core IR stays json-render.
- **Rationale**: §58 — "Ever Zero therefore adopts json-render internally and exposes A2UI only at the interop boundary (§36) — a json-render-to-A2UI translator plugin, never the core IR. Adopting A2UI as the core IR would mean a pre-1.0 format and losing json-render's Zod-catalog ergonomics, for no MVP gain." A2UI is "a portable cross-agent wire protocol (v0.9 preview) whose reference renderers are Lit / Angular / Flutter and which references catalogs by URL." Appendix L.3 Table 36: "expose at the boundary, not the core IR." Table 10 reaffirms "A2UI is supported only at the agent-interop boundary."
- **Alternatives considered**: A2UI as core IR (rejected — pre-1.0, loses Zod ergonomics); AG-UI alone (Table 36 alternative column, not adopted).
- **AS SHIPPED (additive):** the A2UI boundary translator (`@ever-zero/render-a2ui` / `toA2UI()` / `A2UIInteropRef`) is **deferred — not yet implemented**. The decision (A2UI only at the boundary, never the core) holds negatively: A2UI is absent everywhere. When built it MUST be a boundary-only plugin that never registers under `RenderEngineRef`. Listed in "Known gaps / follow-ups".

## D5 — Wrap json-render behind one Ever Zero adapter; pin versions

- **Decision**: All json-render imports go through a single adapter module (`adapter/json-render-adapter.ts`); a pinned supported-version range lives in `adapter/version.ts`. No other module imports json-render directly.
- **Rationale**: Appendix L.5 — "json-render is pre-1.0 (~v0.19). Pin versions and wrap its API behind an Ever Zero adapter so churn is absorbed in one place." §58 names the consumption seam as the `RenderEngine` provider (§30/§72.4). Spec FR-017, NFR-008.
- **Alternatives considered**: Import json-render directly across the codebase (rejected — upstream format churn would leak into every consumer).

## D6 — No in-browser transpile and no npm-in-browser for MVP

- **Decision**: Projection/compilation is **server-side only**; ship **no in-browser transpiler** and **no runtime npm-in-browser** in the MVP.
- **Rationale**: Appendix L.3 Table 36 — "In-browser transpile: None for MVP (server Oxc) … No-iframe + hosted Agent means compile is server-side; do not ship a transpiler"; "npm in the browser: Not in MVP (defer JSPM)." Constitution P6 (no client-side generated script on the default path). Spec Out of Scope.
- **Alternatives considered**: Oxc-wasm / Sucrase in browser, JSPM + import maps (Table 36 — explicitly deferred).

## D7 — Streaming: incremental parse + heal-on-partial, low TTFB

- **Decision**: The engine incrementally parses the streaming plan (JSON-Patch-style), tolerates incompleteness, and renders a half-arrived component's known fields rather than blocking; shell/known parts flush immediately.
- **Rationale**: §60 — "Stream early, low TTFB … the page is useful before it is complete"; "Parse-and-heal partial output. The projector incrementally parses the streaming plan and tolerates incompleteness, so a half-arrived component renders its known fields rather than blocking." json-render itself is "a streamable JSON IR (with JSON-Patch streaming)" (§58). Spec FR-006, NFR-007. The structured-output source supports "partial streaming of the object" (Appendix L.2 Table 35).
- **Alternatives considered**: Block until the full plan arrives (rejected — defeats §60's TTFB goal and the "feels fast" perception).

## D8 — Bi-modal projection from one plan; output modes are renderer plugins

- **Decision**: One validated IR plan projects to HTML (humans) and JSON/Markdown (agents) without re-planning; output modes (`site`/`app`/`mobile`) are renderer plugins that lower the same plan; a static page and a hydrated SPA are the same renderer at different hydration levels (islands).
- **Rationale**: §75.2 — "The RenderEngine then lowers the finished IR to the audience's surface — Solid islands → inert HTML for humans, JSON/Markdown for agents." §61 — "what the model emits is not HTML but a framework-agnostic UI plan … Renderers are plugins that lower that plan to a target … A static page and a hydrated SPA are the same renderer at different hydration levels (the islands model of Astro)." Table 32 enumerates the modes. Constitution P7; spec FR-011/FR-012/FR-013.
- **Alternatives considered**: Separately authored human vs agent surfaces (rejected — Constitution P7 "MUST NOT diverge into separately authored artifacts").

## D9 — Kit assets theme/enrich but do not replace constrained structure; they version with the kit

- **Decision**: Optional kit-layer assets (`theme.json`, `styles.css`, component-scoped `Hero.css`, sandboxed `effects.js`, markup snippets) are supported as an advanced escape hatch; output still validates against the catalog schemas, custom JS runs sandboxed, and the assets are part of the kit version used as a cache key.
- **Rationale**: §58.1 — "Custom assets theme and enrich the kit; they do not replace its constrained structure. Output still validates against the component schemas …, custom JS still runs sandboxed with no ambient authority …, and the assets are part of the kit version in the cache key … These assets are kit-layer build inputs — versioned and cached with the kit — not project facts: the data repo proper stays code-free." Spec FR-016, NFR-006; Constitution P1.
- **Alternatives considered**: A hardcoded asset pipeline (rejected — §58.1 "done by the model at render time, not by a hardcoded pipeline").

---

## Open clarifications (carried from spec; resolve before implementation handoff)

1. **[NEEDS CLARIFICATION]** Per-node repair-vs-fallback granularity — does an invalid node trigger whole-plan fallback or node-level degradation? (Spec edge case + FR-005.) Doc grounds *that* repair/fallback exists (§60 heal-on-partial; FR-005 "repaired or … replaced by a safe hand-written kit template") but not the granularity. **Proposed default to confirm**: node-level degradation first (render valid siblings), whole-plan safe-template fallback only on persistent/structural failure — consistent with §60 "renders its known fields rather than blocking."
   - **RESOLVED as shipped:** exactly the proposed default. `repairOrFallback` (`src/engine/repair.ts`) prunes off-catalog subtrees, marks prop-invalid non-partial nodes `_partial`, keeps valid siblings, and uses `safeTemplate(catalog)` only when the root is unrepairable. Always re-passes `validate`.
2. **[NEEDS CLARIFICATION]** Catalog renderer-portability — must every catalog component map across Solid/React/Lit, or may a `RendererRef` declare an unsupported-component fallback? Doc asserts "the same plan can be handed to any renderer" (§58) but does not state whether a renderer may lack a component mapping. **Proposed default to confirm**: catalog is renderer-portable by contract; a renderer MAY declare an explicit unsupported-component fallback rather than fail.
   - **RESOLVED as shipped:** renderer-portable + inert fallback. The default renderer's `supports()` returns `true` and lowers any catalog component to an inert `<section>` (`src/renderer/render-html.ts`); a per-component template registry is a tracked follow-on (TODO M2).
3. **[NEEDS CLARIFICATION]** Exact pinned version range — doc says json-render ~v0.19 and A2UI v0.9 (Appendix L.5) but not the MVP-locked range. **Proposed default to confirm**: pin `json-render` to the `0.19.x` line and `a2ui` to the `0.9.x` line until each stabilizes.
   - **RESOLVED as shipped: MOOT.** Neither `json-render` nor `a2ui` is a dependency (hand-rolled IR; A2UI deferred), so there is no range to pin today. The pin obligation re-activates on adoption (spec FR-024, NFR-008 note).
4. **[NEEDS CLARIFICATION]** Exact package path for the render-engine package — §72.4 names the token `RenderEngineRef` / the `json-render` provider but no concrete package path; NFR-009 names `packages/plugins/kit-html` for the default renderer. **Proposed default to confirm**: `packages/render-engine` for the IR/catalog/engine layer (per plan Project Structure).
   - **RESOLVED as shipped:** there is **no separate render-engine package**. Layer 1 + Layer 2 both ship in `@ever-zero/kit-html` (`packages/plugins/kit-html`), internally layered (spec FR-026, NFR-009 note).
5. **[NEEDS CLARIFICATION (v2)]** Placement transparency to `kit-html` vs a `vercel-sandbox` renderer branch (D7-v2 / spec edge case).
   - **RESOLVED as shipped:** fully transparent. The renderer takes no placement input; `createPlacementDecider().decide(...)` (`src/policy/placement.ts`) decides placement over a `GatePass`, consumed by the scheduling runtime (spec 026). No `server-sandbox` renderer branch.
6. **[NEEDS CLARIFICATION (v2)]** Exact 004↔025 projection-seam boundary.
   - **RESOLVED as shipped:** one-directional. `@ever-zero/kit-html` owns the `projectMcpApp` lower-one-plan seam; `@ever-zero/proto-mcp-apps` owns the SEP-1865 registration + live bridge and reuses the kit. (Duplication caveat in Known gaps below.)

---

## Known gaps / follow-ups (spec↔code drift; recorded per docs-only pass — NO code changed here)

These are observations from cross-checking `@ever-zero/kit-html` against this spec. They are *not* code edits — they are tracked items for a future implementation pass. None block the documented behaviour today.

- **G1 — No upstream `json-render` (D1/D5 reversed).** The engine is hand-rolled json-render-*style* with no `json-render`/`@json-render/*` dependency, so the planned `adapter/json-render-adapter.ts` + pinned `version.ts` do not exist, and the adapter-boundary CI guard (tasks T016/T048) is inapplicable today. Follow-up: either (a) keep the hand-rolled engine and formally accept FR-024's "own-types-as-boundary" stance (recommended for the dependency-light open core), or (b) adopt upstream json-render behind a single adapter wrap point and re-activate the pin/guard. Decision belongs to Governance.
- **G2 — No separate `render-engine` / `render-a2ui` packages.** Layer 1 + Layer 2 ship together in `@ever-zero/kit-html`; the A2UI translator is unbuilt. Follow-up: build the boundary-only A2UI translator when cross-agent interop is needed (FR-014); decide whether to extract Layer 1 into its own package if a second renderer package (kit-react/kit-lit) is added.
- **G3 — No Solid (`@json-render/solid`) dependency.** The default renderer emits inert HTML + declarative island *hook points*; a separate Solid hydration runtime (the `render-islands-solid` plugin referenced in `src/output-mode/renderer-plugin.ts`) is the one that consumes them. The kit's `island moduleId` is a synthetic id pending the server-side Oxc compile (`src/renderer/renderer.ts` TODO M2). Follow-up: land the islands-solid runtime + the Oxc island compile so `app` mode is end-to-end hydrating.
- **G4 — `projectMcpApp`/`deriveCsp` duplicated across `@ever-zero/kit-html` and `@ever-zero/proto-mcp-apps`.** Both packages carry an implementation (the kit's deterministic lower-one-plan seam vs. the plugin's protocol surface). The 004↔025 boundary still holds (the kit's seam never registers a SEP-1865 resource), but the duplication risks divergence in CSP derivation / bundle shape. Follow-up: have `@ever-zero/proto-mcp-apps` consume the kit's `projectMcpApp`/`deriveCsp` rather than re-implement them, so there is one source of truth (CON-001 in spec 025).
- **G5 — Placement vocabulary differs from the spec strings.** Code uses `'server-edge' | 'server-sandbox' | 'client'`; the spec/design write `server/edge` / `vercel-sandbox` / `governed-client`. They map 1:1 and the spec/data-model/contract now record the mapping. Follow-up (optional): if a wire/config surface ever serializes the placement name, pick one canonical spelling to avoid confusion.
- **G6 — Provider tokens `RendererRef` / `A2UIInteropRef` are conceptual.** The foundation exports only `RenderEngineRef` + `RenderKitPoint`; the renderer is a plain factory whose `token: 'RendererRef'` is an in-object label. Follow-up: if the kernel later needs to *resolve* a renderer by token (multiple competing renderers), promote `RendererRef` to a real foundation provider token.
