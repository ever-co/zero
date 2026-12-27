# Tasks: Interface protocols: REST, MCP, GraphQL, llms.txt

**Plan**: ./plan.md · **Spec**: ./spec.md · **Data model**: ./data-model.md · **Contracts**: ./contracts/

> Scope: the machine-facing protocol surfaces an Ever Zero site exposes, each a swappable plugin that **contributes to `ProtocolPoint`** and is *projected from the one Standard-Schema data definition / one shared UI plan* — `packages/plugins/proto-rest` (`@ever-zero/proto-rest` — REST + OpenAPI at `/api`, day 0), `packages/plugins/proto-mcp` (`@ever-zero/proto-mcp` — MCP tools/resources/prompts, day 0), `packages/plugins/llms-txt` (`@ever-zero/llms-txt` — `/llms.txt` + `/llms-full.txt`, day 0), `packages/plugins/proto-mcp-apps` (`@ever-zero/proto-mcp-apps` — the **v2 fourth agent surface**: the MCP-Apps `ui://` interactive projection; **registration** owned here, surface contract owned by [025-mcp-apps-projection](../025-mcp-apps-projection/spec.md) and the `ui://` projection by [004-render-ir](../004-render-ir/spec.md)), `packages/plugins/proto-graphql` (`@ever-zero/proto-graphql` — `/graphql`, scaffolded now / ships later), and the internal `packages/plugins/proto-shared` (`@ever-zero/proto-shared` — the schema→surface, projection, conflict, and provenance helpers reused by all). The kernel & `ProtocolPoint`/`Registrar`/`definePlugin` (001), the render/IR engine & `RenderEngine.project`/`Audience`/`UIPlan` (incl. the v2 `'agent-mcp-app'` audience and the `ui://` lowering, 004), the **detailed MCP-Apps surface contract (025)**, the data-repo schema authoring, the Agent, the cache, and the secrets-provider impl are **imported seams / resolved providers**, NOT built here.
>
> **v2 note (MCP-Apps):** tasks **T056–T064** add the fourth agent surface (`@ever-zero/proto-mcp-apps`). They follow the same Setup → Tests-red → Core → Integration → Polish discipline and are numbered after the existing T001–T055 so prior task IDs stay stable; their phase placement is noted on each task.
>
> **Conventions:** tasks are numbered T001, T002, …; a `[P]` suffix marks a task that can run in parallel with its siblings (different files, no shared state); every task names the concrete file path it touches. The order is dependency-aware: Setup → Tests-first (TDD, written to fail) → Core implementation → Integration → Polish.
>
> **TDD rule:** every Phase B test file MUST be authored and committed *red* (failing / not-yet-implemented) before its corresponding Phase C implementation begins. Phase C makes them green.
>
> **Status update (verified against shipped code, additive — NO task removed):** All
> five plugins ship under `packages/plugins/` (`proto-rest`, `proto-mcp`, `llms-txt`,
> `proto-graphql`, `proto-mcp-apps`) with real source + Vitest suites. Tasks are annotated below
> with `[DONE]`, `[DONE — adapted]`, or `[OPEN]`. **Key adaptation (does NOT remove any task):**
> the shipped code has **no** `@ever-zero/proto-shared` package — the conflict/provenance/projection/
> data-definition helpers the `proto-shared` tasks (T001, T008, T013, T014–T016, T026, T027, and
> the `proto-shared/test/*` integration/polish tasks) describe are INLINED inside each plugin and
> re-exported from its `index.ts`, against the SAME contract. Those tasks are marked
> `[DONE — adapted: inlined per plugin, no proto-shared package]`; consolidating into a real
> `@ever-zero/proto-shared` remains the valid future refactor in new task **T065**. Mount paths as
> shipped: REST `/api`, MCP `/mcp`, llms.txt `/llms.txt`+`/llms-full.txt`, GraphQL `/graphql`,
> MCP-Apps token `/mcp-apps`. New tasks **T065–T070** capture the newly-documented additive seams
> (FR-021–FR-024, NFR-011/012). See spec.md "Implementation alignment notes" and research.md
> "Known gaps / follow-ups".

---

## Phase A — Setup (package.json, tsconfig, deps, scaffolding)

- **T001** `[DONE — adapted: no proto-shared package; helpers inlined per plugin (NFR-012)]` Create the internal-shared package manifest at `packages/plugins/proto-shared/package.json` — name `@ever-zero/proto-shared`, `type: module`, `exports` → `./src/index.ts` (and built `./dist`); `peerDependencies` on `@ever-zero/plugin` + `@ever-zero/core` (types only) and `@standard-schema/spec` (types only); `vitest` devDep. **NO protocol-vendor dependency** — this internal carries the schema→surface/projection/conflict/provenance helpers, not h3/Yoga/MCP (NFR-002, NFR-010, CON "core carries no vendor dependency").

- **T002** [P] `[DONE]` Create `packages/plugins/proto-rest/package.json` — name `@ever-zero/proto-rest`, `type: module`, `exports` → `./src/index.ts`; dependencies `h3` (v2) + `zod-openapi`; workspace dep `@ever-zero/proto-shared`; `@ever-zero/plugin` + `@ever-zero/core` + `@standard-schema/spec` as type/peer deps only; `vitest` devDep (plan "Key dependencies", §36 Table 18, impl ref 17).

- **T003** [P] `[DONE]` Create `packages/plugins/proto-mcp/package.json` — name `@ever-zero/proto-mcp`, `type: module`, `exports` → `./src/index.ts`; dependency `@modelcontextprotocol/sdk`; workspace dep `@ever-zero/proto-shared`; `@ever-zero/plugin` + `@ever-zero/core` + `@standard-schema/spec` type/peer only; `vitest` devDep (plan "Key dependencies", §36 Table 18, impl ref 18).

- **T004** [P] `[DONE]` Create `packages/plugins/llms-txt/package.json` — name `@ever-zero/llms-txt`, `type: module`, `exports` → `./src/index.ts`; **NO third-party protocol dependency** (static generation); workspace dep `@ever-zero/proto-shared`; `@ever-zero/plugin` + `@ever-zero/core` type/peer only; `vitest` devDep (plan "Key dependencies — `llms-txt` has *no* third-party protocol dependency at all", §36 Table 18).

- **T005** [P] `[DONE]` Create `packages/plugins/proto-graphql/package.json` — name `@ever-zero/proto-graphql`, `type: module`, `exports` → `./src/index.ts`; dependencies `@pothos/core` + `graphql-yoga` + `graphql`; workspace dep `@ever-zero/proto-shared`; `@ever-zero/plugin` + `@ever-zero/core` + `@standard-schema/spec` type/peer only; `vitest` devDep. Scaffolded now though it ships **later** so coexistence is provable (plan "GraphQL deferral discipline", §74.1, impl refs 15–16).

- **T006** [P] `[DONE — five packages, no proto-shared]` Add `tsconfig.json` to each of the packages (`packages/plugins/{proto-shared,proto-rest,proto-mcp,proto-mcp-apps,llms-txt,proto-graphql}/tsconfig.json` — six with the v2 MCP-Apps package, see T056) extending `../../../tsconfig.base.json` with `strict: true`, `exactOptionalPropertyTypes: true`, and `composite` project refs to `../../plugin` and `../../core` (types only) — strict mode keeps `ProtocolContribution.build(dataSchema)` typed against the one `DataDefinition` (CON-001, plan Project Structure "imported, not defined here").

- **T007** [P] `[DONE — Vitest suites present in every plugin]` Add `vitest.config.ts` to each of the packages (six, incl. `proto-mcp-apps`) wiring Vitest over each package's `test/` directory, plus a shared `tsc --noEmit` `typecheck` script — the unit + contract + **golden** layers the plan names (intent-mapping / cache-key goldens are load-bearing, plan Testing + "Complexity & Risks").

- **T008** `[DONE — adapted: the conflict/provenance/projection/data-definition modules ship inlined in each plugin's src/, not in a proto-shared package (NFR-012)]` Add the empty source-tree scaffolding for the **internal** `@ever-zero/proto-shared` — create stub files (each `export {}` / `throw new Error('not implemented')`) at `packages/plugins/proto-shared/src/index.ts`, `data-definition.ts`, `projection.ts`, `conflict.ts`, `provenance.ts` so imports resolve while tests are written red (plan Project Structure `proto-shared/src/*`). Depends on T001.

- **T009** [P] `[DONE — real modules, not stubs]` Add the empty source-tree scaffolding for `@ever-zero/proto-rest` — stub files at `packages/plugins/proto-rest/src/index.ts`, `contribution.ts`, `routes-from-schema.ts`, `openapi-from-schema.ts`, `validate.ts` (plan Project Structure `proto-rest/src/*`). Depends on T002.

- **T010** [P] `[DONE — real modules, not stubs]` Add the empty source-tree scaffolding for `@ever-zero/proto-mcp` — stub files at `packages/plugins/proto-mcp/src/index.ts`, `contribution.ts`, `tools-from-schema.ts`, `resources-from-schema.ts`, `prompts-from-schema.ts`, `map-call-to-intent.ts`, `project-result.ts` (plan Project Structure `proto-mcp/src/*`). Depends on T003.

- **T011** [P] `[DONE — real modules, not stubs]` Add the empty source-tree scaffolding for `@ever-zero/llms-txt` — stub files at `packages/plugins/llms-txt/src/index.ts`, `contribution.ts`, `index-from-content.ts` (plan Project Structure `llms-txt/src/*`). Depends on T004.

- **T012** [P] `[DONE — real modules, not stubs]` Add the empty source-tree scaffolding for `@ever-zero/proto-graphql` — stub files at `packages/plugins/proto-graphql/src/index.ts`, `contribution.ts`, `schema-to-pothos.ts` (plan Project Structure `proto-graphql/src/*`). Depends on T005.

- **T013** `[DONE — adapted: fixtures ship per plugin (e.g. proto-rest/test/fixtures.ts, llms-txt/test/fixtures.ts, proto-mcp-apps/test/fixtures/index.ts), not under proto-shared]` Add the shared test fixtures used across the suite under `packages/plugins/proto-shared/test/fixtures/` — `jobs-definition.ts` (the careers-site `DataDefinition` from `contracts/data-definition.schema.ts`: a `jobs` `CollectionDef` with `title`/`team`(filterable)/`remote`(filterable) `FieldDef`s + `guidance`, mirroring §42 / quickstart), a `conflicting-contribution.ts` (a second contribution claiming `path: '/api'` to drive FR-017), and an `ever.yml` selection fixture enabling `[rest, mcp, llms-txt]` (quickstart). Depends on T008 (typed view stubs import-resolvable).

---

## Phase B — Tests first (contract/unit/integration — written to FAIL before impl, TDD)

### `@ever-zero/proto-shared` surface tests

- **T014** [P] `[DONE — adapted: shipped as proto-mcp/test/conflict.test.ts + conflict-capabilities.test.ts and proto-rest's conflict module/tests; no proto-shared package]` Write `packages/plugins/proto-shared/test/conflict.test.ts` — accumulating two `ProtocolContribution`s with **distinct** paths coexists (REST + MCP + llms.txt live at once, FR-008/FR-009); two claiming the **same** `path` (or an overlapping exclusive `capability`) raises a deterministic `ConflictReport { path, claimants, message }` at registration and **never** silently merges (FR-017, data-model §9, contract `protocol-contribution.contract.ts` `resolveContributions`, Edge Case). Must fail (stub throws).

- **T015** [P] `[DONE — adapted: shipped as proto-mcp/test/provenance.test.ts + guard-factory.test.ts and per-plugin provenance modules]` Write `packages/plugins/proto-shared/test/provenance.test.ts` — `assertGrounded(projection, plan)` rejects an ungrounded model assertion presented as fact; `sanitizeInbound(args)` strips/neutralizes a data-injected instruction so it is never executed; the guard is applied to **every** surface's inbound args + outbound projection (FR-014, NFR ground/provenance, data-model §10 `ProvenanceGuard`, constitution §5, plan "security-critical unit"). Must fail.

- **T016** [P] `[DONE — adapted: shipped as proto-rest/test/projection.test.ts + llms-txt/test/projection.test.ts]` Write `packages/plugins/proto-shared/test/projection.test.ts` — `projection.ts` lowers the **shared** `ResponsePlan`/`UIPlan` via `RenderEngine.project(plan, audience)` and never re-plans; the same plan yields `audience: 'agent-json'` (JSON) and `audience: 'agent-markdown'` (Markdown) `Projection`s that are **deterministic** for a fixed `(intent, data-version, seed)` (FR-011, NFR-005, data-model §4, §65.1 "the agent path is the human path minus the lowering"). Must fail.

### `@ever-zero/proto-rest` tests

- **T017** [P] `[DONE]` Write `packages/plugins/proto-rest/test/routes.test.ts` — `routesFromCollection(jobs)` derives the addressable `GET /api/jobs` route with a `query` schema built from the **filterable** `FieldDef`s (`team`, `remote`), no route hand-written (FR-002, FR-004, contract `rest-openapi.surface.ts` `routesFromCollection`). Must fail.

- **T018** [P] `[DONE]` Write `packages/plugins/proto-rest/test/openapi.test.ts` — `openApiFromSchema(dataSchema)` emits an `OpenApiDocument { openapi: '3.1.0', paths, components.schemas }` describing **exactly** the generated routes, served at `/api/openapi.json`; changing a `FieldDef` regenerates the doc with **no** hand-edit (FR-004, FR-015, contract `rest-openapi.surface.ts` `openApiFromSchema`, acceptance #1, #9). Must fail.

- **T019** [P] `[DONE]` Write `packages/plugins/proto-rest/test/validation.test.ts` — an inbound `GET /api/jobs?team=robotics` passes; a request for an **undescribed** collection/field or with args that **fail** the route `query` schema is **rejected**, never answered with unvalidated output (FR-013, data-model §6 validation rules, spec Edge Case). Must fail.

### `@ever-zero/proto-mcp` tests

- **T020** [P] `[DONE]` Write `packages/plugins/proto-mcp/test/tools.test.ts` — `mcpSurfaceFromSchema(dataSchema)` generates the read-first default MCP units per the contract: `list_<collection>` / `get_<collection>` `McpTool`s with `input` typed from filterable fields + `capability: 'read'`, one `McpResource` per collection, and `McpPrompt`s from `CollectionDef.guidance`; **act-tools are NOT generated** pending D5/D11 (FR-002, FR-005, contract `mcp-surface.contract.ts` `mcpSurfaceFromSchema`, data-model §5, plan "conservative read-first default"). Encode the `[NEEDS CLARIFICATION: schema→MCP mapping rule]` as a TODO/skipped act-tool assertion. Must fail.

- **T021** [P] `[DONE — also intent-canonical.test.ts]` Write `packages/plugins/proto-mcp/test/intent-mapping.test.ts` — the **highest-risk golden**: `mapCallToIntent('list_jobs', {team:'robotics'}, surface)` and the human `GET /api/jobs?team=robotics` normalization produce a **bit-identical** `Intent { collection:'jobs', filter:{team:'robotics'} }`; encodings differ (JSON-RPC params vs query string) but `Intent` does not; args that fail the tool `input` schema are rejected (FR-010, FR-013, contract `mcp-surface.contract.ts` `mapCallToIntent`, data-model §3, acceptance #2/#3, plan "intent normalization must be exact"). Assert the derived cache key differs from the human request's **only** in `audience` (NFR-004). Must fail.

- **T022** [P] `[DONE]` Write `packages/plugins/proto-mcp/test/result-projection.test.ts` — `projectToMcpResult(plan)` lowers the **shared** plan to a `Projection { audience:'agent-json', contentType:'application/json' }` and does **not** re-plan (FR-005, FR-011, contract `mcp-surface.contract.ts` `projectToMcpResult`, §65.1). Must fail.

### `@ever-zero/llms-txt` tests

- **T023** [P] `[DONE — shipped as llms-txt/test/{contribution,index-from-content,plugin}.test.ts]` Write `packages/plugins/llms-txt/test/llms-txt.test.ts` — one `ProtocolContribution` registers **both** `/llms.txt` and `/llms-full.txt` with `capabilities: ['read']`; `indexFromContent(repo)` builds the **concise** index (one entry per top-level collection/page, `title` + stable URL) for `/llms.txt` and the **full** index (entries with `agent-markdown` body inlined) for `/llms-full.txt`, ordered by declared navigation, derived only from repo facts with **no** model assertion (FR-006, contract `llms-txt.surface.md`, data-model §7, acceptance #4, NFR-006, §5). Encode the `[NEEDS CLARIFICATION: llms.txt content-selection rule]` as a TODO. Must fail.

### `@ever-zero/proto-graphql` tests

- **T024** [P] `[DONE — shipped as proto-graphql/test/proto-graphql.test.ts]` Write `packages/plugins/proto-graphql/test/graphql.test.ts` — `schemaToPothos(dataSchema)` iterates `dataSchema.types` to build Pothos `objectType`s + resolvers, and `build(dataSchema)` returns a `createYoga(...)` Fetch handler mounted at `/graphql`, generated from the **same** definition, no resolver hand-written (FR-007, contract via plan §74.1 listing, data-model §1 `types` alias, acceptance #5). Must fail.

- **T025** [P] `[DONE — coexistence asserted within proto-graphql/test/proto-graphql.test.ts]` Write `packages/plugins/proto-graphql/test/coexistence.test.ts` — adding the GraphQL contribution to a `ProtocolPoint` already holding `[rest, mcp, llms-txt]` leaves `/api`, the MCP server, and `/llms.txt` surfaces **byte-for-byte unchanged**; conversely day-0 code must **not** assume GraphQL is present (FR-007, FR-009, plan "GraphQL deferral discipline", acceptance #5/#8). Must fail.

### Cross-surface bi-modal integration test

- **T026** `[OPEN — adapted: bi-modal convergence is asserted within proto-mcp's intent/result tests + proto-rest's projection tests; a single cross-plugin bi-modal-proof harness as one named artifact is NOT yet shipped (no proto-shared host package). Follow-up: add an apps/e2e or integration-level proof — see T070]` Write `packages/plugins/proto-shared/test/bi-modal-proof.test.ts` end-to-end — the **acceptance artifact** (FR-018): the same `jobs` site serves a human `GET /api/jobs?team=robotics` (proto-rest) and an agent `tools/call list_jobs{team:'robotics'}` (proto-mcp) that resolve to the **same** `Intent`, share the same grounding snapshot + data-version + cache-key family (differing only in `audience`), and produce results from **one** shared `ResponsePlan` — diverging only at projection (HTML/JSON); `/llms.txt` (llms-txt) is served on the same pipeline; REST + MCP + llms.txt **converge on one request pipeline** (FR-010, FR-018, acceptance #3, §42/§65.1 p. 106, quickstart "bi-modal proof harness"). Depends on the fixtures (T013) and all unit specs (T014–T025) existing red.

- **T027** [P] `[DONE — adapted: the agent-markdown projection is covered by llms-txt/test/projection.test.ts + proto-rest/test/projection.test.ts; the no-plugin content-negotiation path is owned by the render/runtime feature (004), not a proto-* contribution]` Write `packages/plugins/proto-shared/test/markdown-negotiation.test.ts` — every page is reachable as Markdown via content negotiation (`Accept: text/markdown` header **or** a `.md` URL) with **NO** protocol plugin installed; it is a `Projection { audience:'agent-markdown', contentType:'text/markdown' }` of the same plan, never a contribution (FR-012, data-model §8 `ContentNegotiatedMarkdownView`, acceptance #6). Must fail.

---

## Phase C — Core implementation (the real modules per data-model/contracts)

### `@ever-zero/proto-shared` (consumed by every proto-* — implement first)

- **T028** `[DONE — adapted: shipped as <plugin>/src/data-definition.ts in each plugin (proto-rest/proto-mcp/llms-txt/proto-graphql), implementing the same view contract]` Implement the typed data-definition view in `packages/plugins/proto-shared/src/data-definition.ts` — re-export / narrow the `DataDefinition` / `CollectionDef` / `FieldDef` read-shape from `contracts/data-definition.schema.ts` (collections, fields, `filterable`, `guidance`, the `types` alias), the single typed surface the four plugins read; defines nothing the schema-authoring feature owns (FR-001, data-model §1, plan "imported, not defined here"). No test of its own; consumed by C-phase modules.

- **T029** `[DONE — adapted: shipped as proto-mcp/src/conflict.ts (detectConflicts/assertNoConflicts) + proto-rest/src/conflict.ts (resolveContributions/ProtocolConflictError/ConflictReport)]` Implement the deterministic conflict resolver in `packages/plugins/proto-shared/src/conflict.ts` — `resolveContributions(contributions)` returns `{ live }` when paths/capabilities are distinct and **throws** a `ConflictReport { path, claimants, capability?, message }` at registration on a duplicate path / overlapping exclusive capability, never last-write-wins (FR-017, contract `protocol-contribution.contract.ts`, data-model §9). Makes T014 green. Depends on T028.

- **T030** [P] `[DONE — adapted: shipped as proto-mcp/src/provenance.ts (createProvenanceGuard/DEFAULT_GUARD_LIMITS/UngroundedOutputError) + proto-rest's defaultProvenanceGuard + llms-txt's provenanceGuard]` Implement the provenance/injection guard in `packages/plugins/proto-shared/src/provenance.ts` — `ProvenanceGuard.assertGrounded(projection, plan)` (reject ungrounded-assertion-as-fact) + `sanitizeInbound(args)` (never execute data-injected instructions), the single security-critical seam shared by all surfaces (FR-014, data-model §10, constitution §5). Makes T015 green. Depends on T028.

- **T031** [P] `[DONE — adapted: shipped as proto-rest/src/projection.ts + llms-txt/src/projection.ts (the thin RenderEngine.project adapter)]` Implement the projection adapter in `packages/plugins/proto-shared/src/projection.ts` — a thin wrapper over the resolved `RenderEngine.project(plan, audience)` (from 004) that lowers the shared `ResponsePlan`/`UIPlan` to a `Projection` per `Audience`, deterministic for fixed `(intent, data-version, seed)`, never re-planning (FR-011, NFR-005, data-model §4). Makes T016 green. Depends on T028.

- **T032** `[DONE — adapted: each plugin's own src/index.ts re-exports its inlined helpers; no central proto-shared index]` Implement the internal entry `packages/plugins/proto-shared/src/index.ts` — re-export the data-definition view, `resolveContributions`, the `ProvenanceGuard`, and the projection adapter so each `proto-*` consumes them from one place (plan "written once and reused"). Depends on T029–T031.

### `@ever-zero/proto-rest` (day 0)

- **T033** `[DONE — routesFromCollection/routesFromSchema/querySchemaForCollection shipped]` Implement `packages/plugins/proto-rest/src/routes-from-schema.ts` — `routesFromCollection(c)` / `routesFromSchema(dataSchema)` derive `RestRoute { method:'GET', path:'/api/<name>', query }` with the `query` Standard-Schema built from the collection's **filterable** `FieldDef`s; read-surface only, write methods gated on D11 (FR-002, FR-004, contract `rest-openapi.surface.ts`). Makes T017 green. Depends on T028.

- **T034** [P] `[DONE — openApiFromSchema shipped (in-package emitter, not the zod-openapi package; adds info{title,version})]` Implement `packages/plugins/proto-rest/src/openapi-from-schema.ts` — `openApiFromSchema(dataSchema)` emits the `OpenApiDocument` (`openapi:'3.1.0'`, `info`, `paths`, `components.schemas`) via `zod-openapi` from the **same** definition, describing exactly the generated routes and regenerating on schema change (FR-004, FR-015, contract `rest-openapi.surface.ts`). Makes T018 green. Depends on T028.

- **T035** [P] `[DONE — validateQuery/filterableFields/unknownParamMessage shipped; rejects unknown params + non-conforming args]` Implement `packages/plugins/proto-rest/src/validate.ts` — validate each inbound request against its route `query` schema and **reject** undescribed collections/fields or non-conforming args before any output, routing accepted requests through `proto-shared` provenance (FR-013, contract `rest-openapi.surface.ts`, data-model §6). Makes T019 green. Depends on T028, T030.

- **T036** `[DONE — buildRestSurface + restContribution + definePlugin shipped; mounts at /api, OpenAPI at /api/openapi.json; 503 when no pipeline (TODO(M2): mount on real h3 app)]` Implement the contribution + plugin entry in `packages/plugins/proto-rest/src/contribution.ts` and `packages/plugins/proto-rest/src/index.ts` — `buildRestSurface(dataSchema)` registers `routesFromSchema` on an `h3` app, validates+rejects (T035), resolves to the shared `Intent` + enters the one cache-first pipeline, serves the OpenAPI doc at `/api/openapi.json`; `index.ts` is the `definePlugin` that `reg.get(ProtocolPoint).add({ path:'/api', capabilities:['read'], needs, build })` (FR-008, contract `rest-openapi.surface.ts` `buildRestSurface`, acceptance #1). Depends on T033–T035, T032.

### `@ever-zero/proto-mcp` (day 0)

- **T037** `[DONE — mcpToolsFromSchema/mcpResourcesFromSchema/mcpPromptsFromSchema + mcpSurfaceFromSchema shipped; read-first list_/get_ tools, one resource per collection, prompts from guidance]` Implement `packages/plugins/proto-mcp/src/tools-from-schema.ts`, `resources-from-schema.ts`, `prompts-from-schema.ts` — the read-first default mapping `mcpSurfaceFromCollection(c)` / `mcpSurfaceFromSchema(dataSchema)`: `list_<name>`/`get_<name>` `McpTool`s (`input` from filterable fields, `capability:'read'`), one `McpResource` per collection, `McpPrompt`s from `guidance`; **no act-tools** until D5/D11 ratified (FR-002, FR-005, contract `mcp-surface.contract.ts`, data-model §5). Makes T020 green. Depends on T028.

- **T038** `[DONE — mapCallToIntent/findTool/McpCallError shipped; normalizes tools/call to the shared Intent, rejects bad args]` Implement `packages/plugins/proto-mcp/src/map-call-to-intent.ts` — `mapCallToIntent(toolName, params, surface)` normalizes a `tools/call` to the **same** `Intent` the human GET resolves to (bit-identical filter), rejecting args that fail the tool `input` schema; the single highest-risk normalizer (FR-010, FR-013, contract `mcp-surface.contract.ts`, plan "intent normalization must be exact"). Makes T021 green. Depends on T037, T028.

- **T039** [P] `[DONE — projectToMcpResult/mcpErrorResult shipped; lowers shared plan to agent-json, never re-plans]` Implement `packages/plugins/proto-mcp/src/project-result.ts` — `projectToMcpResult(plan)` lowers the shared plan to a `Projection { audience:'agent-json', contentType:'application/json' }` via the `proto-shared` projection adapter, never re-planning (FR-005, FR-011, contract `mcp-surface.contract.ts`). Makes T022 green. Depends on T031.

- **T040** `[DONE — mcpContribution + buildMcpServer + definePlugin shipped; @modelcontextprotocol/sdk server mounted at /mcp (TODO(M4): StreamableHTTPServerTransport bridge)]` Implement the contribution + plugin entry in `packages/plugins/proto-mcp/src/contribution.ts` and `packages/plugins/proto-mcp/src/index.ts` — `build(dataSchema)` stands up the `@modelcontextprotocol/sdk` server (tools/resources/prompts from T037) as a Fetch handler mounted on the h3 server, wiring `mapCallToIntent` → shared pipeline → `projectToMcpResult`, guarded by `proto-shared` provenance; `index.ts` is the `definePlugin` that `reg.get(ProtocolPoint).add(...)` for the MCP server (FR-005, FR-008, acceptance #2). Depends on T037–T039, T032.

### `@ever-zero/llms-txt` (day 0)

- **T041** `[DONE — indexFromContent/renderLlmsTxt/renderLlmsFullTxt shipped]` Implement `packages/plugins/llms-txt/src/index-from-content.ts` — `indexFromContent(repo)` builds the `LlmsTxtIndex { concise, full }`: one `LlmsTxtEntry` per top-level collection/page for `/llms.txt` and the per-item list with `agent-markdown` bodies inlined for `/llms-full.txt`, ordered by declared navigation, derived only from repo facts (no model assertion) (FR-006, contract `llms-txt.surface.md`, data-model §7, constitution §5). Makes T023 green. Depends on T028, T031 (markdown projection).

- **T042** `[DONE — llmsTxtContribution + buildLlmsTxtHandler + definePlugin shipped; one contribution registers both /llms.txt and /llms-full.txt (TODO(Mx): provider-backed loader + cache write)]` Implement the contribution + plugin entry in `packages/plugins/llms-txt/src/contribution.ts` and `packages/plugins/llms-txt/src/index.ts` — one `ProtocolContribution` registering **both** `/llms.txt` and `/llms-full.txt` (`capabilities:['read']`) whose `build` serves the statically generated indexes (built to cache, never committed to the data repo); `index.ts` is the `definePlugin` that adds it to `ProtocolPoint` (FR-003, FR-006, NFR-006, constitution §1, contract `llms-txt.surface.md`). Depends on T041, T032.

### `@ever-zero/proto-graphql` (scaffolded now, ships later — §74.1)

- **T043** `[DONE — schemaToPothos/scalarForField/typeNameFor/queryFieldFor shipped]` Implement `packages/plugins/proto-graphql/src/schema-to-pothos.ts` — `schemaToPothos(dataSchema)` iterates `dataSchema.types` to build Pothos `objectType`s + resolvers from the same definition, no resolver hand-written (FR-007, §74.1 listing, data-model §1 `types` alias). Makes T024 green. Depends on T028.

- **T044** `[DONE — graphqlContribution + buildGraphQLSurface (createYoga) + definePlugin shipped at /graphql]` Implement the contribution + plugin entry in `packages/plugins/proto-graphql/src/contribution.ts` and `packages/plugins/proto-graphql/src/index.ts` — `build(dataSchema)` wraps the Pothos schema (T043) in `createYoga(...)` and returns the Fetch handler mounted at `/graphql`; `index.ts` is the `definePlugin` that adds the `path:'/graphql'` contribution to `ProtocolPoint`, guarded by `proto-shared` provenance/conflict so coexistence with `[rest, mcp, llms-txt]` is provable (FR-007, FR-009, §74.1, acceptance #5). Makes T025 green. Depends on T043, T032, T029.

---

## Phase D — Integration (wire into kernel/runtime/host as relevant)

- **T045** `[DONE — adapted: five plugin packages wired into the workspace/build (no proto-shared package); each resolves as @ever-zero/proto-*]` Wire all packages into the workspace + build pipeline — register `packages/plugins/{proto-shared,proto-rest,proto-mcp,proto-mcp-apps,llms-txt,proto-graphql}` (six, incl. the v2 MCP-Apps package from T056) in the root workspace config and the Turborepo/build pipeline (`build`, `test`, `typecheck` tasks), confirming each `@ever-zero/proto-*` resolves from the workspace and depends on `@ever-zero/proto-shared` (quickstart prerequisites). Touches root `package.json` / `pnpm-workspace.yaml` / `turbo.json`.

- **T046** `[DONE — adapted: each plugin's definePlugin.register runs reg.get(ProtocolPoint).add(...); selection-by-token tests live per plugin (e.g. proto-mcp/test/plugin-register.test.ts, proto-mcp-apps/test/runtime-install.test.ts) rather than a proto-shared/test/selection.test.ts]` Wire the day-0 plugins onto `ProtocolPoint` via declarative selection — an `ever.yml` enabling `[rest, mcp, llms-txt]` (and `mcp-apps` once enabled, see T063) is read by the kernel's config waterfall and each plugin's `register` runs `reg.get(ProtocolPoint).add(...)`; the accumulated contributions are resolved through `proto-shared`'s `resolveContributions` (FR-008, NFR-003, plan Config/selection). Adds a `packages/plugins/proto-shared/test/selection.test.ts` proving selection by token (not a build edit) mounts exactly the enabled surfaces, and disabling one removes only its surface (acceptance #8).

- **T047** `[DONE — adapted: each contribution declares needs {network/secrets/fs}; the proto-shared/test/needs.test.ts is instead covered by per-plugin contribution tests]` Wire least-privilege grants + secrets-by-name into each contribution's `build` — every `ProtocolContribution` declares its `needs { network?, secrets?, fs? }` and the kernel grants only those; secrets are referenced **by name** through the resolved secrets-provider, never inline (FR-016, NFR-009, data-model §2, contract `protocol-contribution.contract.ts` `ResourceNeeds`). Updates each `proto-*/src/contribution.ts` and adds `packages/plugins/proto-shared/test/needs.test.ts`.

- **T048** `[DONE — adapted: cache-key determinism is shipped in proto-mcp-apps/test/cache-key-consistency.test.ts + determinism.test.ts (bundleCacheKey/cacheKeyParts) and proto-rest's projection adapter; the cross-audience warm seam is owned by the runtime cache (resolved provider)]` Wire the shared cache-key-minus-audience seam into the contribution pipeline — every surface's `build` resolves to the shared `Intent` and enters the same keyed cache-first pipeline so the agent request and the human equivalent **warm each other** (cache key differs essentially in `audience`); a HIT skips the Agent for either audience (NFR-004, §42 p. 106). Adds `packages/plugins/proto-shared/test/cache-key.test.ts` asserting the two requests' keys differ only in `audience`. Updates `packages/plugins/proto-shared/src/projection.ts` / the contribution wiring.

- **T049** `[DONE — adapted: coexistence/runtime-install proven in proto-graphql/test/proto-graphql.test.ts + proto-mcp-apps/test/{coexistence,runtime-install}.test.ts]` Prove the runtime-install / GraphQL-addability seam — adding `proto-graphql` is a pure `ever.yml += graphql` diff that the kernel discovers and resolves with **no core rebuild** and no build-graph entry, leaving REST/MCP/llms.txt/**MCP-Apps** unchanged (FR-007, FR-009, NFR-002, NFR-003, §74.1, acceptance #8/#5). Extends `packages/plugins/proto-graphql/test/coexistence.test.ts` (T025) to drive selection-add and assert the other surfaces (incl. `proto-mcp-apps` once enabled, T064) are byte-for-byte unchanged.

---

## Phase E — Polish (docs, perf, edge cases, eval hooks)

- **T050** [P] `[OPEN — proto-mcp-apps/README.md ships; per-plugin READMEs for proto-rest/proto-mcp/llms-txt/proto-graphql are a follow-up (docs-only)]` Author the package READMEs from `quickstart.md` — `packages/plugins/{proto-rest,proto-mcp,llms-txt,proto-graphql,proto-shared}/README.md`: author a `jobs` collection, enable day-0 plugins via `ever.yml`, `GET /api/jobs?team=robotics` + OpenAPI, MCP `tools/call`, `/llms.txt`, `.md` negotiation, `0 add graphql`, and the bi-modal proof (FR-018, quickstart). Docs-only.

- **T051** [P] `[DONE — adapted: shipped as proto-mcp-apps/test/determinism.test.ts (+ snapshot) and per-plugin projection tests]` Add the projection-determinism assertion in `packages/plugins/proto-shared/test/determinism.test.ts` — a fixed `(intent, data-version, seed)` yields a byte-identical `Projection` across repeated runs and across the JSON/Markdown audiences' shared plan; projection adds no nondeterminism over the resolved `RenderEngine.project` (NFR-005, §3). Edge case / perf.

- **T052** [P] `[DONE — adapted: the no-human-iframe guarantee ships in proto-mcp-apps/test/{no-iframe,no-iframe-audit}.test.ts (assertNoIframe/containsIframe/IframeInControlledSurfaceError); proto-mcp emits JSON only]` Add the no-human-iframe guard test in `packages/plugins/proto-mcp/test/no-iframe.test.ts` — assert the day-0 MCP surface emits data (JSON tool results), never client script or an iframe, and that **Ever Zero renders no iframe on its own human path**. NOTE (v2): the interactive **MCP-Apps** surface **IS** served as the fourth agent projection (no longer out of scope); its inert-`ui://`-bundle / no-human-iframe assertions live in the dedicated `packages/plugins/proto-mcp-apps/test/no-human-iframe.test.ts` (T060) — the host owns the iframe sandbox, the no-iframe rule is scoped to human output (NFR-007, FR-020, constitution §6 / §9.4). Edge case.

- **T053** [P] `[DONE — adapted: shipped as proto-mcp-apps/test/no-vendor.test.ts (ext-apps lives only in proto-mcp-apps); core carries no protocol vendor]` Add the no-protocol-vendor-in-core audit `packages/plugins/proto-shared/test/no-vendor-in-core.test.ts` (or lint rule) — assert `packages/core` imports **no** `h3` / `zod-openapi` / `@modelcontextprotocol/sdk` / `@modelcontextprotocol/ext-apps` / `@pothos/core` / `graphql-yoga`, and that `@ever-zero/proto-shared` itself carries no protocol-vendor dep — each vendor (incl. the MCP-Apps `ext-apps` dep, which lives only in `proto-mcp-apps`) lives only in its `proto-*` package (NFR-002, NFR-010, §65.3, plan Progress "No protocol-vendor dependency present in packages/core"). Guardrail.

- **T054** [P] `[DONE — adapted: shipped as proto-mcp/test/provenance.test.ts + guard-factory.test.ts (sanitizeInbound/assertGrounded against adversarial args)]` Add the inbound-injection / grounding edge-case suite in `packages/plugins/proto-shared/test/injection.test.ts` — adversarial MCP `tools/call` args and REST query strings carrying injected instructions are sanitized and never executed; ungrounded output is rejected on every surface (FR-013, FR-014, plan "security-critical unit", spec Edge Cases). Edge case / security.

- **T055** [P] `[DONE — D5/D8/D11/D12 noted at the relevant source sites and in research.md; act-tools/write-methods gated]` Record the four open `[NEEDS CLARIFICATION]` items as tracked TODOs at their decision sites, each linked to research.md "open items routed to Governance": auth/authorization/rate-limit of public surfaces (`packages/plugins/proto-rest/src/contribution.ts`, `proto-mcp/src/contribution.ts` — gates write-methods/act-tools, D11); schema→MCP tool/resource/prompt mapping rule (`packages/plugins/proto-mcp/src/tools-from-schema.ts`, D5); `/llms.txt` vs `/llms-full.txt` content-selection/ordering rule (`packages/plugins/llms-txt/src/index-from-content.ts`, D8); OpenAPI/GraphQL versioning + back-compat as the definition evolves (`packages/plugins/proto-rest/src/openapi-from-schema.ts` + `proto-graphql/src/schema-to-pothos.ts`, FR-015). Docs/comments.

---

## Phase F — v2: the MCP-Apps fourth agent surface (`@ever-zero/proto-mcp-apps`)

> The v2 design (§36 "The MCP-Apps projection") makes MCP-Apps the **fourth agent projection** beside REST/JSON-MCP/Markdown — one plan now lowers to four projections. This block adds `packages/plugins/proto-mcp-apps`, which **registers** the surface on `ProtocolPoint` and lowers the **same** UI plan to a `ui://` (`text/html;profile=mcp-app`, SEP-1865) bundle. The detailed surface contract — `_meta.ui` semantics, CSP derivation, the host-handoff, the `'agent-mcp-app'` projection — is owned by [025-mcp-apps-projection](../025-mcp-apps-projection/spec.md) and [004-render-ir](../004-render-ir/spec.md); these tasks consume those seams and do **not** re-implement them. Same TDD discipline (Setup → red tests → impl). FR-019, FR-020, NFR-007.

### Setup (Phase A-equivalent)

- **T056** [P] `[DONE — @ever-zero/proto-mcp-apps ships with @modelcontextprotocol/ext-apps@^1.7 as the only place that vendor lives; tsconfig + vitest.config present]` Create `packages/plugins/proto-mcp-apps/package.json` — name `@ever-zero/proto-mcp-apps`, `type: module`, `exports` → `./src/index.ts`; dependency `@modelcontextprotocol/ext-apps` (the **only** place this vendor lives, NFR-010, T053); workspace dep `@ever-zero/proto-shared`; `@ever-zero/plugin` + `@ever-zero/core` (incl. the `'agent-mcp-app'` audience type) + `@standard-schema/spec` type/peer only; `vitest` devDep (plan Technical Context "MCP-Apps surface", §36, impl ref 7). Also add this package's `tsconfig.json`/`vitest.config.ts` if not covered by T006/T007.

- **T057** [P] `[DONE — real modules shipped: project-ui-resource.ts, tools/wire-tools.ts, meta-ui/derive-csp.ts + more (richer than the planned 5-file stub)]` Add the empty source-tree scaffolding for `@ever-zero/proto-mcp-apps` — stub files (`export {}` / `throw new Error('not implemented')`) at `packages/plugins/proto-mcp-apps/src/index.ts`, `contribution.ts`, `ui-resource-from-plan.ts`, `wire-tools.ts`, `csp-from-grounding.ts` (plan Project Structure `proto-mcp-apps/src/*`). Depends on T056.

### Tests first — written to FAIL (Phase B-equivalent, TDD)

- **T058** [P] `[DONE — shipped as proto-mcp-apps/test/{project-ui-resource,emit-bundle,emit-bundle-escaping}.test.ts (inert ui:// bundle, text/html;profile=mcp-app)]` Write `packages/plugins/proto-mcp-apps/test/ui-resource.test.ts` — `uiResourceFromPlan(plan)` lowers the **same** shared `UIPlan` via `RenderEngine.project(plan, 'agent-mcp-app')` to a self-contained `ui://` resource with `contentType: 'text/html;profile=mcp-app'`, never re-planning; the bundle is **inert** (no ambient authority / no client-eval) and is byte-deterministic for a fixed `(intent, data-version, seed)` (FR-011, FR-019, FR-020, NFR-005, contract `mcp-apps.surface.ts`, §36). Must fail (stub throws).

- **T059** [P] `[DONE — shipped as proto-mcp-apps/test/{wire-tools,visibility-policy,derive-csp,derive-csp-hardening,fail-closed-csp,derive-permissions}.test.ts]` Write `packages/plugins/proto-mcp-apps/test/tool-wiring.test.ts` — `wireTools(surface)` attaches MCP tools to the `ui://` resource via `_meta.ui.resourceUri` with the visibility policy (default `["model","app"]`); a **mutating** tool is gated on `"app"` + host approval and an un-elevated mutation is **refused**, never silently executed; `cspFromGrounding(plan)` derives `_meta.ui.csp` connect/resource/frame allow-lists from the grounded data versions (restrictive by default) (FR-019, FR-020, contract `mcp-apps.surface.ts`, §36, spec Edge Case "mutating MCP-Apps tool without elevation"). Must fail.

- **T060** [P] `[DONE — shipped as proto-mcp-apps/test/{no-iframe,no-iframe-audit,host-agnostic}.test.ts]` Write `packages/plugins/proto-mcp-apps/test/no-human-iframe.test.ts` — serving the MCP-Apps surface renders **no** iframe on Ever Zero's own human path; the emitted `ui://` bundle is handed to the foreign agent host, which owns the iframe sandbox per SEP-1865 — the no-iframe rule is scoped to human output (FR-020, NFR-007, constitution §6 / §9.4, plan Constitution Check #6). Must fail.

- **T061** [P] `[DONE — shipped as proto-mcp-apps/test/{contribution,contribution-e2e,runtime-install}.test.ts (coexists with rest/mcp/llms-txt; disabling removes only its surface)]` Write `packages/plugins/proto-mcp-apps/test/coexistence.test.ts` — adding the MCP-Apps contribution to a `ProtocolPoint` already holding `[rest, mcp, llms-txt]` leaves `/api`, the MCP server, and `/llms.txt` **byte-for-byte unchanged**, and disabling it removes only its surface (FR-009, acceptance #8, plan "MCP-Apps boundary discipline"). Must fail.

### Core implementation (Phase C-equivalent)

- **T062** `[DONE — adapted: shipped as project-ui-resource.ts (projectMcpApp), tools/wire-tools.ts (wireTools/toToolMeta + decideVisibility), meta-ui/derive-csp.ts (deriveCsp, fail-closed) + derive-permissions.ts + meta-ui.ts]` Implement `packages/plugins/proto-mcp-apps/src/ui-resource-from-plan.ts`, `wire-tools.ts`, and `csp-from-grounding.ts` — `uiResourceFromPlan` lowers the shared plan via the `proto-shared` projection adapter using the `'agent-mcp-app'` audience (owned by 004); `wireTools` applies the `_meta.ui` visibility/approval policy (mutating → `"app"` + host approval); `cspFromGrounding` derives the `_meta.ui.csp` allow-lists from grounded data versions, guarded by `proto-shared` provenance. Makes T058/T059/T060 green. Depends on T057, T031 (projection adapter), T030 (provenance).

- **T063** `[DONE — mcpAppsContribution + buildMcpAppsSurface + definePlugin shipped; registers as the fourth ProtocolPoint contribution under token /mcp-apps (surface id MCP_APPS_SURFACE_ID); ext-apps bridge in src/bridge/*]` Implement the contribution + plugin entry in `packages/plugins/proto-mcp-apps/src/contribution.ts` and `packages/plugins/proto-mcp-apps/src/index.ts` — `build(dataSchema, plan)` registers the `ui://` resource (on `@modelcontextprotocol/ext-apps`) and wires its tools (T062), declaring least-privilege `needs` and secrets-by-name; `index.ts` is the `definePlugin` that `reg.get(ProtocolPoint).add({ path: ui://…, capabilities, needs, build })` as the **fourth** accumulating contribution, guarded by `proto-shared` conflict/provenance so coexistence with `[rest, mcp, llms-txt]` is provable (FR-008, FR-019, FR-020, acceptance #7). Makes T061 green. Depends on T062, T032, T029.

### Integration / Polish (Phase D/E-equivalent)

- **T064** `[DONE — adapted: selection-by-token + coexistence shipped in proto-mcp-apps/test/{runtime-install,contribution-e2e,host-agnostic}.test.ts; a single four-surface bi-modal harness as one named artifact remains the follow-up in T070]` Wire `proto-mcp-apps` selection + coexistence into the runtime-install seam — enabling it is a pure `ever.yml += mcp-apps` diff the kernel resolves with no core rebuild; extend the cross-surface bi-modal harness (T026) and the coexistence checks (T049, T061) to assert the four agent surfaces (REST + MCP + llms.txt + MCP-Apps) coexist on one pipeline from one plan, and the `no-human-iframe` guarantee holds end-to-end (FR-007, FR-009, FR-019, FR-020, NFR-002, NFR-003, acceptance #7/#8). Depends on T063, T045, T046.

---

## Phase G — Newly-documented additive seams (FR-021–FR-024, NFR-011/012) — follow-ups

> These tasks capture the additive seams documented in spec.md "Implementation alignment notes"
> and research.md "Known gaps / follow-ups". They REFINE the shipped surfaces; they do not change
> any existing public API. None removes a prior task.

- **T065** [P] `[OPEN]` Consolidate the inlined helpers into a real `@ever-zero/proto-shared` workspace package (the original plan design, NFR-012): move the shared `ConflictReport`/`resolveContributions`, `ProvenanceGuard`, projection adapter, and `DataDefinition` view into `packages/plugins/proto-shared/src/*` and have each `proto-*` re-export from it, keeping every existing named export stable (no public-API break). Until then the per-plugin inlining is the shipped reality and satisfies the contract. (NFR-012, D14)

- **T066** [P] `[OPEN]` Add an explicit mount-path/token assertion suite confirming each surface's exported path constant matches the spec (`REST_PATH`/`API_PREFIX='/api'`, `OPENAPI_PATH='/api/openapi.json'`, `MCP_PATH='/mcp'`, `LLMS_TXT_PATH`/`LLMS_FULL_TXT_PATH`, GraphQL `'/graphql'`, `MCP_APPS_SURFACE_ID`+`/mcp-apps`) and that two surfaces never share a path (conflict surfaced). (FR-021, FR-017)

- **T067** [P] `[OPEN]` Document/test the pre-pipeline refusal contract for every surface: a surface built before its runtime pipeline is wired refuses (REST → `503 pipeline_unavailable`; `400`/`404`/`405` for malformed/unknown/wrong-method) rather than fabricating an ungrounded `200`. Add a `proto-rest` test asserting the `503` body shape and an analogous `proto-mcp` no-resolver refusal. (FR-022, FR-014)

- **T068** [P] `[OPEN]` Add option-default golden tests proving each surface's OPTIONAL options object is additive: `BuildRestOptions` (`repeatedParams` `"last"`/`"first"`/`"array"`; `headers` merge never overrides `content-type`; `openapi` info/servers; `guard`), `BuildMcpServerOptions`, and `ContributionOptions` — unset reproduces prior output byte-for-byte. (FR-023, NFR-005)

- **T069** [P] `[OPEN]` Land the deferred vendor swaps once their signatures pin (no behavior change): mount `proto-rest` on a real `h3` app / adopt `zod-openapi` (`TODO(M2)`); attach `proto-mcp`'s SDK `StreamableHTTPServerTransport` Fetch bridge (`TODO(M4)`); wire `llms-txt`'s provider-backed repo loader + cache-first artifact write (`TODO(Mx)`); drop the per-plugin `ProtocolContribution` kernel adapter once `@ever-zero/plugin` re-exports the typed shape (`TODO(M0)`). The generated route/tool/resource/prompt sets stay identical. (research.md "Known gaps / follow-ups")

- **T070** `[DONE — shipped as apps/e2e/test/e-f009-bimodal-intent-cachekey-proof.e2e.test.ts, the single named INTENT/CACHE-KEY convergence artifact]` Add the single named bi-modal proof harness as one acceptance artifact spanning REST + MCP (+ llms.txt / MCP-Apps when enabled): one human `GET /api/jobs?team=robotics` and one agent `tools/call list_jobs{team:'robotics'}` traced to the SAME intent / grounding / data-version / cache-key-minus-audience / plan, diverging only at projection. The FR-010 leg — the two surfaces' divergent ergonomic intents (`filters` plural/string vs `filter` singular/unknown) reconciled to ONE runtime-canonical intent so the composite cache keys differ ONLY in `audience` — is now landed as a runnable proof under `apps/e2e`: it drives the REAL `buildRestSurface` handler (a live `GET` through ingress→validate→`normalizeIntent`) and the REAL `mapCallToIntent`, lowers each through the additive per-surface `toRuntimeIntent` (proto-rest/proto-mcp), and asserts BYTE-IDENTICAL runtime intents + audience-only divergence through the REAL runtime `cacheKey`/`canonicalizeKey`. The whole-fact-per-audience convergence remains covered by `e-f53-bimodal-one-source-every-audience` + `e-f-bimodal-default-surfaces`. (FR-018, FR-010)

## Dependencies (which tasks block which)

- **Setup gates everything:** T001–T012 precede all of Phase B and C. T013 (fixtures) depends on T008 (typed-view stubs) and gates the integration tests T026/T046–T049.
- **`@ever-zero/proto-shared` before every proto-*:** the internal is the linchpin — T008 (stubs) blocks T009–T012; T028 (data-definition view) blocks **every** Phase C module; T029/T030/T031 → T032 (internal index) which all `proto-*` import.
- **TDD ordering:** every Phase B test (T014–T027) is authored *red* before its Phase C counterpart. Specifically: T014→T029, T015→T030, T016→T031, T017→T033, T018→T034, T019→T035, T020→T037, T021→T038, T022→T039, T023→T041, T024→T043, T025→{T044,T049}, T026→(all of C, the integration proof), T027→T031 (the no-plugin Markdown projection).
- **proto-rest chain:** T033/T034/T035 block T036 (contribution + plugin entry); T035 also depends on T030 (provenance).
- **proto-mcp chain:** T037 blocks T038; T039 depends on T031; T037/T038/T039 all block T040.
- **llms-txt chain:** T041 depends on T031 (markdown projection) → blocks T042.
- **proto-graphql chain:** T043 blocks T044; T044 also depends on T029 (conflict) so coexistence is enforced.
- **proto-mcp-apps chain (v2, T056–T064):** T056 (manifest) → T057 (stubs) gate the package; T058/T059/T060/T061 are written red before T062/T063; T062 depends on T031 (projection adapter, the `'agent-mcp-app'` lowering from 004) + T030 (provenance); T063 depends on T062, T032, T029 (conflict). TDD pairs: T058/T059/T060→T062, T061→T063. T064 (integration) depends on T063, T045, T046 and extends the bi-modal harness (T026) + coexistence (T049).
- **Integration after core:** T045 (workspace wiring) can land once all six packages compile (after T032 + each plugin index, incl. T063); T046–T049 depend on the resolved contributions (T036/T040/T042/T044/T063) and the conflict resolver (T029).
- **Polish last:** T050–T055 depend on a green Phase C/D (the modules they document, profile, or audit must exist); T052/T053 also reference the MCP-Apps surface (T060/T056).

## Parallel Execution Examples

**Batch 1 — Per-package setup (after T001 proto-shared manifest exists):**
```
T002 [P]  proto-rest/package.json
T003 [P]  proto-mcp/package.json
T004 [P]  llms-txt/package.json
T005 [P]  proto-graphql/package.json
T056 [P]  proto-mcp-apps/package.json (v2)
T006 [P]  tsconfig.json (all six packages)
T007 [P]  vitest.config.ts (all six packages)
```
Different files, no shared state — run together. (T008 then scaffolds proto-shared; T009–T012 + T057 scaffold each plugin.)

**Batch 2 — Tests-first, written red in parallel (after T013 fixtures + all src stubs):**
```
T014 [P]  proto-shared/test/conflict.test.ts
T015 [P]  proto-shared/test/provenance.test.ts
T016 [P]  proto-shared/test/projection.test.ts
T017 [P]  proto-rest/test/routes.test.ts
T018 [P]  proto-rest/test/openapi.test.ts
T019 [P]  proto-rest/test/validation.test.ts
T020 [P]  proto-mcp/test/tools.test.ts
T021 [P]  proto-mcp/test/intent-mapping.test.ts
T022 [P]  proto-mcp/test/result-projection.test.ts
T023 [P]  llms-txt/test/llms-txt.test.ts
T024 [P]  proto-graphql/test/graphql.test.ts
T025 [P]  proto-graphql/test/coexistence.test.ts
T027 [P]  proto-shared/test/markdown-negotiation.test.ts
T058 [P]  proto-mcp-apps/test/ui-resource.test.ts (v2)
T059 [P]  proto-mcp-apps/test/tool-wiring.test.ts (v2)
T060 [P]  proto-mcp-apps/test/no-human-iframe.test.ts (v2)
T061 [P]  proto-mcp-apps/test/coexistence.test.ts (v2)
```
Each writes a distinct test file; all must fail before Phase C begins. (T026, the bi-modal proof, follows once these exist.)

**Batch 3 — Independent proto-shared core modules (after T028 data-definition view):**
```
T030 [P]  proto-shared/src/provenance.ts
T031 [P]  proto-shared/src/projection.ts
```
(T029 conflict resolver also depends only on T028.) They converge at T032 (the internal index).

**Batch 4 — Independent per-plugin generators (after T028 + T032, while each plugin's chain proceeds):**
```
T034 [P]  proto-rest/src/openapi-from-schema.ts
T039 [P]  proto-mcp/src/project-result.ts
T043 [P]  proto-graphql/src/schema-to-pothos.ts
```
No shared file; they converge only at each plugin's contribution entry.

**Batch 5 — Polish (after Phase C/D green):**
```
T050 [P]  package READMEs
T051 [P]  proto-shared/test/determinism.test.ts
T052 [P]  proto-mcp/test/no-iframe.test.ts
T053 [P]  proto-shared/test/no-vendor-in-core.test.ts
T054 [P]  proto-shared/test/injection.test.ts
T055 [P]  NEEDS-CLARIFICATION TODOs
```
