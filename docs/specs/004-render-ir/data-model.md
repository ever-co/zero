# Phase 1 Data Model: Presentation: json-render IR, catalog & renderers

**Feature**: `004-render-ir` · **Spec**: ./spec.md · **Plan**: ./plan.md
Entities trace to spec "Key Entities" and the design doc (§58, §58.1, §60, §61, §72.4, Table 10). TS-ish interfaces are illustrative of shape, not a final API.

> **Implementation alignment (as shipped — additive; nothing below removed).** All entities ship in the single package `@ever-zero/kit-html` (`packages/plugins/kit-html`), not a separate `render-engine` package. Concrete deltas vs. the shapes below (each detailed inline at its entity):
> - `ComponentDef`/`ActionDef`/`Catalog`/`UINode`/`UIPlan`/`InteractivityMark`/`DataBinding` match the shipped types (the shipped versions add `readonly`; `ComponentDef` adds an optional `a11y`).
> - `Audience` ships as the **three-value** union exactly as below; the MCP-Apps host projection is a **separate `projectMcpApp` seam**, not a fourth `Audience`.
> - The validation result ships with a **third reason `'structural'`** plus an optional `detail` string.
> - The engine binds ONE catalog at construction, so its methods drop the per-call `catalog` arg (`validate(plan)`, `stream(chunks)`, `repairOrFallback(plan)`, `project(plan, audience)`), plus an async `validateAsync(plan)`.
> - **v2 entities (`Placement`, `Audience='agent-mcp-apps'`) the plan proposed adding here landed as separate seams instead** — see the new "v2 entities (as shipped)" section at the end.

---

## Entity overview & relationships

```
Catalog ──1:N──> ComponentDef ──1:1──> PropSchema (Zod / Standard Schema)
   │     ──1:N──> ActionDef
   │
   └── catalog.prompt() ──> GenerationGuardrail   (constrains generation; FR-002)

UIPlan (IR root) ──1:N (tree)──> UINode
   UINode ──refs──> ComponentDef.name      (MUST exist in Catalog; else REJECT — FR-004)
   UINode ──0:N──> InteractivityMark        (which nodes hydrate — FR-011)
   UINode ──0:N──> DataBinding

UIPlan ──validated-against──> Catalog        (before projection — FR-004)
UIPlan ──projected-to──> AudienceProjection  (HTML | JSON | Markdown — FR-012)
UIPlan ──lowered-by──> Renderer (RendererRef) ──to──> OutputMode (site|app|mobile — FR-013)

KitVersion = hash(Catalog + KitAssets)        (cache key — NFR-006)
A2UITranslation = ir-to-a2ui(UIPlan)           (boundary only — FR-014)
```

---

## Entities

### Catalog
The closed, typed set of permitted components and actions a kit author declares (FR-001). The contract for what the model may ever show.

```ts
interface Catalog {
  id: string;
  version: string;                       // participates in KitVersion (NFR-006)
  components: Record<string, ComponentDef>;
  actions: Record<string, ActionDef>;
  /** Derives the generation guardrail (FR-002). */
  prompt(): GenerationGuardrail;
}
```
**Validation**: component/action names are unique; every `ComponentDef.props` is a Standard Schema (Zod by default). An IR node referencing a name absent from `components` MUST be rejected (FR-004).

### ComponentDef
```ts
interface ComponentDef {
  name: string;
  props: StandardSchemaV1;               // typed prop schema (Zod via Standard Schema)
  interactive?: boolean;                 // may carry interactivity marks
  a11y?: A11yContract;                   // accessibility enforceable at catalog level (NFR-004)
  slots?: string[];                      // permitted child regions
}
```
**As shipped (additive):** matches `src/catalog/catalog.ts` (`StandardSchema<unknown>` typed `props`, optional `a11y` with `{ role?, requiredLabels? }`, optional `slots`); fields are `readonly`. `defineCatalog` additionally enforces `key === def.name`, rejects reserved keys (`__proto__`/`constructor`/`prototype`), and stores `components`/`actions` in frozen null-prototype maps so an inherited Object key can never resolve as on-catalog.

### ActionDef
```ts
interface ActionDef {
  name: string;
  input: StandardSchemaV1;               // typed action payload schema
}
```

### GenerationGuardrail
The constraint derived from the catalog (the `catalog.prompt()` output) that bounds generation to exactly the catalog's components and typed props (FR-002, NFR-001).
```ts
interface GenerationGuardrail {
  text: string;                          // prompt fragment enumerating permitted components + props
  catalogVersion: string;
  // NOTE: the decode-masking backend that consumes this is OUT OF SCOPE (spec).
}
```

### UIPlan (the IR)
The framework-independent, plain-JSON typed component tree the Agent emits — the single planning artifact projected to every audience (FR-003, FR-007). Streamable (FR-006).
```ts
interface UIPlan {
  root: UINode;
  catalogId: string;
  catalogVersion: string;
  meta?: { intent?: string; dataVersion?: string; seed?: string };  // determinism key (NFR-001)
}
```

### UINode
```ts
interface UINode {
  component: string;                     // MUST be a Catalog component name (FR-004)
  props: Record<string, unknown>;        // MUST validate against ComponentDef.props
  children?: UINode[];
  interactivity?: InteractivityMark[];   // only marked nodes hydrate (FR-011)
  bindings?: DataBinding[];
  /** streaming: a node may be incomplete; known fields still render (FR-006). */
  _partial?: boolean;
}
```

### InteractivityMark
Marks which nodes the renderer must hydrate (islands model — FR-011, §61).
```ts
interface InteractivityMark {
  kind: 'signal' | 'event' | 'state';
  action?: string;                       // references ActionDef.name when kind === 'event'
  // maps onto json-render's $state / watch primitives (§58)
}
```

### DataBinding
Binds a node prop to grounded data (content/connected source). This feature consumes bindings; grounding/provenance is the data layer.
```ts
interface DataBinding {
  prop: string;
  source: string;                        // reference into grounded data, not a raw model assertion
}
```

### OutputMode
The target a renderer lowers the one plan to (FR-013, §61, Table 32).
```ts
type OutputMode = 'site' | 'app' | 'mobile';
// site  -> static HTML, zero islands
// app   -> HTML + hydrated interactive Solid islands (default renderer) / RSC app (React)
// mobile-> web app wrapped (Capacitor) or native (Expo/RN) — behind the same RendererRef
```

### AudienceProjection
The per-format lowering of one plan (FR-012, §75.2, Constitution P7).
```ts
type Audience = 'human-html' | 'agent-json' | 'agent-markdown';
interface AudienceProjection {
  audience: Audience;
  body: string;                          // inert HTML | JSON | Markdown
}
```
**As shipped (additive):** this matches `src/ir/ir-types.ts` exactly — `Audience` is the three-value union and `project(plan, audience)` is exhaustive over it (an unknown audience throws). The MCP-Apps *host* projection (the "fourth projection") is **not** a fourth `Audience` value; it is the parallel `projectMcpApp(input): UiResource` seam (see "v2 entities (as shipped)").

### KitAssets
Optional kit-layer inputs that theme/enrich the kit (FR-016, §58.1). Versioned with the kit; data repo stays code-free.
```ts
interface KitAssets {
  theme?: Record<string, unknown>;       // theme.json design tokens
  styles?: string[];                     // styles.css + component-scoped *.css (e.g. Hero.css)
  effects?: string[];                    // effects.js — runs sandboxed, no ambient authority
  snippets?: Record<string, string>;     // markup snippets (e.g. JobsBoard.html)
}
```
**Validation**: presence is opt-in; output still validates against the catalog schemas; assets participate in `KitVersion` (NFR-006).

### KitVersion
```ts
interface KitVersion {
  hash: string;                          // hash(Catalog + KitAssets) — used as a cache key (NFR-006)
  catalogVersion: string;
}
```

### A2UITranslation (boundary only)
```ts
interface A2UITranslation {
  wire: unknown;                         // A2UI v0.9 payload — produced only at the interop boundary (FR-014)
}
// NEVER replaces UIPlan as the core IR (NFR-003).
```

---

## Lifecycle / state transitions

```
declare(Catalog)
  -> Catalog.prompt() => GenerationGuardrail          (FR-002)
Agent emits (streamed) => UIPlan'                       (possibly _partial nodes, FR-006)
  -> stream.parse+heal  => UIPlan (known fields)        (FR-006, NFR-007)
  -> validate(UIPlan, Catalog):
       valid    -> project(UIPlan, audience)            (FR-012)
       invalid  -> repair(UIPlan):
                     repaired -> project                (FR-005)
                     unrepairable -> safeTemplate()      (FR-005 — broken render never shipped)
project -> Renderer.lower(UIPlan, OutputMode)            (FR-013) | projectJson | projectMarkdown
optional: irToA2UI(UIPlan) at interop boundary           (FR-014)
```

**Validation rules (consolidated)**
- R1 — A `UINode.component` not in `Catalog.components` ⇒ **reject** (FR-004).
- R2 — `UINode.props` MUST validate against `ComponentDef.props` (Standard Schema) (FR-004).
- R3 — Only nodes carrying an `InteractivityMark` may be hydrated (FR-011).
- R4 — A `_partial` node renders its known fields; it MUST NOT block siblings (FR-006).
- R5 — Invalid plan ⇒ repair, then safe kit template; a broken render is never delivered (FR-005).
- R6 — `KitVersion` MUST change when `Catalog` or `KitAssets` change (NFR-006).
- R7 — The same validated `UIPlan` MUST be projectable to all three audiences without re-planning (FR-012).

**Open** — granularity of R5 (whole-plan vs per-node) and whether R1 may instead trigger a renderer-declared unsupported-component fallback are `[NEEDS CLARIFICATION]` (see research.md).

**Resolved as shipped (additive):**
- **R5 granularity** → node-level degradation first (prune off-catalog subtrees; mark prop-invalid non-partial nodes `_partial`; keep valid siblings), whole-plan `safeTemplate(catalog)` only when the root is unrepairable (`src/engine/repair.ts`).
- **R1 fallback** → the default renderer is renderer-portable (`supports()` returns `true`; any catalog component lowers to an inert `<section>`), so R1 stays a hard validation reject (off-catalog) in `validate`, while `repairOrFallback` prunes rather than rejecting. A per-component template registry is a follow-on (TODO M2).
- **Validation result shape** → ships with a third reason `'structural'` (e.g. a plan with no root, or a node with a non-string `component`) and an optional `detail` string, alongside the documented `'off-catalog'` and `'prop-invalid'`. The sync `validatePlan` defers async prop schemas to `validatePlanAsync`.

---

## v2 entities (as shipped) — execution placement (spec 026) + MCP-Apps projection (spec 025)

The plan proposed adding `Placement` and an `'agent-mcp-apps'` `Audience` value here; the code realized both as **separate seams** (stronger for placement; keeps `Audience` exhaustive). Recorded here so this data-model matches `@ever-zero/kit-html`.

### ExecutionPlacement (`src/policy/placement.ts`)
```ts
type ExecutionPlacement = 'server-edge' | 'server-sandbox' | 'client';
// maps 1:1 to spec vocabulary: server-edge≡server/edge, server-sandbox≡vercel-sandbox, client≡governed-client
type ClientBoundary = 'worker' | 'worker-quickjs' | 'worker-ses';   // present iff placement === 'client'; NEVER an iframe
```
The decision is made by `createPlacementDecider().decide(gatePass, profile, caps, req): PlacementDecision` over a gate-cleared `GatePass` — **not** a `lower(...)` argument. The renderer is placement-agnostic (it emits the same artifact at every placement, so FR-019/NFR-010 transparency holds trivially). `clientExecution` defaults to `'deny'` in every built-in profile (`STRICT/BALANCED/TRUSTED_PLACEMENT`); `client` is opt-in per route and never the fallback-of-record (the decider resolves to `server-edge` on deny / no-runtime / not-allowlisted / missing-boundary, emitting a `PlacementEvent`). Full placement shapes (`PlacementProfile`, `ClientRuntimeCapabilities`, `PlacementRequest`, `PlacementDecision`, `PlacementEvent`) are owned by spec 026.

### McpAppsProjection (`src/projection/mcp-apps.ts`)
```ts
const MCP_APP_MIME = 'text/html;profile=mcp-app';
interface McpAppsProjectionInput { plan: UIPlan; grounding: GroundingContext; kit?: KitAssets; seed: string }
interface UiResource {
  uri: `ui://${string}`;
  mimeType: typeof MCP_APP_MIME;
  text?: string; blob?: string;          // exactly one present; inert, NO <iframe>
  _meta: { ui: UiMeta };                 // derived CSP allow-lists + least-authority permissions
}
function projectMcpApp(input: McpAppsProjectionInput): UiResource   // the FOURTH lowering of one plan (FR-021–FR-023, FR-025)
```
Derives from the same validated `UIPlan` and catalog as the human/JSON/Markdown projections (no re-planning), reusing `renderHtml(plan, kit)`. `_meta.ui.csp` is derived from grounded origins and is **fail-closed** (`deriveCsp` throws `CspDerivationError` on an unresolvable origin; never widens to `*`). The SEP-1865 resource registration + live bridge are owned by `@ever-zero/proto-mcp-apps` (spec 025), which reuses this seam.

### Engine method signatures (as shipped — single bound catalog)
```ts
interface KitRenderEngine {                  // src/engine/render-engine.ts; createRenderEngine(catalog)
  readonly token: 'RenderEngineRef';
  readonly catalog: Catalog;                 // bound at construction
  validate(plan: UIPlan): ValidationResult;
  validateAsync(plan: UIPlan): Promise<ValidationResult>;
  stream(chunks: AsyncIterable<unknown>): AsyncIterable<UIPlan>;
  repairOrFallback(plan: UIPlan): UIPlan;
  project(plan: UIPlan, audience: Audience): AudienceProjection;
}
```
The catalog-agnostic contract sketch (`RenderEngine` with per-call `catalog` args) remains valid as the *shape* of the seam; the shipped engine simply captures the catalog once. The loose foundation `RenderEngine` capability (a single `render(ir, opts?)`) is satisfied by `asCoreRenderEngine(catalog)`, which validates → repairs-if-needed → projects.
