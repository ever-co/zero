# Feature Specification: MCP Apps / MCP-UI agent projection (`@ever-zero/proto-mcp-apps`)

**Feature Key**: `025-mcp-apps-projection` · **Product**: framework · **Status**: Implemented (aligned to shipped code) · **Design refs**: §36 (the interface layer — one schema, many protocols; Table 18 row `@ever-zero/proto-mcp-apps`; "The MCP-Apps projection" subsection; "The agent web, for free"), §9.4 (interactivity without iframes — the *Scope* paragraph that bounds the no-iframe rule to human output), §4 (landscape — "MCP Apps / MCP-UI"; "Security: generating and running code per request is dangerous" → the MCP Apps model; FAQ "How is this different from an MCP server that returns UI?"), §16b / §3 (the bi-modal web; the four-projection framing — "one plan, four projections", Appendix C.4 Listing 8a–8c), §72 (`proto-mcp-apps` ProtocolPoint contribution row), §58 (the render kit the projection reuses), Appendix item 7 (MCP Apps — interactive UI over MCP, SEP-1865). **Research brief**: the design (SEP-1865 / `@modelcontextprotocol/ext-apps` wire facts). **Constitution**: Principle 3 (deterministic output), 5 (no hallucinated facts — grounded), 6 (sandboxed execution — no iframes, ever), 7 (one source, every audience), 8 (everything swappable), 9 (plugins install at runtime).

## Summary

`@ever-zero/proto-mcp-apps` is a swappable protocol plugin that adds a **fourth projection** of an Ever Zero UI plan: alongside the human HTML projection, the JSON/MCP projection, and the Markdown projection, it lowers the *same* typed UI plan (§3, §58) to an **MCP Apps `ui://` resource** — a self-contained `text/html;profile=mcp-app` document (SEP-1865) — for **agent hosts** (Claude, ChatGPT, Goose). The plugin registers the `ui://` resource, derives its `_meta.ui` block (CSP allow-lists, permissions, border prefs) **from the grounded data the component actually reads** (restrictive by default), and wires tools to the resource via `_meta.ui.resourceUri` plus a `_meta.ui.visibility` policy (default `["model","app"]`; mutating tools require `"app"` plus host approval). It is built on `@modelcontextprotocol/ext-apps`.

The plugin does **not** change the human surface. The no-iframe rule (Constitution Principle 6 / §9.4) governs only the markup Ever Zero renders into a browser **it controls**; the agent projection emits a static, inert bundle that a **foreign** host frames and sandboxes in **its own** iframe per SEP-1865 — that host's iframe is the host's trust boundary, not Ever Zero's. Ever Zero's no-iframe stack (server-side execution, signal islands, CSP + Trusted Types) is exactly what makes the emitted bundle inert and safe to hand off; the only live surface is the standardized `ui/*` JSON-RPC-over-`postMessage` bridge. This feature is scoped to the single plugin package `packages/plugins/proto-mcp-apps`; the UI plan/render kit (`004`/`019`), the projector relay (§75.3), the human no-iframe runtime (§9.4 internals), and the day-0 protocols (`009`) are upstream dependencies, not in scope.

## User Scenarios & Testing

### Primary user story

As an Ever Zero site author whose site already serves humans (HTML) and agents (MCP tools/resources/REST/Markdown), I want to install `@ever-zero/proto-mcp-apps` so that an agent host can request my site's *real, grounded* UI components as a sandboxed MCP App — generated from the same plan that produces my human HTML — without me authoring a second front-end, and without weakening the no-iframe guarantee on my human pages or letting the projected app reach any data version it was not grounded against.

### Acceptance Scenarios

1. **Given** an Ever Zero UI plan that lowers to human HTML for a route, **When** the `@ever-zero/proto-mcp-apps` projection is asked for the agent surface of that plan, **Then** it emits a `ui://` resource whose `uri` begins with `ui://`, whose `mimeType` is exactly `text/html;profile=mcp-app`, and whose content is the self-contained HTML bundle carried in `text` (string) or `blob` (base64) — produced from the **same** plan, not a re-authored artifact.

2. **Given** a component in the plan that reads data only from data sources A and B (and loads images from host `img.acme.test`), **When** the projection derives `_meta.ui`, **Then** the `_meta.ui.csp` connect/resource/frame allow-lists contain **only** the hosts/origins corresponding to A, B, and `img.acme.test`, and nothing else — restrictive-by-default, derived from the grounded data the component actually reads.

3. **Given** a component that does **not** request any device capability, **When** the projection derives `_meta.ui`, **Then** `_meta.ui.permissions` is empty (no camera/microphone/geolocation/clipboard); a permission appears **only** when the component declares it needs it.

4. **Given** a read-only tool associated with the projected app, **When** the plugin wires it, **Then** the tool carries `_meta.ui.resourceUri` pointing at the app's `ui://` URI and a `_meta.ui.visibility` of `["model","app"]` (the default), so it is callable from both the model and the app.

5. **Given** a tool that **mutates** state, **When** the plugin wires it for the app, **Then** its `_meta.ui.visibility` includes `"app"` only under a policy that also requires host approval for the UI-initiated call; a tool **lacking** `"app"` in its visibility MUST NOT be callable from the app surface.

6. **Given** the deprecated metadata form `_meta["ui/resourceUri"]`, **When** the plugin emits tool/resource metadata, **Then** it uses the current `_meta.ui.resourceUri` shape and never the removed `_meta["ui/resourceUri"]` form.

7. **Given** the `@ever-zero/proto-mcp-apps` package is installed and selected in `ever.yml`, **When** the kernel boots, **Then** the plugin registers as a `ProtocolPoint` contribution (it accumulates alongside `@ever-zero/proto-mcp`, `@ever-zero/proto-rest`, `@ever-zero/llms-txt`) without editing the core and without disabling any other protocol surface (Principle 8, §36 Table 18).

8. **Given** an agent host renders the emitted bundle, **When** the app initializes, **Then** the only live channel is the standard `ui/*` JSON-RPC-over-`postMessage` bridge (`ui/initialize` → `McpUiInitializeResult` → `ui/notifications/initialized` → host pushes tool-input → tool-result), and the host — **not** Ever Zero — applies the iframe `sandbox` attribute and the `Permissions-Policy` derived from `_meta.ui.permissions`.

9. **Given** the human projection of the **same** route, **When** it is rendered into a browser Ever Zero controls, **Then** it contains **no** iframe and is unchanged by the presence of `@ever-zero/proto-mcp-apps` — the agent projection is a distinct target, not a regression of §9.4 (Principle 6).

10. **Given** the projected app calls back via `tools/call` with `"app"` visibility, **When** the call reaches Ever Zero, **Then** the action routes through Ever Zero's normal grounding/provenance/permission stack (the same one a human or MCP request uses) — host-side approval does not bypass Ever Zero's grounding (Principle 5). [NEEDS CLARIFICATION: whether host approval suffices or Ever Zero requires its own confirmation in addition — see Clarifications.]

11. **Given** a fixed `(intent, data-version, kit, seed)`, **When** the `ui://` bundle is projected twice, **Then** the emitted HTML bundle is byte-identical (deterministic, pinnable as a golden snapshot) — the *static bundle* is cacheable on the same keys as the human HTML; only the per-session `ui/*` bridge is live (Principle 3). [NEEDS CLARIFICATION: the exact cache-key boundary — static bundle cached vs. session bridge live — see Clarifications.]

12. **Given** an agent host that does **not** support MCP Apps, **When** that agent requests the route, **Then** it still receives the existing JSON/MCP or Markdown projection unchanged — the MCP-Apps projection is additive, never the only agent surface (§36, Principle 7).

### Edge Cases

- A component reads from a data source whose host cannot be resolved to a concrete origin at projection time — the `_meta.ui.csp` allow-list cannot be widened to "any"; the projection MUST fail closed (omit/deny) rather than emit a permissive CSP. [NEEDS CLARIFICATION: fail-closed vs. fall back to the JSON projection is not specified in the design doc.]
- A tool is referenced by the app but is **not** present in the host's tool list (or is filtered out by visibility) — the app MUST degrade gracefully; an app-initiated call to a tool lacking `"app"` visibility is rejected at the boundary, not silently executed.
- The plan needs a capability (e.g. clipboard-write) that the host's `Permissions-Policy` does not grant — the projection declares the permission in `_meta.ui.permissions`, but the host's denial is authoritative; Ever Zero MUST NOT assume the permission is available.
- The same plan is requested by two different hosts with different sandbox defaults (e.g. ChatGPT "skybridge" vs. Claude) — the emitted bundle and `_meta.ui` are host-agnostic; per-host sandbox/`Permissions-Policy` application is the host's job (the bundle MUST NOT hard-code one host's assumptions).
- A2UI is requested instead of MCP Apps — out of scope; A2UI remains a deferred optional interop adapter (§65.2). This plugin emits MCP Apps (SEP-1865) only.
- An external-URL component (content fetched from a third-party origin rather than inlined) — the projection MUST keep the bundle self-contained/inert per Ever Zero's grounding posture; [NEEDS CLARIFICATION: whether external-URL `ui://` content (MCP-UI legacy `<base>`-tag path) is supported in MVP or inline-only].

## Requirements

### Functional Requirements

- **FR-001**: The plugin MUST lower the **same** typed UI plan that produces the human HTML projection (§3, §58) to an MCP Apps `ui://` resource — it MUST NOT require or accept a separately authored agent-UI artifact (one source, every audience; Principle 7, §36).

- **FR-002**: The emitted resource's `uri` MUST begin with the `ui://` scheme and its `mimeType` MUST be exactly `text/html;profile=mcp-app` (the SEP-1865 MVP profile); the HTML MUST be carried in the resource's `text` (string) or `blob` (base64) field (research brief; §36).

- **FR-003**: The emitted HTML bundle MUST be **self-contained and inert** — produced by Ever Zero's no-iframe stack (server-side execution, signal islands, CSP + Trusted Types, Shadow-DOM encapsulation) so that the only live surface after the host frames it is the standardized `ui/*` JSON-RPC-over-`postMessage` bridge (§9.4 *Scope*; §36).

- **FR-004**: The plugin MUST attach a `_meta.ui` block to the resource carrying at least: a `csp` object (connect/resource/frame/base-uri domain allow-lists), an optional `permissions` array, and any border/display preferences permitted by the spec (research brief; §36).

- **FR-005**: The plugin MUST **derive** the `_meta.ui.csp` allow-lists from the data sources/origins the component **actually reads** when grounded — `connectDomains`→`connect-src`, `resourceDomains`→`img/script/style/font/media-src`, `frameDomains`→`frame-src`, `baseUriDomains`→`base-uri` — and MUST apply **restrictive defaults** for any axis the component does not need (restrictive-by-default; grounding posture mapped onto CSP; §36, Principle 5).

- **FR-006**: The plugin MUST populate `_meta.ui.permissions` **only** with capabilities (camera, microphone, geolocation, clipboard-write, …) the component declares it needs; absent a declared need, `permissions` MUST be empty (least authority; §36).

- **FR-007**: The plugin MUST associate a tool with its UI resource via `_meta.ui.resourceUri` (the current SEP-1865 form), and MUST NOT emit the removed deprecated form `_meta["ui/resourceUri"]` (research brief).

- **FR-008**: The plugin MUST set each tool's `_meta.ui.visibility` per a policy: default `["model","app"]` for read tools; a tool that mutates MUST include `"app"` only together with a host-approval requirement; a tool **lacking** `"app"` MUST NOT be callable from the app surface (research brief; §36 "mutating tools require `\"app\"` plus host approval").

- **FR-009**: The plugin MUST register as a **`ProtocolPoint` contribution** through the kernel (it accumulates beside `@ever-zero/proto-mcp`, `@ever-zero/proto-rest`, `@ever-zero/llms-txt`, and later `@ever-zero/proto-graphql`), selectable by token in `ever.yml`, never hard-wired into the build graph (§36 Table 18; §72; Principle 8, Principle 9).

- **FR-010**: The MCP-Apps projection MUST be **additive** — installing it MUST NOT disable, alter, or take precedence over the human HTML, JSON/MCP, or Markdown projections of the same plan; a host without MCP-Apps support still receives an existing agent projection (Principle 7; §36).

- **FR-011**: An app-initiated `tools/call` (an `"app"`-visible tool invoked over the `ui/*` bridge) MUST route through Ever Zero's **normal grounding/provenance/permission stack** — the same path a human or MCP request takes — so a UI-initiated action cannot present an ungrounded claim or bypass Ever Zero's permission checks (Principle 5; §27/§31 grounding/policy). Host-side approval is **in addition to**, not a replacement for, Ever Zero's grounding. [NEEDS CLARIFICATION — see Clarifications.]

- **FR-012**: For a fixed `(intent, data-version, kit, seed)`, the emitted `ui://` HTML **bundle** MUST be deterministic and pinnable as a golden snapshot — the static bundle MUST be cacheable on the same keys as the human HTML projection (§3, §10); only the per-session `ui/*` bridge is live and not cached (Principle 3; Principle 4). [NEEDS CLARIFICATION on the exact cache-key boundary — see Clarifications.]

- **FR-013**: The plugin MUST be built on `@modelcontextprotocol/ext-apps` (the official SEP-1865 extension library — `new App()` / `await app.connect()`), and MUST NOT depend on the legacy `window.openai` compatibility layer as its primary surface (research brief).

- **FR-014**: The plugin MUST honor the **trust model**: it never assumes the returned UI is trusted, it produces pre-declarable/reviewable HTML (the host MAY review before rendering), and every UI→host message crosses the auditable `ui/*` JSON-RPC channel — Ever Zero maps its grounding/CSP posture onto `_meta.ui` so the projected UI can reach only the data versions it was grounded against (§4 "MCP Apps model"; research brief).

- **FR-015**: The plugin MUST NOT emit an iframe into any surface **Ever Zero** controls. The host-mandated iframe is applied by the **foreign host** to the emitted bundle; the human projection of the same plan remains iframe-free and unchanged (Principle 6; §9.4 *Scope*; FR-003).

- **FR-016**: The plugin MUST declare least-privilege `needs` in its manifest (e.g. no broad network grant; the `ext-apps` library and the schema/kit it reads), and MUST reference any secret by name through a secrets provider, never inline in `ever.yml` (Principle 9).

> **Implemented, additive (FR-017 … FR-026).** The following requirements DOCUMENT seams the shipped `packages/plugins/proto-mcp-apps` adds on top of FR-001…FR-016. They are additive (new IDs, nothing renumbered) and keep the spec aligned with — and slightly ahead of — the code.

- **FR-017** *(delivery mode option)*: The projection MUST support BOTH inline (`text`) and base64 (`blob`) delivery of the self-contained bundle, selectable per projection and via the plugin's `ever.schema.json#delivery` option (default `text`); whichever mode is chosen, **exactly one** of `text`/`blob` is present and the other key MUST be **absent** (not `undefined`-valued) so two projections are byte-identical (`exactOptionalPropertyTypes`; FR-002, FR-012). The shipped `projectMcpApp(input, options?)` accepts `{ delivery, display }` and `emitBundle(plan, kit, delivery)` realizes the mode.

- **FR-018** *(concrete render kit; delegate-or-fallback)*: The projection MUST use the injected render kit's no-iframe lowering when present (`RenderKit.renderInertHtml(plan)` — the concrete producer is `@ever-zero/kit-html`'s `createRenderKit()`), and MUST fall back to a minimal, deterministic, self-contained **inert** document when a bare/partial kit omits `renderInertHtml` (the day-0 path). The fallback inlines the plan as inert DATA in a non-executable `<script type="application/json">` — never `<script src>` to a foreign origin and never inline executable code — so the only live surface after framing is the `ui/*` bridge (FR-003, §58). This is a permanent seam, not a stub: a reuser may inject an id/version-only kit (e.g. to key a cache) before its lowering is bound.

- **FR-019** *(inert-script data hardening)*: The day-0 fallback MUST neutralize markup-breakout characters in the embedded plan JSON — escaping `<`/`>` (so a `</script>` sequence can never close the inert data block early) and the U+2028/U+2029 line/paragraph separators — to `\uXXXX` escapes that still decode to valid JSON; the transform MUST be a pure, deterministic function (FR-003, FR-012, NFR-002).

- **FR-020** *(CSP host validation, defence-in-depth)*: CSP derivation MUST validate each grounded source against a conservative bare-host shape (labels of letters/digits/hyphens, optional `:port`, total ≤ 253 chars) and reject paths, whitespace, userinfo (`@`), exotic authorities, and scheme-only/empty values — failing closed. A full origin (`https://host[:port]`) is normalized to its bare `URL.host` (preserving an explicit non-default port) and re-validated. After derivation, an `assertNoWildcard(csp)` belt-and-braces guard MUST trip if any axis still carries `*`/empty/`any`/`*:*` (FR-005, NFR-003). De-duplication is order-preserving.

- **FR-021** *(deterministic `ui://` URI)*: The emitted `uri` MUST be a deterministic function of the grounding `intent` (slugified, lowercase, dash-separated; empty → `app`) plus a short stable suffix derived from the static-bundle cache key (FNV-1a 32-bit, 8 hex chars), so equal `(intent, data-version, kit, seed)` inputs key to the **same** `ui://…` URI and differing inputs differ — without leaking the raw key (FR-002, FR-012).

- **FR-022** *(cross-projection cache-key consistency guard)*: The plugin MUST expose an opt-in `assertCacheKeyConsistent(input)` that throws `CacheKeyMismatchError` when a plan's own `meta.intent`/`meta.dataVersion` disagrees with the **authoritative** grounding values that key the shared cache — surfacing a mis-wired projector that would cache under a key the human-HTML cache never looks up (NFR-004). The key derivation itself stays a pure function of grounding/seed/kit and does **not** call this implicitly (additive, behaviour unchanged).

- **FR-023** *(visibility-policy precedence + app-callability predicate)*: An author-marked `modelOnly` tool MUST stay off the app surface **regardless** of its mutation nature (`modelOnly` wins over `mutates`). The plugin MUST expose an `isAppCallable(visibility)` predicate (true iff the visibility tuple contains `"app"`) used by the callback boundary to reject non-app-callable and unknown/un-wired tools with `AppVisibilityError` (FR-008).

- **FR-024** *(mutation-approval policy knob)*: The app-callback router MUST accept a `mutationApproval` policy (`host` | `host+ever`, mirroring `ever.schema.json#mutationApproval`, default the stricter `host+ever`). Under **either** value the call ALWAYS routes through Ever Zero's grounding gate (`policy.run`); the knob only governs whether Ever Zero adds its own confirmation in addition to host approval — the fail-safe resolution of the FR-011 open question pending Governance (FR-011, FR-014).

- **FR-025** *(lazy `ext-apps` bridge adapter)*: The live `ui/*` bridge MUST be reachable via a thin adapter (`connectAppBridge(options)` → a connected `App`; `BRIDGE_SURFACE === 'ext-apps'`) that loads `@modelcontextprotocol/ext-apps` **lazily** at connect time (dynamic `import()`), so the deterministic static bundle (the cached artifact) can be produced **without** the live library resolved; the library is needed only to drive the per-session bridge at runtime (FR-013, NFR-002). The adapter exposes `onToolInput`/`autoResize` (SEP-1865 additions over `window.openai`).

- **FR-026** *(kernel `ProtocolPoint` adaptation)*: The plugin's `register(reg)` MUST add **one** MCP-Apps contribution to `ProtocolPoint`, adapting the rich `McpAppsContribution { id, build(deps) }` to the kernel's current accumulated `ProtocolContribution { path, build }` shape — using the stable discovery token `path: '/mcp-apps'` (the surface answers an agent-host resource request, not a crawlable HTTP mount) and carrying `id: 'mcp-apps'` + `capabilities: ['read']` alongside so `contributions(ProtocolPoint).map(p => p.id)` includes `'mcp-apps'` (acceptance #7). The adapter is a documented transitional seam (`TODO(M0)`): a plain pass-through once the kernel accumulates the typed `McpAppsContribution` directly (FR-009).

### Non-Functional Requirements & Constraints

- **NFR-001 (Constitution Principle 6 — no iframes, ever; scoped):** The no-iframe rule is **scoped to the human projection** (markup Ever Zero renders into a browser it controls). The agent projection emits an inert bundle a **foreign** host frames in its own sandbox per SEP-1865; this is honoring the host's contract on the host's surface, not introducing an iframe into Ever Zero's output. Ever Zero MUST NOT add an iframe to any human surface, and the no-iframe stack MUST remain the thing that makes the emitted bundle inert. (§9.4 *Scope*.)

- **NFR-002 (Constitution Principle 3 — deterministic output):** The `ui://` HTML bundle is a projection, not free-form model markup; it MUST be recovered to determinism at the projection layer and be byte-reproducible for a fixed `(intent, data-version, kit, seed)`. The live `ui/*` bridge is a per-session channel, not part of the deterministic bundle. (§3, §75.3.)

- **NFR-003 (Constitution Principle 5 — grounded; CSP-as-grounding):** `_meta.ui.csp` MUST be derived from, and never wider than, the grounded data the component reads; the projected app MUST be unable to reach a data version it was not grounded against. Restrictive defaults MUST apply to every CSP axis the component does not need; the projection MUST fail closed rather than emit `*`/permissive allow-lists. (§36; §4 trust model.)

- **NFR-004 (Constitution Principle 7 — bi-modal, additive):** The MCP-Apps projection is the **fourth** projection of one plan; it MUST share the plan, grounding, and (for the static bundle) the cache with the other three projections, and MUST NOT fork into a separately authored agent artifact. (§3; §36 "one plan now lowers to four projections".)

- **NFR-005 (Constitution Principle 8 & 9 — swappable, runtime-installed):** The plugin is a `ProtocolPoint` contribution selected by token in `ever.yml`; it MUST be installable/removable at runtime without rebuilding the core and MUST NOT be hard-wired into the build graph. The MCP-Apps surface is a **post-MVP extension** (not a day-0 surface like MCP/REST/llms.txt). (§36 Table 18; §72.)

- **NFR-006 (TypeScript-first):** The plugin ships as part of the single TypeScript runtime; the projection contract (plan → `ui://` resource + `_meta.ui` shape) is authoritative and MUST NOT be forked by later Python/Rust runtimes. (Principle 12.)

- **NFR-007 (host-agnostic bundle):** The emitted bundle and `_meta.ui` MUST be host-agnostic; per-host sandbox/`Permissions-Policy`/display-mode application is the host's responsibility and MUST NOT be baked into the bundle (research brief — Claude/ChatGPT/Goose differ).

- **NFR-008 (deterministic ordering, implemented):** Every list the projection emits MUST be in a canonical, deterministic order so the bundle/`_meta` is byte-reproducible (FR-012): CSP axes preserve grounded-source order and de-duplicate; `permissions` are emitted in the fixed canonical order `camera → microphone → geolocation → clipboard-write`, de-duplicated, with unknown entries dropped (least authority); and the day-0 fallback serializes the plan via a stable, all-depth sorted key allow-list so insertion order never leaks. (FR-012, NFR-002.)

- **NFR-009 (declared-default fail-safe resolution):** The five open `[NEEDS CLARIFICATION]` items are carried in code as **fail-safe defaults** in `ever.schema.json` pending Governance, NOT left unimplemented: `delivery` default `text`; `mutationApproval` default the stricter `host+ever`; `externalUrl` default `false` (inline self-contained only — the legacy MCP-UI external-URL `<base>` path is gated off); `failClosedCsp` default `deny` (never widen to `*`). Each default is the conservative branch and is documented at its decision site with a `TODO(M-clarify-*)` linked to research.md "Open items". Changing a default MUST remain a declarative `ever.yml` selection, never a code edit (Principle 8/9).

- **CON-001 (packaging):** This feature is realized as one workspace package, `packages/plugins/proto-mcp-apps` (`@ever-zero/proto-mcp-apps`), reusing the render kit (§58) and the projector relay (§75.3). It carries exactly one third-party runtime dependency of note — `@modelcontextprotocol/ext-apps` — and otherwise reads the plan/kit/grounding through Ever Zero's existing seams.

- **CON-002 (scope boundary):** The UI plan + render kit (`004-render-ir`, `019-ui-plugin`), the human no-iframe runtime internals (§9.4), the day-0 protocol surfaces (`009-interface-protocols`), the grounding/policy stack (§27/§31, `016-policy-gate`), and the cache subsystem (§10) are **upstream** and out of scope; this feature consumes them.

### Key Entities

- **MCP-Apps projection** — the fourth lowering of an Ever Zero UI plan; takes `(plan, grounding, kit)` and produces a `UiResource`. Sits beside the human-HTML, JSON/MCP, and Markdown projections behind the projector relay (§3, §36, §75.3).

- **`UiResource`** — the emitted MCP Apps resource: `{ uri: "ui://…", mimeType: "text/html;profile=mcp-app", text? | blob?, _meta: { ui: UiMeta } }`. Self-contained and inert (FR-002, FR-003).

- **`UiMeta` (`_meta.ui`)** — the metadata block: `{ csp: CspAllowLists, permissions: Permission[], …border/display prefs }`. Derived from grounded data, restrictive by default (FR-004–FR-006).

- **`CspAllowLists`** — the four derived allow-list axes: `connectDomains`, `resourceDomains`, `frameDomains`, `baseUriDomains`, each mapping to a CSP directive; computed from the data sources/origins the component reads (FR-005, NFR-003).

- **Tool↔UI wiring** — the per-tool metadata the plugin emits: `_meta.ui.resourceUri` (current form) + `_meta.ui.visibility` (`["model","app"]` default; `"app"` gated for mutating tools) (FR-007, FR-008).

- **Visibility policy** — the deterministic rule mapping a tool's nature (read vs. mutate) to its `visibility` array and host-approval requirement (FR-008).

- **`ui/*` bridge (session)** — the live, per-session JSON-RPC-over-`postMessage` channel between the host-framed app and the host/Ever Zero (`ui/initialize`, `ui/notifications/*`, `tools/call`, …). Not part of the deterministic bundle (FR-011, NFR-002).

- **`ProtocolPoint` contribution** — the kernel extension-point entry this plugin registers, accumulating beside the other protocol surfaces, selectable by token (FR-009, §72).

- **Plugin options (`ContributionOptions` / `ever.schema.json`)** — the declarative knobs the contribution forwards: `delivery` (`text`|`blob`), `mutationApproval` (`host`|`host+ever`), `externalUrl` (bool), `failClosedCsp` (`deny`|`json-fallback`) — each a fail-safe default carrying an open clarification (FR-017, FR-024, NFR-009).

- **App-bridge adapter (`connectAppBridge` / `ExtApp` / `BRIDGE_SURFACE`)** — the thin, lazily-loaded wrapper over `@modelcontextprotocol/ext-apps` that drives the live `ui/*` bridge at runtime only; absent at projection time so the static bundle needs no live library (FR-025, FR-013).

- **Determinism guards (`bundleCacheKey` / `cacheKeyParts` / `assertCacheKeyConsistent` / `CacheKeyMismatchError`)** — the static-bundle cache-key derivation plus the opt-in cross-projection consistency guard (FR-021, FR-022, NFR-002, NFR-004).

- **Safety guards (`FailClosedCspError` / `assertNoWildcard` / `IframeInControlledSurfaceError` / `containsIframe` / `assertNoIframe` / `AppVisibilityError` / `isAppCallable` / `isSelfContained`)** — the throwing/predicate guards that enforce restrictive-CSP, no-iframe, and app-callability invariants at the boundary (FR-008, FR-015, FR-020, FR-023, NFR-001, NFR-003).

## Out of Scope

- The UI plan/IR, the catalog, and the renderer runtimes that *produce* the plan (`004-render-ir`) and the dashboard kit (`019-ui-plugin`) — consumed, not defined here.
- The human no-iframe runtime itself (server-side execution, signal islands, Worker/QuickJS escape hatch, CSP + Trusted Types implementation) — that is §9.4's runtime and a separate feature; this plugin **relies on** it to make the bundle inert.
- The day-0 protocol surfaces (REST/OpenAPI, MCP tools/resources/prompts, llms.txt) and GraphQL/tRPC — `009-interface-protocols`; this plugin only adds the MCP-Apps surface and wires tools that those surfaces define.
- The grounding/provenance/permission stack and the policy gate that an app-initiated `tools/call` routes through (§27/§31, `016-policy-gate`) — referenced as the path FR-011 reuses, not specified here.
- The two-layer cache and its keys (§10) — the static bundle is cached on the existing keys; the cache subsystem is not modified here.
- **A2UI** — remains a deferred optional interop adapter (§65.2); this plugin emits MCP Apps (SEP-1865) only.
- The host implementations (Claude/ChatGPT skybridge/Goose) and their sandbox/`Permissions-Policy`/approval UIs — external; Ever Zero honors the contract but does not implement the host.
- The HOW: the exact bundling/inlining strategy, the `ext-apps` wiring internals, the CSP-derivation algorithm's data-structures, and the cache-key encoding — deferred to the plan.

## Review & Acceptance Checklist

- [ ] Every functional requirement traces to a design-doc section (§36, §9.4, §4, §3, §72, §58) or a constitution principle (no invented behavior).
- [ ] The feature is framed as a **fourth projection of one plan**, not a second authored artifact (Principle 7; §36 "four projections").
- [ ] The no-iframe scoping is correct and explicit: §9.4/Principle 6 governs **human** output; the agent projection's iframe is the **foreign host's** sandbox, and Ever Zero emits an inert bundle (NFR-001, FR-015, acceptance #9).
- [ ] `_meta.ui.csp` is **derived** from grounded data and restrictive by default (FR-005, NFR-003); permissions are empty unless declared (FR-006).
- [ ] Tool↔UI wiring uses the current `_meta.ui.resourceUri` + `visibility` form; the deprecated `_meta["ui/resourceUri"]` is never emitted; mutating tools require `"app"` + host approval (FR-007, FR-008).
- [ ] The plugin is a swappable, runtime-installed `ProtocolPoint` contribution (post-MVP extension), additive to the other surfaces (FR-009, FR-010, NFR-005).
- [ ] Built on `@modelcontextprotocol/ext-apps`; legacy `window.openai` is not the primary surface (FR-013).
- [ ] App-initiated `tools/call` routes through Ever Zero's grounding/permission stack; host approval is additive, not a bypass (FR-011, acceptance #10).
- [ ] The static bundle is deterministic/pinnable; the live surface is only the per-session `ui/*` bridge (FR-012, NFR-002).
- [ ] No HOW (libraries beyond the named `ext-apps`, code, algorithms) appears in requirements; implementation is deferred to the plan.
- [ ] All `[NEEDS CLARIFICATION]` items are listed below and are genuine gaps, not avoidable omissions.

## Clarifications

> **Status note (implementation).** All five items below remain genuine **Governance** open questions, but the shipped plugin no longer leaves them unimplemented — each is realized as a conservative **fail-safe default** in `ever.schema.json` (see NFR-009), with a `TODO(M-clarify-*)` at its decision site and a one-line "Resolved-by-default" annotation appended below. The annotations are additive: the original open-question text is preserved verbatim so the Governance ask is not lost.

- [NEEDS CLARIFICATION: **App-initiated mutation — approval sufficiency.** When the projected app calls a `"app"`-visible mutating tool via `tools/call`, does host-side approval suffice, or does Ever Zero require its **own** confirmation in addition to routing through its grounding/permission stack? The research brief flags this as an open one-line policy (Open Question 2); the design doc states "mutating tools require `\"app\"` plus host approval" (§36) but does not say whether Ever Zero adds a second gate.]
  - **Resolved-by-default (FR-024):** `ever.schema.json#mutationApproval` defaults to the stricter **`host+ever`** (Ever Zero adds its own gate). Under both `host` and `host+ever` the call ALWAYS routes through `policy.run` (the grounding gate is never skipped). Awaiting Governance to confirm or relax.

- [NEEDS CLARIFICATION: **Cache-key boundary for the `ui://` bundle.** Is the MCP-Apps HTML bundle pre-rendered/cached at the projection layer (keyed by `intent + data-version + kit + seed`, like the human HTML per §3/§10), or generated per agent request? The brief's Open Question 1 resolves the *intent* (static bundle cached; session bridge live) but the exact cache-key boundary is not stated in the design doc and must be confirmed against `010` (caching).]
  - **Resolved-by-default (FR-021, FR-022):** `cache-key.ts` pins the static-bundle key fields to `{ intent, dataVersion, kit:id@version, seed }` (length-prefixed join), taking `intent`/`dataVersion` from the **authoritative grounding** so all four projections share the key (NFR-004); the `010` cache applies its own hashing on top. The session bridge is excluded. Exact composition with `010`'s two-layer encoding confirmed at integration.

- [NEEDS CLARIFICATION: **Fail-closed CSP behavior.** When a data source's host cannot be resolved to a concrete origin at projection time, does the projection fail closed (omit the resource / deny), or fall back to the JSON/Markdown projection? NFR-003 requires no permissive `*`, but the design doc does not specify the fallback path.]
  - **Resolved-by-default (FR-020):** `ever.schema.json#failClosedCsp` defaults to **`deny`** — `derive-csp.ts` throws `FailClosedCspError` (never widens). The `json-fallback` branch is the documented alternative the contribution MAY take when the option selects it. Awaiting Governance.

- [NEEDS CLARIFICATION: **External-URL `ui://` content in MVP.** MCP-UI legacy supports external-URL content (server-fetched HTML + injected `<base>` tag). Does the Ever Zero MVP projection support external-URL `ui://` resources, or inline (`text`/`blob`) self-contained bundles only? The grounding posture favors inline; the design doc does not enumerate the MVP delivery modes.]
  - **Resolved-by-default (FR-017):** `ever.schema.json#externalUrl` defaults to **`false`** — the MVP emits INLINE self-contained bundles only (`text`/`blob`); the legacy external-URL path is gated off pending Governance (grounding posture favors inline). See `projectMcpApp` `TODO(M-clarify-external)`.

- [NEEDS CLARIFICATION: **MVP vs. post-MVP placement.** §36 Table 18 marks `@ever-zero/proto-mcp-apps` as `(extension, post-MVP)`; the research brief's Open Question 4 asks whether `@ever-zero/proto-mcp-apps` is a day-0 surface or the first post-MVP extension. This spec assumes **post-MVP extension** (not day 0) per the Table-18 status; confirm with Governance.]
  - **Resolved-by-default (NFR-005):** the plugin ships as a **post-MVP extension** — selected by token (`extensions: [mcp-apps]`), never build-wired, never re-classified as day-0. Confirm with Governance.
