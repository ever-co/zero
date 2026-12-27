# Quickstart: Presentation: json-render IR, catalog & renderers

**Feature**: `004-render-ir` · **Spec**: ./spec.md · **Plan**: ./plan.md

How an Ever Zero framework developer exercises and verifies this feature once built. Each step maps to
the acceptance scenarios in the spec and is independently testable. Prereqs: Node ≥ 24, the `ever`
monorepo with `packages/render-engine` and `packages/plugins/kit-html` built.

> **Import-path alignment (as shipped — additive; the snippets below are kept as a conceptual sketch).**
> The whole feature ships in ONE package, **`@ever-zero/kit-html`** (`packages/plugins/kit-html`); there is
> no separate `@ever-zero/render-engine` package built, and the `@repo/*` names below are sketch aliases.
> Translate every import in this quickstart to `@ever-zero/kit-html`:
> - `@repo/render-engine` → `@ever-zero/kit-html` (e.g. `import { defineCatalog } from '@ever-zero/kit-html'`).
> - `RenderEngine()` → `createRenderEngine(catalog)` (binds the catalog once; then call
>   `engine.validate(plan)`, `engine.stream(chunks)`, `engine.repairOrFallback(plan)`,
>   `engine.project(plan, audience)` **without** a per-call `catalog` arg).
> - `@repo/plugin-kit-html` → `@ever-zero/kit-html` (`import { createRenderer } from '@ever-zero/kit-html'`;
>   `createRenderer().lower(plan, mode, kit?, options?)`).
> - `@repo/plugin-kit-react` → `@ever-zero/render-react` (SHIPPED, opt-in): the React renderer lowers the
>   SAME IR/catalog to an indexable HTML string for the `app:rsc` output sub-mode. It is a
>   `RendererPlugin` registered through kit-html's renderer registry (`createReactRendererPlugin()`),
>   NOT a bare `Renderer().lower(plan,'app')` factory — see step 5. React SSR-to-string works today;
>   full RSC is `maturity: "experimental"` (FR-013). `kit-lit` → not shipped yet (a follow-on plugin;
>   the swap *mechanism* is real — register a different renderer contribution; the catalog + IR are unchanged).
> - `@repo/plugin-render-a2ui` (step 11) → **deferred / not implemented** (FR-014 note). Keep the step
>   as the documented target shape.
> Two extra verifications the shipped code supports beyond the steps below: the **MCP-Apps host
> projection** (`import { projectMcpApp } from '@ever-zero/kit-html'`) and the **placement decider**
> (`import { createPlacementDecider, STRICT_PLACEMENT } from '@ever-zero/kit-html'`) — see steps 12–13.

---

## 1. Define a catalog (FR-001) — Scenario 1

```ts
import { defineCatalog } from '@repo/render-engine';
import { z } from 'zod';

export const catalog = defineCatalog({
  id: 'ever.kit.careers',
  version: '1.0.0',
  components: {
    Hero:    { name: 'Hero',    props: z.object({ title: z.string(), subtitle: z.string().optional() }) },
    JobsBoard:{ name: 'JobsBoard', interactive: true, props: z.object({ heading: z.string(), filterable: z.boolean().default(false) }) },
    JobCard: { name: 'JobCard', props: z.object({ title: z.string(), location: z.string(), href: z.string() }) },
  },
  actions: { filterJobs: { name: 'filterJobs', input: z.object({ query: z.string() }) } },
});
```

## 2. Derive the generation guardrail (FR-002) — Scenario 1

```ts
const guardrail = catalog.prompt();
// VERIFY: guardrail.text enumerates EXACTLY Hero, JobsBoard, JobCard and their typed props —
// and nothing outside the catalog. A component name not in the catalog must not appear.
```
**Expected**: `guardrail.text` lists only the three components and their props (NFR-001). This is the
constraint a decode backend would consume — the decode masking itself is out of scope here.

## 3. Validate an IR plan against the catalog (FR-004) — Scenario 2

```ts
import { RenderEngine } from '@repo/render-engine';
const engine = RenderEngine();

const ok  = engine.validate(validPlan, catalog);       // -> { ok: true, plan }
const bad = engine.validate(offCatalogPlan, catalog);  // -> { ok: false, reason: 'off-catalog' }
```
**Expected**: a plan whose node references `CarouselOfDoom` (not in the catalog) is **rejected**
(`ok: false`, `reason: 'off-catalog'`). A plan with a prop that fails the Zod schema rejects with
`reason: 'prop-invalid'`.

## 4. Lower to inert HTML via the default renderer `kit-html` (FR-009, FR-011) — Scenario 3

```ts
import { Renderer as KitHtml } from '@repo/plugin-kit-html';
const renderer = KitHtml();

const { html, hydrate } = renderer.lower(validPlan, 'app');
// VERIFY: html is inert (no <script> for non-interactive nodes, NO <iframe> anywhere).
// VERIFY: `hydrate` lists ONLY the nodes the plan marked interactive (JobsBoard) — islands model.
```
**Expected**: `html` contains no `<iframe>` (NFR-005); only `JobsBoard` is hydrated as a Solid signal
island; `Hero` and `JobCard` are static (FR-011, §61).

## 5. Swap the renderer to React — catalog & IR unchanged (FR-008, FR-010) — Scenario 4

The React renderer is the OPT-IN `@ever-zero/render-react` plugin. It is NOT a `renderer:` token swap: it
registers a `RendererPlugin` for the `app` output mode's `rsc` sub-mode through kit-html's renderer
registry, so selecting `output: app:rsc` lowers the SAME plan through React with no core change. Add the
plugin and select the sub-mode in `ever.yml`:
```yaml
render:
  engine: json-render        # RenderEngineRef — unchanged
output: app:rsc              # the sub-mode @ever-zero/render-react serves (Solid-islands `app` is the default)
```
```ts
import { reactRendererPlugin } from '@ever-zero/render-react';
// The React RendererPlugin fills kit-html's (mode:'app', subMode:'rsc') lowering seam. kit-html
// resolves it from the author's `output: app:rsc`; you can also drive it directly for a test:
const out = await reactRendererPlugin.lower({ plan: validPlan, /* mode/subMode bound by the plugin */ });
// SAME validPlan, SAME catalog vocabulary (Hero/Card/Button/List/Nav/Link/…).
```
**Expected**: the *same* `validPlan` lowers to a deterministic, indexable React-SSR HTML string; the
catalog, the IR, and route definitions are byte-identical. No re-planning (§58, §61). React SSR-to-string
works today; full RSC is `maturity: "experimental"` (FR-013). (`kit-lit` is a not-yet-shipped follow-on —
the swap mechanism is the same render-kit registration.)

## 6. Project the same plan to agents — JSON & Markdown (FR-012) — Scenario 5

```ts
const json = engine.project(validPlan, 'agent-json');      // e.g. an MCP tool result
const md   = engine.project(validPlan, 'agent-markdown');  // e.g. Accept: text/markdown
const html = engine.project(validPlan, 'human-html');
```
**Expected**: all three derive from the **one** validated plan without re-planning; human and agent
surfaces do not diverge (Constitution P7, NFR-002).

## 7. Stream a plan and heal on partial output (FR-006) — Scenario 6

```ts
for await (const snapshot of engine.stream(streamingChunks, catalog)) {
  // snapshot is a progressively more complete UIPlan
  render(snapshot); // a _partial JobsBoard renders its known fields (heading) without blocking
}
```
**Expected**: a JobsBoard that arrives with only `heading` renders that field; it does not block the
Hero above it; TTFB stays low (§60, NFR-007). A stream truncated mid-component leaves a useful page.

## 8. Repair / fallback on invalid IR (FR-005) — Scenario 7

```ts
const safe = engine.repairOrFallback(brokenPlan, catalog);
const html = engine.project(safe, 'human-html');
```
**Expected**: the user never sees a broken render — the plan is repaired, or the engine falls back to a
safe hand-written kit template. (Per-node vs whole-plan granularity is a [NEEDS CLARIFICATION] — see
research.md; test both once decided.)

## 9. Output modes (FR-013) — Scenario 8

```ts
renderer.lower(validPlan, 'site');   // static HTML, zero islands
renderer.lower(validPlan, 'app');    // HTML + hydrated islands
renderer.lower(validPlan, 'mobile'); // wrapped web app / native shell
```
**Expected**: the same plan lowers to each target; `site` vs `app` differ only by hydration level
(§61, Table 32).

## 10. Custom kit assets (FR-016) — Scenario / Edge case §58.1

Drop assets in the kit and pass them to `lower`:
```
.ever/kit/theme.json   .ever/kit/styles.css   .ever/kit/Hero.css   .ever/kit/effects.js
```
```ts
renderer.lower(validPlan, 'app', { theme, styles: [stylesCss, heroCss], effects: [effectsJs] });
// VERIFY: output STILL validates against the catalog schemas; kitVersion = hash(catalog + assets).
```
**Expected**: assets theme the kit but do not break its constrained structure; changing `Hero.css`
changes `kitVersion` so the cache invalidates (NFR-006).

## 11. A2UI interop — boundary only (FR-014) — Scenario 9

```ts
import { A2UITranslator } from '@repo/plugin-render-a2ui';
const wire = A2UITranslator().toA2UI(validPlan); // ONLY at the interop boundary
```
**Expected**: A2UI translation happens at the boundary; the core IR remains json-render. The
`render-a2ui` plugin is NOT registered as a `RenderEngineRef` (NFR-003).

> **As shipped (additive):** the A2UI translator is **deferred — not implemented yet** (FR-014 note).
> The constraint already holds negatively (no A2UI anywhere in the core). This step is the target
> shape for when the boundary translator is built; today it is not runnable.

## 12. Placement is transparent to the renderer (v2, FR-018–FR-020) — Scenario 10/11

```ts
import { createPlacementDecider, STRICT_PLACEMENT, createRenderer } from '@ever-zero/kit-html';

// The renderer is placement-AGNOSTIC: the artifact is identical regardless of where it will run.
const r = createRenderer();
const artifact = r.lower(validPlan, 'app'); // no `placement` arg — same bytes for every placement

// The gate decides WHERE that cleared artifact runs (default-deny client execution):
const decider = createPlacementDecider();
const cleared = { ok: true, manifest: { generatedAt: '2026-01-01T00:00:00.000Z', deps: [] } };
const caps = { worker: true, webgpu: false, webllm: false, promptApi: false, trustedTypesEnforced: true };
const d = decider.decide(cleared, STRICT_PLACEMENT, caps, {
  routeId: '/careers', clientId: 'c1', optIn: { placement: 'auto', profile: 'strict' },
});
// VERIFY: d.placement === 'server-edge' (built-in profiles default-deny; client is opt-in).
```
**Expected**: the lowered artifact never changes with placement; `server-edge`≡server/edge,
`server-sandbox`≡vercel-sandbox, `client`≡governed-client; `client` is opt-in and never the
fallback-of-record; no `<iframe>` at any placement (NFR-005/NFR-010; spec 026 owns the runtimes).

## 13. MCP-Apps `ui://` projection — the fourth lowering (v2, FR-021–FR-023) — Scenario 12/13

```ts
import { projectMcpApp } from '@ever-zero/kit-html';

const res = projectMcpApp({
  plan: validPlan,                     // the SAME validated plan — no re-planning, same catalog
  grounding: {
    sources: { connect: ['https://api.acme.test'], resource: [], frame: [], baseUri: [] },
    declaredPermissions: [], dataVersion: 'git:abc1234', intent: 'careers.index',
  },
  seed: '0',
});
// VERIFY: res.mimeType === 'text/html;profile=mcp-app'; res.uri starts with 'ui://';
// res.text contains NO <iframe> (the foreign host frames it); res._meta.ui.csp is derived and never '*'.
```
**Expected**: the bundle derives from the one plan (reuses the human-path inert HTML), is deterministic
for a fixed `(intent, dataVersion, kit, seed)`, and fails closed on an unresolvable grounded origin
(`deriveCsp` throws `CspDerivationError`). The SEP-1865 registration is `@ever-zero/proto-mcp-apps` (spec 025).

---

## Verification checklist (maps to spec acceptance + Constitution Check)

- [ ] Guardrail enumerates exactly the catalog (step 2).
- [ ] Off-catalog node rejected; bad props rejected (step 3).
- [ ] Default lowering is inert HTML + Solid islands, **no iframe** (step 4).
- [ ] Renderer swap leaves catalog/IR/routes unchanged (step 5).
- [ ] One plan → HTML + JSON + Markdown, no re-planning (step 6).
- [ ] Streaming heals on partial; truncation stays useful (step 7).
- [ ] Invalid IR repaired or safe-template fallback (step 8).
- [ ] Output modes lower the same plan (step 9).
- [ ] Kit assets validate + participate in kitVersion (step 10).
- [ ] A2UI only at the boundary (step 11) — *as shipped: deferred; constraint holds negatively.*
- [ ] Golden-snapshot determinism: fixed `(intent, dataVersion, seed)` ⇒ identical projection (NFR-001).
- [ ] Only `json-render-adapter.ts` imports json-render; version pinned (FR-017, NFR-008) — *as shipped: MOOT; no json-render dependency exists (hand-rolled IR). Re-activates on adoption (FR-024).*
- [ ] (v2) Placement is transparent to the renderer; built-in profiles default-deny client exec (step 12; FR-018–FR-020, NFR-010).
- [ ] (v2) `projectMcpApp` lowers the one plan to a `ui://` `text/html;profile=mcp-app` bundle with no iframe + a fail-closed CSP (step 13; FR-021–FR-023, FR-025).
