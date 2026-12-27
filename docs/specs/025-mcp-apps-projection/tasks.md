# Tasks: MCP Apps / MCP-UI agent projection (`@ever-zero/proto-mcp-apps`)

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: one workspace package, `packages/plugins/proto-mcp-apps` (`@ever-zero/proto-mcp-apps`) — the **fourth projection** of an Ever Zero UI plan: lowering the *same* typed plan (§3, §58) to an MCP Apps `ui://` resource (`text/html;profile=mcp-app`, SEP-1865) for agent hosts, deriving `_meta.ui` CSP/permissions from grounded data, and wiring tools via `_meta.ui.resourceUri` + `visibility`. Built on `@modelcontextprotocol/ext-apps`. The UI plan/render kit (`004`/`019`), the human no-iframe runtime (§9.4 internals), the day-0 protocols (`009`), the grounding/policy stack (§27/§31, `016`), and the cache (§10) are **upstream** and out of scope — consumed via `@ever-zero/core` interface **types**, stubbed in tests.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green.
>
> **Status (implemented).** `packages/plugins/proto-mcp-apps` is built and its suite is GREEN — 21 test files / 123 passing + 2 intentionally-skipped (the two unresolved `[NEEDS CLARIFICATION]` TODO assertions). Tasks T001–T043 are **DONE** (marked `[x]` below). New tasks T044–T051 capture the additive seams that shipped beyond the original plan (no original task removed or renumbered).

---

## Phase A — Setup (package.json, tsconfig, deps, scaffolding)

> Phase A status: **DONE** (T001–T006). Note: the source-tree that shipped also includes
> `src/types.ts` (the type home mirroring `contracts/`) — see new task T044.

- [x] **T001** Create the package manifest at `packages/plugins/proto-mcp-apps/package.json` — name `@ever-zero/proto-mcp-apps`, `type: module`, `exports` → `./src/index.ts` (and built `./dist`); the **single notable runtime dependency** `@modelcontextprotocol/ext-apps` (CON-001, FR-013); `@ever-zero/plugin` (the `definePlugin` + `ProtocolPoint` token + `EverManifest` authoring surface) and `@ever-zero/core` (UI plan / render-kit / grounding / projector-relay types) as **workspace + types-only** deps — NO vendor/agent-host SDK edge (CON-001, NFR-005, plan "Key dependencies"); `vitest` devDep. Add the `ever` manifest field: `contributes: ["ever.protocol"]`, least-privilege `needs` (FR-016, NFR-005), `configSchema` → `./ever.schema.json`.

- [x] **T002** [P] Add `packages/plugins/proto-mcp-apps/ever.schema.json` — a Standard-Schema of the plugin's options (e.g. inline-`text`-vs-`blob` delivery mode, the mutation-approval policy knob, external-URL toggle), referenced by `package.json#ever.configSchema` (plan Project Structure; FR-016; carries the open external-URL / approval `[NEEDS CLARIFICATION]` toggles).

- [x] **T003** [P] Add `packages/plugins/proto-mcp-apps/tsconfig.json` extending the repo `tsconfig.base` with `strict: true`, `exactOptionalPropertyTypes: true` (so the `text?`/`blob?` exactly-one-of invariant is type-load-bearing), and project references to `../../plugin` and `../../core` as **types only** — the plugin reads the plan/grounding/kit through `@ever-zero/core` seams without a vendor edge (NFR-006, plan "Key dependencies").

- [x] **T004** [P] Add `packages/plugins/proto-mcp-apps/vitest.config.ts` wiring Vitest over the package's `test/` directory, enabling golden-snapshot tests (the `__snapshots__/` store for FR-012 determinism) and a separate `tsc --noEmit` type-check script (the `ui://`/`mimeType` literal-type and `Visibility` tuple-type guards).

- [x] **T005** [P] Add the empty source-tree scaffolding — create stub files (exporting `{}` / `throw new Error('not implemented')`) so imports resolve while tests are written red, at: `packages/plugins/proto-mcp-apps/src/index.ts`, `contribution.ts`, `project-ui-resource.ts`, `emit-bundle.ts`, `meta-ui/{derive-csp,derive-permissions,meta-ui}.ts`, `tools/{wire-tools,visibility-policy}.ts`, `bridge/{app-callback,ext-apps-adapter}.ts`, `determinism/cache-key.ts`, and `no-iframe-guard.ts` (every path from the plan's Project Structure).

- [x] **T006** Add the shared test fixtures under `packages/plugins/proto-mcp-apps/test/fixtures/` — a `grounded-plan/` (a `UIPlan` + `GroundingContext` whose component reads sources A `api.acme.test` / B `data.acme.test` and images from `img.acme.test`, mirroring quickstart §3), an `unresolvable-source-plan/` (a source whose origin cannot be resolved → fail-closed, quickstart §3 / edge case), a `clipboard-plan/` (declares `clipboard-write`, quickstart §4), a `tools/` set (`readTool`, `mutateTool`, `modelOnlyTool`, quickstart §5), and a stub `policy`/`kit`/`projector-relay` for the upstream seams (plan "consume them as `@ever-zero/core` interface types … stubbed in tests"). Depends on T005 so imports resolve.

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### Projection surface tests

- [x] **T007** [P] Write `packages/plugins/proto-mcp-apps/test/project-ui-resource.test.ts` — assert `projectMcpApp({plan,grounding,kit,seed})` returns a `UiResource` whose `uri` **starts with** `ui://`, whose `mimeType` is **exactly** `text/html;profile=mcp-app`, and whose HTML is carried in `text` **or** `blob` (exactly one) — produced from the **same** plan that lowers to human HTML, not a re-authored artifact (FR-001, FR-002, acceptance #1, quickstart §2). Must fail (stub throws).

- [x] **T008** [P] Write `packages/plugins/proto-mcp-apps/test/emit-bundle.test.ts` — assert the emitted HTML bundle is **self-contained and inert**: produced via the (stubbed) render kit + no-iframe stack, with no `<script src>` to a foreign origin and no live surface other than the `ui/*` bridge; the bundle is **host-agnostic** (no host-specific sandbox assumptions baked in) (FR-003, NFR-007, acceptance #1/#8, quickstart §2). Must fail.

### CSP-derivation tests (the load-bearing correctness piece)

- [x] **T009** [P] Write `packages/plugins/proto-mcp-apps/test/derive-csp.test.ts` — drive `derive-csp.ts` over the `grounded-plan` fixture: `connectDomains === ['api.acme.test','data.acme.test']`, `resourceDomains === ['img.acme.test']`, `frameDomains === []` and `baseUriDomains === []` (**restrictive defaults** for un-needed axes); assert **no axis** is `*`/permissive (`JSON.stringify(csp)` contains no `*`); and **fail-closed** — a source whose origin cannot be resolved throws (`/cannot derive CSP|fail.?closed/i`) rather than widening (FR-005, NFR-003, acceptance #2, edge case, quickstart §3). Encode the `[NEEDS CLARIFICATION]` (fail-closed vs. JSON-fallback) as a TODO/skipped assertion. Must fail.

### Permissions tests

- [x] **T010** [P] Write `packages/plugins/proto-mcp-apps/test/derive-permissions.test.ts` — a component declaring **no** capability yields `permissions === []`; a component declaring `clipboard-write` yields `permissions === ['clipboard-write']`; a permission appears **only** when the component declares the need (least authority) (FR-006, acceptance #3, quickstart §4). Must fail.

### Tool↔UI wiring + visibility tests

- [x] **T011** [P] Write `packages/plugins/proto-mcp-apps/test/wire-tools.test.ts` — `wireTools(resource, tools)` emits, per tool, `_meta.ui = { resourceUri, visibility }` where `resourceUri === resource.uri` (the **current** form); the read tool gets `visibility: ['model','app']`; and the serialized output **never** contains the removed deprecated string `ui/resourceUri` (i.e. no `_meta["ui/resourceUri"]`) (FR-007, acceptance #4/#6, quickstart §5). Must fail.

- [x] **T012** [P] Write `packages/plugins/proto-mcp-apps/test/visibility-policy.test.ts` — `decideVisibility(nature)`: a read tool (`mutates:false`) → `{ visibility:['model','app'], requiresHostApproval:false }`; a mutating tool (`mutates:true`) → `{ visibility:['model','app'], requiresHostApproval:true }` (`"app"` present **only with** host approval); a `modelOnly` tool → `{ visibility:['model'], … }` and is **NOT** app-callable; an app-initiated call to a tool lacking `"app"` is **rejected at the boundary**, not silently executed (FR-008, acceptance #5, edge case, quickstart §5). Must fail.

### App-callback (grounding-stack) tests

- [x] **T013** [P] Write `packages/plugins/proto-mcp-apps/test/app-callback.test.ts` — `handleAppCall({tool,args,hostApproved})` routes the call through Ever Zero's (stubbed) `policy.run` — the **same** grounding/provenance/permission path a human/MCP request takes — and `hostApproved: true` alone does **NOT** skip Ever Zero's grounding gate (host approval is **additive**) (FR-011, FR-014, acceptance #10, quickstart §7). Encode the `[NEEDS CLARIFICATION]` (does Ever Zero add its own confirmation beyond host approval?) as a TODO/skipped assertion pending Governance. Must fail.

### Contribution / additivity tests

- [x] **T014** [P] Write `packages/plugins/proto-mcp-apps/test/contribution.test.ts` — the plugin registers as a **`ProtocolPoint` contribution** with `id: 'mcp-apps'` that **accumulates** beside `@ever-zero/proto-mcp` / `@ever-zero/proto-rest` / `@ever-zero/llms-txt` (`contributions(ProtocolPoint).map(p=>p.id)` contains `['mcp','rest','llms-txt','mcp-apps']`) without editing the core; installing it does **not** disable, alter, or take precedence over the human-HTML / JSON-MCP / Markdown projections (additive) (FR-009, FR-010, acceptance #7/#12, quickstart §1/§9). Must fail.

### No-iframe-scoping tests

- [x] **T015** [P] Write `packages/plugins/proto-mcp-apps/test/no-iframe.test.ts` — the human projection of the **same** plan, rendered into a browser Ever Zero controls, contains **no** `<iframe` and is **unchanged** by the presence of `@ever-zero/proto-mcp-apps`; `no-iframe-guard.ts` asserts the plugin emits no iframe into any Ever Zero-controlled surface (the host's iframe is the foreign host's sandbox on an inert bundle) (FR-015, NFR-001, acceptance #9, quickstart §6). Must fail.

### Determinism / cache tests

- [x] **T016** [P] Write `packages/plugins/proto-mcp-apps/test/determinism.test.ts` — for a fixed `(intent, data-version, kit, seed)` two `projectMcpApp(...)` calls return a **byte-identical** bundle (`a.text === b.text`, pinned via `toMatchSnapshot()` under `__snapshots__/`); the per-session `ui/*` bridge handshake (session ids etc.) is **excluded** from the cached bundle; `cache-key.ts` keys the static bundle on `intent+data-version+kit+seed` only (FR-012, NFR-002, acceptance #11, quickstart §8). Encode the `[NEEDS CLARIFICATION]` (exact cache-key boundary vs. `010`) as a TODO. Must fail.

### ext-apps adapter tests

- [x] **T017** [P] Write `packages/plugins/proto-mcp-apps/test/ext-apps-adapter.test.ts` — the live `ui/*` bridge is built on `@modelcontextprotocol/ext-apps` (`new App()` / `await app.connect()`) and the bridge is the **only** live channel (`ui/initialize` → `McpUiInitializeResult` → `ui/notifications/initialized` → host pushes tool-input → tool-result); the legacy `window.openai` layer is **not** the primary surface (FR-013, acceptance #8, plan Technical Context). Must fail.

### Contract / end-to-end integration test

- [x] **T018** Write `packages/plugins/proto-mcp-apps/test/contribution-e2e.test.ts` end-to-end against the `contracts/mcp-apps-projection.contract.ts` surface — `McpAppsContribution.build(deps)` → `McpAppsSurface` whose `project(input)` returns a conformant `UiResource` (right `uri`/`mimeType`, derived `csp`, empty-unless-declared `permissions`), whose `wireTools(...)` returns conformant `ToolUiWiring[]` (current form + visibility policy), and whose `handleAppCall(...)` routes through `deps.policy` — exercising the full quickstart §1–§9 walkthrough against the SEP-1865 constants (`MCP_APP_MIME`, `ui://`). Depends on the fixtures (T006) and all unit specs (T007–T017) existing red.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

- [x] **T019** Implement the CSP derivation in `packages/plugins/proto-mcp-apps/src/meta-ui/derive-csp.ts` — map the grounded data sources/origins the component reads to the four axes (`grounding.sources.connect → connectDomains`, `.resource → resourceDomains`, `.frame → frameDomains`, `.baseUri → baseUriDomains`), apply **restrictive defaults** (empty) to every un-needed axis, never emit `*`/wildcard, and **fail closed** when a source origin cannot be resolved at projection time (FR-005, NFR-003, D3). Makes T009 green. Depends on T006 (grounding types/fixtures).

- [x] **T020** [P] Implement the permissions derivation in `packages/plugins/proto-mcp-apps/src/meta-ui/derive-permissions.ts` — return `grounding.declaredPermissions` (a subset of `camera|microphone|geolocation|clipboard-write`); empty by default, populated **only** from a declared capability need (FR-006). Makes T010 green.

- [x] **T021** Implement the `_meta.ui` assembler in `packages/plugins/proto-mcp-apps/src/meta-ui/meta-ui.ts` — compose `UiMeta { csp, permissions, display? }` from `derive-csp` + `derive-permissions` plus any spec-permitted border/display prefs; restrictive by default (FR-004). Depends on T019, T020.

- [x] **T022** [P] Implement the visibility policy in `packages/plugins/proto-mcp-apps/src/tools/visibility-policy.ts` — the deterministic `VisibilityPolicy`: `modelOnly → {['model'], approval:false}`; read (`mutates:false`) → `{['model','app'], approval:false}`; mutate (`mutates:true`) → `{['model','app'], approval:true}` (`"app"` gated by host approval); a tool lacking `"app"` is not app-callable (FR-008, contract `VisibilityPolicy`). Makes T012 green.

- [x] **T023** Implement tool wiring in `packages/plugins/proto-mcp-apps/src/tools/wire-tools.ts` — emit per-tool `_meta.ui = { resourceUri: resource.uri, visibility }` using the **current** `_meta.ui.resourceUri` form (NEVER the deprecated `_meta["ui/resourceUri"]`), with `visibility` taken from the policy (FR-007, FR-008). Makes T011 green. Depends on T022.

- [x] **T024** Implement the inert bundle emitter in `packages/plugins/proto-mcp-apps/src/emit-bundle.ts` — reuse the (injected) render kit + no-iframe stack via `@ever-zero/core` interfaces to produce a self-contained, host-agnostic, inert HTML bundle (server-side execution, signal islands, CSP + Trusted Types, Shadow-DOM encapsulation), whose only live surface after framing is the `ui/*` bridge; a thin lowering, NOT a new renderer/IR (FR-003, §58, §9.4 *Scope*, NFR-007). Makes T008 green. Depends on T006 (kit stub).

- [x] **T025** [P] Implement the static-bundle cache key in `packages/plugins/proto-mcp-apps/src/determinism/cache-key.ts` — derive the key from `intent + data-version + kit + seed`, excluding the per-session `ui/*` bridge so the static bundle is byte-reproducible and cacheable on the human-HTML keys (FR-012, NFR-002, D7). Helps make T016 green.

- [x] **T026** Implement the projection entry in `packages/plugins/proto-mcp-apps/src/project-ui-resource.ts` — `projectMcpApp(input): UiResource`: build the `ui://${slug}` `uri`, set `mimeType: text/html;profile=mcp-app`, call `emit-bundle` for `text`/`blob`, attach `_meta.ui` from `meta-ui.ts`, and key the result via `cache-key` for determinism (FR-001, FR-002, FR-012). Makes T007 + T016 green. Depends on T021, T024, T025.

- [x] **T027** [P] Implement the `ext-apps` adapter in `packages/plugins/proto-mcp-apps/src/bridge/ext-apps-adapter.ts` — a thin wrapper over `@modelcontextprotocol/ext-apps` (`new App()` / `await app.connect()`) exposing the `ui/*` JSON-RPC-over-`postMessage` bridge as the **only** live channel; the legacy `window.openai` is not the primary surface (FR-013, NFR-007). Makes T017 green.

- [x] **T028** Implement the app-callback router in `packages/plugins/proto-mcp-apps/src/bridge/app-callback.ts` — route an app-initiated `tools/call` (over the `ui/*` bridge) through Ever Zero's **normal** grounding/provenance/permission stack via the injected `deps.policy.run`; reject a call to a tool lacking `"app"` visibility at the boundary; treat `hostApproved` as **additive**, never a replacement for Ever Zero's gate (FR-011, FR-014, §27/§31). Makes T013 green. Depends on T022 (visibility check), T027.

- [x] **T029** Implement the no-iframe guard in `packages/plugins/proto-mcp-apps/src/no-iframe-guard.ts` — assert/verify the plugin emits **no** iframe into any Ever Zero-controlled surface (the host's iframe is the foreign host's sandbox); guards `emit-bundle` output and is asserted by the human-projection-unchanged test (FR-015, NFR-001). Makes T015 green. Depends on T024.

- [x] **T030** Implement the `ProtocolPoint` contribution in `packages/plugins/proto-mcp-apps/src/contribution.ts` — the `McpAppsContribution { id: 'mcp-apps', build(deps): McpAppsSurface }` whose surface exposes `project` / `wireTools` / `handleAppCall`, accumulating beside the other protocol surfaces and never replacing one (FR-009, FR-010). Makes T014 green. Depends on T023, T026, T028.

- [x] **T031** Implement the plugin entry in `packages/plugins/proto-mcp-apps/src/index.ts` — `definePlugin` (from `@ever-zero/plugin`) that **contributes** the `ProtocolPoint` entry from `contribution.ts`, declares least-privilege `needs`, and re-exports `projectMcpApp` and the contract types; selectable by token in `ever.yml`, never build-wired (FR-009, NFR-005, Principle 8/9). Makes T018 green. Depends on T030.

---

## Phase D — Integration (wire into the kernel / projector relay / schema as relevant)

- [x] **T032** Wire the contribution into the projector relay seam — `contribution.ts` consumes the `@ever-zero/core` projector relay (§75.3) so the MCP-Apps target is the **fourth** lowering behind the existing `lower(plan, audience)` relay rather than a duplicated planner; the relay hands the resolved `(plan, grounding, kit)` to `project()` (FR-001, NFR-004, §3/§36 "one plan, four projections", plan "Projection relay"). Updates `packages/plugins/proto-mcp-apps/src/contribution.ts`.

- [x] **T033** Wire `wireTools` against the live schema/tool set — the contribution reads the tools defined by the day-0 protocol surfaces (`@ever-zero/proto-mcp`, `009-interface-protocols`) through `@ever-zero/core` types and attaches `_meta.ui.resourceUri` + `visibility` to **existing** tools (it defines no new tools), confirming the wiring is additive (FR-007, FR-008, FR-010, plan Project Structure note). Updates `packages/plugins/proto-mcp-apps/src/tools/wire-tools.ts`.

- [x] **T034** Validate plugin options against `ever.schema.json` at load — load the bundled `ever.schema.json` (Standard Schema) and validate the selected options (delivery mode, approval policy, external-URL toggle) before the contribution builds, so a bad `ever.yml` selection fails fast (FR-016, NFR-005). Touches `packages/plugins/proto-mcp-apps/src/index.ts` + `ever.schema.json`.

- [x] **T035** Add the runtime-install / additivity integration test `packages/plugins/proto-mcp-apps/test/runtime-install.test.ts` — a fresh `0 add mcp-apps` (selection diff in `ever.yml`) is picked up at boot as a `ProtocolPoint` contribution with **no core rebuild** and no build-graph entry, and the other agent surfaces (JSON/MCP, Markdown) still answer a non-MCP-Apps host unchanged (FR-009, FR-010, NFR-005, acceptance #12, quickstart §1/§9). Depends on T031.

- [x] **T036** Add the workspace wiring so the package builds and tests from the repo root — register `packages/plugins/proto-mcp-apps` in the root workspace config and the Turborepo/build pipeline (`build`, `test`, `typecheck` tasks), confirming `@ever-zero/proto-mcp-apps` resolves from the workspace and its `@ever-zero/plugin` / `@ever-zero/core` deps link (quickstart §0 prerequisites). Touches root `package.json` / `pnpm-workspace.yaml` / `turbo.json`. Can land once the package compiles (after T031).

---

## Phase E — Polish (docs, determinism guard, edge cases, audit)

- [x] **T037** [P] Author `packages/plugins/proto-mcp-apps/README.md` from `quickstart.md` — install + select the plugin, project a route's plan to a `ui://` resource, the derived-CSP / empty-permissions checks, the visibility-policy table, the no-iframe-scoped note, and the golden-bundle pinning walkthrough (FR-001, §36). Docs-only.

- [x] **T038** [P] Pin the golden static bundle in `packages/plugins/proto-mcp-apps/test/__snapshots__/` — commit the byte-exact `ui://` bundle and the exact `_meta.ui.csp` allow-lists for the `grounded-plan` fixture so any non-determinism (ordering, generated ids, timestamps leaking from `ext-apps` scaffolding) breaks the snapshot; the per-session bridge is explicitly excluded (FR-012, NFR-002, Complexity & Risks "Determinism of the bundle"). Depends on T026 green.

- [x] **T039** [P] Add the fail-closed CSP guard test in `packages/plugins/proto-mcp-apps/test/fail-closed-csp.test.ts` — assert that for **every** axis, an unresolvable/ambiguous origin yields denial (omit/throw), never a `*` or permissive allow-list — the grounding-as-CSP invariant cannot regress to a wildcard (NFR-003, Complexity & Risks "CSP derivation is load-bearing"). Edge case / guardrail. Depends on T019.

- [x] **T040** [P] Add the same-trust-boundary / no-iframe audit `packages/plugins/proto-mcp-apps/test/no-iframe-audit.test.ts` — assert nothing in the plugin opens an iframe into an Ever Zero-controlled surface and the human projection is byte-unchanged with the plugin installed vs. not; anything the bundle renders is inert and routed through the no-iframe stack (FR-015, NFR-001, §9.4 *Scope*, Principle 6). Edge case.

- [x] **T041** [P] Add the host-agnostic-bundle test `packages/plugins/proto-mcp-apps/test/host-agnostic.test.ts` — the same plan requested by two hosts with different sandbox defaults (e.g. ChatGPT "skybridge" vs. Claude) yields the **same** bundle + `_meta.ui`; no host-specific sandbox/`Permissions-Policy`/display-mode is baked in (NFR-007, edge case). Edge case.

- [x] **T042** [P] Record the five open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites — (1) mutation-approval sufficiency (`src/tools/visibility-policy.ts` + `src/bridge/app-callback.ts`, T022/T028); (2) cache-key boundary vs. `010` (`src/determinism/cache-key.ts`, T025); (3) fail-closed-vs-JSON-fallback CSP (`src/meta-ui/derive-csp.ts`, T019); (4) external-URL `ui://` support in MVP (`src/project-ui-resource.ts` + `ever.schema.json`, T026/T002); (5) MVP-vs-post-MVP placement (README/manifest) — each linked to `research.md` "Open items routed to Governance" (plan Complexity & Risks). Docs/comments.

- [x] **T043** [P] Final no-vendor / single-dep audit `packages/plugins/proto-mcp-apps/test/no-vendor.test.ts` — assert the package's only notable third-party runtime dep is `@modelcontextprotocol/ext-apps`, that it imports `@ever-zero/plugin` / `@ever-zero/core` as **types** with no vendor/agent-host SDK (Claude/ChatGPT/Goose) edge and no legacy `window.openai`/`mcp-ui` primary dependency (CON-001, FR-013, NFR-005, Principle 8). Edge case / guardrail.

---

## Phase F — Additive seams shipped beyond the original plan (documented post-hoc; T044–T051)

> These tasks DOCUMENT seams already present in the shipped `packages/plugins/proto-mcp-apps`,
> added on top of T001–T043 to keep tasks ↔ code aligned (FR-017…FR-026, NFR-008, NFR-009). No
> original task was removed or renumbered. Items realized in code are marked `[x]`; the genuinely
> open Governance follow-ups are marked `[ ]`.

- [x] **T044** Centralize the projection's domain types in `packages/plugins/proto-mcp-apps/src/types.ts` (the type home that mirrors `contracts/` + adds `PolicyRunner`, `ProjectorRelay`, `McpAppsSurfaceId`, `MCP_APPS_SURFACE_ID`) and re-export the public surface + types from `src/index.ts`. The upstream `UIPlan`/`RenderKit`/`GroundingContext`/`Tool` live here as structural seams pending `@ever-zero/core` exports (`TODO(M-core)`). (NFR-006, plan "Key dependencies".)

- [x] **T045** Implement the delivery-mode + display options on the projection — `projectMcpApp(input, options?: { delivery, display })`, `ProjectOptions`, `emitBundle(plan, kit, delivery)`, `Delivery = 'text'|'blob'`, with the exactly-one-of `text`/`blob` key invariant (`exactOptionalPropertyTypes`) and the `display`-only-when-non-empty branch. Covered by `test/v2-features.test.ts`. (FR-017, FR-004.)

- [x] **T046** Implement the concrete render-kit delegate path + day-0 inert fallback in `src/emit-bundle.ts`, delegating to `@ever-zero/kit-html` `createRenderKit().renderInertHtml` when present and emitting a minimal inert document otherwise; add the inert-script hardening (`escapeForInertScript`: `<`/`>`/U+2028/U+2029) and `isSelfContained`. Covered by `test/emit-bundle.test.ts` + `test/emit-bundle-escaping.test.ts`. (FR-018, FR-019.)

- [x] **T047** Harden CSP derivation in `src/meta-ui/derive-csp.ts` — `BARE_HOST` validation, `WILDCARD_TOKENS`, full-origin→host normalization (port-preserving), `FailClosedCspError`, and the post-derivation `assertNoWildcard` guard. Covered by `test/derive-csp-hardening.test.ts` + `test/fail-closed-csp.test.ts`. (FR-020, NFR-003.)

- [x] **T048** Implement the deterministic `ui://` URI builder in `src/project-ui-resource.ts` (slugified intent + FNV-1a-32 suffix of the cache key) and the canonical-order/de-dup invariants in `derive-permissions.ts` (NFR-008). Covered by `test/v2-features.test.ts` + `test/determinism.test.ts`. (FR-021, NFR-008.)

- [x] **T049** Implement the opt-in cross-projection cache-key consistency guard `assertCacheKeyConsistent` + `CacheKeyMismatchError` + `cacheKeyParts`/`BundleCacheKeyParts` in `src/determinism/cache-key.ts`, taking `intent`/`dataVersion` from the authoritative grounding. Covered by `test/cache-key-consistency.test.ts`. (FR-022, NFR-004.)

- [x] **T050** Implement the lazy `ext-apps` bridge adapter (`connectAppBridge`, `ExtApp`, `AppBridgeOptions`, `BRIDGE_SURFACE`) with a dynamic `import()` at connect time so the static bundle needs no live library; and the kernel contribution adapter in `src/index.ts` (`toKernelContribution`: `{ id, build }` → `{ path: '/mcp-apps', build, id, capabilities }`, `TODO(M0)`). Covered by `test/ext-apps-adapter.test.ts` + `test/contribution.test.ts`. (FR-025, FR-026.)

- [x] **T051** Add the `ever.schema.json` fail-safe-default knobs (`delivery`, `mutationApproval`, `externalUrl`, `failClosedCsp`) and the `mutationApproval` policy wiring in `src/bridge/app-callback.ts` (`AppVisibilityError`, `isAppCallable` boundary reject, `policy.run` always runs). Covered by `test/app-callback.test.ts` + `test/visibility-policy.test.ts`. (FR-024, FR-023, NFR-009.)

- [ ] **T052** *(Governance follow-up — do NOT implement until ruled)* Finalize the two open policy questions and replace the fail-safe defaults if Governance rules otherwise: (a) app-mutation approval sufficiency (`mutationApproval` `host` vs `host+ever`); (b) cache-key composition with the `010` two-layer cache. Un-skip the two skipped tests once decided. Routed to Governance — research.md "Open items" / "Known gaps".

- [ ] **T053** *(Governance follow-up — do NOT implement until ruled)* If Governance enables `failClosedCsp: 'json-fallback'` and/or `externalUrl: true`, wire the contribution-level JSON/Markdown fallback path and the external-URL `ui://` delivery (currently gated off, default `deny`/`false`). research.md "Known gaps" item 5.

---

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T005 precede all of Phase B and C. T006 (fixtures) depends on T005 (source stubs) and gates the integration tests T018 + T035.
- **TDD ordering:** every Phase B test (T007–T018) is authored *red* before its Phase C counterpart. Specifically: T007→T026, T008→T024, T009→T019, T010→T020, T011→T023, T012→T022, T013→T028, T014→T030, T015→T029, T016→{T025,T026}, T017→T027, T018→T031.
- **`_meta.ui` chain:**
  - T019 (CSP) + T020 (permissions) block T021 (the `meta-ui` assembler).
  - T021 + T024 (bundle) + T025 (cache key) block T026 (the `projectMcpApp` entry).
- **Tools chain:** T022 (visibility policy) blocks T023 (wire-tools) and T028 (app-callback boundary check).
- **Bridge chain:** T027 (ext-apps adapter) blocks T028 (app-callback).
- **Contribution/index:** T023 + T026 + T028 block T030 (the contribution); T030 blocks T031 (the plugin entry/index).
- **Integration after core:** T032/T033/T034 depend on T030/T031; T035 depends on T031; T036 (workspace wiring) can land once the package compiles (after T031) but before the full suite runs green.
- **Polish last:** T037–T043 depend on a green Phase C/D (the modules they document, pin, profile, or audit must exist) — notably T038→T026, T039→T019, T040→T029.

## Parallel Execution Examples

**Batch 1 — Setup scaffolding (after T001 package manifest exists):**
```
T002 [P]  ever.schema.json
T003 [P]  tsconfig.json
T004 [P]  vitest.config.ts
T005 [P]  src/* stubs
```
Different files, no shared state — run together. (T006 fixtures follow once T005 stubs import-resolve.)

**Batch 2 — Tests-first, written red in parallel (after T006):**
```
T007 [P]  test/project-ui-resource.test.ts
T008 [P]  test/emit-bundle.test.ts
T009 [P]  test/derive-csp.test.ts
T010 [P]  test/derive-permissions.test.ts
T011 [P]  test/wire-tools.test.ts
T012 [P]  test/visibility-policy.test.ts
T013 [P]  test/app-callback.test.ts
T014 [P]  test/contribution.test.ts
T015 [P]  test/no-iframe.test.ts
T016 [P]  test/determinism.test.ts
T017 [P]  test/ext-apps-adapter.test.ts
```
Each writes a distinct test file; all must fail before Phase C begins. (T018 follows once these exist.)

**Batch 3 — Independent core modules (after their tests are red):**
```
T020 [P]  src/meta-ui/derive-permissions.ts
T022 [P]  src/tools/visibility-policy.ts
T025 [P]  src/determinism/cache-key.ts
T027 [P]  src/bridge/ext-apps-adapter.ts
```
No shared file; they converge later at T021/T026/T028/T030.

**Batch 4 — Polish (after Phase C/D green):**
```
T037 [P]  README.md
T038 [P]  test/__snapshots__/ golden bundle
T039 [P]  test/fail-closed-csp.test.ts
T040 [P]  test/no-iframe-audit.test.ts
T041 [P]  test/host-agnostic.test.ts
T042 [P]  NEEDS-CLARIFICATION TODOs
T043 [P]  test/no-vendor.test.ts
```
