# Implementation Plan: MCP Apps / MCP-UI agent projection (`@ever-zero/proto-mcp-apps`)

**Spec**: ./spec.md · **Repo**: ever

> Scope: one workspace package, `packages/plugins/proto-mcp-apps` (`@ever-zero/proto-mcp-apps`), that
> lowers the same UI plan (§3, §58) to an MCP Apps `ui://` resource (SEP-1865) for agent hosts,
> derives `_meta.ui` CSP/permissions from grounded data, and wires tools via
> `_meta.ui.resourceUri` + `visibility`. Built on `@modelcontextprotocol/ext-apps`. The UI
> plan/render kit (`004`/`019`), the human no-iframe runtime (§9.4 internals), the day-0
> protocols (`009`), the grounding/policy stack (§27/§31, `016`), and the cache (§10) are
> upstream and out of scope. Everything traces to the design doc (§36, §9.4, §4, §3, §72, §58,
> Appendix 7) and the research brief; nothing is invented.

## Technical Context

| Concern | Choice | WHY (design doc / research brief / Appendix L) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L.1: one TypeScript runtime end-to-end. Constitution Principle 12: the MVP ships a single complete TypeScript runtime; Python/Rust deferred and MUST NOT fork the projection contract. |
| MCP-Apps library | **`@modelcontextprotocol/ext-apps`** (`new App()` / `await app.connect()`) | §36 "The MCP-Apps projection … built on `@modelcontextprotocol/ext-apps`"; Appendix item 7 (SEP-1865, 2026-01-26, the official MCP extension). Research brief: works across Claude + ChatGPT, adds `ontoolinputpartial` + `autoResize`; `window.openai` is demoted to a compatibility layer (FR-013). Alternative beaten: legacy `mcp-ui` SDK / `window.openai` directly — superseded by the official extension. |
| Resource model | **`ui://` scheme + `mimeType: text/html;profile=mcp-app`; content in `text`/`blob`** | Research brief (SEP-1865 wire facts); §36 ("a `text/html;profile=mcp-app` `ui://` resource"). MVP profile is `text/html;profile=mcp-app`; HTML inline (`text`) or base64 (`blob`). |
| Bundle production | **Reuse the render kit (§58) + the no-iframe stack to emit an inert, self-contained HTML bundle** | §36 Table 18 row: "reuses the render kit." §9.4 *Scope*: "the no-iframe stack above (server-side execution, signal islands, CSP + Trusted Types) is precisely what keeps that emitted bundle inert and safe to hand off." The plugin does NOT build a renderer; it lowers the existing plan. **Implemented:** the concrete producer now ships — `@ever-zero/kit-html` exports `createRenderKit()` whose `renderInertHtml(plan)` runs the same `renderHtml` no-iframe lowering as the human HTML. `emit-bundle.ts` delegates to `kit.renderInertHtml` when present, else emits a minimal deterministic inert fallback (plan inlined as inert JSON data, never executable code) for a bare/partial kit (FR-018, FR-019). |
| `_meta.ui.csp` derivation | **Compute connect/resource/frame/base-uri allow-lists from the grounded data sources/origins the component reads; restrictive defaults otherwise** | §36 ("derives the `_meta.ui.csp` connect/resource/frame allow-lists from the data versions the component was grounded against"); research brief CSP mapping (`connectDomains`→`connect-src`, etc.). §4 trust model: map Ever Zero's grounding/CSP posture onto `_meta.ui.csp`. NFR-003. |
| `_meta.ui.permissions` | **Empty by default; populated only from a component's declared capability needs** | §36 ("permissions only where the component needs them"); research brief (camera/microphone/geolocation/clipboard-write). FR-006. |
| Tool↔UI wiring | **`_meta.ui.resourceUri` (current form) + `_meta.ui.visibility` policy** | Research brief: deprecated `_meta["ui/resourceUri"]` is removed pre-GA; `visibility` is `["model"]`/`["app"]`/default `["model","app"]`; a tool lacking `"app"` may NOT be called from the UI. §36: "mutating tools require `\"app\"` plus host approval." FR-007, FR-008. |
| Kernel integration | **`ProtocolPoint` contribution** (accumulates beside `@ever-zero/proto-mcp`/`@ever-zero/proto-rest`/`@ever-zero/llms-txt`), selected by token in `ever.yml` | §36 Table 18; §72 (`proto-mcp-apps` → `ProtocolPoint` → contribution). The kernel's extension-point model (`001-plugin-kernel`, `009-interface-protocols`): protocols are *contributions*, all accumulate. Principle 8/9. |
| Projection relay | **Hook the projector's `lower(plan, audience)` relay (§75.3) with a new agent target** | §3 / §75.3: the projector lowers one plan per format. §36 / Appendix C.4: "one plan now lowers to four projections." This adds the fourth target behind the existing relay; it does not duplicate planning (Principle 7). |
| Determinism / cache | **Static bundle is deterministic for `(intent, data-version, kit, seed)`; cacheable on the human-HTML keys (§10). Session `ui/*` bridge is live, not cached.** | §3 (pinnable golden snapshot), §10 (two-layer cache keyed by `kitVersion`/intent/data-version/seed), Principle 3 + 4. Research Open Question 1 → static-cached / session-live split. NFR-002. [NEEDS CLARIFICATION: exact cache-key boundary — see research.md.] |
| App→Ever Zero callbacks | **`tools/call` over `ui/*` routes through Ever Zero's normal grounding/provenance/permission stack** | §4 ("never trust returned UI"; "no ambient authority"); §27/§31 grounding/policy. FR-011. Host approval is additive, not a bypass. **Implemented:** `bridge/app-callback.ts` rejects non-app-callable/unknown tools at the boundary (`AppVisibilityError`), then routes EVERY accepted call through `policy.run`. The `mutationApproval` knob (`host`|`host+ever`, default `host+ever`) selects whether Ever Zero adds its own gate; the grounding gate is never skipped under either (FR-024). [NEEDS CLARIFICATION: Ever Zero's own confirmation in addition? — research Open Question 2; resolved-by-default to `host+ever`.] |
| Plugin options surface | **`ever.schema.json` knobs: `delivery`, `mutationApproval`, `externalUrl`, `failClosedCsp`** | Each carries an open `[NEEDS CLARIFICATION]` as a conservative fail-safe default (FR-017, FR-024, NFR-009). `ContributionOptions { delivery, mutationApproval }` forwards the runtime-relevant subset into the surface build. |
| Live-bridge dependency loading | **Lazy dynamic `import('@modelcontextprotocol/ext-apps')` at connect time** | The static cached bundle is produced WITHOUT resolving the live library; only the per-session bridge needs it (FR-025, NFR-002). `connectAppBridge()` returns the canonical `App` handle; mirrors how `@ever-zero/proto-mcp` lazy-loads the MCP SDK transport. |
| Testing | **Vitest** (unit over derivation/wiring; golden-snapshot tests over the emitted `ui://` bundle; contract tests over the `UiResource`/`UiMeta` shapes) | Vite-native runner consistent with the substrate (Appendix L). Golden snapshots prove FR-012 determinism. [NEEDS CLARIFICATION: the design doc names no specific unit-test runner; Vitest chosen for substrate consistency.] |
| Target / runtime profile | **Authoring on Node 24; the plugin is pure-TS and runtime-agnostic (runs anywhere Nitro/h3 deploys).** | §43: every Ever Zero dependency is runtime-agnostic. The plugin emits a static bundle + metadata at projection time and mounts no native binary. |
| Performance & constraints | The static `ui://` bundle is produced once per `(intent, data-version, kit, seed)` and cached; only the per-session bridge is live. No per-request re-planning. | §3/§10 cache-first (Principle 4); §75.3 relay. The fourth projection adds **no** new planning cost — it reuses the cached plan. |

**Key dependencies (direct, with WHY):**

- `@modelcontextprotocol/ext-apps` — the official SEP-1865 extension library the bundle's `ui/*` bridge is built on (`new App()` / `await app.connect()`); the only notable third-party runtime dep (§36, Appendix 7, FR-013).
- `@ever-zero/plugin` (workspace) — `definePlugin` + the `ProtocolPoint` extension-point token + the `EverManifest` shape; imported as the authoring surface (`001-plugin-kernel`, §73). No vendor edge.
- `@ever-zero/core` (workspace, types only) — the `UIPlan`/render-IR types, the `RenderEngine`/projector relay types, the grounding/provenance types — imported as **types** so the plugin reads the plan and grounding through Ever Zero's seams without binding a vendor (§65.3).
- The render kit (§58) and the projector relay (§75.3) — consumed via `@ever-zero/core` interfaces to emit the inert bundle; the plugin reuses, never re-implements, the renderer (§36 "reuses the render kit").

The plugin deliberately does **not** depend on: any specific agent host SDK (Claude/ChatGPT/Goose are hosts, not deps), the legacy `mcp-ui`/`window.openai` layer as its primary surface (FR-013), or a second UI authoring artifact (Principle 7).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The plugin emits a *technology* artifact (the `ui://` bundle) at projection time, cached **outside** the repo — never committed. Selection lives in declarative `ever.yml`. No code enters the data repo. |
| 2 | Agent is the request handler | **PASS** | The projection is a cheap, deterministic lowering of an already-planned UI plan; it is **not** a build-time codegen step. The plan is produced by the Agent at request time; this plugin only projects it for a new audience (§3, §75.3). |
| 3 | Probabilistic planning, deterministic output | **PASS** | The `ui://` HTML bundle is recovered to determinism at the projection layer and is byte-reproducible for a fixed `(intent, data-version, kit, seed)` (FR-012, NFR-002). The model never emits this bundle free-form; it emits the plan, which lowers deterministically. |
| 4 | Cache-first | **PASS** | The static bundle is cached on the same keys as the human HTML (§10); only the per-session `ui/*` bridge is live. No new per-request inference (FR-012). [Cache-key boundary is a `[NEEDS CLARIFICATION]`, not a violation.] |
| 5 | No hallucinated facts — grounded | **PASS** | `_meta.ui.csp` is **derived from and never wider than** the grounded data the component reads (FR-005, NFR-003); an app-initiated `tools/call` routes through Ever Zero's grounding/provenance stack (FR-011). The projected app cannot reach a data version it was not grounded against. |
| 6 | Sandboxed execution — no iframes, ever | **PASS (scoped)** | The no-iframe rule governs the **human** projection (§9.4 *Scope*). Ever Zero adds **no** iframe to any surface it controls (FR-015); the human projection is unchanged (acceptance #9). The host-mandated iframe is the **foreign host's** sandbox applied to an inert bundle Ever Zero's no-iframe stack produced — honoring the host's contract on the host's surface, not an isolation iframe in Ever Zero's output. NFR-001. |
| 7 | One source, every audience | **PASS** | The MCP-Apps projection is the **fourth** lowering of the **same** plan (HTML / JSON-MCP / Markdown / MCP-Apps UI); it shares plan + grounding + (static-bundle) cache and is additive (FR-001, FR-010, NFR-004; §36 "four projections"). |
| 8 | Everything swappable except the fixed substrate | **PASS** | The plugin is a swappable `ProtocolPoint` contribution selected by token; no vendor is baked into the core. The MCP-Apps surface is a provider-side choice, not a substrate change (FR-009, NFR-005). |
| 9 | Plugins install at runtime, never build-wired | **PASS** | Installable/removable at runtime by token in `ever.yml`, not hard-wired into the build graph; least-privilege `needs`, secrets by name (FR-016, NFR-005). The MCP-Apps surface is a post-MVP extension reached through an existing seam. |
| 10 | Self-improvement = reviewable, reversible commits | **NA** | Out of scope; the only repo write is the `ever.yml` selection diff (a reviewable fact) when the surface is enabled. |
| 11 | Stable, crawlable URLs | **PASS** | The human HTML projection at the route is unchanged and still crawlable (acceptance #9); the `ui://` resource is an agent-host artifact addressed by its own scheme, not a replacement for the page URL. |
| 12 | TypeScript first; one spec across languages | **PASS** | Ships as part of the single TypeScript runtime; the projection contract (plan → `ui://` + `_meta.ui`) is authoritative for later runtimes (NFR-006). |

**Violations / gates:** none. No principle is violated. Principle 6 is an **explicit scoped PASS**, not a justified violation: §9.4 was amended (the *Scope* paragraph) to bound the no-iframe rule to human output, and the agent projection emits an inert bundle a foreign host sandboxes. The genuine open items are clarifications (mutation-approval policy; cache-key boundary; fail-closed CSP; external-URL support; MVP placement), not constitutional conflicts — see Complexity & Risks.

## Project Structure

Real paths this feature creates in the `ever` monorepo (per §65.3 / §72.5: protocol surfaces are `packages/plugins/proto-*` plugins; cf. `009-interface-protocols` layout). One distinct workspace package; it reuses the render kit and projector relay through `@ever-zero/core` types.

```
packages/plugins/
  proto-mcp-apps/                      # @ever-zero/proto-mcp-apps — MCP Apps SEP-1865 ui:// projection (post-MVP extension)
    package.json                       # manifest: contributes ["ever.protocol"]; needs: minimal; dep @modelcontextprotocol/ext-apps
    ever.schema.json                   # Standard-Schema of the plugin's options (e.g. inline-vs-blob, approval policy)
    src/
      index.ts                         # definePlugin: contributes a ProtocolPoint entry for the MCP-Apps surface; adapts {id,build}→{path,build} (FR-009, FR-026); re-exports the public surface + types
      types.ts                         # IMPLEMENTED type home: the domain types (mirrors contracts/) + PolicyRunner/ProjectorRelay/McpAppsSurfaceId; upstream UIPlan/RenderKit/GroundingContext live here as structural seams until @ever-zero/core exports them (TODO(M-core))
      contribution.ts                  # the ProtocolPoint contribution: { id, build: (deps) => mcpAppsSurface }; buildMcpAppsSurface(deps, options); ContributionOptions {delivery, mutationApproval} (FR-009, FR-010, FR-024)
      project-ui-resource.ts           # projectMcpApp(input, options?): lower (plan, grounding, kit, seed) -> UiResource; deterministic ui:// URI (FR-001, FR-002, FR-021); ProjectOptions {delivery, display}
      emit-bundle.ts                    # reuse render kit (delegate kit.renderInertHtml) + inert day-0 fallback w/ inert-script hardening -> self-contained inert HTML bundle; Delivery text|blob; isSelfContained (FR-003, FR-017, FR-018, FR-019, §58, §9.4)
      meta-ui/
        derive-csp.ts                  # grounded data sources/origins -> connect/resource/frame/base-uri allow-lists; BARE_HOST validation + WILDCARD_TOKENS; fail-closed (FailClosedCspError); assertNoWildcard guard (FR-005, FR-020, NFR-003)
        derive-permissions.ts          # component capability needs -> _meta.ui.permissions; canonical-order, de-duped, empty by default (FR-006, NFR-008)
        meta-ui.ts                     # assemble _meta.ui { csp, permissions, display? }; DisplayPrefs; assertNoWildcard belt-and-braces (FR-004)
      tools/
        wire-tools.ts                  # attach _meta.ui.resourceUri (current form, never the deprecated one); toToolMeta helper (FR-007)
        visibility-policy.ts           # read -> ["model","app"]; mutate -> "app" + host approval; modelOnly wins; isAppCallable predicate; lacking "app" => not app-callable (FR-008, FR-023)
      bridge/
        app-callback.ts                # route an app-initiated tools/call through Ever Zero's grounding/provenance/permission stack; boundary reject (AppVisibilityError); mutationApproval knob (FR-011, FR-024)
        ext-apps-adapter.ts            # thin LAZY adapter over @modelcontextprotocol/ext-apps (new App()/connect()); ExtApp/AppBridgeOptions; BRIDGE_SURFACE; onToolInput/autoResize (FR-013, FR-025)
      determinism/
        cache-key.ts                   # the static-bundle cache key (intent+data-version+kit+seed); session bridge excluded; cacheKeyParts; assertCacheKeyConsistent + CacheKeyMismatchError guard (FR-012, FR-021, FR-022, NFR-002, NFR-004)
      no-iframe-guard.ts               # assert the plugin emits no iframe into any Ever Zero-controlled surface; containsIframe/assertNoIframe; IframeInControlledSurfaceError (FR-015, NFR-001)
    test/
      project-ui-resource.test.ts      # ui:// scheme + mimeType + same-plan source (acceptance #1)
      derive-csp.test.ts               # CSP derived from grounded data; restrictive default; fail-closed (acceptance #2, edge)
      derive-permissions.test.ts       # empty unless declared (acceptance #3)
      wire-tools.test.ts               # resourceUri current form; never deprecated (acceptance #4, #6)
      visibility-policy.test.ts        # mutating => "app" + approval; lacking "app" => not app-callable (acceptance #5)
      contribution.test.ts             # registers as ProtocolPoint; additive (other surfaces unchanged) (acceptance #7, #12)
      no-iframe.test.ts                # human projection unchanged + no iframe in Ever Zero output (acceptance #9)
      app-callback.test.ts             # app tools/call routes through grounding stack (acceptance #10)
      determinism.test.ts              # byte-identical bundle for fixed (intent,data-version,kit,seed) (acceptance #11)
      contribution-e2e.test.ts         # end-to-end against contracts/ (T018)
      runtime-install.test.ts          # 0 add mcp-apps picked up as contribution, no rebuild (T035)
      host-agnostic.test.ts            # same bundle/_meta across hosts (T041, NFR-007)
      fail-closed-csp.test.ts          # every axis: unresolvable origin -> deny, never * (T039, NFR-003)
      no-iframe-audit.test.ts          # human projection byte-unchanged with/without plugin (T040)
      no-vendor.test.ts                # single notable runtime dep; types-only @ever-zero/* (T043, CON-001)
      v2-features.test.ts              # IMPLEMENTED: deep behavioral coverage of the 3 v2 features (composition + edges)
      cache-key-consistency.test.ts    # IMPLEMENTED: assertCacheKeyConsistent guard (FR-022, NFR-004)
      emit-bundle-escaping.test.ts     # IMPLEMENTED: inert-script <,>,U+2028/9 escaping (FR-019)
      derive-csp-hardening.test.ts     # IMPLEMENTED: BARE_HOST validation, port preservation, userinfo/path rejection (FR-020)
      fixtures/index.ts                # shared plan/grounding/kit/tools/policy stubs (T006)
      __snapshots__/                   # golden ui:// bundles (FR-012)

docs/specs/025-mcp-apps-projection/
  spec.md  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    mcp-apps-projection.contract.ts    # UiResource / UiMeta / CspAllowLists / Visibility / the ProtocolPoint contribution shape
```

Notes:
- The plugin **reuses** the render kit (§58) and the projector relay (§75.3) via `@ever-zero/core` interface types — it never re-implements a renderer (§36 Table-18 "reuses the render kit"); `emit-bundle.ts` is a thin lowering, not a new IR. **Implemented status:** the concrete render-kit producer ships in `@ever-zero/kit-html` (`createRenderKit()` → `renderInertHtml`); `emit-bundle.ts` delegates to it when present and otherwise emits a minimal inert fallback (a permanent seam for id/version-only kits, not a stub). The structural `UIPlan`/`RenderKit`/`GroundingContext`/`Tool` types currently live in `src/types.ts` (mirroring the contract) with `TODO(M-core)` to move their SOURCE into `@ever-zero/core` once `004`/`019`/§27 export them — no call-site change when they move.
- The `ProtocolPoint` token is imported from `@ever-zero/plugin`; the contribution accumulates beside the other protocol surfaces (`009-interface-protocols`), so installing it never edits the core (Principle 8/9).
- `bridge/app-callback.ts` calls into Ever Zero's existing grounding/policy seam (`016-policy-gate`, §27/§31) rather than re-implementing it — keeping FR-011's "same stack" literal.

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §36 / §9.4 / §4 / §3 / §72 / Appendix 7 + the research brief):

1. **Library & resource model** — adopt `@modelcontextprotocol/ext-apps`; `ui://` scheme; `mimeType: text/html;profile=mcp-app`; `text`/`blob` content. (Decision: official SEP-1865 extension, per §36/Appendix 7.)
2. **The fourth-projection seam** — hook the projector relay (§75.3) with an agent target rather than duplicating planning; one plan, four projections (§3/§36).
3. **`_meta.ui.csp` derivation** — how the grounded data sources/origins a component reads map to `connect/resource/frame/base-uri` allow-lists, with restrictive defaults and fail-closed behavior (§36, §4, NFR-003).
4. **`_meta.ui.permissions`** — empty by default; populated only from declared capability needs (§36, FR-006).
5. **Tool↔UI wiring + visibility policy** — `_meta.ui.resourceUri` (current form) + the read/mutate→visibility rule and the host-approval gate (research brief, §36).
6. **No-iframe scoping** — confirm §9.4 *Scope*: the human projection stays iframe-free; the host's iframe is its sandbox on an inert bundle (Principle 6, NFR-001).
7. **Determinism & cache boundary** — static bundle deterministic + cached on the human-HTML keys; session bridge live (§3/§10, Principle 3/4); the exact key boundary is an open item.
8. **App→Ever Zero callback routing** — an app-initiated `tools/call` goes through Ever Zero's grounding/provenance/permission stack; whether Ever Zero adds its own confirmation beyond host approval is an open item (§4/§27/§31).

Each entry is written as **Decision / Rationale / Alternatives considered**, citing the design-doc section and the research brief.

## Phase 1 — Design

- **`data-model.md`** — the projection's entities as TS-ish interfaces: `UiResource`, `UiMeta`, `CspAllowLists`, `Permission`, `ToolUiWiring` (`resourceUri` + `visibility`), `VisibilityPolicy`, `McpAppsContribution` (the `ProtocolPoint` entry), and the `McpAppsProjectionInput` (`plan` + `grounding` + `kit`), plus validation rules (CSP derived/restrictive/fail-closed; permissions-empty-by-default; deprecated-form-forbidden; mutate→approval; deterministic bundle).
- **`contracts/`**:
  - `mcp-apps-projection.contract.ts` — the authoritative TS shapes: `UiResource`, `UiMeta`, `CspAllowLists`, `Visibility`, `ToolUiWiring`, the `project(plan, ctx): UiResource` projection signature, and the `McpAppsContribution` `ProtocolPoint` shape, with the SEP-1865 constants (`ui://`, `text/html;profile=mcp-app`) and the visibility-policy rule encoded.
- **`quickstart.md`** — how a developer exercises the feature once built: install + select the plugin, project a route's plan to a `ui://` resource, inspect that `mimeType`/`uri` are correct and the `_meta.ui.csp` matches the grounded sources, confirm permissions are empty unless declared, verify a read tool is `["model","app"]` and a mutating tool is gated, confirm the human projection still has no iframe, and pin a golden bundle.

## Complexity & Risks

- **CSP derivation is the load-bearing correctness piece (NFR-003).** A too-wide `_meta.ui.csp` (e.g. emitting `*` or a permissive `connect-src`) breaks the grounding posture — the projected app could reach a data version it was not grounded against. Mitigation: derive strictly from the grounded sources, apply restrictive defaults per axis, and **fail closed** when a host cannot be resolved to a concrete origin (rather than widening). Golden-snapshot tests assert the exact allow-lists for known fixtures. [NEEDS CLARIFICATION: fail-closed vs. JSON-fallback — research Open Question / spec edge case.]

- **"Honoring the host's iframe" vs. Principle 6 is easy to misread.** The risk is a reviewer reading "iframe" anywhere near Ever Zero as a violation. The plan keeps the distinction sharp: Ever Zero emits an **inert bundle**; the **foreign host** frames it; Ever Zero adds **no** iframe to any surface it controls; the human projection is unchanged (FR-015, acceptance #9, NFR-001). The no-iframe stack is the *enabler* of a safe handoff, not a thing being bypassed.

- **Determinism of the bundle (FR-012).** The `ui://` HTML must be byte-reproducible for a fixed `(intent, data-version, kit, seed)` to be cacheable and pinnable. Risk: non-determinism leaking in from the `ext-apps` runtime scaffolding (ordering, generated IDs, timestamps). Mitigation: the deterministic part is the **static** bundle; the per-session `ui/*` bridge (IDs, handshakes) is explicitly **not** part of the cached artifact. Golden snapshots lock the static bundle.

- **App-initiated mutation routing (FR-011).** Wiring `"app"`-visible tool calls back through Ever Zero's grounding/permission stack (rather than letting the host's approval be the only gate) is the trust-model crux. Risk: treating host approval as sufficient and skipping Ever Zero's grounding. The plan routes every app callback through the **same** path a human/MCP request takes. [NEEDS CLARIFICATION: whether Ever Zero adds its own confirmation in addition to host approval — research Open Question 2.]

- **Five open clarifications (genuine doc/brief gaps):** mutation-approval sufficiency; the exact cache-key boundary; fail-closed CSP behavior; external-URL `ui://` support in MVP; and MVP-vs-post-MVP placement. All are carried as `[NEEDS CLARIFICATION]` markers and routed to Governance; none is a constitutional conflict.

- **Upstream coupling.** The plugin depends on the UI plan/render-kit (`004`/`019`), the projector relay (§75.3), the grounding/policy seam (`016`, §27/§31), and the cache (`010`) being present. Risk: building the projection before those seams stabilize. Mitigation: consume them as `@ever-zero/core` interface **types**; the contract here pins the projection shape so the upstream seams can be stubbed in tests.

## Progress

> **Status (implemented).** `packages/plugins/proto-mcp-apps` is built and its test suite is green: 21 test files / 123 passing + 2 intentionally-skipped (the two `[NEEDS CLARIFICATION]` TODO assertions awaiting Governance). The boxes below reflect shipped state.

- [x] Spec read; all FR/NFR/CON traced to design-doc sections (§36, §9.4, §4, §3, §72, §58, Appendix 7) or constitution principles
- [x] Phase 0 research complete (`research.md`) — 8 decisions recorded with rationale + alternatives + brief citations
- [x] Constitution Check passed (no unjustified violations; Principle 6 is an explicit scoped PASS; Principle 7 four-projection framing honored)
- [x] Phase 1 design complete (`data-model.md`, `contracts/mcp-apps-projection.contract.ts`, `quickstart.md`)
- [x] `ui://` + `text/html;profile=mcp-app` emission proven against a fixture plan (same-plan source, not re-authored)
- [x] `_meta.ui.csp` derived from grounded data, restrictive-by-default, fail-closed (golden snapshots + hardening tests)
- [x] `_meta.ui.permissions` empty unless declared; mutating-tool visibility gated with host approval; deprecated `_meta["ui/resourceUri"]` never emitted
- [x] Human projection verified iframe-free and unchanged by the plugin (Principle 6 scoped)
- [x] App-initiated `tools/call` routed through Ever Zero's grounding/permission stack (host approval additive)
- [x] Static bundle deterministic/pinnable for fixed `(intent,data-version,kit,seed)`; session bridge excluded from the cache
- [~] Five `[NEEDS CLARIFICATION]` items: each realized as a conservative fail-safe **default** in `ever.schema.json` (NFR-009) with a `TODO(M-clarify-*)` at its decision site; still **routed to Governance** for final ruling (2 skipped tests track the unresolved ones)
- [x] Built on `@modelcontextprotocol/ext-apps` (lazy-loaded); no day-0 reclassification (stays a post-MVP extension); no vendor baked into the core
```
