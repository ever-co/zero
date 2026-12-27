# Implementation Plan: Presentation: json-render IR, catalog & renderers

**Spec**: ./spec.md · **Repo**: ever · **Feature Key**: `004-render-ir` · **Status**: Draft
**Design refs**: §58 (the kit; why json-render not A2UI), §58.1 (BYO CSS/JS/HTML), **§58.2 (execution placement & the client tier)**, §60 (streaming & progressive rendering), §61 (output modes), **§36 (MCP-Apps `ui://` projection — one plan → four projections)**, **§9.4 (interactivity without iframes; placement is a policy choice; MCP-Apps host-iframe scope note)**, §72.4 (presentation layer providers), §75.2–75.3 (relay: Agent renders / renderer lowers), Table 10 working vocabulary, Appendix L.3 Table 36 (decided MVP render stack). Constitution Principles 3, 6, 7, 8, 9, 11, 12 and Tech Baseline "Render layer".
**v2 sibling specs**: [026-client-execution-tier](../026-client-execution-tier/spec.md) (the policy gate decides server/edge · Vercel-Sandbox · governed-client; this feature consumes the decision as a lowering input) and [025-mcp-apps-projection](../025-mcp-apps-projection/spec.md) (the SEP-1865 `ui://` resource registration consuming this feature's fourth projection seam).

---

## Technical Context

| Concern | Choice | WHY (traced to design doc) |
|---|---|---|
| **Language / runtime** | TypeScript on **Node ≥ 24** (Active LTS) | Appendix L.1 Table 34: "TypeScript on Node 24 … above Vite 8's floor"; Constitution P12 "single, complete TypeScript runtime end-to-end". Bun/Deno are deploy runtimes, not the dev/build target (L.5: "Develop on Node, ship on any of the three"). |
| **Kit schema** | **Zod via Standard Schema** | Appendix L.3 Table 36: "json-render catalogs are Zod; Standard Schema keeps the validator swappable." Constitution P3 requires the model "emit into a typed render kit … to a Zod/Standard-Schema grammar." |
| **UI-IR / Tier-2 engine** | **Vercel json-render (Apache-2.0, ~v0.19)** behind a `RenderEngineRef` provider | Appendix L.3 Table 36 ("A working catalog + IR + renderers engine, model-agnostic and streamable — build on it"); §58 "a Zod catalog (`defineCatalog`) whose `catalog.prompt()` generates the generation guardrail, a streamable JSON IR (with JSON-Patch streaming)". §72.4 names the token `RenderEngineRef`. **As shipped:** a hand-rolled json-render-*style* engine in `@ever-zero/kit-html` with NO json-render dependency (research G1, FR-024); still behind `RenderEngineRef`. |
| **Default renderer** | **Solid (`@json-render/solid`)** as `kit-html` (inert HTML + signal islands) and `kit-solid` (richer interactive) | §58 "MVP default is Solid … fine-grained signals, no VDOM, cheap per-island hydration … maps onto json-render's `$state`/`watch` primitives." §72.4 lists `kit-html` and `kit-solid` as `RendererRef` providers. Table 32 / Table 36: "Solid (default) — cheap fine-grained hydration." **As shipped:** `@ever-zero/kit-html` emits inert HTML + declarative Solid-island *hook points* (`data-ever-island`/`-hydrate`/`-action`) and does NOT itself depend on `@json-render/solid`; a separate islands-solid runtime hydrates them (research G3). |
| **Ecosystem renderer** | **React (`@json-render/react`)** as `kit-react` | Appendix L.3 Table 36 "React = ecosystem / RSC"; §58 "React is the second/ecosystem renderer (RSC, the largest set of specialised json-render renderers)." |
| **Neutral renderer** | **Lit** as `kit-lit` (web components) | Appendix L.3 Table 36 "Lit = framework-neutral web components (A2UI's renderer)"; §58 "Lit is the framework-neutral option." |
| **Agent interop wire** | **A2UI (v0.9 preview), optional adapter only** | Appendix L.3 Table 36 "expose at the boundary, not the core IR (§36)"; §58 "exposes A2UI only at the interop boundary — a json-render-to-A2UI translator plugin, never the core IR." |
| **Execution placement (v2)** | **`Placement = 'server/edge' \| 'vercel-sandbox' \| 'governed-client'`**, a *typed input* to `RendererRef.lower(...)`; the gate decides it, the renderer honors it; lowered artifact is identical across placements | §58.2 "Ever Zero executes generated output in one of three policy-selected places: server/edge (default), a Vercel Sandbox Firecracker microVM …, or a governed client tier …"; §9.4 "placement is a policy choice, not a fork." The *decision* + microVM + `clientExecution` profile live in spec [026](../026-client-execution-tier/spec.md); this feature only threads the placement through lowering (FR-018–FR-020). |
| **MCP-Apps `ui://` projection (v2)** | **A fourth audience projection** off the one IR — `project(plan, 'agent-mcp-apps')` → an inert `text/html;profile=mcp-app` bundle | §36 "The projector lowers the same UI plan to a `text/html;profile=mcp-app` `ui://` resource … One plan now lowers to four projections — human HTML, JSON/MCP, Markdown, and the MCP-Apps interactive UI." §9.4 scope note: the **host** supplies the iframe per SEP-1865, so the human no-iframe rule is intact. SEP-1865 registration (`@ever-zero/proto-mcp-apps`), `_meta.ui.*`, visibility/CSP live in spec [025](../025-mcp-apps-projection/spec.md); this feature owns only the lower-one-plan seam (FR-021–FR-023). |
| **In-browser transpile / npm-in-browser** | **None for MVP** | Appendix L.3 Table 36: "No-iframe + hosted Agent means compile is server-side; do not ship a transpiler"; "npm in the browser: Not in MVP (defer JSPM)." |
| **Structured output / streaming source** | AI SDK 6 `Output.object` + Zod (partial streaming) | Appendix L.2 Table 35: "supports partial streaming of the object." This feature *consumes* a streamed plan; it does not implement the decode (Out of Scope). §60 "incrementally parses the streaming plan." |
| **Storage / cache** | none owned by this feature; **kit version (catalog + kit assets) participates as a cache key** | §58.1 "the assets are part of the kit version in the cache key (§10)"; Constitution Tech Baseline "`kitVersion` … are cache keys." The cache subsystem itself is Out of Scope. |
| **Build / dev substrate** | **Vite 8** environments (client / SSR / RSC / worker) | §61 "Each renderer is one or more Vite environments … in one process." Constitution P8 fixed substrate = Vite + Nitro + kernel. |
| **Testing** | Vitest unit + golden-snapshot projection tests; streaming-heal fixtures | Constitution P3: "reproducible and pinnable as a golden snapshot." NFR-001/NFR-007. |
| **Target / runtime** | server/edge-side projection → inert HTML + Solid islands; no client transpile | Constitution P6; §60 "Sandboxed hydration, no iframes." |

**Performance & constraints**: streaming projection MUST keep TTFB low — "the shell and cached/known parts flush immediately" (§60), heal-on-partial so a half-arrived component renders its known fields (FR-006, NFR-007). Hydration is islands-only: "hydrate only the nodes the plan marks interactive" (§61, FR-011). No iframe isolation on the *human* surface, ever (Constitution P6, NFR-005); the sole iframe is the foreign host's own SEP-1865 sandbox for the MCP-Apps `ui://` projection, which Ever Zero honors but never creates (§9.4 scope note; FR-022). Upstream is pre-1.0 (json-render ~v0.19, A2UI v0.9) — pin and wrap behind an Ever Zero adapter so churn is absorbed in one place (Appendix L.5; FR-017, NFR-008). **Execution placement is transparent to the rendered artifact** — the same validated IR lowers to the same inert HTML + islands at `server/edge`, `vercel-sandbox`, or `governed-client`; placement is a policy choice the gate decides (§58.2, §9.4; FR-018–FR-020, NFR-010), and `governed-client` is opt-in / never the fallback-of-record.

---

## Constitution Check

| Principle | Verdict | Note |
|---|---|---|
| **1. Data repo is facts, never code** | PASS | This feature lives entirely in `packages/` (framework technology), not the data repo. Kit assets (`theme.json`, `styles.css`, `Hero.css`, `effects.js`) are *kit-layer build inputs versioned with the kit*, not project facts (§58.1; spec NFR-006). No code is committed to the data repo. |
| **2. Agent is the request handler** | PASS | The Agent emits the plan at request time; this feature is the *projection* of that plan, not a build-time codegen of pages. §75.2: "The Agent renders … the renderer lowers the IR." |
| **3. Probabilistic planning, deterministic output** | PASS | The catalog is the closed typed set; `catalog.prompt()` is the guardrail; IR validates against catalog schemas before projection; for fixed `(intent, data-version, seed)` output is reproducible/golden-pinnable (FR-001..004, NFR-001). This feature *consumes* a guardrail; the decode masking backend is Out of Scope. |
| **4. Cache-first** | NA (this feature) | The cache pipeline is a separate subsystem. This feature only guarantees the kit version is usable as a cache key (NFR-006); it does not own cache order-of-operations. |
| **5. No hallucinated facts** | NA (this feature) | Grounding/provenance is the data layer. This feature constrains *structure*, not content truth. (Constraint inherited: data bindings reference grounded data; this feature does not assert facts.) |
| **6. Sandboxed execution — no iframes** | PASS | Default (human) lowering ships inert HTML + Solid signal islands; iframes MUST NOT be used on the human surface (FR-009, FR-011, NFR-005; §60, §9.4). **v2:** placement (`server/edge`/`vercel-sandbox`/`governed-client`) is transparent to the artifact and is a policy choice, never a fork (FR-018–FR-020, NFR-010, §58.2); the MCP-Apps `ui://` projection is sandboxed by the **foreign host's** own iframe per SEP-1865, which Ever Zero honors but does not create (FR-022, §9.4 scope note). The policy gate, placement *decision*, microVM, and Web-Worker/QuickJS-WASM client boundary are Out of Scope (specs 016/026) and referenced only as constraints. |
| **7. One source, every audience (bi-modal)** | PASS | One validated IR plan projects to HTML for humans and JSON/Markdown for agents without re-planning (FR-012, NFR-002; §61, §75.2). **v2:** the same plan additionally lowers to the MCP-Apps `ui://` interactive projection — the *fourth* projection, still from the one plan, no re-planning (FR-021, §36). Plan/projection split is structural here. |
| **8. Everything swappable except substrate** | PASS | `RenderEngineRef` and `RendererRef` are typed provider sockets (§72.4); engine and renderer are independently swappable; Solid is default, never React-locked; A2UI is interop-only (FR-007, FR-008, FR-015, NFR-003). **v2:** placement and the MCP-Apps projection are additional inputs/outputs over the same sockets, not new substrate — the gate (016/026) and `@ever-zero/proto-mcp-apps` (025) are plugins, not core. |
| **9. Plugins install at runtime** | PASS | Renderers register against the render-kit extension point and are selected by token in `ever.yml`; "adding a target is adding a plugin, never changing the core" (§61). Engine + each renderer declare provided tokens; no build-wiring. |
| **10. Self-improvement = reviewable commits** | NA | Out of scope for the presentation layer. |
| **11. Stable, crawlable URLs** | PASS | HTML projection is inert/indexable; accessibility is enforceable at the catalog (kit) level; URLs unchanged by renderer choice (FR-012, NFR-004; Constitution P11). |
| **12. TypeScript first; one spec** | PASS | TypeScript-only MVP; Python (pydantic) and Rust (serde/schemars) renderers are deferred and must conform to the same IR spec later (Table 5; spec Out of Scope). |

**No violations.** Two principles are NA because the owning subsystems (cache, self-improvement) are explicitly Out of Scope; this feature only honors them as constraints.

---

## Project Structure

This feature creates two framework packages (the IR/engine layer and the default renderer) plus the interop-translator plugin, all under the open-core `ever` framework repo. Real paths:

> **AS-SHIPPED ALIGNMENT (additive — the planned tree below is kept as the design intent).** The implementation **consolidated to one package**: everything lives in **`@ever-zero/kit-html`** (`packages/plugins/kit-html`). The mapping from the planned tree to what shipped:
> - `packages/render-engine/src/catalog/*` → `packages/plugins/kit-html/src/catalog/*` (`catalog.ts`, `define-catalog.ts`, `prompt.ts`, plus a shipped `default-catalog.ts`).
> - `packages/render-engine/src/ir/*` → `kit-html/src/ir/*` (`ir-types.ts`, plus a shipped `from-core.ts` bridge to `@ever-zero/core`'s abstract `PlanNode`/`Output`).
> - `packages/render-engine/src/{ir/validate,ir/repair,ir/stream}.ts` → `kit-html/src/engine/{validate,repair,stream}.ts` (plus `heal.ts` = the 029 self-healing controller, and `render-engine.ts` = the `RenderEngineRef` impl).
> - `packages/render-engine/src/projection/{project-json,project-markdown}.ts` → `kit-html/src/engine/project.ts` (one file: `project`, `projectJson`, `projectMarkdown`).
> - `packages/render-engine/src/projection/project-mcp-apps.ts` → `kit-html/src/projection/mcp-apps.ts` (the `projectMcpApp` seam).
> - `packages/render-engine/src/placement/placement.ts` + `kit-html/src/placement.ts` → a single `kit-html/src/policy/placement.ts` (the placement decider) under the policy gate (`src/policy/*`).
> - `packages/render-engine/src/adapter/*` (json-render wrap + pinned version) → **not created** (no json-render dependency; FR-024 / research G1).
> - `packages/render-engine/src/provider/render-engine-ref.ts` → `kit-html/src/engine/render-engine.ts` + the plugin entry `kit-html/src/plugin/kit-html-plugin.ts` (binds `RenderEngineRef`, registers on `RenderKitPoint`).
> - `packages/plugins/kit-html/src/{renderer,hydrate-islands,output-mode,kit-assets}.ts` → `kit-html/src/renderer/{renderer,render-html,escape,kit-assets}.ts` + `kit-html/src/output-mode/{output-mode,renderer-plugin}.ts` (islands are declarative hook points in `render-html.ts`, hydrated by a separate Solid runtime — research G3).
> - `packages/plugins/render-a2ui/*` → **not created** (A2UI translator deferred; FR-014 / research G2).
> - The SEP-1865 registration the planned `project-mcp-apps` seam feeds → shipped as the sibling plugin **`@ever-zero/proto-mcp-apps`** (`packages/plugins/proto-mcp-apps`, spec 025).

```
packages/
  render-engine/                      # Layer 1 — IR + catalog + streaming/validation (RenderEngineRef)
    package.json                      # depends on json-render (~0.19, pinned), zod, @standard-schema/spec
    src/
      index.ts                        # public surface: defineCatalog, RenderEngine, types
      catalog/
        define-catalog.ts             # defineCatalog(...) wrapper over json-render
        catalog.ts                    # Catalog type: components, actions, prop schemas
        prompt.ts                     # catalog.prompt() -> generation guardrail string/constraint
      ir/
        ir-types.ts                   # UINode, UIPlan, InteractivityMark, DataBinding (the JSON IR)
        validate.ts                   # validate IR against catalog schemas (reject off-catalog)
        repair.ts                     # repair-or-fallback policy (FR-005)
        stream.ts                     # incremental JSON-Patch-style parse + heal-on-partial (FR-006)
      adapter/
        json-render-adapter.ts        # THE one wrap point for upstream churn (FR-017, NFR-008)
        version.ts                    # pinned supported json-render version range
      placement/
        placement.ts                  # v2: Placement = 'server/edge'|'vercel-sandbox'|'governed-client' type + the lowering-input contract the gate (026) supplies (FR-018..020)
      provider/
        render-engine-ref.ts          # RenderEngineRef provider socket + token; lower(plan, mode, { placement }) seam
      projection/
        project-json.ts               # IR -> JSON audience projection (FR-012)
        project-markdown.ts           # IR -> Markdown audience projection (FR-012)
        project-mcp-apps.ts           # v2: IR -> inert ui:// (text/html;profile=mcp-app) bundle — the FOURTH projection seam consumed by spec 025 (FR-021..023, §36)
    test/
      catalog.test.ts
      validate.test.ts
      stream-heal.test.ts
      projection.golden.test.ts       # golden-snapshot determinism (NFR-001)
      project-mcp-apps.test.ts        # v2: the fourth projection lowers from the one plan, no re-planning (FR-021)

  plugins/
    kit-html/                         # Layer 2 — DEFAULT renderer: inert HTML + Solid islands (RendererRef)
      package.json                    # depends on @json-render/solid, @repo/render-engine
      src/
        index.ts                      # registers RendererRef token "kit-html"
        renderer.ts                   # lower(plan, mode, { placement, kit? }) -> inert HTML; placement is transparent to the artifact (FR-019)
        hydrate-islands.ts            # hydrate only plan-marked-interactive nodes (FR-011)
        output-mode.ts                # site | app | mobile lowering (FR-013)
        placement.ts                  # v2: honor the gate's Placement input; governed-client opt-in, deny/no-runtime -> fall back to server/edge (FR-018..020, §58.2)
        kit-assets.ts                 # consume theme.json/styles.css/*.css/effects.js (FR-016)
      test/
        lower.golden.test.ts
        islands.test.ts
        placement.test.ts             # v2: same IR -> identical artifact across placements; governed-client deny -> server/edge fallback (FR-019, FR-020)

    render-a2ui/                      # interop-boundary translator ONLY (FR-014, NFR-003)
      package.json                    # depends on @repo/render-engine, a2ui (~0.9, pinned, boundary-only)
      src/
        index.ts                      # registers an interop-boundary translator (NOT a RenderEngineRef)
        ir-to-a2ui.ts                 # json-render IR -> A2UI wire
      test/
        translate.test.ts

docs/specs/004-render-ir/
  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    render-engine.contract.ts        # RenderEngineRef + RendererRef TS interfaces + catalog/IR types
    catalog.schema.ts                # Zod/Standard-Schema sketch for a catalog + a sample IR plan
```

**Not created here** (separate features, per spec Out of Scope): `kit-solid` / `kit-react` / `kit-lit` renderer packages beyond their `RendererRef` registration points are follow-on plugins that reuse this engine; the Oxc transformer path (Tier-3 code), the constrained-decode backend, the cache pipeline, and the Web-Worker sandbox/policy gate. This feature defines the *mechanism* and ships only the engine + the default `kit-html` renderer + the A2UI translator scaffold.

**v2 boundary (not created here):** the policy gate's **placement decision** and its runtimes — the `clientExecution` profile, the Vercel-Sandbox Firecracker microVM, and the governed-client Web-Worker → QuickJS-WASM/SES boundary — live in [026-client-execution-tier](../026-client-execution-tier/spec.md) (over [016-policy-gate](../016-policy-gate/spec.md)); this feature only adds the `Placement` *type* and threads it through `lower(...)` (FR-018–FR-020). The SEP-1865 MCP-Apps **resource registration** — `@ever-zero/proto-mcp-apps` (over `@modelcontextprotocol/ext-apps`), `_meta.ui.resourceUri` tool wiring, visibility policy, and `_meta.ui.csp` derivation — lives in [025-mcp-apps-projection](../025-mcp-apps-projection/spec.md); this feature only adds `project-mcp-apps.ts` (the lower-one-plan → `ui://`-bundle seam, FR-021–FR-023) that 025 consumes. Neither v2 axis adds a new substrate or a second catalog/IR.

---

## Phase 0 — Research → `research.md`

Key decisions to record (Decision / Rationale / Alternatives), all grounded in the doc:

1. **Build on json-render, do not hand-roll an IR** (Appendix L.3 Table 36 alternative column: "hand-rolled IR (don't)"; §58).
2. **Two layers split: IR (json-render, framework-agnostic) vs renderer runtime (which UI lib)** — the only place "Solid vs Lit vs React" is decided (§58 "The two layers").
3. **Solid as MVP default; React second; Lit neutral; Preact only a compat alias, not MVP** (§58; Appendix L.5).
4. **A2UI is interop-boundary translator only, never the core IR** — adopting it as core would mean a pre-1.0 format and losing Zod-catalog ergonomics for no MVP gain (§58; Table 36).
5. **Wrap json-render behind one Ever Zero adapter; pin versions** because it is pre-1.0 (~v0.19) and A2UI is v0.9 (Appendix L.5; FR-017).
6. **No in-browser transpile / no npm-in-browser for MVP** (Table 36).
7. **(v2) Execution placement is a typed lowering input, not a renderer decision** — the gate (spec 026) decides `server/edge`/`vercel-sandbox`/`governed-client`; the renderer honors it and the artifact is identical across placements; placement is a policy choice, not a fork (§58.2, §9.4). *Alternative rejected:* baking placement logic into `kit-html` (would couple the renderer to the gate).
8. **(v2) MCP-Apps `ui://` is the fourth projection of the one plan, not the core IR and not an iframe on the human surface** — the host frames it per SEP-1865; this feature exposes only the projection seam, registration lives in spec 025 (§36, §9.4 scope note). *Alternative rejected:* treating MCP-Apps as deferred/out-of-scope (the v1 stance) — v2 design ships it as a non-deferred projection.
9. **Open `[NEEDS CLARIFICATION]` items** carried from spec: per-node repair-vs-fallback granularity; catalog renderer-portability vs per-renderer unsupported-component fallback; exact pinned version range; exact render-engine package path; **(v2)** placement transparency to `kit-html` vs a `vercel-sandbox` branch; the exact 004↔025 projection-seam boundary.

---

## Phase 1 — Design → `data-model.md`, `contracts/`, `quickstart.md`

- **`data-model.md`** — entities and TS-ish interfaces: `Catalog`, `ComponentDef`, `ActionDef`, `GenerationGuardrail`, `UIPlan` (IR root), `UINode`, `InteractivityMark`, `DataBinding`, `OutputMode`, `AudienceProjection` (**v2:** now four — `human-html`, `agent-json`, `agent-markdown`, `agent-mcp-apps`), **`Placement` (v2: `'server/edge'|'vercel-sandbox'|'governed-client'`)**, `KitAssets`, `KitVersion`, with validation rules (off-catalog node ⇒ reject; streaming partial ⇒ heal; invalid ⇒ repair-then-fallback; **v2:** `governed-client` + `clientExecution:deny`/no-runtime ⇒ fall back to `server/edge`) and relationships (Catalog 1→N ComponentDef; UIPlan validated-against Catalog; Renderer lowers UIPlan *at a Placement*; KitVersion = hash(Catalog + KitAssets); the MCP-Apps projection derives from the same UIPlan).
- **`contracts/`** — `render-engine.contract.ts` (the `RenderEngineRef` and `RendererRef` provider interfaces, `defineCatalog`, `catalog.prompt()`, `validate`, `stream`, `project`; **v2:** `project(...)` gains the `'agent-mcp-apps'` audience and `lower(plan, mode, { placement })` gains the `Placement` input) and `catalog.schema.ts` (a Zod/Standard-Schema catalog sketch + a sample plain-JSON IR plan that validates against it).
- **`quickstart.md`** — how a developer defines a catalog, derives the guardrail, feeds a (mocked) streamed IR, validates it, lowers it via `kit-html` to inert HTML, projects it to JSON/Markdown, and swaps the renderer token to React/Lit without changing the catalog or IR. **v2:** also lowers the same plan at each `Placement` (showing the artifact is identical and the `governed-client` deny-fallback), and projects the same plan to the MCP-Apps `ui://` bundle as the fourth projection (the SEP-1865 registration itself is shown in spec 025's quickstart).

---

## Complexity & Risks

- **Upstream pre-1.0 churn (HIGH)** — json-render ~v0.19, A2UI v0.9 (Appendix L.5). *Mitigation*: a single `json-render-adapter.ts` wrap point and a pinned version range; nothing else imports json-render directly (FR-017, NFR-008). **As shipped this risk is currently NIL** — the engine has no `json-render`/`a2ui` dependency (hand-rolled IR; A2UI deferred), so there is no upstream surface to churn. The risk (and the adapter-wrap mitigation) re-activates only if upstream json-render is later adopted (FR-024, research G1).
- **Streaming heal correctness (MED)** — incremental JSON-Patch parse with partial nodes is subtle; a wrong heal can flash broken UI (§60, FR-006). *Mitigation*: heal-on-partial fixtures + golden tests; render known fields only.
- **Repair-vs-fallback granularity undecided (MED)** — `[NEEDS CLARIFICATION]`: whole-plan fallback vs node-level degradation (spec edge case). Affects `repair.ts` design.
- **Catalog renderer-portability undecided (MED)** — `[NEEDS CLARIFICATION]`: must every catalog component map in Solid/React/Lit, or may a renderer declare an unsupported-component fallback? Affects `RendererRef` contract.
- **A2UI scope creep (LOW)** — risk of A2UI leaking inward. *Mitigation*: it lives in a separate `render-a2ui` package registered as a boundary translator, NOT as a `RenderEngineRef` (FR-014). **As shipped:** A2UI is deferred/unbuilt, so the risk is currently NIL (no A2UI anywhere). When built it MUST follow this boundary-only rule (research G2, task T063).
- **Vite multi-environment setup (LOW–MED)** — renderers as Vite environments (§61) adds build wiring, but reuses Vite's Environment API rather than custom infra.
- **(v2) Placement-decision leakage into the renderer (MED)** — risk that `kit-html` starts *deciding* placement instead of *honoring* it, coupling render to the gate (spec 026). *Mitigation*: `Placement` is an input-only param; a `placement.test.ts` asserts the lowered artifact is byte-identical across placements and that `governed-client` deny ⇒ server/edge fallback (FR-018–FR-020). Open `[NEEDS CLARIFICATION]`: whether `vercel-sandbox` is fully transparent or needs a renderer branch.
- **(v2) 004↔025 seam ambiguity (MED)** — risk of duplicating SEP-1865 / `_meta.ui.*` / CSP logic that belongs to spec 025. *Mitigation*: this feature ships only `project-mcp-apps.ts` (lower one plan → inert `ui://` bundle); registration, visibility, and CSP derivation stay in `@ever-zero/proto-mcp-apps` (025). Open `[NEEDS CLARIFICATION]`: exact seam boundary.
- **(v2) No-iframe rule confusion (LOW)** — risk that reviewers read the MCP-Apps host-iframe as a Principle-6 violation. *Mitigation*: the human surface stays iframe-free (NFR-005); the host owns the SEP-1865 iframe (FR-022, §9.4 scope note); a `kit-html` no-iframe test still asserts zero iframes on the human path.

---

## Progress

- [x] **Gate G0** — Spec read; design-doc grounding complete (§58/§58.1/§60/§61/§72.4/§75 + Appendix L.3 Table 36). 
- [x] **Gate G1 (Constitution Check)** — table above PASS/NA, no unjustified violations.
- [x] **Phase 0** — `research.md` written; decisions traced; open clarifications listed (now resolved-as-shipped).
- [x] **Phase 1** — `data-model.md`, `contracts/`, `quickstart.md` written (now carry as-shipped alignment notes).
- [x] **Clarifications resolved** — all `[NEEDS CLARIFICATION]` markers resolved-as-shipped (see spec "Resolved as shipped" + research §"Open clarifications"); the upstream-version-pin one is MOOT (no dependency).
- [~] **Adapter boundary verified** — **MOOT as shipped**: no `json-render` dependency exists, so there is no `json-render-adapter.ts` to confine (FR-024 / research G1). Re-activates on adoption.
- [x] **Determinism gate** — projections are deterministic (`projectJson` canonical key order; `renderHtml` deterministic; `projectMcpApp` deterministic for fixed `(intent,dataVersion,kit,seed)`); covered by `src/__tests__/kit-html.test.ts`.
- [x] **No-iframe / islands gate** — default lowering is inert HTML + declarative island hook points; `renderHtml` never emits `<iframe>` or executable `<script>`; asserted in tests (P6, NFR-005).
- [x] **Bi-modal gate** — one IR projects to HTML + JSON + Markdown via `project(...)`, plus the v2 MCP-Apps `ui://` via `projectMcpApp(...)` — all from one plan (P7, FR-012, FR-021).
- [x] **Swappability gate** — the renderer is a factory independent of the catalog/IR (`createRenderer`); a different renderer can be bound without changing catalog/IR/routes (P8, FR-008). React/Lit renderer *packages* are follow-ons (research G2).
- [x] **(v2) Placement-transparency gate** — the renderer takes no placement input and emits the same artifact at every placement (stronger than "byte-identical across a placement param"); `createPlacementDecider` defaults to `server-edge`, default-denies client exec, and falls back to server on deny/no-runtime/not-allowlisted/missing-boundary (FR-018–FR-020, NFR-010; asserted in tests).
- [x] **(v2) MCP-Apps projection gate** — `projectMcpApp` derives from the one plan with no re-planning, the human path stays iframe-free, and the SEP-1865 registration is delegated to `@ever-zero/proto-mcp-apps` (spec 025) (FR-021–FR-023; §36). Realized as a dedicated seam, not an `agent-mcp-apps` `Audience` value (FR-025).
