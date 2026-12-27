# @ever-zero/proto-mcp-apps

The **fourth projection** of an Ever Zero UI plan: lowers the *same* typed plan (§3, §58) to an **MCP Apps
`ui://` resource** (`text/html;profile=mcp-app`, [SEP-1865]) for agent **hosts** (Claude, ChatGPT,
Goose) — alongside the human HTML, the JSON/MCP, and the Markdown projections. It derives the
`_meta.ui` CSP/permissions from the **grounded** data the component reads (restrictive,
fail-closed) and wires tools via `_meta.ui.resourceUri` + `visibility`. Built on
[`@modelcontextprotocol/ext-apps`].

It is a swappable `ProtocolPoint` **contribution** (it accumulates beside `@ever-zero/mcp` /
`@ever-zero/rest` / `@ever-zero/llms-txt`, never replaces them) and a **post-MVP extension** (§36 Table 18),
selectable by token in `ever.yml` — never build-wired.

> **No-iframe scoping (Constitution Principle 6 / §9.4 *Scope*).** The no-iframe rule governs the
> **human** projection — the markup Ever Zero renders into a browser it controls. This projection emits
> an **inert** bundle a **foreign** host frames in its own sandbox per SEP-1865; Ever Zero adds **no**
> iframe to any surface it controls, and the human projection of the same plan is iframe-free and
> **unchanged** by installing this plugin.

## 1. Install + select (runtime, no rebuild)

```bash
0 add mcp-apps          # installs the package + appends a reviewable ever.yml selection diff
```

```yaml
# ever.yml
extensions:
  - mcp-apps            # switches on the MCP-Apps ProtocolPoint contribution
```

After boot, the surface is registered **alongside** the day-0 surfaces — none is disabled:

```ts
const protocols = runtime.registry.contributions(ProtocolPoint);
expect(protocols.map((p) => p.id)).toEqual(
  expect.arrayContaining(['mcp', 'rest', 'llms-txt', 'mcp-apps']),
);
```

The contribution mounts at the stable, conflict-checkable token path **`/mcp-apps`** (it answers an
agent-host resource request, not a crawlable URL), with `capabilities: ['read']`. The stable surface
id is exported as `MCP_APPS_SURFACE_ID` / `SURFACE_ID` (`'mcp-apps'`).

### Options (`ever.schema.json`) — fail-safe defaults

All knobs live in `ever.schema.json` and are set in `ever.yml`, never in code. The defaults are
conservative (fail-safe); several carry open `[NEEDS CLARIFICATION]` items routed to Governance (see
**Open items** below):

| Option             | Type / enum             | Default      | Meaning                                                                 |
| ------------------ | ----------------------- | ------------ | ---------------------------------------------------------------------- |
| `delivery`         | `'text' \| 'blob'`      | `text`       | inline string vs. base64 bundle on the `UiResource` (exactly one)      |
| `mutationApproval` | `'host' \| 'host+ever'` | `host+ever`  | app-initiated mutation gate; `policy.run` always runs regardless        |
| `externalUiHosts`  | `string[]`              | `[]`         | host allowlist for external-URL `ui://` (governance); `[]` = none allowed = first-party-only |
| `failClosedCsp`    | `'deny' \| 'json-fallback'` | `deny`   | unresolvable origin → throw, never widen to `*`                         |

These ever.yml selections reach the built surface through `optionsFromEverConfig(config, seams?)`
(maps the validated ever.yml options into `ContributionOptions`) + `createMcpAppsPlugin(options)` (the
factory a host uses instead of the default export when it wants the knobs). The default export is
`createMcpAppsPlugin()` (fail-safe defaults, back-compat). `failClosedCsp: json-fallback` is honoured
end-to-end via the surface's `projectOrFallback(input)`, which returns `{ mode: 'json-fallback' }`
(emitting **no** `ui://` resource) instead of throwing when a grounded origin can't be resolved —
`project(input)` stays the throw-on-`deny` form. `externalUiHosts` enables `projectExternal` only when
the production `fetch`/DNS `resolve` seams are also injected (creds-free first-party-only otherwise).

### External-URL `ui://` (governance)

A `ui://` resource may reference an **external URL** whose HTML the server fetches — but **only** when
its host is on the `externalUiHosts` allowlist (default `[]` = none = today's first-party-only
behaviour; off-allowlist degrades to the inline bundle). It is **secure by default**:

- **Allowlist gate** (`src/external-ui/host-allowlist.ts`): exact host or `.suffix` sub-domain; no
  wildcard; case-insensitive.
- **SSRF guard** (`src/external-ui/ssrf-guard.ts`): http(s) only; blocks any host resolving to a
  private/internal/loopback/link-local/metadata IP (e.g. `127.0.0.1`, `10/8`, `169.254.169.254`,
  `::1`, `fc00::/7`) — a DNS-rebinding backstop behind the host gate.
- **§58 sanitiser** (`src/external-ui/sanitize-html.ts`): the fetched bytes are **untrusted**
  (Principle 5); they pass the **same** inert / no-iframe gate as any projected UI (Principle 6 /
  FR-015) and are **proven inert** before emission — never raw external HTML, never an `<iframe>`.
- **Determinism**: the fetched-and-sanitised content's hash is folded into the `ui://` URI + cache key
  so a changed external resource invalidates (FR-012).

The fetcher + DNS resolver are **injected seams** (`ExternalUiDeps`) — creds-free, no implicit network;
use `projectMcpAppExternal(input, { external })` or `surface.projectExternal(input)`.

## 2. Project a route's plan to a `ui://` resource

The projection lowers the **same** plan the human HTML comes from — no second artifact.

```ts
import { projectMcpApp } from '@ever-zero/proto-mcp-apps';

const resource = projectMcpApp({ plan, grounding, kit, seed });

resource.uri.startsWith('ui://');                  // true
resource.mimeType;                                 // 'text/html;profile=mcp-app'
resource.text ?? resource.blob;                    // inline (text) or base64 (blob) — exactly one
```

`projectMcpApp` accepts an **optional** second argument `ProjectOptions` (both fields deterministic,
host-agnostic):

```ts
import type { ProjectOptions } from '@ever-zero/proto-mcp-apps';

projectMcpApp(
  { plan, grounding, kit, seed },
  {
    delivery: 'blob',                              // 'text' (default, inline) | 'blob' (base64)
    display: { border: true, preferredSize: { w: 480, h: 320 } },
  },
);
```

- `delivery` selects how the self-contained HTML rides on the resource — `text` (default) inlines it,
  `blob` carries it base64. **Exactly one** of `resource.text` / `resource.blob` is ever present
  (`exactOptionalPropertyTypes` keeps the unused key absent, not `undefined`, so two projections of
  the same plan stay byte-identical).
- `display` is attached to `_meta.ui.display` **only when a real preference exists** — passing `{}`
  (or omitting `display`) emits no `display` key at all (determinism).

## 3. `_meta.ui.csp` is **derived** from the grounded data (restrictive, fail-closed)

The four CSP axes are computed strictly from the origins the component reads when grounded — never
wider, never `*`. Un-needed axes default to empty (restrictive).

```ts
resource._meta.ui.csp.connectDomains;   // ['api.acme.test', 'data.acme.test']  -> connect-src
resource._meta.ui.csp.resourceDomains;  // ['img.acme.test']                    -> img/script/style/font/media-src
resource._meta.ui.csp.frameDomains;     // []  (restrictive default)            -> frame-src
resource._meta.ui.csp.baseUriDomains;   // []  (restrictive default)            -> base-uri
```

**Fail-closed:** a source whose origin can't be resolved throws rather than widen the allow-list:

```ts
projectMcpApp({ plan: unresolvableSourcePlan, grounding, kit, seed }); // throws FailClosedCspError
```

## 4. Permissions are empty unless declared

```ts
resource._meta.ui.permissions;          // []  (the component declared no capability)
// a component that declares clipboard-write -> ['clipboard-write']
```

## 5. Wire tools — current form + visibility policy

| Tool nature        | `visibility`        | host approval | app-callable? |
| ------------------ | ------------------- | ------------- | ------------- |
| read (`mutates:0`) | `['model','app']`   | no            | yes           |
| mutate (`mutates:1`)| `['model','app']`  | **yes**       | yes (gated)   |
| `modelOnly`        | `['model']`         | no            | **no**        |

```ts
const wirings = surface.wireTools(resource, [readTool, mutateTool, modelOnlyTool]);
// each: { resourceUri: resource.uri, visibility }  — the CURRENT _meta.ui.resourceUri form.
// the deprecated _meta["ui/resourceUri"] form is NEVER emitted.
```

## 6. Human projection is unchanged — no iframe

```ts
const humanHtml = await renderHuman(plan, kit);
humanHtml.includes('<iframe');          // false — Ever Zero emits no iframe into a surface it controls
```

## 7. App-initiated `tools/call` routes through Ever Zero's grounding stack

```ts
await surface.handleAppCall({ tool: 'update_profile', args, hostApproved: true });
// runs through the SAME policy/grounding path a human/MCP request takes.
// hostApproved alone does NOT skip Ever Zero's grounding gate — host approval is additive.
```

A tool **lacking `"app"` visibility** (model-only, or simply un-wired) is rejected at this boundary
with an `AppVisibilityError` — never silently executed:

```ts
import { AppVisibilityError } from '@ever-zero/proto-mcp-apps';
// surface.handleAppCall({ tool: 'model_only_or_unknown', ... }) -> throws AppVisibilityError
```

**Mutation-approval policy (`mutationApproval`, additive seam).** For app-initiated *mutating* calls,
the surface honors the `mutationApproval` option (mirrors `ever.schema.json#mutationApproval`):

| `mutationApproval` | Meaning                                                         |
| ------------------ | -------------------------------------------------------------- |
| `host`             | host approval suffices (Ever Zero still grounds via `policy.run`)    |
| `host+ever`        | **(default)** Ever Zero adds its own gate on top of host approval   |

Either way, `policy.run` always runs — the grounding gate is never skipped. The stricter `host+ever`
ships as the fail-safe default pending Governance (Open item #1).

## 8. Pin the static bundle (determinism)

```ts
const a = projectMcpApp({ plan, grounding, kit, seed });
const b = projectMcpApp({ plan, grounding, kit, seed });
a.text === b.text;                      // byte-identical — pinnable golden snapshot
// the live ui/* handshake (session ids etc.) is NOT part of this bundle.
```

## 9. The render kit — reused, not re-implemented

The inert bundle is a **thin lowering** of the same plan, not a new renderer/IR (§36 Table 18
"reuses the render kit"). The concrete no-iframe lowering ships in **`@ever-zero/kit-html`**
(`createRenderKit()` → `renderInertHtml`) — the SAME server-side / signal-islands / CSP + Trusted
Types / Shadow-DOM stack that produces the human HTML:

```ts
import { createRenderKit } from '@ever-zero/kit-html';
const kit = createRenderKit();          // real no-iframe lowering — the delegate path wins

projectMcpApp({ plan, grounding, kit, seed });
```

When a kit omits `renderInertHtml` (a bare id/version-only kit, or a test stub), the projection emits
a deterministic, self-contained **inert fallback** document: the plan is inlined as inert JSON in a
non-executable `<script type="application/json">` (data, not code), with no `<script src>` to a
foreign origin and no inline executable script — so the projection never throws on a partial kit and
never ships executable code.

## 10. The live `ui/*` bridge — lazy, SEP-1865, never the legacy layer

The only live channel after the host frames the inert bundle is the standard `ui/*`
JSON-RPC-over-postMessage bridge, built on the **official** `@modelcontextprotocol/ext-apps`
(`new App()` / `await app.connect()`) — **never** the legacy `window.openai` compatibility layer.

```ts
import { connectAppBridge, BRIDGE_SURFACE } from '@ever-zero/proto-mcp-apps';

BRIDGE_SURFACE;                         // 'ext-apps' (never the legacy window.openai)
// runtime-only, inside a host-framed app:
// const app = await connectAppBridge({ autoResize: true, onToolInput: (input) => { /* … */ } });
```

`ext-apps` is loaded **lazily** at connect time, so producing the deterministic static bundle (the
cached artifact) does **not** require the library to be resolved — only the live, per-session bridge
does.

## 11. Safety + determinism guards (public exports)

The package exports the load-bearing guards directly so callers/tests can assert the invariants:

```ts
import {
  isSelfContained, containsIframe, assertNoIframe, IframeInControlledSurfaceError,
  assertNoWildcard, isAppCallable,
  assertCacheKeyConsistent, bundleCacheKey, cacheKeyParts, CacheKeyMismatchError,
} from '@ever-zero/proto-mcp-apps';

isSelfContained(resource.text!);        // true — no <script src> to a foreign origin
containsIframe(resource.text!);         // false — the bundle frames nothing; the host frames it
assertNoWildcard(resource._meta.ui.csp);// throws FailClosedCspError if any axis carries `*`
isAppCallable(['model', 'app']);        // true ;  isAppCallable(['model']) -> false
assertCacheKeyConsistent({ plan, grounding, kit, seed }); // throws CacheKeyMismatchError on drift
bundleCacheKey({ plan, grounding, kit, seed }).includes(grounding.intent); // true
```

`assertCacheKeyConsistent` is **opt-in/additive** — `bundleCacheKey` does not call it implicitly. The
grounding is authoritative for the cache key so all four projections share it; a plan whose own
`meta.intent` / `meta.dataVersion` disagrees with the grounding trips `CacheKeyMismatchError`.

## 12. Public API surface (named exports)

| Export | Kind | Purpose |
| ------ | ---- | ------- |
| `projectMcpApp`, `projectMcpAppOrFallback`, `ProjectOptions`, `ProjectionOutcome` | fn / fn / type / type | the FOURTH projection (`plan → ui://`) + its `failClosedCsp`-aware sibling + options/outcome |
| `buildMcpAppsSurface`, `mcpAppsContribution`, `ContributionOptions` | fn / fn / type | build the surface / the `ProtocolPoint` contribution / its options (`delivery`/`mutationApproval`/`failClosedCsp`/`external`) |
| `createMcpAppsPlugin`, `optionsFromEverConfig`, `McpAppsEverConfig` | fn / fn / type | the options-taking plugin factory + the ever.yml→options mapper + the raw config shape (FR-016/FR-017) |
| `decideVisibility`, `isAppCallable` | fn | the visibility policy + the app-callable predicate |
| `wireTools`, `toToolMeta` | fn | wire existing tools → `_meta.ui` (current form) |
| `buildMetaUi`, `buildMetaUiOrFallback`, `DisplayPrefs`, `MetaUiOutcome` | fn / fn / type / type | assemble `_meta.ui { csp, permissions, display? }` (+ the `failClosedCsp`-aware form) |
| `deriveCsp`, `assertNoWildcard`, `FailClosedCspError` | fn / fn / class | derive CSP from grounded data, fail-closed |
| `derivePermissions` | fn | least-authority permission derivation |
| `emitBundle`, `isSelfContained`, `Delivery`, `EmittedBundle` | fn / fn / type / type | emit the inert bundle (`text`/`blob`) |
| `bundleCacheKey`, `cacheKeyParts`, `assertCacheKeyConsistent`, `CacheKeyMismatchError`, `BundleCacheKeyParts` | fn / fn / fn / class / type | deterministic static-bundle cache key |
| `assertNoIframe`, `containsIframe`, `IframeInControlledSurfaceError` | fn / fn / class | the no-iframe guard |
| `connectAppBridge`, `BRIDGE_SURFACE`, `ExtApp`, `AppBridgeOptions` | fn / const / type / type | the live `ui/*` bridge over `ext-apps` |
| `createAppCallbackHandler`, `AppVisibilityError`, `AppCallbackOptions`, `VisibilityLookup` | fn / class / type / type | route app callbacks through Ever Zero's grounding stack |
| `MCP_APP_MIME`, `MCP_APPS_SURFACE_ID`, `SURFACE_ID`, `VERSION` | const | the mime profile, the surface id, the package version |
| `default` (`createMcpAppsPlugin()`) | plugin | registers ONE contribution onto `ProtocolPoint` (fail-safe defaults; use `createMcpAppsPlugin(options)` for ever.yml knobs) |

Plus the shared domain types (`UiResource`, `UiMeta`, `CspAllowLists`, `Visibility`, `ToolUiWiring`,
`ToolNature`, `VisibilityDecision`, `McpAppsProjectionInput`, `AppToolCall`, `ToolResult`,
`PolicyRunner`, `SurfaceDeps`, `McpAppsSurface`, `McpAppsContribution`, `UIPlan`, `RenderKit`,
`GroundingContext`, `Tool`, `Permission`, `UiUri`, `McpAppMime`, `McpAppsSurfaceId`, …).

## Open items (routed to Governance)

`[NEEDS CLARIFICATION]` items are tracked as `TODO(M-clarify-*)` at their decision sites and in
`ever.schema.json` (see `docs/specs/025-mcp-apps-projection/research.md` "Open items"):

1. **Mutation-approval sufficiency** — does Ever Zero add its own confirmation beyond host approval?
   (`src/tools/visibility-policy.ts`, `src/bridge/app-callback.ts`; `ever.schema.json#mutationApproval`.)
2. **Cache-key boundary** vs. the `010` cache subsystem (`src/determinism/cache-key.ts`) — **RESOLVED**
   for the external-URL field (the fetched content hash is folded in); the `010` encoding is confirmed
   at integration.
3. **Fail-closed vs. JSON-fallback** CSP behavior (`src/meta-ui/derive-csp.ts`;
   `ever.schema.json#failClosedCsp`).
4. **External-URL `ui://` content** — **RESOLVED (governance):** supported NOW behind the
   `externalUiHosts` allowlist (default `[]` = first-party-only), with an SSRF guard + §58 sanitiser.
   See *External-URL `ui://`* above (`src/external-ui/*`, `src/project-ui-resource.ts`).
5. **MVP vs. post-MVP placement** — this package ships as the first **post-MVP extension** per §36
   Table 18.

## Develop

```bash
pnpm build       # tsc -p tsconfig.json        → dist/ (index.d.ts is the published types entry)
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run                  (test/*.test.ts)
pnpm test:watch  # vitest
```

Strict TypeScript with `exactOptionalPropertyTypes` (so the absent-vs-undefined distinction on
`text`/`blob`/`display` is type-load-bearing). Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`,
`@modelcontextprotocol/ext-apps` (`^1.7.0`).

---

Design refs: §3, §4, §9.4 *Scope*, §36 (Table 18 + "The MCP-Apps projection"), §72, §75.3,
Appendix item 7 (SEP-1865). Spec: `docs/specs/025-mcp-apps-projection/`.

[SEP-1865]: https://modelcontextprotocol.io/
[`@modelcontextprotocol/ext-apps`]: https://www.npmjs.com/package/@modelcontextprotocol/ext-apps
