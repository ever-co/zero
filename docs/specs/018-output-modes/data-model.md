# Phase 1 Data Model: Output modes: site / app / mobile

**Feature**: `018-output-modes` · **Spec**: ./spec.md · **Plan**: ./plan.md

Entities are configuration- and runtime-level constructs, not persisted facts beyond the
single `output` value in `ever.yml`. The **UI Plan (IR)** is *consumed* from the json-render-style
IR (§58) and is treated here as an opaque imported type — this feature does not define its schema
(Out of Scope). TS interfaces are illustrative of the contract, not final implementation.

> **As-shipped note (2026-06).** The illustrative `import type { UiPlan } from '@ever-zero/render'` below
> is design-time shorthand. In the realized MVP there is no standalone `@ever-zero/render` package: the IR
> type is `UIPlan` (capital "UI", feature 004-render-ir) defined in
> `packages/plugins/kit-html/src/ir/ir-types.ts`, and every entity below ships inside `@ever-zero/kit-html`
> (`src/output-mode/*` and `src/renderer/*`). The contract shapes match; only the package home and the
> `UiPlan`→`UIPlan` spelling differ. Two additive helpers shipped alongside these entities:
> `resolveOutputMode(global, override)` and `hydrationFor(mode, subMode?)` (see E1/E3, spec FR-015).

---

## E1 — OutputMode

The author-facing setting: *how interactive the output is*.

```ts
/** §61 Table 32; §46 Listing 17 — `output: 'site' | 'app' | 'mobile'`. */
type OutputMode = 'site' | 'app' | 'mobile';
```

| Field | Type | Rules |
|---|---|---|
| value | `OutputMode` | MUST be one of the recognized tokens. Default `site` (Table 32: "Site (default)"). Unrecognized value → `[NEEDS CLARIFICATION: Q2]`. |

Relationships: set globally on the project; overridable per `Route` (E5).

---

## E2 — AppSubMode (optional refinement of `app`)

```ts
/** Table 32 — two `app` rows: islands (Solid, default) vs. full/RSC (React). */
type AppSubMode = 'islands' | 'rsc';
```

| Field | Type | Rules |
|---|---|---|
| sub | `AppSubMode` | Applies only when `mode === 'app'`. Default `'islands'` (Solid; §61 "Solid first"). Selection mechanism for `'rsc'` → `[NEEDS CLARIFICATION: Q5]`. |

---

## E3 — HydrationLevel

The axis that distinguishes modes from the *same* plan (Key Entity in spec).

```ts
/**
 * §61: "A static page and a hydrated SPA are the same renderer at different
 * hydration levels … server-render everything, hydrate only the nodes the plan
 * marks interactive."
 */
type HydrationLevel =
  | 'none'             // site — zero islands (FR-004)
  | 'islands'          // app/islands — only plan-marked interactive nodes (FR-005, NFR-006)
  | 'full';            // app/rsc — hydrated React app + server components
```

Validation: `site` → `none`; `app`(islands) → `islands`; `app`(rsc) → `full`; `mobile` inherits
the web build's level (the IR is identical; §61).

As shipped, this validation table is realized by `hydrationFor(mode, subMode?)` in
`src/output-mode/output-mode.ts` (spec FR-015): `site → none`, `app → islands`, `app + 'rsc' → full`,
`mobile → none` (the kit-html web base it wraps is inert, so the wrap inherits `none` today).

---

## E4 — RendererPlugin / LoweringTarget

A plugin that lowers the UI Plan to a concrete target, registered against the render-kit
extension point as a `RendererRef` provider (§32/§48; §72.4).

```ts
// Design-time shorthand. As shipped: import type { UIPlan } from '../ir/ir-types.js' (inside @ever-zero/kit-html).
import type { UiPlan } from '@ever-zero/render';        // json-render-style JSON IR (§58) — opaque here

interface RendererPlugin {
  /** The output mode this renderer serves (one wins per mode/environment). */
  mode: OutputMode;
  /** Optional sub-mode for `app` (islands default | rsc opt-in). */
  subMode?: AppSubMode;
  /** Author-visible production-readiness (FR-013, §61 "Honest status"). */
  maturity: MaturityStatus;
  /** Hydration the target produces (E3). */
  hydration: HydrationLevel;
  /** Lower the one plan to this target. MUST be deterministic (NFR-001). */
  lower(input: LowerInput): LowerResult;
}

interface LowerInput {
  plan: UiPlan;                 // the one IR (FR-001) — never re-authored per mode (FR-007/008)
  route: ResolvedRoute;         // carries the effective mode (E5)
}

interface LowerResult {
  /** The indexable HTML projection (FR-012, NFR-004) — present for site & app. */
  html?: string;
  /** Island descriptors hydrated under the policy gate (NFR-007); empty for `site`. */
  islands?: IslandRef[];
  /** Native-shell package handle for `mobile` (Capacitor wrap, §61). */
  shell?: NativeShellArtifact;
}
```

| Field | Rules |
|---|---|
| mode | MUST match a recognized `OutputMode`. Exactly one provider wins per mode/environment (§32 provider semantics). |
| maturity | MUST be declared so the framework can surface it (FR-013). |
| lower() | MUST NOT introduce non-determinism (NFR-001); MUST NOT ship ungated generated code to the client or use iframes (NFR-007, Constitution §6). |

First-party instances (Appendix L Table 36; §61 Table 32):
`kit-html` (`site`), `render-islands-solid` (`app`/islands, default), `render-rsc-react`
(`app`/rsc), `mobile-capacitor` (`mobile`). FR-014 future targets (native Expo/RN, Wasm island)
register identically.

As shipped (2026-06): the `site` and `app`/islands instances are both produced **inside
`@ever-zero/kit-html`** by `createSiteRendererPlugin()` and `createAppIslandsRendererPlugin()` (in
`src/renderer/renderer.ts`), each declaring `maturity: 'mvp'`. The `render-rsc-react` and
`mobile-capacitor` packages are **not yet shipped** — `app`/rsc and `mobile` are seam-only
(resolvable tokens + registry support; FR-014 lights them up later). `IslandRef.moduleId` is the
deterministic synthetic `ever-island:<nodeId>` until the Oxc compile assigns the real id (FR-018,
`// TODO(M2)`). The registry that selects a plugin is `createRendererRegistry()` in
`src/output-mode/renderer-plugin.ts`: keys by `mode` or `mode:subMode`, exact match then bare-mode
fallback, `undefined` on miss (spec FR-016).

---

## E5 — Route (carries effective mode)

The addressable, crawlable URL resource and the unit at which per-route output resolves.

```ts
interface ResolvedRoute {
  url: string;                  // stable, addressable, shareable, crawlable (FR-012, §11)
  globalMode: OutputMode;       // from ever.yml
  override?: OutputMode;        // optional per-route override (FR-003, §46)
  effectiveMode: OutputMode;    // result of resolve() — D2
  subMode?: AppSubMode;
}
```

Validation / open rules:
- `effectiveMode = override ?? globalMode` is the *intended* rule, but precedence/compatibility
  for conflicting nesting is `[NEEDS CLARIFICATION: Q3]`.
- A plan that marks more interactivity than `effectiveMode` supports → `[NEEDS CLARIFICATION: Q4]`.

---

## E6 — MaturityStatus

Author-visible production-readiness of each target (Key Entity; FR-013; §61 Honest status).

```ts
type MaturityStatus =
  | 'mvp'              // site, app (islands & rsc) — MVP-grade
  | 'pragmatic-first' // mobile via Capacitor wrap — pragmatic first path
  | 'first-class'     // Expo / React Native native renderer (hardening)
  | 'experimental';   // web-stack-native runtimes (e.g. Lynx), Wasm island
```

---

## E7 — UI Plan (IR) — consumed, not defined

```ts
/**
 * §58 / §61 — the single framework-agnostic typed component tree the Agent emits:
 * nodes + per-node interactivity marks + data bindings (json-render JSON IR).
 * Owned by the render-layer feature; this feature only reads `interactivity` marks
 * to decide what hydrates. Defining its schema is OUT OF SCOPE.
 */
interface UiPlan {
  nodes: PlanNode[];
}
interface PlanNode {
  interactive?: boolean;        // the per-node mark that drives hydration (FR-005, E3)
  // …shape owned by §58
}
```

As-shipped (feature 004-render-ir, `src/ir/ir-types.ts`): the realized IR root is `UIPlan { root: UINode;
catalogId; catalogVersion; meta? }` and each `UINode` carries `interactivity?: InteractivityMark[]`
(`kind: 'signal'|'event'|'state'`, optional `action`) rather than a bare `interactive?: boolean`. The
lowering reads those marks to decide what hydrates (helpers `hasInteractivity`, `walk`,
`planNeedsHydration`). The illustrative shape above is design-time shorthand; the contract role — "the
plan carries per-node interactivity marks that drive hydration" — is unchanged.

---

## E8 — RenderKit (lowering producer) — as-shipped (FR-019)

The structural value the kit publishes for reusers to delegate to (§36 "reuses the render kit";
CON-001). Realized in `packages/plugins/kit-html/src/kit/render-kit.ts`; exported from the kit root.

```ts
/** The structural RenderKit a reuser (e.g. @ever-zero/proto-mcp-apps emitBundle) delegates to. */
interface RenderKit {
  readonly id: string;            // part of a reuser's determinism key (FR-012)
  readonly version: string;       // part of a reuser's determinism key (FR-012)
  /** Lower a plan to a self-contained INERT <!doctype html> document (iframe-free, no exec script). */
  readonly renderInertHtml: (plan: UIPlan) => string;
}

/** Which lowering renderInertHtml uses. Both kept; default reproduces prior behavior exactly. */
type RenderKitLowering = 'render' | 'data-fallback';

interface CreateRenderKitOptions {
  readonly id?: string;           // default "kit-html"
  readonly version?: string;      // default "1.0.0"
  readonly assets?: KitAssets;    // inert styles inlined by the "render" path (ignored by data-fallback)
  readonly lowering?: RenderKitLowering;  // default "render"
}

declare function createRenderKit(options?: CreateRenderKitOptions): RenderKit;
declare function renderInertDataFallback(plan: UIPlan): string; // the day-0 inert-DATA escape hatch
```

| Field / fn | Rules |
|---|---|
| `renderInertHtml` | MUST be deterministic (byte-reproducible) for a fixed plan (FR-012/NFR-002); MUST NOT produce an iframe or inline executable script (Constitution P6, §9.4 *Scope*; NFR-007); MUST be host-agnostic (no baked-in sandbox/`Permissions-Policy`/display-mode). |
| `lowering: 'render'` | DEFAULT — runs the full `renderHtml` no-iframe stack, then wraps it in a self-contained inert document with the `ui/*` bridge boot marker. |
| `lowering: 'data-fallback'` | The kit-owned **day-0 / bare-kit escape hatch** (`renderInertDataFallback`): a render-free document carrying the plan as inert JSON DATA in `<script type="application/json" id="ever-app-plan">` (`KIT_HTML_INERT_PLAN_ID`); `<`/`>`/U+2028/U+2029 are `\uXXXX`-escaped and keys stably ordered at every depth. |

Constants exported alongside: `KIT_HTML_INERT_PLAN_ID` (the inert-data `<script>` id) and
`KIT_HTML_UI_BRIDGE_BOOT` (the body bridge-boot marker). Residual `TODO(M-core)`: the `RenderKit` type
moves to `@ever-zero/core` once §58/019 publish a canonical version (no call-site change).

---

## Relationships (summary)

```
ever.yml.output ──(global)──┐
                            ├──► resolve() ──► ResolvedRoute.effectiveMode
Route.override ──(per-route)┘                         │
                                                      ▼
                                  renderer-registry.lookup(mode[, subMode])
                                                      │
                                                      ▼
                                   RendererPlugin.lower({ plan, route })
                                                      │
                                   ┌──────────────────┼───────────────────┐
                                 site               app                 mobile
                               (kit-html)   (islands Solid / rsc React)  (Capacitor wrap)
                                                      │
                                  same UiPlan, same data/kit/grounding/cache,
                                  same agent surfaces (FR-008, FR-011)
```
