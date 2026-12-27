# Implementation Plan: Interface protocols: REST, MCP, GraphQL, llms.txt

**Spec**: ./spec.md · **Repo**: ever

> Scope: the machine-facing protocol surfaces an Ever Zero site exposes — REST + OpenAPI at
> `/api` (`proto-rest`), an MCP server (`proto-mcp`), the static `/llms.txt` + `/llms-full.txt`
> index (`llms-txt`), the **MCP-Apps `ui://` interactive surface (`proto-mcp-apps`) — the
> fourth agent projection (v2, §36)**, and a later GraphQL surface at `/graphql`
> (`proto-graphql`). Each is a swappable plugin that **contributes to `ProtocolPoint`** and is
> *projected from the one Standard-Schema data definition* / the one shared UI plan (§36 Table 18,
> §72.5). This feature owns the protocol plugins' **registration** and their shared use of
> intent/plan/projection; it does **not** own the kernel (001), the render/IR engine and the
> `ui://` lowering (004), the **detailed MCP-Apps surface contract ([025-mcp-apps-projection](../025-mcp-apps-projection/spec.md))**,
> the data-repo schema authoring, the Agent, or the cache — those are resolved providers/seams
> it consumes. Everything traces to the design doc (§3, §36 Table 18 + the MCP-Apps projection
> at p. 58, §42/§65.1 the bi-modal trace at p. 106, §44/M4, §72.5, §74.1, §9.4, Appendix L.1, and
> the implementation references 7 and 15–18); nothing is invented. Genuine gaps are marked
> `[NEEDS CLARIFICATION]`.

## Technical Context

| Concern | Choice | WHY (Appendix L / design doc) |
|---|---|---|
| Language / runtime | **TypeScript on Node ≥ 24 (Active LTS)** | Appendix L.1 Table 34: latest LTS, above Vite 8's floor. Constitution Principle 12 / NFR-008: the MVP ships a single complete TypeScript runtime; Python/Rust deferred and MUST NOT fork the contract. |
| Server substrate (fixed) | **Nitro v3 / h3 v2** (Fetch-native, Rolldown) | Appendix L.1 Table 34 (substrate is Nitro-only). §36: "MCP, h3, and Yoga all build on Fetch + Standard Schema", so every protocol handler is a Fetch handler the h3 server mounts. Fixed substrate (Principle 8) — not a swappable row. |
| REST + OpenAPI | **h3 v2 + `zod-openapi`** (`proto-rest`) | §36 Table 18 ("Nitro h3 + zod-openapi", "schema → routes + spec"); §72.5 ("/api (h3 + zod-openapi)"); impl ref 17 (`https://h3.dev/`). One Standard-Schema data definition → addressable routes **and** the published OpenAPI spec, no hand-written routes. |
| MCP server | **`@modelcontextprotocol/sdk`** (official TS SDK) (`proto-mcp`) | §36 Table 18 ("@modelcontextprotocol/sdk", "schema → MCP resources + tools"); §72.5 ("tools / resources / prompts (MCP SDK)"); impl ref 18 (`typescript-sdk`). Fetch-native, slots into the same h3 server. |
| MCP-Apps surface (v2, fourth projection) | **`@modelcontextprotocol/ext-apps`** (`proto-mcp-apps`) | §36 "The MCP-Apps projection": the projector lowers the **same** UI plan to a `text/html;profile=mcp-app` `ui://` resource (SEP-1865); `proto-mcp-apps` registers the resource, wires tools via `_meta.ui.resourceUri` (visibility default `["model","app"]`; mutating tools require `"app"` + host approval) and derives `_meta.ui.csp` from the grounded data versions. **NOT deferred** (§44 deferred-list: "MCP Apps … is not deferred"); §9.4 scopes the no-iframe rule to human output — the host owns the iframe sandbox. **Detailed surface contract lives in [025-mcp-apps-projection](../025-mcp-apps-projection/spec.md)**; this feature only registers it as a fourth `ProtocolPoint` contribution. impl ref 7. |
| llms.txt | **static generation** (`llms-txt`) | §36 Table 18 ("static generation", "content → index"); §72.5. `/llms.txt` + `/llms-full.txt` derived from repo content; the cheapest read surface is content-negotiated Markdown, which needs **no** plugin (§36). |
| GraphQL (later) | **Pothos + graphql-yoga** (`proto-graphql`) | §36 Table 18 ("Pothos + graphql-yoga", "schema → types + resolvers"); §72.5; §74.1 worked example ("0 add graphql" — schema → Pothos `objectType` → `createYoga` → h3 mounts the Fetch handler); impl refs 15, 16. Out of MVP day-0 scope; must be addable without disturbing the others. |
| Schema (the linchpin) | **Standard Schema (Zod default), swappable** | §36 ("The linchpin is Standard Schema (Zod/Valibot/…)"); Appendix L.3 Table 36 ("Zod via Standard Schema … keeps the validator swappable"). The **single** data definition every surface projects from (FR-001). `@standard-schema/spec` is the type seam (see 004 contract). |
| Projection seam | **`RenderEngine.project(plan, audience)`** (from 004) | §42 p. 106 trace + §3 Figure 2: one plan, many projections. Audiences typed in 004's contract: `'human-html' \| 'agent-json' \| 'agent-markdown'`, plus the v2 **`'agent-mcp-app'`** audience that lowers to the `ui://` bundle (004 owns the new projection; §36). A protocol surface *lowers the shared plan*, it does not re-plan (FR-010, FR-011, FR-019, NFR-005). |
| Registration seam | **`ProtocolPoint` extension point** (from 001/`@ever-zero/plugin`) | §72.5 ("All register against `ProtocolPoint`"); §32 Listing 14/18 (`reg.get(ProtocolPoint).add(...)`). Contributions **accumulate** (many coexist), not provider-resolve (one wins). FR-008, FR-017. |
| Config / selection | **`ever.yml` (declarative YAML)**, by token | Appendix L.1 Table 34; §73 ("ever.yml: extensions += graphql"); Constitution Principle 1/9. Selecting/removing a protocol is an `ever.yml` diff, never an `ever.config.ts`, never a build-graph edit (NFR-002, NFR-003). |
| Storage | **None of its own.** REST/MCP/GraphQL read live via the resolved `GitProvider`/`GroundingProvider`/`DataSource`; llms.txt is a build artifact written to the cache, **never** to the data repo. Secrets by name via the secrets provider. | Constitution Principle 1 (no code/artifacts in the data repo) and 9 (secrets by reference); §65.2 (non-Git data sources are later DataSource plugins — out of scope here). |
| Cache | **Resolved `CacheProvider` (unstorage), shared keys** | §42 p. 106: cache key = `hash(route, intent, AUDIENCE, visitorClass, dataVersion, modelVersion, kitVersion)` — the two traces "share every key field EXCEPT audience". NFR-004: an agent request and the human equivalent warm each other. The protocol plugins do not own the cache; they enter the *same* keyed pipeline. |
| Testing | **Vitest** (unit + contract + golden); a bi-modal proof harness | Vite-native runner consistent with the Vite 8 substrate (Appendix L.1). §42/§65.1: the bi-modal proof (REST + MCP + llms.txt converging on one pipeline) is an *acceptance artifact* (FR-018). [NEEDS CLARIFICATION: the doc names no specific unit-test runner; Vitest chosen for substrate consistency, not from the doc.] |
| Target / runtime profile | **Authoring on Node 24; surfaces run anywhere Nitro deploys** (Node/Bun/Deno/edge) | §43: every Ever Zero dependency is runtime-agnostic; h3/Yoga/MCP are all Fetch-native so they are deploy-portable via Nitro presets (Appendix L.1). |
| Performance & constraints | Surfaces sit on the **cache-first** path *before* inference; projection is cheap and deterministic; HIT skips the Agent entirely for either audience. | §42 p. 106 ("HIT … skip the Agent entirely — the fast path"); Constitution Principle 4. NFR-004/NFR-005: a plan paid for once is reused across surfaces; projection is deterministic for fixed `(intent, data-version, seed)`. |

> **As-shipped deltas (additive — the rows above remain the design-doc defaults):**
> - **Server substrate / REST**: the shipped `@ever-zero/proto-rest` depends on `h3@^1.13.0` (h3 **v1**, not v2) + `zod@^3`, and emits the OpenAPI 3.1 document with an in-package, zod-openapi-*style* emitter (`openapi-from-schema.ts`) rather than the `zod-openapi` package. The contribution currently returns a direct Fetch handler equivalent to the h3 route set (`TODO(M2)` to mount on a real `h3` app). The route set + validation are identical either way. Upgrading to h3 v2 / `zod-openapi` is a future, additive swap.
> - **MCP transport**: `@ever-zero/proto-mcp` builds the canonical `@modelcontextprotocol/sdk@^1.12` server and exposes a thin Fetch handler (GET advertises the surface; POST routes `tools/call` through the generated server). The SDK `StreamableHTTPServerTransport` Fetch bridge is deferred (`TODO(M4)`); the generated tools/resources/prompts are untouched by that swap.
> - **Schema seam**: most plugins import `StandardSchemaV1` from `@ever-zero/core` (a first-party workspace dependency) — `proto-rest`/`proto-mcp`/`llms-txt`; `proto-graphql` imports it from `@standard-schema/spec` directly, and `proto-rest`/`proto-mcp`/`proto-graphql` still list `@standard-schema/spec` as a dep. `@ever-zero/core`/`@ever-zero/plugin` are NOT protocol vendors, so NFR-002 still holds. `proto-rest`/`proto-mcp` also bundle `zod` as the default validator.
> - **MCP-Apps audience**: the fourth projection is modeled via the `MCP_APP_MIME` constant (`text/html;profile=mcp-app`) + the `@ever-zero/kit-html` `src/projection/mcp-apps.ts` projector reused by `@ever-zero/proto-mcp-apps` (`projectMcpApp`), NOT as a fourth `Audience` enum value `'agent-mcp-app'` in `@ever-zero/core`. `@modelcontextprotocol/ext-apps@^1.7` lives only in `proto-mcp-apps`. (§36; 025/004 own the surface/projection.)
> - **`proto-shared`**: not a shipped package. The conflict/provenance/projection/data-definition helpers are inlined in each plugin and re-exported from its `index.ts` against the SAME contract (see Project Structure note below).

**Key dependencies (direct, with WHY):**

- `h3` v2 + `zod-openapi` — `proto-rest`: Standard-Schema data definition → REST routes + OpenAPI spec; Fetch-native, mounted on the Nitro/h3 server (§36 Table 18, impl ref 17).
- `@modelcontextprotocol/sdk` — `proto-mcp`: the canonical MCP server (tools/resources/prompts) generated from the schema; Fetch-native (§36 Table 18, §72.5, impl ref 18).
- `@modelcontextprotocol/ext-apps` — `proto-mcp-apps` (v2, fourth projection): registers the `ui://` `text/html;profile=mcp-app` resource (SEP-1865), wires tools via `_meta.ui` with the visibility/approval policy, and derives the `_meta.ui.csp` allow-lists; lowers the **same** UI plan, no second backend. Surface internals owned by [025-mcp-apps-projection](../025-mcp-apps-projection/spec.md). (§36, impl ref 7).
- `@pothos/core` + `graphql-yoga` — `proto-graphql` (later): schema → Pothos `objectType`s + resolvers → `createYoga` Fetch handler (§36 Table 18, §74.1, impl refs 15–16).
- `@standard-schema/spec` (types only) — the shared data-definition type the four plugins consume; **no validator vendor is baked in** (Appendix L.3; §36).
- `@ever-zero/plugin` (workspace, types) — `definePlugin`, `ProtocolPoint`, the `Registrar` (`reg.get(ProtocolPoint).add(...)`). The plugins author against this; the kernel loads them.
- `@ever-zero/core` (workspace, types) — the `RenderEngine.project` / `Audience` / intent / plan seams (owned by 004) the surfaces lower through.

Each protocol package carries its own vendor dependency and **the core carries none** (§65.3: "the core carries no vendor dependency; plugins do"; NFR-002, NFR-010). `llms-txt` has *no* third-party protocol dependency at all (static generation).

## Constitution Check

| # | Principle | Status | Note |
|---|---|---|---|
| 1 | Data repo is facts, never code | **PASS** | The data definition is a fact (schema/config); the OpenAPI spec, MCP manifest, GraphQL SDL, and llms.txt are **generated artifacts** built to the cache, never committed to the data repo. Protocol selection lives in declarative `ever.yml`, never `ever.config.ts`. NFR-002, NFR-010. |
| 2 | Agent is the request handler | **PASS** | A protocol surface is a *doormat* (ingress) + an *exit ramp* (projection); between them the **same Agent** runs the same plan (§42 p. 106: "the agent path is the human path minus the lowering"). The MCP surface does not become a second handler — it maps the call to the same typed intent (FR-005, FR-010). |
| 3 | Probabilistic planning, deterministic output | **PASS** | Each surface lowers the **validated** IR; projection is cheap and deterministic for fixed `(intent, data-version, seed)` (NFR-005). FR-013: every surface validates inbound args against the schema and rejects non-conforming requests rather than emitting unvalidated output. |
| 4 | Cache-first | **PASS** | Surfaces enter the fixed pipeline *before* inference; a cache HIT serves either audience without touching the Agent (§42 p. 106). NFR-004: agent and human requests share the cache-key family and differ essentially in `audience`. |
| 5 | No hallucinated facts — grounded | **PASS** | FR-014: output on every surface is grounded in the repo/data source, carries provenance, never presents an ungrounded model claim as fact, and **never executes instructions injected through data** (a hard requirement for MCP `tools/call` and REST/GraphQL args alike). |
| 6 | Sandboxed execution — no iframes, ever | **PASS (boundary honored)** | The rule is **scoped to human output** (§9.4): on Ever Zero's own human path nothing ships as client script and no iframe is used for isolation. The v2 **MCP-Apps** surface (FR-019/FR-020, NFR-007) is **served** (not deferred) as an *agent-targeted* projection: Ever Zero emits an inert, self-contained `ui://` bundle and the **foreign agent host** frames it in the host's own sandboxed iframe per SEP-1865 — the host's trust boundary, never Ever Zero's human surface. Serving it introduces no iframe on the human path; honoring the host-mandated sandbox is explicitly *not* a violation (§9.4 / §36). |
| 7 | One source, every audience | **PASS** | The whole feature *is* Principle 7 made literal: one Standard-Schema definition projects to HTML/JSON/Markdown/MCP from one shared plan; human and agent surfaces do **not** diverge into separately authored artifacts (FR-001, FR-010, FR-011, NFR-001). |
| 8 | Everything swappable except the fixed substrate | **PASS** | Protocols are **contributions** behind a typed seam (`ProtocolPoint`), never the fixed substrate; the core carries no protocol-vendor dependency (NFR-002, NFR-010). Adding/removing one is an `ever.yml` token change. |
| 9 | Plugins install at runtime, never build-wired | **PASS** | NFR-003 / FR-008: plugins are loaded/resolved by the kernel via its lifecycle + config waterfall, selected by token, not hard-wired into the build graph. FR-016 / NFR-009: each declares least-privilege `needs` and references secrets by name. |
| 10 | Self-improvement = reviewable, reversible commits | **NA** | Out of scope. The only repo write is the `ever.yml` selection diff (a reviewable fact), which the improvement loop later builds on; generated surface artifacts are cached, not committed. |
| 11 | Stable, crawlable URLs | **PASS** | NFR-006: `/api`, `/graphql`, `/llms.txt`, `/llms-full.txt`, and content-negotiated `.md` URLs are stable, addressable, crawlable. llms.txt + Markdown keep agent-facing content discoverable (FR-006, FR-012). |
| 12 | TypeScript first; one spec across languages | **PASS** | NFR-008: all four surfaces ship as one TypeScript runtime in the MVP; the protocol *contract* (`ProtocolPoint` contribution shape, schema→surface projection) is authoritative for later Python/Rust runtimes, which MUST NOT fork it. |

**Violations / gates:** none. No principle is violated. The open items are clarifications, not constitutional conflicts — see Complexity & Risks and the four `[NEEDS CLARIFICATION]` markers carried from the spec (auth/rate-limit; schema→MCP mapping rule; llms.txt content-selection rule; OpenAPI/GraphQL versioning). The v2 **MCP-Apps** surface and the no-iframe stance are an explicit PASS on Principle 6 (the rule is scoped to human output; the agent host owns the iframe sandbox), not a justified violation — the detailed safety contract for the emitted bundle is owned by [025-mcp-apps-projection](../025-mcp-apps-projection/spec.md).

## Project Structure

Real paths this feature creates in the `ever` monorepo (per §65.3 / §72.5: protocol surfaces are `packages/plugins/proto-*` plugins). The four plugins are distinct workspace packages; a tiny shared internal sits behind them.

```
packages/plugins/
  proto-rest/                       # @ever-zero/proto-rest — REST + OpenAPI at /api (h3 + zod-openapi) — day 0
    package.json
    src/
      index.ts                      # definePlugin: contributes a ProtocolPoint entry at path '/api'
      contribution.ts               # { path: '/api', build: (dataSchema) => h3App }
      routes-from-schema.ts         # Standard-Schema data definition -> addressable routes (FR-004)
      openapi-from-schema.ts        # same definition -> OpenAPI document (zod-openapi) (FR-004)
      validate.ts                   # reject inbound args that fail the schema (FR-013)
    test/
      routes.test.ts  openapi.test.ts  validation.test.ts

  proto-mcp/                        # @ever-zero/proto-mcp — MCP server (tools/resources/prompts) — day 0
    package.json
    src/
      index.ts                      # definePlugin: contributes a ProtocolPoint entry for the MCP server
      contribution.ts               # build: (dataSchema) => MCP server (Fetch handler mounted by h3)
      tools-from-schema.ts          # schema -> MCP tools (act); e.g. list_jobs{team} (FR-002, FR-005)
      resources-from-schema.ts      # schema -> MCP resources (read)
      prompts-from-schema.ts        # schema -> MCP prompts
      map-call-to-intent.ts         # tools/call params -> the SAME typed intent a human request resolves to (FR-010)
      project-result.ts             # shared plan -> MCP tool result (JSON) via RenderEngine.project (FR-011)
    test/
      tools.test.ts  intent-mapping.test.ts  result-projection.test.ts

  proto-mcp-apps/                   # @ever-zero/proto-mcp-apps — MCP-Apps ui:// interactive surface (v2, 4th projection) — §36 / spec 025
    package.json                    # dep: @modelcontextprotocol/ext-apps (vendor lives ONLY here)
    src/
      index.ts                      # definePlugin: contributes a ProtocolPoint entry for the ui:// resource
      contribution.ts               # build: (dataSchema, plan) => registers the ui:// (text/html;profile=mcp-app) resource (FR-019)
      ui-resource-from-plan.ts       # lowers the SAME UI plan -> self-contained ui:// bundle via RenderEngine.project(plan,'agent-mcp-app') (FR-011, FR-019)
      wire-tools.ts                  # wires MCP tools via _meta.ui.resourceUri + visibility policy (default ["model","app"]; mutating -> "app" + host approval) (FR-019)
      csp-from-grounding.ts          # derives _meta.ui.csp connect/resource/frame allow-lists from the grounded data versions (FR-019, FR-020)
    test/
      ui-resource.test.ts  tool-wiring.test.ts  no-human-iframe.test.ts   # asserts inert bundle + no iframe on Ever Zero's human path (FR-020, NFR-007)

  llms-txt/                         # @ever-zero/llms-txt — /llms.txt + /llms-full.txt (static gen) — day 0
    package.json
    src/
      index.ts                      # definePlugin: contributes ProtocolPoint entries for both paths
      contribution.ts               # { path: '/llms.txt' }, { path: '/llms-full.txt' }
      index-from-content.ts         # repo content -> index (selection/ordering rule) (FR-006)
    test/
      llms-txt.test.ts

  proto-graphql/                    # @ever-zero/proto-graphql — GraphQL at /graphql (Pothos + yoga) — LATER (§74.1)
    package.json
    src/
      index.ts                      # definePlugin: contributes a ProtocolPoint entry at '/graphql'
      contribution.ts               # build: (dataSchema) => createYoga(...)  (§74.1 listing)
      schema-to-pothos.ts           # for (t of dataSchema.types) b.objectType(...) -> types + resolvers (FR-007)
    test/
      graphql.test.ts  coexistence.test.ts   # asserts /api + MCP + llms.txt unchanged when added (FR-009)

  proto-shared/                     # @ever-zero/proto-shared (internal) — the schema->surface helpers reused by all
    package.json
    src/
      index.ts
      data-definition.ts            # the typed view of the one Standard-Schema data definition the plugins read
      projection.ts                 # thin adapter over RenderEngine.project(plan, audience) (FR-011)
      conflict.ts                   # deterministic path/capability conflict detection on ProtocolPoint (FR-017)
      provenance.ts                 # provenance/grounding guard applied to every surface's output (FR-014)
    test/
      conflict.test.ts  provenance.test.ts

docs/specs/009-interface-protocols/
  plan.md  research.md  data-model.md  quickstart.md
  contracts/
    protocol-contribution.contract.ts   # the ProtocolPoint contribution shape every proto-* registers
    mcp-surface.contract.ts             # schema -> MCP tools/resources/prompts + tools/call -> intent
    rest-openapi.surface.ts             # schema -> REST routes + the OpenAPI document shape (zod-openapi)
    llms-txt.surface.md                 # the /llms.txt + /llms-full.txt artifact shape
    data-definition.schema.ts           # the Standard-Schema data definition every surface projects from
```

Notes:
- **`ProtocolPoint`, `definePlugin`, the `Registrar`, `RenderEngine`/`Audience` (incl. the v2 `'agent-mcp-app'` audience and the `ui://` lowering), and the data-definition type are imported, not defined here** — they are owned by 001 (`@ever-zero/plugin`/kernel), 004 (render/IR), and the schema-authoring feature. This feature only *contributes* to `ProtocolPoint` and *consumes* `RenderEngine.project`.
- Day-0 packages: `proto-rest`, `proto-mcp`, `llms-txt`. `proto-graphql` ships **later** but its package is scaffolded here so coexistence is provable (FR-007, FR-009). `proto-mcp-apps` is the **v2 fourth agent surface** (FR-019/FR-020): its *registration* on `ProtocolPoint` is owned here, while the detailed `ui://`/`_meta.ui`/CSP surface contract is owned by [025-mcp-apps-projection](../025-mcp-apps-projection/spec.md) and the `ui://` projection itself by [004-render-ir](../004-render-ir/spec.md); it is scaffolded here so coexistence with the other surfaces is provable. Only `proto-trpc` remains out of scope (spec Out of Scope; §36 Table 18).
- The `proto-shared` internal exists so the schema→surface, projection, conflict, and provenance logic are written **once** and reused — keeping each `proto-*` package thin and vendor-isolated (NFR-001, NFR-010).
- **As-shipped**: there is **no** `@ever-zero/proto-shared` package. The schema→surface view, projection adapter, conflict resolver, and provenance guard are INLINED inside each plugin (`<plugin>/src/{data-definition,projection,conflict,provenance}.ts`) and re-exported from each `index.ts`, all implementing the SAME contract shapes (`ConflictReport`/`resolveContributions` or `detectConflicts`/`assertNoConflicts`, `ProvenanceGuard`, the projection adapter, the `DataDefinition` view). Code comments mark the intent ("in the full system this lives in `proto-shared`"). The shipped per-plugin layout is, e.g.:
  - `proto-rest/src/`: `index.ts`, `contribution.ts`, `routes-from-schema.ts`, `openapi-from-schema.ts`, `validate.ts`, plus inlined `data-definition.ts`, `projection.ts`, `conflict.ts`.
  - `proto-mcp/src/`: `index.ts`, `contribution.ts`, `server.ts`, `surface.ts`, `tools-from-schema.ts`, `resources-from-schema.ts`, `prompts-from-schema.ts`, `map-call-to-intent.ts`, `project-result.ts`, `types.ts`, plus inlined `data-definition.ts`, `provenance.ts`, `conflict.ts`.
  - `llms-txt/src/`: `index.ts`, `contribution.ts`, `index-from-content.ts`, `types.ts`, plus inlined `data-definition.ts`, `projection.ts`.
  - `proto-graphql/src/`: `index.ts`, `contribution.ts`, `schema-to-pothos.ts`, `data-definition.ts`.
  - `proto-mcp-apps/src/`: `index.ts`, `contribution.ts`, `project-ui-resource.ts`, `emit-bundle.ts`, `no-iframe-guard.ts`, `types.ts`, plus `meta-ui/{meta-ui,derive-csp,derive-permissions}.ts`, `tools/{wire-tools,visibility-policy}.ts`, `bridge/{ext-apps-adapter,app-callback}.ts`, `determinism/cache-key.ts`.
  Consolidating these into a real `@ever-zero/proto-shared` remains a valid, additive future refactor; the contracts in `contracts/` already pin the shared shape (NFR-012). Either packaging satisfies "written once per contract, reused".

## Phase 0 — Research → `research.md`

Key decisions to lock before design (all grounded in §3/§36/§42/§72.5/§74.1/Appendix L), each written as **Decision / Rationale / Alternatives considered**:

1. **Contribute, don't provide.** Protocol surfaces register as **accumulating contributions** on `ProtocolPoint` (`reg.get(ProtocolPoint).add(...)`), not provider-resolved tokens — many coexist (§32/§72.5). This is what lets REST + MCP + llms.txt all be live at once and adding GraphQL not disturb them (FR-007–FR-009).
2. **One data definition, four lowerings.** Each surface is **generated** from the single Standard-Schema data definition; no per-protocol artifact is hand-written (§36 Table 18; FR-002). Lock the `dataSchema` shape the plugins read (collections/types/fields) — a typed view, not a copy.
3. **The shared-pipeline contract.** A protocol surface is ingress→`RESOLVE/GROUND/CACHE`→(HIT? project : Agent)→`PROJECT`. The surface owns only ingress + the final `project(plan, audience)` lowering; the middle band is the fixed runtime (§42 p. 106). Lock that the cache key differs **only in `audience`** so surfaces warm each other (NFR-004).
4. **Schema→MCP projection rule.** How a collection becomes MCP tools (act), resources (read), and prompts — e.g. `list_<collection>`, read/get tools, argument schemas from fields. The doc illustrates `list_jobs{team}` by *example* (§42) but states no general rule → carries `[NEEDS CLARIFICATION]`; Phase 0 proposes a default mapping to be ratified.
5. **`tools/call` → intent normalization.** The MCP JSON-RPC params and the human query string MUST normalize to the **same** typed intent `{ collection, filter, … }` (§42 p. 106). Lock the normalizer so encodings differ but intent does not (Edge Case, FR-010).
6. **REST routes + OpenAPI from one schema.** h3 v2 route registration + `zod-openapi` document emission from the same Standard-Schema definition; inbound validation rejects non-conforming requests (FR-004, FR-013).
7. **llms.txt content-selection rule.** What `/llms.txt` lists vs `/llms-full.txt`, ordering, and how it stays current with the repo. The doc says only "content → index" (§36 Table 18) → carries `[NEEDS CLARIFICATION]`; Phase 0 proposes a default selection rule.
8. **Conflict resolution on `ProtocolPoint`.** Two plugins claiming the same path/capability MUST be surfaced deterministically, not silently merged (FR-017, Edge Case). Decide detect-and-fail vs. point-owner arbitration.
9. **Provenance/injection guard.** A single guard that every surface's output passes so nothing is ungrounded and no data-injected instruction is executed (FR-014; Constitution §5).
10. **GraphQL addability.** Confirm Pothos+Yoga `createYoga` mounts as a Fetch handler and that adding it is a pure `ever.yml += graphql` diff that leaves REST/MCP/llms.txt byte-for-byte unchanged (§74.1; FR-007, FR-009).
11. **Auth / rate-limit boundary.** Public REST/MCP/GraphQL gating/throttling is unspecified in the cited sections → `[NEEDS CLARIFICATION]`; Phase 0 records the open question and routes it to Governance before public exposure (spec Clarifications; §65.2).
12. **Spec/schema versioning.** Backward-compat policy for the published OpenAPI spec and GraphQL SDL as the data definition evolves (FR-015) → `[NEEDS CLARIFICATION]`.
13. **MCP-Apps as the fourth agent projection (v2).** Confirm that `proto-mcp-apps` (on `@modelcontextprotocol/ext-apps`) registers as a fourth **accumulating** `ProtocolPoint` contribution and lowers the **same** UI plan to a `ui://` `text/html;profile=mcp-app` resource (SEP-1865) — one plan now lowers to four projections (human HTML, JSON/MCP, Markdown, MCP-Apps UI). Lock that (a) the `ui://` projection/`'agent-mcp-app'` audience are owned by 004 and the surface contract by 025 — this feature only *registers* the contribution; (b) the emitted bundle is **inert** and Ever Zero renders **no** iframe on its own human path — the no-iframe rule is scoped to human output (§9.4) and the host owns the iframe sandbox; (c) tool wiring uses `_meta.ui` with visibility default `["model","app"]` and mutating tools require `"app"` + host approval; (d) `_meta.ui.csp` allow-lists derive from the grounded data versions. (§36 "The MCP-Apps projection"; §44 "MCP Apps … is not deferred"; FR-019, FR-020; impl ref 7.)

## Phase 1 — Design

- **`data-model.md`** — the spec's Key Entities as TS-ish interfaces + validation rules: `DataDefinition` (Standard-Schema view: collections/types/fields), `ProtocolContribution` (`{ path, capabilities, build(dataSchema) }`), `Intent`, `ResponsePlan/IR` (re-used from 004), `Projection` + `Audience` (incl. the v2 `'agent-mcp-app'` audience), `McpTool/McpResource/McpPrompt`, the `McpAppsUiResource` (`ui://`, `text/html;profile=mcp-app`, `_meta.ui` visibility/CSP — the read-only view here; full model in [025-mcp-apps-projection](../025-mcp-apps-projection/spec.md)), `OpenApiDocument`, `LlmsTxtIndex`, `ContentNegotiatedMarkdownView`, and the `ConflictReport`. Validation rules: inbound-arg schema validation + rejection (FR-013), grounded+provenanced output (FR-014), deterministic projection (NFR-005), shared cache-key-minus-audience (NFR-004), MCP-Apps mutating-tool gating + inert-bundle / no-human-iframe (FR-019, FR-020).
- **`contracts/`**:
  - `protocol-contribution.contract.ts` — the typed `ProtocolContribution` every `proto-*` registers on `ProtocolPoint`, including `path`, declared `capabilities`, and `build(dataSchema): FetchHandler`.
  - `mcp-surface.contract.ts` — the schema→{tools,resources,prompts} projection + the `mapCallToIntent` normalizer (FR-002, FR-005, FR-010).
  - `mcp-apps.surface.ts` — the **registration-side** contract for the fourth surface: `build(dataSchema, plan)` registers the `ui://` (`text/html;profile=mcp-app`) resource, the `_meta.ui` tool-wiring/visibility/approval shape, and the `_meta.ui.csp` derivation hook — referencing [025-mcp-apps-projection](../025-mcp-apps-projection/spec.md) as the authoritative surface contract and 004 for the `'agent-mcp-app'` projection (FR-019, FR-020).
  - `rest-openapi.surface.ts` — schema→REST routes + the OpenAPI document shape via zod-openapi (FR-004).
  - `llms-txt.surface.md` — the `/llms.txt` + `/llms-full.txt` artifact shape and the (proposed) content-selection rule.
  - `data-definition.schema.ts` — the single Standard-Schema data-definition view all surfaces read (the linchpin, §36).
- **`quickstart.md`** — how a developer exercises the feature once built: author a `jobs` collection in the data definition, enable the day-0 plugins via `ever.yml`, then (a) `GET /api/jobs?team=robotics` + fetch the OpenAPI spec, (b) MCP `tools/call list_jobs{team:"robotics"}` and assert it resolves to the **same** intent/grounding/data-version as the GET and differs only at projection, (c) fetch `/llms.txt` + `/llms-full.txt`, (d) `Accept: text/markdown` / `.md` URL with **no** plugin, (e) enable `proto-mcp-apps` and request the interactive UI for the same resource — assert it lowers the **same** plan to a `ui://` (`text/html;profile=mcp-app`) bundle that is inert, that Ever Zero renders **no** iframe on its own human path, and that a mutating tool requires `_meta.ui` `"app"` + host approval (FR-019, FR-020; detail in 025), (f) `0 add graphql` and assert REST/MCP/llms.txt/MCP-Apps are unchanged, (g) disable a plugin and assert its surface is gone and the rest are unaffected, (h) run the **bi-modal proof** harness (REST + MCP + llms.txt converging on one pipeline) as the acceptance artifact (FR-018).

## Complexity & Risks

- **Contribution vs. provider is load-bearing.** If a protocol surface were modeled as a provider (one wins), REST/MCP/llms.txt could not coexist. They MUST be accumulating contributions on `ProtocolPoint` (§72.5). Risk: a future "default protocol" provider sneaking in — explicitly rejected.
- **Schema→MCP mapping is under-specified (genuine doc gap).** `list_jobs{team}` is an *example*, not a rule (§42). A weak default (e.g. only `list_*`) would under-expose act-capabilities; an over-eager one would expose unintended mutations. `[NEEDS CLARIFICATION]` — Phase 0 proposes a conservative read-first default (`list_*`/`get_*` tools + resources) and routes act-tool generation to Governance.
- **Intent normalization must be exact.** If the MCP `tools/call` and the human GET normalize to *almost* the same intent, the cache stops warming across audiences and the bi-modal proof fails (NFR-004, FR-010, FR-018). The normalizer is the single highest-risk unit; golden tests must assert byte-identical intent/cache-key-minus-audience.
- **Provenance/injection on machine surfaces.** Agents send adversarial `tools/call` args and query strings; the guard MUST never let a data-injected instruction execute and MUST never emit an ungrounded assertion (FR-014; §5). This is a security-critical unit, not a nicety.
- **Conflict surfacing, not merging.** Two plugins on the same path MUST fail deterministically (FR-017). Risk: silent last-write-wins. Mitigation: `conflict.ts` rejects duplicate `path`/capability at registration with a clear error.
- **GraphQL deferral discipline.** `proto-graphql` ships later but is scaffolded now so coexistence is *provable* (FR-007, FR-009). Risk: day-0 code accidentally assuming GraphQL is present — the coexistence test guards against the inverse.
- **MCP-Apps boundary discipline (v2).** `proto-mcp-apps` is the fourth agent surface, but its *surface internals* (the `ui://` lowering, `_meta.ui` semantics, CSP derivation, host-handoff) are owned by [025-mcp-apps-projection](../025-mcp-apps-projection/spec.md) and the projection by 004. Risk: this feature re-implementing 025's contract, or the emitted bundle leaking a live surface / causing an iframe on Ever Zero's *human* path. Mitigation: this feature only *registers* the contribution and consumes the `'agent-mcp-app'` projection; the `no-human-iframe` test asserts Ever Zero renders no iframe for humans, and mutating tools are gated on `_meta.ui` `"app"` + host approval. The no-iframe rule is scoped to human output (§9.4) — honoring the host's iframe sandbox is not a violation.
- **Four genuine `[NEEDS CLARIFICATION]` (carried from spec, routed to Governance):**
  - *Auth / authorization / rate-limiting* of public REST/MCP/GraphQL surfaces — unspecified in §36/§72.5/§44/Appendix L; the design lists auth as a provider and "optional Skills" beyond MVP (§65.2) but does not say how these surfaces gate/throttle agent access. **Must be decided before public exposure.**
  - *Schema→MCP tool/resource/prompt mapping rule* — example-only in the doc; needs a defined projection contract.
  - *`/llms.txt` vs `/llms-full.txt` content-selection/ordering rule* — only "content → index" in §36 Table 18.
  - *OpenAPI/GraphQL versioning + backward-compat policy* as the data definition evolves (FR-015) — not addressed in the cited sections.

## Progress

- [x] Spec read; all FR/NFR/Key-Entities traced to design-doc sections (§3/§36/§42/§44/§65.1/§72.5/§74.1/Appendix L) or constitution principles
- [x] Phase 0 research complete (`research.md`) — 15 decisions recorded with rationale + alternatives, doc-cited (D1–D13 + D14/D15 as-shipped packaging realities; incl. D13 MCP-Apps fourth projection)
- [x] Constitution Check passed (Principles 6, 7, 8, 9 explicitly honored; no unjustified violations)
- [x] Phase 1 design complete (`data-model.md`, `contracts/*`, `quickstart.md`)
- [x] All four surfaces shown projecting from ONE Standard-Schema data definition with no hand-written per-protocol artifact (FR-001, FR-002) — five plugins shipped under `packages/plugins/`
- [x] MCP `tools/call` and the equivalent human request proven to resolve to the SAME intent, share grounding/data-version, differ only at projection (FR-005, FR-010) — asserted piecewise (proto-mcp intent/result tests + proto-rest projection); single named harness is T070
- [~] Cache key shown to differ essentially in `audience` (agent and human warm each other) (NFR-004) — determinism/cache-key shipped (proto-mcp-apps); the cross-audience warm seam is owned by the runtime cache provider (T048)
- [~] Every page reachable as Markdown via content negotiation with NO protocol plugin (FR-012) — the agent-markdown projection ships; the no-plugin negotiation path is owned by the render/runtime feature (004), not a proto-* contribution (T027 adapted)
- [x] `proto-graphql` addable as an `ever.yml` diff with REST/MCP/llms.txt/MCP-Apps unchanged (coexistence test) (FR-007, FR-009) — proto-graphql + proto-mcp-apps coexistence tests
- [x] MCP-Apps surface (`proto-mcp-apps`) registers as the fourth `ProtocolPoint` contribution and lowers the SAME plan to a `ui://` (`text/html;profile=mcp-app`) bundle; mutating tools gated on `_meta.ui` `"app"` + host approval; surface contract deferred to 025 (FR-019, FR-020) — shipped (token `/mcp-apps`; modeled via the MCP-App MIME, not an `'agent-mcp-app'` audience)
- [x] Path/capability conflicts surfaced deterministically, never silently merged (FR-017) — inlined conflict resolver per plugin (proto-mcp/proto-rest tests)
- [x] All surfaces validate inbound args and reject non-conforming requests (FR-013); all output grounded + provenanced + injection-safe (FR-014) — validate.ts + per-plugin provenance guards
- [x] Ever Zero renders NO iframe on its own human path; the MCP-Apps bundle is inert and the host owns the iframe sandbox (no-iframe rule scoped to human output, §9.4 / constitution §6) (NFR-007, FR-020) — proto-mcp-apps no-iframe guard + audit tests
- [~] Bi-modal proof (REST + MCP + llms.txt on one pipeline) demonstrable as an acceptance artifact (FR-018) — convergence asserted piecewise; single named harness is the follow-up T070
- [x] No protocol-vendor dependency present in `packages/core`; each vendor lives only in its `proto-*` package (NFR-002, NFR-010) — proto-mcp-apps/test/no-vendor.test.ts; plugins depend on first-party `@ever-zero/core`/`@ever-zero/plugin` only (NFR-011)
- [~] Four `[NEEDS CLARIFICATION]` items routed to Governance before public exposure / before implementation depends on them — D5/D8 have proposed defaults; D11 (auth/rate-limit) + D12 (versioning) remain open before public exposure
- [x] As-shipped deltas recorded (h3 v1 + in-package OpenAPI emitter; first-party schema seam; MCP-Apps via MIME not a 4th audience; helpers inlined, no proto-shared) — see Technical Context "As-shipped deltas", Project Structure note, and research.md D14/D15 + "Known gaps / follow-ups"
```
