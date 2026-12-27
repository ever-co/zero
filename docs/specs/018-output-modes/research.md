# Phase 0 Research: Output modes: site / app / mobile

**Feature**: `018-output-modes` · **Spec**: ./spec.md · **Plan**: ./plan.md

Every decision below traces to the design doc. Anchors: §61 "Output modes" + Table 32; §46 "Configuration & provider selection" + Listing 17; §58 the render
kit / json-render IR; §32 + §48 the extension catalog / render-kit extension point; §72.4
RenderEngine & renderers; Appendix L "The MVP stack, decided" (Tables 34–36).

---

## D1 — Renderer registration shape: provider token keyed by output mode

**Decision.** Each output target is a **provider** filling a `RendererRef` token, registered
against the **render-kit extension point** (§32/§48). One renderer wins per output mode in a
given environment; the kernel resolves it from the `output` setting.

**Rationale.** §61: "One IR, many lowerings. Renderers register against the render-kit
extension point (§32, §48); adding a target is adding a plugin, never changing the core."
§72.4 explicitly lists `RendererRef` plugins (`kit-html`, `kit-solid`, `kit-react`, `kit-lit`)
as **provider** shape (one wins), distinct from the `RenderEngineRef` engine. Providers
answer "which one?" — exactly one wins per environment (§32).

**Alternatives considered.** Contribution/accumulate shape (rejected — multiple renderers must
not all run for one mode; §32 reserves "accumulate" for protocols/middleware). A single
mega-renderer with internal `switch (mode)` (rejected — violates §8 swappability: a new target
would change core, not add a plugin).

---

## D2 — Where mode resolution lives: a resolver in the render core reading `ever.yml`

**Decision.** A small resolver in `packages/render/src/output-mode/resolve.ts` reads the
`output` fact from `ever.yml` (global) and any per-route override, producing the **effective
mode** for the route, then looks up the matching `RendererRef`.

**Rationale.** §46/Listing 17: `output: site  # 'app' | 'mobile' - the renderer (§61)` is a
declarative fact in `ever.yml`. Table 32 caption: "Set `output: 'site' | 'app' | 'mobile'`
globally or per route (§46)." FR-003/FR-010 require global + per-route, with the Agent picking
the target from the set mode, not from author code.

**Alternatives considered.** Resolving inside the kernel config layer (rejected — keeps render
concerns out of the kernel; §46 owns *config*, this feature owns *which renderer lowers*).
Resolving at the renderer plugin (rejected — the route needs an effective mode *before* a
renderer is chosen).

---

## D3 — Built on the Vite Environment API (one process, separate module graphs)

**Decision.** Each renderer is one or more **Vite environments** (client, SSR, RSC, worker) in
one process. The islands renderer uses client + SSR graphs; the RSC renderer adds an RSC graph.

**Rationale.** §61 verbatim: "Built on the Vite Environment API. Each renderer is one or more
Vite environments (client, SSR, RSC, worker) in one process — the same mechanism vinext uses
to keep RSC and SSR as separate module graphs." Vite is the fixed substrate (Constitution;
Appendix L Table 34, Vite 8 / Rolldown + Oxc).

**Alternatives considered.** Separate Vite processes per environment (rejected — the doc
explicitly says "in one process"). A bespoke bundler split (rejected — Vite is the only fixed
build tool; no forking).

---

## D4 — Mode → renderer default mapping (Appendix L, Table 32 + Table 36)

**Decision.** The MVP default mapping:

| `output` | Effective renderer | Lowers the plan to | Library (Appendix L) |
|---|---|---|---|
| `site` (default) | `kit-html` | static HTML, **zero islands** — Tier-0/1 | SSR projection (inert HTML) |
| `app` (islands, **default sub-mode**) | `render-islands-solid` | SSR HTML + hydrated islands (only plan-marked nodes) | **Solid** (`@json-render/solid`) |
| `app` (full / RSC, opt-in) | `render-rsc-react` | hydrated React app + server components | React + `@vitejs/plugin-rsc` |
| `mobile` (wrap, first path) | `mobile-capacitor` | the web app inside a native shell | **Capacitor** |

**Rationale.** Table 32 rows verbatim. §61: "Solid first, React second… Solid's signal-based,
no-VDOM reactivity is the cheapest hydration for many small generated islands." Appendix L
Table 36: "Renderer (default) Solid"; "kit-html → inert HTML + Solid signal islands (default,
no iframes, §9.4)." §61 Honest status: "app → mobile via Capacitor (wrap the web build) is the
pragmatic first mobile path."

**Alternatives considered.** React as the default renderer (rejected — "never React-locked,"
Appendix L Table 36; Solid is the MVP default). Defining the IR here (rejected — Out of Scope;
json-render owns it, §58).

---

## D5 — Generated interactivity compiled server-side by Oxc, no in-browser transpiler

**Decision.** Where a mode needs real generated components, the model emits TS/TSX, **Oxc**
compiles it server-side, and it hydrates **sandboxed**. No in-browser transpiler ships in MVP.

**Rationale.** §61: "Generated interactivity is compiled by Oxc (§9.3): where a mode needs real
components, the model emits TS/TSX, Oxc compiles it, and it hydrates sandboxed (§9)." Appendix L
Table 36: "In-browser transpile — None for MVP (server Oxc) — No-iframe + hosted Agent means
compile is server-side; do not ship a transpiler." Constitution §6 (no client-side ungated code,
no iframes).

**Alternatives considered.** Oxc-wasm / Sucrase in the browser (Appendix L marks these "later",
not MVP). Shipping raw model TSX to the client (rejected — violates §6 policy gate).

---

## D6 — Maturity status is an author-visible property of each target

**Decision.** Each renderer declares a `MaturityStatus`; the framework exposes it in
author-facing terms (FR-013). MVP statuses from §61 "Honest status (2026)":

- `site` and `app` (islands/Solid **and** React + RSC) → **MVP-grade**.
- `mobile` via Capacitor (wrap the web build) → **pragmatic first path**.
- Expo / React Native → **first-class native renderer** (hardening).
- Web-stack-native runtimes (e.g. Lynx) → **experimental / maturing**.
- Wasm island → behind the same renderer plugin mechanism (FR-014).

**Rationale.** §61 Honest status paragraph, verbatim categories. The doc states maturity
*differs* but says nothing about runtime *handling* of an immature target — see Q1 below.

**Alternatives considered.** Hiding maturity (rejected — FR-013 requires honesty so "mode
availability is honest").

---

## D7 — Switching mode changes no facts; data/kit/grounding/cache/agent surfaces identical

**Decision.** Flipping `output` swaps only which renderer lowers the plan and how much hydrates.
No fact in the data repo changes; no route is re-authored.

**Rationale.** §61 "Why this is one framework, not three": "A page, an app, and a mobile build
differ only in which renderer lowers the plan and how much hydrates — the data, the kit, the
grounding, the cache, and the agent surfaces (§3, §36) are identical." FR-008, NFR-002.
Constitution §1 (facts-not-code) and §7 (bi-modal).

---

## Open questions carried to clarification (NOT resolved here)

The doc establishes the modes and the plugin mechanism but is silent on these runtime
behaviors. They are restated, not guessed:

- **Q1 — Experimental/not-yet-shipped target selected.** When `output` maps to a renderer
  marked experimental or unshipped (native mobile, Wasm island), does the system refuse, warn,
  or fall back to the nearest shipped mode? §61 gives maturity labels but no runtime rule.
  `[NEEDS CLARIFICATION]`
- **Q2 — Unrecognized `output` value.** Validation/error behavior for a value outside
  `site|app|mobile` is unspecified. `[NEEDS CLARIFICATION]`
- **Q3 — Global ↔ per-route precedence/compatibility.** §46/Table 32 reference per-route
  override, but no resolution rule for conflicts (e.g. a `site` route nested under a `mobile`
  shell). `[NEEDS CLARIFICATION]`
- **Q4 — Plan marks more interactivity than the mode supports.** Behavior when a `site` route's
  plan marks interactive nodes is unspecified. `[NEEDS CLARIFICATION]`
- **Q5 — `app` sub-mode selection.** Table 32 lists islands and full/RSC as two `app` rows; the
  mechanism that selects between them when an author writes `output: app` is not specified.
  Default = islands/Solid (D4); the opt-in key for RSC is undecided. `[NEEDS CLARIFICATION]`
- **Q6 — Mobile-wrap constraints.** Whether the Capacitor shell imposes author-facing
  constraints on which routes / interactivity levels are permitted inside it is unspecified.
  `[NEEDS CLARIFICATION]`

---

## D8 — As-shipped reconciliation (where the realized MVP differs from D1–D7)

The decisions above remain the design intent. The realized MVP differs in *home* and *token*, not in
contract. Recorded here so the research stays accurate:

- **Home.** D1/D2 envisioned a standalone `packages/render/` render core plus per-target plugin
  packages. As shipped, the whole output-mode seam (types, Zod schema, `resolveOutputMode`,
  `hydrationFor`, `RendererPlugin`/`RendererRegistry`, and the `site` + `app`/islands renderer
  factories) lives **inside the default kit `@ever-zero/kit-html`** (`packages/plugins/kit-html/src/`).
  The IR consumed is that kit's `UIPlan` (capital "UI", feature 004-render-ir).
- **Token.** D1 leaned on a `RendererRef` *provider* token (§72.4). The shipped foundation exports
  only `RenderEngineRef` (provider) and `RenderKitPoint` (accumulating extension point); there is no
  `RendererRef`. The kit-html plugin binds those real tokens and exports the Layer-2 renderer + the
  output-mode registry as plain factories. The "one wins per `(mode, subMode)`" provider *semantics*
  are preserved by `createRendererRegistry()` (exact key, then bare-mode fallback) — D1's intent holds.
- **Additive seams realized (document, not in D1–D7):** `hydrationFor(mode, subMode?)` → hydration
  level (spec FR-015); registry exact-then-bare lookup with `undefined` on miss (FR-016);
  `RenderHtmlOptions` (`hrefProps`/`textProps`/`maxDepth`, all backward-compatible) plus deterministic
  fixed-priority href selection (FR-017); deterministic synthetic island `moduleId = ever-island:<nodeId>`
  pending the Oxc compile (FR-018, D5); and the concrete `RenderKit` lowering — `createRenderKit()` +
  the day-0 `renderInertDataFallback()` escape hatch (FR-018's sibling FR-019, D9 below), which realized
  the previously-deferred `TODO(M-render-kit)` "day-0 fallback" the reuser's `emitBundle` was waiting on.

---

## D9 — Concrete `RenderKit` lowering (the day-0 fallback), now realized (FR-019)

**Decision.** The kit publishes a concrete structural `RenderKit { id, version, renderInertHtml(plan) }`
producer (`createRenderKit`) plus a render-free day-0 escape hatch (`renderInertDataFallback`), both in
`packages/plugins/kit-html/src/kit/render-kit.ts`. A reuser of the kit (e.g. `@ever-zero/proto-mcp-apps`'s
`emitBundle`) DELEGATES to this producer instead of re-implementing a renderer.

**Rationale.** §36 "reuses the render kit" + CON-001 (025): the kit OWNS the renderer, so the kit — not
a downstream reuser — must publish the lowering. The reuser's `emitBundle(plan, kit)` previously held a
`TODO(M-render-kit)` "day-0 fallback" that emitted an inline placeholder document when no real lowering
was injected; injecting `createRenderKit()` (or `createRenderKit({ lowering: "data-fallback" })`) makes
that fallback delegate to the kit-owned lowering. Both paths are inert, iframe-free (P6 / §9.4 *Scope*),
host-agnostic (NFR-007), and byte-deterministic for a fixed plan (FR-012/NFR-002).

**Two lowerings, both kept (`RenderKitLowering = "render" | "data-fallback"`).**
- `"render"` (default) — runs the real `renderHtml` no-iframe stack (escaped body, declarative island
  hook points, optional inlined kit `assets`), wrapped in a self-contained inert `<!doctype html>`
  document carrying the `ui/*` bridge boot marker (`KIT_HTML_UI_BRIDGE_BOOT`). Reproduces prior behavior.
- `"data-fallback"` — `renderInertDataFallback`: a render-free document carrying the plan as inert JSON
  DATA in a non-executable `<script type="application/json" id="ever-app-plan">` (`KIT_HTML_INERT_PLAN_ID`).
  `<`/`>`/U+2028/U+2029 are `\uXXXX`-escaped (no breakout into live markup); keys are stably ordered at
  every depth (byte-identical output). The canonical "no full render bound yet" path, owned by the kit.

**Alternatives considered.** Leaving the placeholder in the reuser (rejected — re-implements a renderer
downstream, violating CON-001/§36). Putting the `RenderKit` type in `@ever-zero/core` now (deferred — a
residual `TODO(M-core)` keeps a local structural copy until §58/019 publish the canonical type; no
call-site change when it moves).

---

## Known gaps / follow-ups (docs-only pass — no code changed)

These are recorded for the implementers; this pass is documentation-only and changed no source or tests.

0. **RESOLVED — day-0 / bare-kit `RenderKit` fallback (FR-019).** Previously a `TODO(M-render-kit)`
   inline placeholder in the reuser's `emitBundle`. Now shipped in `src/kit/render-kit.ts`:
   `createRenderKit()` (full no-iframe render) + `renderInertDataFallback()` / `lowering: "data-fallback"`
   (kit-owned inert-DATA escape hatch), exported from the kit root and covered by the kit-html suite
   (`createRenderKit (§58/025)`, `renderInertDataFallback (025)`, `createRenderKit lowering: 'data-fallback'`).
   Residual follow-up: move the structural `RenderKit` type to `@ever-zero/core` when §58/019 publish it
   (`TODO(M-core)`).

1. **`app`/rsc renderer not shipped.** `AppSubMode = 'rsc'` and `hydrationFor('app','rsc') → 'full'`
   exist, but no `render-rsc-react` package registers a `RendererPlugin` for `app:rsc`. The registry
   would `lookup('app','rsc')` → fall back to the bare-`app` provider (islands) if registered there,
   else `undefined`. Follow-up: ship `render-rsc-react` (FR-014) and decide Q5's selection key.
2. **`mobile`/Capacitor renderer not shipped.** No `mobile-capacitor` package; `lookup('mobile')`
   returns `undefined` today, and `hydrationFor('mobile')` returns `none` (the inert kit-html web
   base). `NativeShellArtifact` is defined but never produced. Follow-up: ship `mobile-capacitor`
   (FR-006/FR-014) and resolve Q6.
3. **No dedicated per-mode golden-snapshot harness.** Determinism is asserted per-input in the
   kit-html suite (`renderHtml`, `projectMcpApp`), but the `ever eval golden --modes site,app,mobile`
   harness from quickstart §10 / tasks T023/T045 is not wired. Follow-up: add the harness (NFR-001 gate).
4. **`render-modes --status` CLI not implemented.** FR-013 maturity is declared on each renderer
   (`maturity: 'mvp'`), but the author-facing `render-modes --status` listing (quickstart §9) is not a
   CLI command yet. Follow-up: surface the registry's maturity listing through the CLI.
5. **Synthetic island `moduleId`.** The `app`/islands lowering emits `ever-island:<nodeId>` as a
   placeholder until the server-side Oxc compile (D5, §9.3) assigns the real module id (`// TODO(M2)`
   in `renderer.ts`). Deterministic and inert today; not yet the compiled artifact.
6. **Six open clarifications (Q1–Q6) remain unresolved** and carry `// TODO(Qn)` intent in the seam
   (registry returns `undefined` rather than silently degrading for Q1; `resolveOutputMode` keeps the
   `override ?? global` precedence pending Q3). None is guessed in code.
