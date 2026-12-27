# Implementation Plan: Output modes: site / app / mobile

**Spec**: ./spec.md · **Repo**: ever

> Feature `018-output-modes`. Adds a second axis on top of the one UI plan (§58):
> *how interactive the output is*, selected by an `output` setting (`site` | `app` |
> `mobile`) in `ever.yml`, globally or per route (§61, Table 32; §46, Listing 17).
> Each mode is a renderer plugin that lowers the same json-render JSON IR to a target;
> adding a target is adding a plugin, never changing the core (§32, §48).

---

## Technical Context

| Aspect | Decision | WHY (traced to design doc) |
|---|---|---|
| **Language / runtime** | TypeScript on **Node ≥ 24** (Active LTS) | Appendix L (Table 34): "TypeScript on Node 24 (Active LTS) … above Vite 8's floor; Bun + Deno are first-class deploy runtimes." Constitution §12 (TypeScript-first MVP). |
| **Build / dev** | **Vite 8** (Rolldown + Oxc), driven via the **Vite Environment API** | §61: "Built on the Vite Environment API. Each renderer is one or more Vite environments (client, SSR, RSC, worker) in one process — the same mechanism vinext uses to keep RSC and SSR as separate module graphs." Appendix L Table 34. |
| **Server substrate** | **Nitro v3 / h3 v2** (fixed substrate) | Constitution Additional Constraints; Appendix L Table 34. Output-mode lowering plugs into the request pipeline but does not modify the substrate. |
| **Render engine (IR source)** | **json-render**-style IR (Apache-2.0 inspiration) behind `RenderEngineRef` | Appendix L Table 36; §58. This feature *consumes* the JSON IR — the typed component tree with per-node interactivity marks + data bindings — it does not define it (Out of Scope). *As-shipped:* the IR is the `UIPlan` type in `@ever-zero/kit-html`'s `ir/ir-types.ts` (feature 004-render-ir), and `RenderEngineRef` is the only render provider token the foundation exports. |
| **Default renderer (`app` islands)** | **Solid** (`@json-render/solid`) | §61: "Solid first… cheapest hydration for many small generated islands." Appendix L Table 36: "Renderer (default) Solid — fine-grained signals + cheap per-island hydration." |
| **`site` renderer** | **kit-html** (inert HTML + zero islands, SSR projection) | §61 Table 32 row "Site (default) → static HTML, zero islands — Tier-0/1 (§8) → SSR projection." Appendix L Table 36: "kit-html → inert HTML + Solid signal islands (default, no iframes, §9.4)." |
| **`app` (full / RSC) renderer** | **React + `@vitejs/plugin-rsc`** (second renderer) | §61 Table 32 row "App (full / RSC) → a hydrated React app with server components." Appendix L Table 36: "Renderer (2nd) React = ecosystem / RSC." |
| **`mobile` renderer (first path)** | **Capacitor** — wrap the web build in a native shell | §61 Table 32 row "Mobile (wrap) → the web app inside a native shell → Capacitor — fastest reuse." §61 Honest status: "app → mobile via Capacitor … is the pragmatic first mobile path." |
| **Generated-interactivity compile** | **Oxc** (server-side `oxc-transform`); **no in-browser transpiler in MVP** | §61: "Generated interactivity is compiled by Oxc (§9.3)… hydrates sandboxed (§9)." Appendix L Table 36: "In-browser transpile — None for MVP (server Oxc)." Constitution §6. |
| **Kit schema / validation** | **Zod via Standard Schema** | Appendix L Table 36. Used for the `output` value grammar and the renderer-token contract. |
| **Storage** | None new. The `output` value is a fact in `ever.yml` (data repo); renderer build artifacts live **outside** the repo (cache / `.ever/kit/` build inputs only). | Constitution §1 (facts-not-code); §45. Cache keys (`kitVersion`, intent, data-version, seed) per Additional Constraints — output mode participates in lowering, not in the cache-key family redefinition (FR-008). |
| **Package home (as-shipped)** | The 018 seam + the `site`/`app`-islands renderers ship **inside `@ever-zero/kit-html`** (`packages/plugins/kit-html/`), not a standalone `@ever-zero/render`. The foundation token is `RenderEngineRef` + the `RenderKitPoint` extension point (no `RendererRef`). | Reflects the realized MVP; the standalone render-core / per-target-plugin layout in the design-time Project Structure remains the FR-014 migration target. |
| **Testing** | Golden-snapshot evals per mode (Constitution §3); contract tests for token registration + config resolution; unit tests for the global/per-route resolver. | NFR-001 (determinism); §3 "pinnable as a golden snapshot." |
| **Target / runtime** | Server/edge lowering; `site` resolves through cheapest tiers; `app` ships inert HTML + signal islands; `mobile` packages the web build via Capacitor. | §8 render tiers; §9.4 islands; §61. |
| **Performance & constraints** | Hydration scoped to plan-marked interactive nodes only (no whole-page hydration by default); `site` resolves cache-first; no iframes; nothing hydrates until the policy gate clears. | NFR-005/006/007; Constitution §4, §6. |

**Key dependencies with WHY (from Appendix L, all swappable behind providers):**
`vite@8`, `nitropack@3` (substrate, fixed); `json-render` + `@json-render/solid` (default IR + renderer); `@vitejs/plugin-rsc` (RSC `app`); `@capacitor/core` + `@capacitor/cli` (mobile wrap); `oxc-transform` (generated-code compile); `zod` + Standard Schema (config grammar). Every non-substrate row is a default, not a lock-in (Appendix L preamble: "Read every row as a default, not a lock-in").

---

## Constitution Check

| # | Principle | Verdict | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | `output` is a declarative YAML fact in `ever.yml`; renderer build outputs are technology, cached **outside** the repo. No `ever.config.ts`. |
| 2 | Agent is the request handler | **PASS** | The Agent picks the lowering target *from the output mode the author set* (FR-010), not from author code; lowering runs in the request pipeline, not as a deploy-time codegen step. |
| 3 | Probabilistic planning, deterministic output | **PASS** | One UI plan is the typed contract; lowering is deterministic and pinnable as a golden snapshot per mode (NFR-001). |
| 4 | Cache-first | **PASS** | `site` resolves through the cheapest render tiers first; mode selection MUST NOT bypass the cache-first pipeline (NFR-005). |
| 5 | No hallucinated facts — grounded | **NA** | Output-mode selection is orthogonal to grounding; data + grounding identical across modes (FR-008). No new content path. |
| 6 | Sandboxed execution — no iFrames | **PASS** | Generated interactivity hydrates under the sandbox/policy gate; `mobile`-wrap is a native shell (Capacitor), **not** an iframe; no ungated client code on the default path (NFR-007). |
| 7 | One source, every audience — bi-modal | **PASS** | Human + agent surfaces derive from the same plan across all modes (FR-011); planning stays separated from per-target lowering (NFR-002). |
| 8 | Everything swappable except the fixed substrate | **PASS** | Each renderer sits behind `RendererRef` / the render-kit extension point; no target hard-wired into core (FR-009, NFR-003). Substrate (Vite + Nitro/h3 + kernel) untouched. |
| 9 | Plugins install at runtime, never build-wired | **PASS** | Renderers are selected by token in `ever.yml` (`output:`) and resolved by the kernel; not hard-wired into the build graph. |
| 10 | Self-improvement = reviewable commits | **NA** | No self-improvement surface introduced by this feature. |
| 11 | Stable, crawlable URLs | **PASS** | Same URL is the same addressable, crawlable resource in every mode; HTML projection stays indexable (FR-012, NFR-004). |
| 12 | TypeScript first; one spec across languages | **PASS** | Pure TypeScript runtime; no orchestration scope added. |

**Violations:** none. No principle requires justification or a Complexity-Tracking entry.

---

## Project Structure

This feature ships the **output-mode resolution seam** in the kernel/render core plus
**three first-party renderer plugins** registering against the render-kit extension point.
The IR itself (json-render) is owned by the render-layer feature (§58) and is *consumed*, not created, here.

```
ever/
├── packages/
│   ├── render/                                  # render-layer core (RenderEngine seam, §58)
│   │   └── src/
│   │       ├── output-mode/
│   │       │   ├── output-mode.ts               # OutputMode union + Zod schema ('site'|'app'|'mobile')
│   │       │   ├── resolve.ts                   # global + per-route resolver → effective mode
│   │       │   ├── renderer-registry.ts         # render-kit extension point: register/lookup by mode token
│   │       │   ├── maturity.ts                  # MaturityStatus + author-facing status surface (FR-013)
│   │       │   └── index.ts
│   │       └── refs.ts                          # RendererRef token (consumed; defined by §58 core)
│   └── plugin/
│       └── src/refs.ts                          # RendererRef re-export for plugin authors (existing)
│
├── plugins/
│   ├── kit-html/                                # `site` (+ inert HTML base for app)  — Appendix L Table 36
│   │   └── src/
│   │       ├── index.ts                         # definePlugin → provides RendererRef('site')
│   │       └── lower-site.ts                    # IR → static HTML, zero islands (SSR projection)
│   ├── render-islands-solid/                    # `app` (islands, DEFAULT) — Solid signal islands
│   │   └── src/
│   │       ├── index.ts                         # provides RendererRef('app')   (default app sub-mode)
│   │       ├── lower-islands.ts                 # IR → SSR HTML + hydrate plan-marked nodes only
│   │       └── vite-env.ts                      # Vite Environment API: client + ssr graphs
│   ├── render-rsc-react/                        # `app` (full / RSC) — opt-in sub-mode
│   │   └── src/
│   │       ├── index.ts                         # provides RendererRef('app','rsc')
│   │       ├── lower-rsc.ts                      # IR → React app + server components
│   │       └── vite-env.ts                      # Vite Environment API: client + ssr + rsc graphs
│   └── mobile-capacitor/                        # `mobile` (wrap) — pragmatic first path
│       └── src/
│           ├── index.ts                         # provides RendererRef('mobile')
│           └── wrap.ts                          # wrap the web build in a Capacitor native shell
│
└── docs/specs/018-output-modes/
    ├── spec.md
    ├── plan.md                                  # (this file)
    ├── research.md
    ├── data-model.md
    ├── quickstart.md
    └── contracts/
        ├── renderer-plugin.contract.ts          # RendererRef provider surface + LowerInput/LowerResult
        ├── output-mode.schema.ts                # Zod/Standard-Schema for the `output` config value
        └── ever.yml.example.yml                 # the `output:` config surface (global + per-route)
```

Notes:
- No file lands in the **data repo**; everything above is framework technology (Constitution §1).
- `render-rsc-react`, a first-class native renderer (Expo/RN), and a Wasm-island renderer (FR-014)
  register through the **same** `RendererRef` mechanism and are lit up as they harden — no core change.

> The block above is the **design-time intended layout**. The structure actually shipped differs;
> see "Project Structure — as-shipped" immediately below. Both are kept: the intended layout records
> the target shape (a standalone render core + per-target plugin packages) toward which FR-014 targets
> migrate; the as-shipped layout is the source of truth for the current MVP.

### Project Structure — as-shipped (2026-06, source of truth)

The MVP did **not** create a standalone `packages/render/` package or four top-level `plugins/`
directories, and the foundation does **not** export a `RendererRef` provider token. Instead the entire
output-mode seam — types, schema, resolver, registry, and the `site` + `app`/islands renderer
plugins — ships **inside the default render kit `@ever-zero/kit-html`** (`packages/plugins/kit-html/`).
The IR (`UIPlan`, capital "UI") is owned by the same kit (feature 004-render-ir) and consumed here.

```
ever/
├── packages/
│   ├── plugin/                                   # foundation: real tokens/points only
│   │   └── src/
│   │       ├── tokens.ts                          # RenderEngineRef (ProviderRef<RenderEngine>) — REAL
│   │       └── points.ts                          # RenderKitPoint (accumulating) — REAL; no RendererRef
│   └── plugins/
│       └── kit-html/                              # @ever-zero/kit-html — hosts the 018 seam + site/app renderers
│           └── src/
│               ├── ir/ir-types.ts                 # UIPlan / UINode / InteractivityMark (004; consumed by 018)
│               ├── output-mode/
│               │   ├── output-mode.ts             # OutputMode/AppSubMode/HydrationLevel/MaturityStatus
│               │   │                              #   + Zod schemas + resolveOutputMode() + hydrationFor()
│               │   └── renderer-plugin.ts         # RendererPlugin/RendererRegistry/LowerInput/LowerResult
│               │                                  #   /IslandRef/NativeShellArtifact/ResolvedRoute
│               │                                  #   + createRendererRegistry() (one wins per mode[:subMode])
│               ├── renderer/
│               │   ├── renderer.ts                # createRenderer() (KitRenderer.lower(plan,mode,kit?,options?))
│               │   │                              #   + createSiteRendererPlugin() + createAppIslandsRendererPlugin()
│               │   └── render-html.ts             # renderHtml(plan,kit?,options?) + planNeedsHydration + RenderHtmlOptions
│               ├── kit/render-kit.ts              # createRenderKit() + renderInertDataFallback() — the concrete
│               │                                  #   RenderKit a reuser delegates to (FR-019; day-0 fallback REALIZED)
│               │                                  #   + RenderKitLowering ('render'|'data-fallback') + KIT_HTML_* consts
│               ├── plugin/kit-html-plugin.ts      # definePlugin: provides RenderEngineRef + registers RenderKitPoint
│               ├── index.ts                       # re-exports the whole seam as plain factories
│               └── __tests__/kit-html.test.ts     # output-mode lowering suite ([Acceptance 8] + seam tests)
│
└── docs/specs/018-output-modes/                        # this spec dir (unchanged location)
```

As-shipped notes:
- **No `RendererRef` token in the foundation.** `@ever-zero/kit-html` provides `RenderEngineRef` (Layer 1)
  and registers a `RenderKitContribution` on `RenderKitPoint` (§32/§48). The Layer-2 renderer factories
  and the output-mode registry are exported as plain factories from the package root — sibling plugins
  consume them directly. "Providing `RendererRef`" throughout this dir means the *contract role*
  (one renderer wins per `(mode, subMode)`), realized by the registry's one-wins-per-key semantics.
- **`render-rsc-react` and `mobile-capacitor` are not shipped as packages.** `app`/rsc and `mobile`
  exist as seam-only (resolvable mode/subMode tokens + registry support); concrete renderers light up
  later through the same registry (FR-014) with no kit-html change. `hydrationFor('mobile')` returns
  `none` today because the kit-html web base it wraps is inert.
- **Additive seams shipped here:** `hydrationFor` (FR-015), registry exact-then-bare lookup (FR-016),
  `RenderHtmlOptions` (FR-017), the deterministic `ever-island:<nodeId>` module id (FR-018), and the
  concrete `RenderKit` lowering — `createRenderKit()` + `renderInertDataFallback()` in
  `src/kit/render-kit.ts` (FR-019). The latter **realizes the previously-deferred "day-0 fallback"**:
  the `TODO(M-render-kit)` seam in `@ever-zero/proto-mcp-apps`'s `emitBundle` now delegates to the kit-owned
  lowering instead of an inline placeholder (the kit owns the renderer; CON-001, §36).

---

## Phase 0 — Research

Resolves the unknowns before design. Output → `research.md`. Key decisions:

1. **Renderer registration shape** — provider (`RendererRef`, one wins per mode/environment)
   vs. contribution (accumulate). Decision: **provider token keyed by output mode**, registered
   against the render-kit extension point (§32, §48; §72.4 lists `RendererRef` as a *provider*).
2. **Where mode resolution lives** — kernel config resolution vs. render core. Decision: a small
   resolver in `packages/render` consuming the `output` fact from `ever.yml` + per-route override (§46).
3. **`app` sub-mode selection (islands vs. RSC)** — Table 32 shows two rows; the selection mechanism
   is **unspecified** in the doc → carried as `[NEEDS CLARIFICATION]`; research records the default
   (islands/Solid) and the opt-in seam, without inventing the config key.
4. **Mobile-wrap packaging boundary** — Capacitor wraps the *web build*; the IR is identical.
   Research records that this is a deploy/packaging step, not a separate authoring path.
5. **Maturity status exposure** — how author-facing maturity is surfaced (FR-013): site/app MVP-grade,
   mobile-wrap pragmatic-first, native/RSC-extra/Wasm hardening.
6. **Open clarifications** — all five spec `[NEEDS CLARIFICATION]` items are restated as research
   questions; none is silently guessed (invalid-value behavior, experimental-target handling,
   global↔route precedence, over-marked-interactivity behavior, app sub-mode selection).

---

## Phase 1 — Design

Output → `data-model.md`, `contracts/`, `quickstart.md`.

- **`data-model.md`** — entities and validation: `OutputMode`, `RendererPlugin`/`LoweringTarget`,
  `HydrationLevel`, `Route` (carries effective mode), `MaturityStatus`, `ResolvedRendering`.
  TS interfaces with field-level validation rules (e.g. `output` must be a recognized token).
- **`contracts/`** —
  - `renderer-plugin.contract.ts`: the `RendererRef` provider surface a renderer fills
    (`mode`, `subMode?`, `maturity`, `lower(input): LowerResult`), plus `LowerInput`/`LowerResult`
    typed against the consumed json-render IR (treated as an opaque imported type from §58).
  - `output-mode.schema.ts`: Zod/Standard-Schema for the `output` value + per-route override shape.
  - `ever.yml.example.yml`: the author-facing config surface (global + per-route), mirroring Listing 17.
- **`quickstart.md`** — how a developer flips `output:` and verifies each mode's lowering, registers
  a new renderer plugin, and runs the golden-snapshot eval to confirm determinism.

---

## Complexity & Risks

| Item | Risk | Mitigation |
|---|---|---|
| Vite Environment API maturity (client/SSR/RSC/worker graphs in one process) | RSC `app` sub-mode depends on `@vitejs/plugin-rsc`; ecosystem still moving | Ship `site` + `app` (islands/Solid) first (MVP-grade per §61); RSC behind same `RendererRef`, lit up as it hardens (FR-014). |
| Five unresolved `[NEEDS CLARIFICATION]` items | Could leak guessed semantics into the runtime | All carried explicitly into `research.md`; no resolution invented. Plan gate stays open until clarified. |
| `app` sub-mode selection key | Table 32 has two `app` rows but no selection mechanism | Default = islands/Solid (doc states "Solid first/default"); RSC is opt-in via a seam whose *exact key* awaits clarification. |
| Mobile-wrap route/interactivity constraints | Spec asks whether the shell limits permitted routes/interactivity | Carried as `[NEEDS CLARIFICATION]`; design keeps IR identical so no authoring divergence either way. |
| Over-eager hydration | Whole-page hydration would break NFR-006 | Lowering hydrates only plan-marked nodes; enforced by islands renderer + golden snapshots. |

No constitution violation; no added substrate; complexity stays inside swappable plugins.

---

## Progress

- [x] Spec read and traced to design anchors (§61/Table 32, §46/Listing 17, §58, §32/§48, Appendix L)
- [x] Constitution Check — all principles PASS/NA, zero violations
- [x] Technical Context grounded in Appendix L (Solid default, kit-html, Capacitor, Oxc, Vite Env API)
- [x] Project Structure — real repo paths (`packages/render/`, `plugins/{kit-html,render-islands-solid,render-rsc-react,mobile-capacitor}/`)
- [x] Phase 0 — `research.md` complete; all five clarifications captured as open questions (Q1–Q6)
- [x] Phase 1 — `data-model.md` complete
- [x] Phase 1 — `contracts/` complete (renderer provider surface + output-mode schema + ever.yml example)
- [x] Phase 1 — `quickstart.md` complete
- [ ] **GATE**: all `[NEEDS CLARIFICATION]` resolved before task generation — STILL OPEN (Q1–Q6 carry `// TODO(Qn)` markers in code; see research.md)
- [ ] **GATE**: golden-snapshot eval harness per mode defined (NFR-001) — PARTIAL: per-input determinism is asserted in the kit-html suite (`renderHtml`/`projectMcpApp` are pinned deterministic); a dedicated per-mode golden snapshot harness is not yet wired (see research.md Known gaps)
- [ ] Re-run Constitution Check after design (no new violations)
- [x] **As-shipped alignment** — Project Structure, Technical Context, and FRs reconciled to `@ever-zero/kit-html` (no standalone `@ever-zero/render`, no `RendererRef` token); additive seams FR-015..FR-018 documented
- [x] **FR-019 day-0 fallback realized** — `src/kit/render-kit.ts` (`createRenderKit` + `renderInertDataFallback` + `RenderKitLowering`) documented as IMPLEMENTED; the reuser's `TODO(M-render-kit)` placeholder is now a delegation to the kit-owned lowering (CON-001). Residual `TODO(M-core)` (move the `RenderKit` type to `@ever-zero/core`) noted.
