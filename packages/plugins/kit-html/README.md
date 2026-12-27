# `@ever-zero/kit-html`

> **The default render kit** — the json-render-style IR + Zod catalog, the inert-HTML renderer
> (Solid-island hook points, **no iframes**), the pre-compile **policy gate** (banned patterns,
> allowlists, budgets, SRI) extended with the execution-**placement** axis, and the site/app/mobile
> lowering seam. The default `RenderEngineRef` provider. Spec: `docs/specs/004-render-ir/` (plus the
> hooks it hosts: `016-policy-gate`, `018-output-modes`, `025-mcp-apps-projection`,
> `026-client-execution-tier`, `029-self-healing-codegen`). License: Apache-2.0. Private/`restricted` publish.

Two layers, one IR (§58 "the two layers"): **Layer 1** is the RenderEngine — a closed, typed
component catalog plus a plain-JSON `UIPlan` IR with validate / stream / repair / project; **Layer 2**
is the renderer — it lowers that one IR to **inert HTML** with declarative island hook points. The
plugin entry (`createKitHtmlPlugin` / `kitHtmlPlugin`, via `@ever-zero/plugin`'s `definePlugin`) binds the
`RenderEngineRef` provider and the `RenderKitPoint` extension point.

## What ships here (IMPLEMENTED)

1. **Catalog + guardrail (Layer 1).** `defineCatalog` builds a frozen, closed component set whose
   prop schemas are Standard Schemas (the shipped `defaultCatalog` uses Zod); a malformed catalog
   throws `CatalogError` at authoring time. `catalog.prompt()` / `buildGuardrail` emits the
   deterministic generation guardrail that enumerates exactly the permitted components/actions and
   forbids everything else.
2. **The JSON IR.** Framework-agnostic `UIPlan` / `UINode` trees with structural guards
   (`isUIPlan`, `isUINode`), `walk`, `hasInteractivity`, and the core bridge
   (`planFromCore` / `nodeFromCore`) that lifts a branded core `Output` into the kit IR.
3. **The Layer-1 engine.** `validatePlan` / `validatePlanAsync` (off-catalog and prop-invalid plans
   are rejected), `repairOrFallback` + `safeTemplate` (a broken plan is pruned/degraded or replaced —
   never delivered), `streamPlan` (incremental snapshots, `_partial`-marked heal-on-partial), and
   `project` / `projectJson` / `projectMarkdown` — one plan, three audiences (`human-html`,
   `agent-json`, `agent-markdown`) without re-planning. `createRenderEngine` binds a catalog;
   `asCoreRenderEngine` adapts it to the core seam (`engine.token === "RenderEngineRef"`).
4. **The inert-HTML renderer (Layer 2).** `renderHtml` lowers the plan to escaped, inert markup —
   per-component semantic templates (`DEFAULT_TEMPLATES`, overridable per call), island hook points
   (`data-ever-island` / `data-ever-action`) only on plan-marked interactive nodes, XSS-escaped text
   (`escapeHtml` / `escapeAttr`), active-scheme hrefs neutralized (`safeHref`), kit assets
   (theme/styles/snippets/effects) folded in as inert `<style>`/`<template>` — never an executing
   `<script>`, never an `<iframe>`. `kitVersion` hashes catalog version + assets into the cache key.
5. **The concrete `RenderKit` lowering (§58/025).** `createRenderKit()` returns the
   `{ id: "kit-html", version, renderInertHtml }` shape reusers delegate to — `renderInertHtml(plan)`
   emits a deterministic, self-contained, iframe-free `<!doctype html>` document via the full render
   stack (this is the lowering `@ever-zero/proto-mcp-apps`'s `emitBundle` consumes). The day-0/bare-kit
   escape hatch `renderInertDataFallback` emits the plan as inert JSON data instead — both producers
   live here because the kit owns the renderer; a reuser never re-implements one.
6. **The policy gate (016).** `createPolicyGate().gate(untrustedCode, profile, ctx)` is the
   pre-compile guard: banned-pattern static analysis (`analyze` — no `eval`, no `new Function`, …),
   module/network allowlists, budgets and spend caps, and SRI dep pinning (`computeSri`, `pinDep`,
   `verifyDep`, `buildManifest`). The §58 banned-construct check now runs a **precise AST analyzer by
   default** (`analyzeBannedAst` — parses the code with `oxc-parser` if a deployment installs it, else
   the always-present `typescript` compiler API; no native bindings), so a token like `"eval"` inside a
   string or comment is no longer a false positive and obfuscations are caught at the syntax-node level.
   The regex/token scanner is kept as the automatic **fallback** when no parser is reachable (the
   creds-free floor never regresses); if neither can run the gate **fails closed**. Profiles `STRICT` /
   `BALANCED` / `TRUSTED` are monotone over the `ABSOLUTE_FLOOR` (`assertMonotone`); **nothing reaches
   the Transformer until `GatePass`**.
7. **The placement axis (026).** After the gate clears, `createPlacementDecider().decide(...)` picks
   WHERE cleared output runs: server-edge (default) → server-sandbox → governed client tier.
   Placement-extended profiles (`STRICT_PLACEMENT` / `BALANCED_PLACEMENT` / `TRUSTED_PLACEMENT`)
   carry `clientExecution` **default `'deny'`** — client execution is opt-in plus detected, never
   assumed.
8. **The MCP-Apps projection hook (025).** `projectMcpApp` lowers the SAME plan to a `ui://`
   resource (`MCP_APP_MIME`), with `deriveCsp` (fail-closed — `CspDerivationError`),
   `decideVisibility`, and `wireTools`. The full `ProtocolPoint` plugin is `@ever-zero/proto-mcp-apps`,
   which reuses this hook.
9. **The self-healing Tier-3 loop (029).** `createHealController` is the render-side bounded retry:
   re-prompt with the exact compile/validate/load error, escalate, and on exhaustion fall back to the
   kit's safe template (`createKitFallbackSeam`) — never broken code.
10. **The output-mode seam (018).** `resolveOutputMode` / `hydrationFor` map site / app / mobile (+
    app sub-modes) to hydration levels; `createSiteRendererPlugin` (zero islands) and
    `createAppIslandsRendererPlugin` (content-addressed `ever-island:` module ids via
    `synthesizeIslandModuleId`) register on `createRendererRegistry`.
11. **Registry-backed lower on a REAL boot (018 FR-010, prereq for 004/018 targets).** The value bound
    under `RenderEngineRef` (`createKitHtmlEngine`, used by `createKitHtmlPlugin`) now implements BOTH
    seams at once: @ever-zero/core's loose `RenderEngine {render?, schema?}` (the kernel provider-token
    shape — byte-identical to before on the site/project path) AND the runtime's richer
    `{ kitVersion, project, lower }` view. Because it exposes `lower`, the runtime's project stage
    drives the author's `output:` mode through this kit's renderer REGISTRY on a real `0 dev`/`0 build`
    boot — not only in tests. `createKitHtmlPlugin({ renderers, rendererRegistry, logger })` is
    additive: inject opt-in `RendererPlugin`s for `app:rsc` (React/RSC) or `mobile` against the SAME
    registry with NO core/kernel change (OSS default stays inert-HTML/Solid; extra targets are
    opt-in). **WARN-ON-FALLBACK (FR-014):** when a route resolves a kit mode/subMode with no registered
    renderer, the engine emits a clear warning via `logger` (defaults to `console`) and falls back to
    the inert `project` lowering — so `app:rsc`/`mobile` without a renderer is honest, never a silent
    degradation, and the serve path NEVER throws (a misbehaving log sink is guarded).

## Use it

```ts
import { defineCatalog, validatePlan, renderHtml, createRenderKit } from "@ever-zero/kit-html";
import { z } from "zod";

const catalog = defineCatalog({
  id: "site.kit",
  version: "1.0.0",
  components: {
    Hero: { name: "Hero", props: z.object({ title: z.string() }) },
    Button: { name: "Button", props: z.object({ title: z.string() }), interactive: true },
  },
  actions: { submit: { name: "submit", input: z.object({ title: z.string() }) } },
});

const plan = {
  root: {
    component: "Hero",
    props: { title: "Open roles" },
    children: [{
      component: "Button",
      props: { title: "Apply" },
      interactivity: [{ kind: "event", action: "submit" }],
    }],
  },
  catalogId: catalog.id,
  catalogVersion: catalog.version,
};

validatePlan(plan, catalog).ok;       // true — on-catalog, props pass

const { html, hydrate } = renderHtml(plan);
html.includes("<iframe");             // false — never (Constitution Principle 6)
html.includes("data-ever-island");    // true — only the marked Button is an island
hydrate.length;                       // 1

const kit = createRenderKit();        // { id: "kit-html", version: "1.0.0", renderInertHtml }
kit.renderInertHtml(plan);            // deterministic, self-contained inert <!doctype html>
```

## Safety invariants

- **No iframes, ever** (Constitution **Principle 6**, mirrored as the gate's
  `ABSOLUTE_FLOOR`): generated output ships as inert HTML hydrated by islands; iframes are never an
  isolation boundary on a surface Ever Zero controls.
- **Policy before execution** (also Principle 6): nothing executes until the policy gate clears —
  banned-pattern analysis, allowlists, budgets, SRI-pinned deps; spend caps are checked **before**
  any static work.
- **Deterministic projection** (Constitution **Principle 3**): `renderHtml`, `projectJson`,
  `buildGuardrail`, `createRenderKit().renderInertHtml`, and `synthesizeIslandModuleId` are all
  byte-reproducible for fixed input — pinnable as golden snapshots.
- **One plan, every audience** (Constitution **Principle 7**): HTML / JSON / Markdown / `ui://` are
  projections of the same validated plan, never separately authored artifacts.

## Honest seams (TODO-gated)

- **DONE (M2)** `src/policy/ast-analyze.ts` — the banned-pattern §58 check now runs a precise AST walk
  by default (`oxc-parser` if installed, else the `typescript` compiler API), with the regex scanner in
  `src/policy/analyze.ts` retained as the automatic fallback (and the fail-closed floor).
- `TODO(M2)` `src/catalog/prompt.ts` — guardrail prop introspection special-cases Zod shapes until a
  Standard-Schema-level describe surface is standardized.
- `TODO(M2)` `src/policy/placement.ts` — open `[NEEDS CLARIFICATION]` items: the `ever.yml` opt-in
  key shape, the sandbox-provider seam, and the Trusted-Types-unenforceable default.
- `TODO(M2)` `src/engine/heal.ts` — re-prompt error-detail minimum and escalation default await spec
  clarifications.
- `TODO(M-core)` `src/kit/render-kit.ts` — the structural `RenderKit` type moves to `@ever-zero/core`
  once canonicalized; resolving it removes the intentional duplication with `@ever-zero/proto-mcp-apps`.

## Boundaries (by design, not gaps)

- The MCP-Apps **`ProtocolPoint` plugin** (surface registration, `_meta.ui`, the live `ui/*` bridge)
  is `@ever-zero/proto-mcp-apps` — it delegates to this kit's lowering, never re-implements a renderer.
- The **Transformer** (Oxc) is a sibling seam downstream of the gate; this package decides
  *whether* and *where* code may run, not how it compiles.
- Alternative Layer-2 renderer runtimes are swappable plugins behind the render seam (spec
  `004-render-ir`); this kit is the default, not the only one.

## Develop

```bash
pnpm build       # tsc -p tsconfig.json → dist/
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run
pnpm test:watch  # vitest
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin` (workspace), `zod` `^3.25.0`.

## License

[Apache-2.0](../../../LICENSE).
