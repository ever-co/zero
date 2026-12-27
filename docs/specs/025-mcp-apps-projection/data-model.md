# Data Model — MCP Apps / MCP-UI agent projection (`@ever-zero/proto-mcp-apps`)

**Feature**: `025-mcp-apps-projection` · **Plan**: ./plan.md · **Spec**: ./spec.md

The entities below are the projection's domain objects from §36 ("The MCP-Apps projection"
subsection + Table 18), §9.4 (*Scope*), §4 (trust model), and the SEP-1865 wire facts in the
research brief. Types are illustrative TypeScript — the
authoritative contract lives in `./contracts/mcp-apps-projection.contract.ts`. Every field traces
to a design-doc section, the research brief, or a spec requirement; nothing is invented.

---

## Entity overview & relationships

```
McpAppsProjectionInput { plan, grounding, kit }
        │  project(input)  (the FOURTH lowering of one plan — §36, Principle 7)
        ▼
UiResource { uri: "ui://…", mimeType: "text/html;profile=mcp-app", text?|blob?, _meta }
        │
        ├─ _meta.ui : UiMeta { csp, permissions, display? }
        │        ├─ csp : CspAllowLists   ◀── derived from grounding.sources (restrictive, fail-closed)
        │        └─ permissions : Permission[]  ◀── empty unless component declares a need
        │
        └─ (carried by the host) the live ui/* JSON-RPC-over-postMessage bridge  [per-session, NOT cached]

Tool (from @ever-zero/proto-mcp / the schema)  ──wired-by──> ToolUiWiring { resourceUri, visibility }
        VisibilityPolicy:  read → ["model","app"]   |   mutate → "app" + host approval   |   lacking "app" ⇒ not app-callable

McpAppsContribution  ──registers-at──> ProtocolPoint  (accumulates beside @ever-zero/proto-mcp/@ever-zero/proto-rest/@ever-zero/llms-txt — §72)
```

Projection summary (§36, §3 Appendix C.4):

| Projection | Audience | Output | Source |
|---|---|---|---|
| Human HTML | browser | inert HTML + signal islands | the plan |
| JSON / MCP | acting agents | MCP tool result / JSON | the plan |
| Markdown | reading agents | `text/markdown` | the plan |
| **MCP-Apps UI** (this feature) | agent **hosts** | `ui://` `text/html;profile=mcp-app` | the **same** plan |

---

## McpAppsProjectionInput

The input to the fourth projection: the already-planned UI plan plus its grounding and the kit
(FR-001). The plan is planned once and projected per format (Principle 7, §3); this feature adds
the agent-UI target.

```ts
interface McpAppsProjectionInput {
  /** The SAME typed UI plan that lowers to human HTML / JSON / Markdown (§3, §58). */
  plan: UIPlan;                 // structural seam in src/types.ts; owned by @ever-zero/core (004-render-ir) later
  /** What the plan was grounded against — the data sources/versions + origins it reads (§5, §27). */
  grounding: GroundingContext;  // drives CSP + permission derivation + the cache key
  /** The render kit the projection reuses to emit the inert bundle (§58, §36 "reuses the render kit"). */
  kit: RenderKit;               // concrete producer: @ever-zero/kit-html createRenderKit() (FR-018)
  /** Deterministic seed; with intent + data-version + kit it keys the cached static bundle (FR-012). */
  seed: string;
}
```

**Validation.**
- The `plan` MUST be the same plan object the other projections consume — no re-authored agent
  artifact (FR-001, Principle 7).
- `grounding` MUST enumerate the concrete origins the component reads, so CSP can be derived
  (FR-005). A source whose origin cannot be resolved triggers fail-closed CSP (edge case; D3).

---

## UiResource

The emitted MCP Apps resource (SEP-1865): a self-contained, inert `ui://` HTML document
(FR-002, FR-003).

```ts
interface UiResource {
  /** MUST start with the `ui://` scheme, e.g. "ui://acme/jobs-board" (FR-002). */
  uri: `ui://${string}`;
  /** MUST be exactly the MVP profile (FR-002). */
  mimeType: 'text/html;profile=mcp-app';
  /** Inline HTML (string). One of text|blob is present. */
  text?: string;
  /** Base64 HTML (binary). One of text|blob is present. */
  blob?: string;
  /** The MCP-Apps metadata block (FR-004). */
  _meta: { ui: UiMeta };
}
```

**Validation.**
- `uri` MUST begin with `ui://`; `mimeType` MUST equal `text/html;profile=mcp-app` (FR-002).
- Exactly one of `text` / `blob` carries the HTML (research brief).
- The HTML MUST be **self-contained and inert** — produced by the no-iframe stack so the only
  live surface after the host frames it is the `ui/*` bridge (FR-003, §9.4 *Scope*).
- The bundle MUST be **host-agnostic** — no host-specific sandbox assumptions baked in (NFR-007).
- For a fixed `(intent, data-version, kit, seed)` the bundle MUST be byte-identical (FR-012,
  NFR-002).

---

## UiMeta (`_meta.ui`)

The metadata the host reads to construct the CSP, the `Permissions-Policy`, and display behavior
(FR-004). Derived from grounded data; restrictive by default.

```ts
interface UiMeta {
  /** CSP allow-lists derived from the grounded data the component reads (FR-005, NFR-003). */
  csp: CspAllowLists;
  /** Device capabilities — EMPTY unless the component declares a need (FR-006). */
  permissions: Permission[];
  /** Optional border/display preferences permitted by the spec (FR-004). */
  display?: { border?: boolean; preferredSize?: { w?: number; h?: number } };
}

type Permission = 'camera' | 'microphone' | 'geolocation' | 'clipboard-write';
```

**Validation.**
- `csp` is **derived**, never hand-set to `*` or a permissive wildcard; restrictive defaults
  apply to every axis the component does not need (FR-005, NFR-003).
- `permissions` is `[]` unless the component declares a capability need (FR-006).

---

## CspAllowLists

The four derived CSP axes, each mapping to a CSP directive on the host side (FR-005, research
brief). Derived strictly from the data sources/origins the component reads when grounded.

```ts
interface CspAllowLists {
  /** -> connect-src : origins the app may fetch/XHR/WebSocket (the grounded data sources). */
  connectDomains: string[];
  /** -> img/script/style/font/media-src : static resource origins the component loads. */
  resourceDomains: string[];
  /** -> frame-src : origins the app may itself frame (usually empty — restrictive default). */
  frameDomains: string[];
  /** -> base-uri : permitted <base> origins (usually empty/self — restrictive default). */
  baseUriDomains: string[];
}
```

**Validation.**
- Each axis contains **only** origins the component actually reads when grounded (FR-005,
  NFR-003); an un-needed axis defaults to empty/restrictive.
- No axis may be widened to `*` or "any" (NFR-003).
- A source whose origin cannot be resolved at projection time → **fail closed** (the resource is
  omitted/denied, not emitted with a permissive CSP). [NEEDS CLARIFICATION: fail-closed vs.
  JSON-fallback — D3, spec edge case.]

---

## ToolUiWiring

The per-tool metadata the plugin emits to associate a tool with the projected app (FR-007,
FR-008). Wires existing tools (from `@ever-zero/proto-mcp` / the schema) to the `ui://` resource.

```ts
interface ToolUiWiring {
  /** CURRENT form — the ui:// URI of the associated resource. The deprecated
   *  `_meta["ui/resourceUri"]` form MUST NEVER be emitted (FR-007). */
  resourceUri: `ui://${string}`;
  /** Who may call the tool. Default ["model","app"]; a tool lacking "app" is NOT app-callable. */
  visibility: Visibility;
}

type Visibility = ['model'] | ['app'] | ['model', 'app'];
```

Emitted onto the tool as `_meta.ui = { resourceUri, visibility }` (never `_meta["ui/resourceUri"]`).

**Validation.**
- The wiring MUST use `_meta.ui.resourceUri`; the deprecated `_meta["ui/resourceUri"]` is
  forbidden (FR-007, research brief "removed pre-GA").
- `visibility` MUST follow the policy below; a tool lacking `"app"` MUST NOT be callable from the
  app surface (FR-008).

---

## VisibilityPolicy

The deterministic rule mapping a tool's nature to its `visibility` and approval requirement
(FR-008, §36).

```ts
interface ToolNature { mutates: boolean }

interface VisibilityDecision {
  visibility: Visibility;
  /** TRUE when the host MUST require explicit approval for a UI-initiated call (FR-008). */
  requiresHostApproval: boolean;
}

// policy:
//   read   (mutates=false) -> { visibility: ["model","app"], requiresHostApproval: false }
//   mutate (mutates=true)  -> { visibility: ["model","app"], requiresHostApproval: true }   // "app" gated by approval
//   a tool the author marks model-only -> { visibility: ["model"], requiresHostApproval: false }  // NOT app-callable
```

**Validation.**
- A **mutating** tool that is app-callable MUST carry `"app"` **and** `requiresHostApproval:
  true` (§36 "mutating tools require `\"app\"` plus host approval"; FR-008).
- App-initiated calls additionally route through Ever Zero's grounding/permission stack (FR-011) —
  host approval is **additive**, not a replacement. [NEEDS CLARIFICATION: a second Ever Zero
  confirmation? — D8.]
- A tool lacking `"app"` MUST be rejected at the app boundary, not silently executed (edge case).

---

## McpAppsContribution

The kernel `ProtocolPoint` contribution the plugin registers — it accumulates beside the other
protocol surfaces and is selectable by token in `ever.yml` (FR-009, §72; cf.
`009-interface-protocols`).

```ts
interface McpAppsContribution {
  /** Stable id for the surface, e.g. "mcp-apps" (the selectable token). */
  id: 'mcp-apps';
  /** Build the surface from the resolved deps (render kit, projector relay, policy stack). */
  build(deps: SurfaceDeps): McpAppsSurface;
}

interface McpAppsSurface {
  /** Project a route's plan to a ui:// resource (the fourth projection). */
  project(input: McpAppsProjectionInput): UiResource;
  /** Wire the schema's tools to a projected resource (resourceUri + visibility). */
  wireTools(resource: UiResource, tools: readonly Tool[]): ToolUiWiring[];
  /** Route an app-initiated tools/call over the ui/* bridge through Ever Zero's grounding stack (FR-011). */
  handleAppCall(call: AppToolCall): Promise<ToolResult>;
}

// IMPLEMENTED: the contribution is built via `buildMcpAppsSurface(deps, options?)` where
//   ContributionOptions = { delivery?: 'text' | 'blob'; mutationApproval?: 'host' | 'host+ever' }
// forwards the runtime-relevant ever.yml knobs (FR-017, FR-024). When `deps.project` (the projector
// relay's fourth target) is provided it IS used; otherwise the surface projects directly via
// `projectMcpApp` (the standalone/day-0 path). SurfaceDeps = { kit, project, policy }.
```

**Validation.**
- Registered as a **contribution** (accumulates; all protocols stay active), never a provider
  that replaces another surface (FR-009, FR-010, §72, Principle 8).
- Installing it MUST NOT disable the human HTML / JSON-MCP / Markdown projections (FR-010,
  acceptance #12).
- The plugin entry adapts this rich `{ id, build }` shape to the kernel's accumulated
  `ProtocolContribution { path, build }` (`path: '/mcp-apps'`, carrying `id` + `capabilities:
  ['read']`) so `contributions(ProtocolPoint).map(p => p.id)` includes `'mcp-apps'` (FR-026,
  acceptance #7).

---

## Implemented additive entities (FR-017…FR-026)

The following entities are shipped in `packages/plugins/proto-mcp-apps/src` on top of the core
domain model above. They are additive — they extend, never replace, the entities above.

### ContributionOptions / plugin options (`ever.schema.json`)

```ts
interface ContributionOptions {
  /** Bundle delivery: inline string (`text`) or base64 (`blob`). Default `text` (FR-017). */
  delivery?: 'text' | 'blob';
  /** App-mutation policy: `host` = host approval suffices; `host+ever` = Ever Zero adds its gate. Default `host+ever` (FR-024). */
  mutationApproval?: 'host' | 'host+ever';
}
// ever.schema.json additionally carries `externalUrl` (default false) and `failClosedCsp`
// (`deny` | `json-fallback`, default `deny`) — fail-safe defaults for open clarifications (NFR-009).
```

### ProjectOptions / DisplayPrefs

```ts
interface ProjectOptions {
  delivery?: 'text' | 'blob';
  display?: DisplayPrefs;        // attached to _meta.ui.display only when a real preference exists (FR-004)
}
interface DisplayPrefs { border?: boolean; preferredSize?: { w?: number; h?: number } }
// projectMcpApp(input: McpAppsProjectionInput, options?: ProjectOptions): UiResource
```

### App-bridge adapter (live ui/* channel — FR-025)

```ts
interface ExtApp {                         // the minimal SEP-1865 App surface the plugin drives
  connect(): Promise<void>;                // ui/initialize → … → ui/notifications/initialized
  onToolInput?(handler: (input: unknown) => void): void;
  autoResize?(): void;                     // SEP-1865 addition over window.openai
}
interface AppBridgeOptions { onToolInput?: (input: unknown) => void; autoResize?: boolean }
// connectAppBridge(options?): Promise<ExtApp>   // lazily import()s @modelcontextprotocol/ext-apps
// BRIDGE_SURFACE === 'ext-apps' (never the legacy window.openai)
```

**Validation.** `@modelcontextprotocol/ext-apps` is loaded **lazily** at connect time; the
deterministic static bundle is produced without it (NFR-002). The bridge is the ONLY live channel
(FR-013).

### Determinism guards

```ts
interface BundleCacheKeyParts { intent: string; dataVersion: string; kit: string; seed: string }
// cacheKeyParts(input): BundleCacheKeyParts     // intent/dataVersion from the AUTHORITATIVE grounding
// bundleCacheKey(input): string                 // length-prefixed join; session bridge excluded (NFR-002)
// assertCacheKeyConsistent(input): void         // opt-in; throws CacheKeyMismatchError when plan.meta
//                                               // disagrees with grounding (NFR-004)
```

### Safety guards (throwing / predicate)

| Guard | Kind | Invariant (FR/NFR) |
|---|---|---|
| `FailClosedCspError` + `assertNoWildcard(csp)` | throw | no CSP axis is `*`/empty/`any`; unresolvable origin denies (FR-005, FR-020, NFR-003) |
| `IframeInControlledSurfaceError` + `containsIframe` / `assertNoIframe` | throw / predicate | no `<iframe` in any Ever Zero-controlled surface (FR-015, NFR-001) |
| `AppVisibilityError` + `isAppCallable(visibility)` | throw / predicate | a tool lacking `"app"` (or unknown/un-wired) is rejected at the boundary (FR-008, FR-023) |
| `isSelfContained(html)` | predicate | no `<script src>` to a foreign origin (FR-003) |

---

## Cross-cutting validation rules (invariants)

1. **One plan, four projections (Principle 7, §36).** `project()` consumes the same `UIPlan` the
   other projections use; no separate agent artifact (FR-001).
2. **No iframe in Ever Zero-controlled surfaces (Principle 6, §9.4 *Scope*).** The plugin emits an
   inert bundle; the human projection of the same plan stays iframe-free and unchanged (FR-015,
   acceptance #9). The host's iframe is the host's sandbox.
3. **CSP = grounding (Principle 5, NFR-003).** `_meta.ui.csp` is derived from and never wider than
   the grounded sources; restrictive defaults + fail-closed (FR-005).
4. **Least authority (FR-006).** `permissions` empty unless declared.
5. **Current wiring form only (FR-007).** `_meta.ui.resourceUri`, never the deprecated
   `_meta["ui/resourceUri"]`.
6. **Mutating tools gated (FR-008).** `"app"` + host approval; lacking `"app"` ⇒ not app-callable.
7. **Grounded callbacks (FR-011).** App-initiated `tools/call` routes through Ever Zero's
   grounding/provenance/permission stack; host approval additive.
8. **Deterministic static bundle (Principle 3, FR-012).** Byte-identical for fixed
   `(intent, data-version, kit, seed)`; the per-session `ui/*` bridge is live and excluded from
   the cached artifact.
