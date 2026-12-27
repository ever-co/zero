# Quickstart: Output modes: site / app / mobile

**Feature**: `018-output-modes` · **Spec**: ./spec.md · **Plan**: ./plan.md

How a developer exercises and verifies this feature once built. Grounded in §61
(Table 32), §46 (Listing 17), Appendix L. Commands are illustrative of the intended
surface; exact CLI/script names follow the repo's task runner.

> **As-shipped note (2026-06).** The `ever render …` / `ever render-modes` / `ever eval golden`
> commands below are illustrative of the *intended* CLI surface and are **not yet wired** (see
> research.md "Known gaps / follow-ups"). The output-mode seam is real today and exercised by the
> vitest suite at `packages/plugins/kit-html/src/__tests__/kit-html.test.ts` (the
> `output-mode lowering (site / app / mobile)` describe block, `[Acceptance 8]`). To verify each
> behavior now, run `pnpm --filter @ever-zero/kit-html test` and read the corresponding assertions, or
> call the exported factories directly:
> `import { createRenderer, createSiteRendererPlugin, createAppIslandsRendererPlugin,`
> `resolveOutputMode, hydrationFor, createRendererRegistry } from '@ever-zero/kit-html'`.
> The concrete `RenderKit` lowering a reuser delegates to (FR-019, **now shipped**) is also exported:
> `import { createRenderKit, renderInertDataFallback, KIT_HTML_INERT_PLAN_ID, KIT_HTML_UI_BRIDGE_BOOT } from '@ever-zero/kit-html'`.

---

## Prerequisites

- Node ≥ 24 (Appendix L Table 34).
- An Ever Zero project with an `ever.yml` and at least one route whose UI plan (json-render IR)
  marks some nodes interactive.
- First-party renderer plugins available: `kit-html` (`site`),
  `render-islands-solid` (`app`/islands, default), `render-rsc-react` (`app`/rsc),
  `mobile-capacitor` (`mobile`).
  - *As-shipped:* `site` and `app`/islands both ship **inside `@ever-zero/kit-html`** via
    `createSiteRendererPlugin()` / `createAppIslandsRendererPlugin()`. `render-rsc-react` and
    `mobile-capacitor` are **not yet published** — `app`/rsc and `mobile` are seam-only today
    (resolvable tokens + registry support; FR-014 lights them up later).

---

## 1. Verify `site` — static HTML, zero islands (FR-004, Scenario 1)

In `ever.yml`:

```yaml
output: site
```

Serve a route and assert:
- Response is **static HTML** with **zero** interactive islands hydrated (SSR projection,
  Tier-0/1).
- The HTML projection is indexable / crawlable (FR-012).
- The underlying UI plan (IR) is the same one that any other mode would lower.

```bash
# pseudo
ever render /pricing --assert islands==0 --assert html.indexable==true
```

---

## 2. Verify `app` (islands, default) — selective hydration (FR-005, Scenario 2)

Switch the project (or just the route) to `app`:

```yaml
output: app          # default sub-mode = islands (Solid)
```

Assert:
- Response is **server-rendered HTML** plus hydrated islands.
- Only the nodes the plan **marks interactive** hydrate — not the whole page (NFR-006).
- The default islands renderer (Solid) is used (Appendix L Table 36).

```bash
ever render /dashboard --assert islands=="plan.interactiveNodes" --renderer solid
```

---

## 3. Verify "switching mode changes no facts" (FR-008, Scenario 3)

With the **same** data, kit, and route definition, flip `site` → `app`:

```bash
git diff -- data/        # MUST be empty: no facts changed, no route re-authored
ever render /dashboard --mode site  --emit ir > ir-site.json
ever render /dashboard --mode app   --emit ir > ir-app.json
diff ir-site.json ir-app.json        # SAME IR; only the lowering/hydration differs
```

Expect: identical IR; the only differences are which renderer lowers it and how much hydrates.

---

## 4. Verify per-route override (FR-003, Scenario 4)

```yaml
output: site                 # global
routes:
  /dashboard: { output: app }  # one route overrides
```

Assert: `/dashboard` lowers as `app`; every other route lowers as `site`.
(Precedence/compatibility edge cases remain `[NEEDS CLARIFICATION: Q3]`.)

---

## 5. Verify `mobile` (wrap) — native shell, identical IR (FR-006, Scenario 5)

```yaml
output: mobile
```

Build and assert:
- The web build is wrapped in a **Capacitor** native shell (the pragmatic first path).
- The underlying UI plan is **identical** to the web output.

```bash
ever build --mode mobile --assert shell.kind==capacitor --assert ir.equals(web)
```

---

## 6. Register a new renderer — no core change (FR-009, Scenario 6)

Add a renderer as a plugin that provides `RendererRef` for a target token, registered against
the render-kit extension point (§32/§48). Select it via configuration; confirm the target
becomes available **without** editing Ever Zero core.

```ts
// @ever-zero/plugin-my-renderer  (DESIGN-TIME shorthand — see as-shipped note below)
import { RendererRef, definePlugin } from '@ever-zero/plugin';
export default definePlugin({
  name: '@ever-zero/plugin-my-renderer',
  provides: [{ ref: RendererRef, impl: myRenderer }],   // mode + maturity declared on impl
});
```

```bash
ever plugins add @ever-zero/plugin-my-renderer
git grep -n "myRenderer" packages/   # expect: NO hits in core (FR-009)
```

> **As-shipped:** the foundation does not export a `RendererRef` provider token. A renderer plugin
> instead implements the `RendererPlugin` interface (from `@ever-zero/kit-html`) and is added to a
> `RendererRegistry` via `createRendererRegistry().register(plugin)`; the registry enforces "one wins
> per `(mode, subMode)`" (FR-016). A kit/runtime that hosts renderers binds the foundation's real
> `RenderEngineRef` provider + `RenderKitPoint` extension point. The FR-009 guarantee holds either
> way — a new target is added by registering a plugin, with no edit to the kernel/foundation core:
>
> ```ts
> import { createRendererRegistry, type RendererPlugin } from '@ever-zero/kit-html';
> const registry = createRendererRegistry();
> registry.register(myRenderer satisfies RendererPlugin);   // mode + subMode? + hydration + maturity + lower()
> registry.lookup('app', 'islands');                        // exact, then bare-mode fallback
> ```

---

## 7. Verify bi-modal projection holds across modes (FR-011, Scenario 7)

For any mode, request the same route as a human and as an agent:

```bash
curl /jobs -H 'Accept: text/html'      # human surface
curl /jobs -H 'Accept: text/markdown'  # agent (read) surface
curl /jobs -H 'Accept: application/json'  # agent (act) surface  (also MCP)
```

Assert all three derive from the **same plan** — no separately authored artifacts.

---

## 8. Verify stable/crawlable URLs across modes (FR-012, Scenario 8)

Lower the same route as `site` and as `app`; assert the URL is the same stable, addressable,
shareable, crawlable resource and the HTML projection stays indexable in both.

---

## 9. Verify maturity status is author-visible (FR-013)

```bash
ever render-modes --status
# site            mvp
# app (islands)   mvp
# app (rsc)       mvp
# mobile (wrap)   pragmatic-first
# mobile (native) first-class | experimental
# wasm-island     experimental
```

> **As-shipped:** the `render-modes --status` CLI is not implemented yet (research.md Known gaps #4).
> Each shipped renderer already declares its `maturity` on the `RendererPlugin` impl
> (`createSiteRendererPlugin().maturity === 'mvp'`, `createAppIslandsRendererPlugin().maturity === 'mvp'`),
> so the listing is derivable from the registry today; surfacing it through the CLI is the follow-up.

---

## 10. Determinism gate (NFR-001, Constitution §3)

For a fixed `(intent, data-version, seed)`, the lowered output of each mode MUST match its
pinned golden snapshot:

```bash
ever eval golden --modes site,app,mobile   # all snapshots MUST match (deterministic output)
```

> **As-shipped:** the per-mode golden harness is not wired yet (research.md Known gaps #3). Per-input
> determinism is asserted today in the kit-html suite — e.g. `renderHtml(p).html === renderHtml(p).html`
> ("is deterministic for fixed input") and the `[Acceptance 8]` block showing `site` and `app` share
> the same HTML body while differing only in island count. Run `pnpm --filter @ever-zero/kit-html test`.

---

## 11. Verify the concrete `RenderKit` lowering — the day-0 fallback (FR-019, as-shipped)

The kit publishes a structural `RenderKit` a reuser (e.g. `@ever-zero/proto-mcp-apps`'s `emitBundle`)
delegates to, so a reuser never re-implements a renderer (CON-001; §36 "reuses the render kit"). This
closed the previously-deferred `TODO(M-render-kit)` "day-0 fallback" placeholder.

```ts
import { createRenderKit, renderInertDataFallback, KIT_HTML_INERT_PLAN_ID } from '@ever-zero/kit-html';

// (a) Default lowering: the REAL no-iframe render stack, wrapped as a self-contained inert document.
const kit = createRenderKit();                       // { id:'kit-html', version:'1.0.0', renderInertHtml }
const doc = kit.renderInertHtml(plan);
//   → starts with <!doctype html>; contains data-ever-root; NO <iframe>, NO executable <script>;
//     deterministic (kit.renderInertHtml(plan) === kit.renderInertHtml(plan)).

// (b) Day-0 / bare-kit inert-DATA escape hatch (selectable through the SAME shape).
const dataKit = createRenderKit({ lowering: 'data-fallback' });
dataKit.renderInertHtml(plan) === renderInertDataFallback(plan);   // true
//   → carries the plan as inert JSON in <script type="application/json" id="ever-app-plan"> (no exec);
//     </script> can never break out (<, >, U+2028/U+2029 are \uXXXX-escaped); still iframe-free + deterministic.

// (c) A reuser's "delegate-if-present" rule resolves BOTH kit lowerings — no re-implementation:
const lowerLikeReuser = (k: { renderInertHtml?: (p: typeof plan) => string }) =>
  typeof k.renderInertHtml === 'function' ? k.renderInertHtml(plan) : '<reuser-fallback/>';
```

Verify now with `pnpm --filter @ever-zero/kit-html test` — see the `createRenderKit (§58/025)`,
`renderInertDataFallback (025)`, and `createRenderKit lowering: 'data-fallback' (025)` describe blocks.

---

## Open items to confirm before sign-off

Each maps to a `[NEEDS CLARIFICATION]` in the spec/research and MUST be resolved:

- Q1 experimental/unshipped target selected — refuse / warn / fall back?
- Q2 unrecognized `output` value — validation/error behavior.
- Q3 global ↔ per-route precedence + nesting compatibility.
- Q4 plan marks more interactivity than the mode supports.
- Q5 `app` sub-mode selection (islands default vs. rsc opt-in) key.
- Q6 mobile-wrap route/interactivity constraints.

Plus the shipped-vs-seam-only follow-ups in research.md "Known gaps / follow-ups": ship
`render-rsc-react` + `mobile-capacitor`, wire the golden-snapshot harness, and add the
`render-modes --status` CLI.
