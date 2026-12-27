# Phase 0 — Research: Interface protocols (REST, MCP, GraphQL, llms.txt)

**Feature**: `009-interface-protocols` · **Plan**: ./plan.md · **Spec**: ./spec.md

Every decision below is grounded in the design doc (plain-text extract, `===== PAGE N =====`
markers) and the constitution. Sections cited: §3 (bi-modal projection, Figure 2), §36 +
Table 18 (the interface layer), §42 / §65.1 the two-trace bi-modal proof,
§44/M4, §72.5 (the protocol contributions table), §74.1 ("0 add graphql"),
Appendix L.1/L.3 (the decided MVP stack), implementation references 15–18. Open doc gaps are marked `[NEEDS CLARIFICATION]` and routed to Governance.

---

## D1 — Protocols are accumulating contributions, not resolved providers

- **Decision**: Each protocol surface registers as a **contribution** on the `ProtocolPoint`
  extension point (`reg.get(ProtocolPoint).add({ path, build })`), so many surfaces coexist.
  It is **not** a provider token (where one impl wins).
- **Rationale**: §72.5 — "Protocols are the first big block of contributions: a site exposes
  REST and GraphQL and MCP at once, all projected from one Standard-Schema data definition
  (§36). **All register against `ProtocolPoint`**." §32: a contribution plugin *adds* to an
  extension point and "many accumulate"; a provider resolves to exactly one. Coexistence is
  precisely why REST + MCP + llms.txt are live together and adding GraphQL disturbs none
  (FR-007–FR-009).
- **Alternatives considered**: A single `ApiProtocolProvider` (one wins) — rejected: it makes
  the surfaces mutually exclusive, contradicting §36 Table 18 and the bi-modal thesis. A
  router built into the core — rejected: bakes a swappable concern into the fixed substrate
  (Principle 8).

## D2 — One Standard-Schema data definition, projected (not hand-written) per surface

- **Decision**: All surfaces are **generated** from the single Standard-Schema data
  definition. The plugins read a typed view of it (`dataSchema.types` / fields) and lower it;
  no REST route, OpenAPI path, MCP tool, or GraphQL resolver is authored by hand.
- **Rationale**: §36 — "The linchpin is **Standard Schema** (Zod/Valibot/…): the same field
  definitions feed REST, MCP, and (later) GraphQL, so one schema serves humans and agents at
  once." Table 18 "Generated from" column: `schema → routes + spec`, `schema → MCP resources
  + tools`, `schema → types + resolvers`, `content → index`. §74.1 listing iterates
  `dataSchema.types` to build Pothos types. FR-001/FR-002/FR-015.
- **Alternatives considered**: Per-protocol hand-authored schemas kept in sync — rejected:
  this is exactly the "several artifacts kept in sync" problem §1.1/§36 calls out and the
  spec forbids (NFR-001). Codegen committed to the data repo — rejected: artifacts are code,
  not facts (Principle 1).

## D3 — A protocol surface = a doormat + an exit ramp around the one shared pipeline

- **Decision**: A surface owns only **ingress** (parse the protocol request) and the **final
  projection** (`RenderEngine.project(plan, audience)`). Between them runs the fixed runtime:
  `RESOLVE → GROUND → CACHE → (HIT ? project : Agent) → PROJECT`. The surface never re-plans.
- **Rationale**: §42 p. 106 two-trace diagram — the human `GET` and the agent `tools/call`
  "share the resolve, ground, and cache stages bit-for-bit … and the cache key differs in
  exactly one field, `audience`." §65.1: "An MCP `tools/call` is not a second pipeline bolted
  on. It is the human GET with a different doormat (`proto-mcp` instead of `proto-rest`) and a
  different exit ramp (JSON instead of HTML)." §3 Figure 2: plan once, project many. FR-010,
  FR-011, NFR-004, NFR-005, Principle 7.
- **Alternatives considered**: A dedicated agent backend — rejected explicitly by §65.1 ("you
  do not maintain two backends, you maintain one and project it twice"). Per-surface caches —
  rejected: defeats cross-audience cache warming (NFR-004).

## D4 — Cache key differs essentially in `audience`

- **Decision**: Reuse the runtime's cache key `hash(route, intent, AUDIENCE, visitorClass,
  dataVersion, modelVersion, kitVersion)`; an agent request and the equivalent human request
  differ in **one** field (`audience`), so a plan paid once serves both.
- **Rationale**: §42 p. 106 — the two traces "share every key field EXCEPT audience"; "a
  Tier-3 synthesis paid once is reused for both audiences thereafter as Tier-1." Constitution
  Principle 4; baseline "caching & keys: kitVersion, intent, data-version, and seed are cache
  keys." NFR-004.
- **Alternatives considered**: Independent per-protocol cache namespaces — rejected: breaks
  cross-audience warming. Omitting `audience` from the key — rejected: would collide an HTML
  projection with a JSON one.

## D5 — Schema → MCP tools/resources/prompts mapping  `[NEEDS CLARIFICATION]`

- **Decision (proposed default, to be ratified)**: For each collection in the data
  definition, derive **read** units conservatively — a `list_<collection>` tool and a
  `get_<collection>` tool (args typed from the collection's filterable fields) plus a matching
  MCP **resource**; **act** (mutating) tools are *opt-in* per field/collection, not generated
  by default. Prompts are derived from declared collection guidance.
- **Rationale**: §36 Table 18 — `schema → MCP resources + tools`; §72.5 — "tools / resources /
  prompts (MCP SDK)". §42 illustrates `list_jobs(team:"robotics")` but the doc gives **no
  general rule** for which tools/resources/prompts a collection yields, or how act-tools are
  derived. Marked `[NEEDS CLARIFICATION: the exact schema→MCP projection contract is
  illustrated by example only (§42), not specified]` (spec Clarifications). Read-first default
  honors "agents that act" cautiously; act-tool generation routes to Governance.
- **Alternatives considered**: Generate full CRUD tools per collection by default — rejected
  pending the auth/authorization decision (D11); auto-exposing mutations on a public surface
  without a gating policy is unsafe (FR-014, §5).

## D6 — `tools/call` and the human request normalize to one intent

- **Decision**: A single normalizer maps both the MCP JSON-RPC `tools/call` params and the
  human query string to the **same** typed `Intent` (`{ collection, filter, … }`). Encodings
  differ; the intent does not.
- **Rationale**: §42 p. 106 — `RESOLVE` "normalize `/jobs?team=robotics` → intent{ collection:
  jobs, filter: team=robotics }"; the agent path "maps the tool to the same typed intent."
  Spec Edge Case: "an agent's MCP `tools/call` and a human's equivalent request must remain
  mappable to the same intent even when their argument encodings differ (query string vs.
  JSON-RPC params)." FR-005, FR-010.
- **Alternatives considered**: Two intent shapes reconciled downstream — rejected: any drift
  breaks the shared cache key (D4) and the bi-modal proof (FR-018).

## D7 — REST routes + OpenAPI from one schema, with inbound validation

- **Decision**: `proto-rest` registers h3 v2 routes and emits an OpenAPI document from the
  same Standard-Schema definition via `zod-openapi`; inbound args are validated and
  non-conforming requests are **rejected**, not answered with unvalidated output.
- **Rationale**: §36 Table 18 — "Nitro h3 + zod-openapi", "schema → routes + spec". §72.5 —
  "REST + OpenAPI at /api (h3 + zod-openapi)". Impl ref 17: "h3 v2 + zod-openapi on Nitro —
  Fetch-native REST + OpenAPI (Ever Zero's @ever-zero/proto-rest path)". FR-004, FR-013; spec Edge Case
  ("reject rather than emit an unvalidated or fabricated response").
- **Alternatives considered**: Hand-written OpenAPI YAML — rejected (NFR-001/FR-002).
  Express/Fastify — rejected: not Fetch-native; the substrate is Nitro/h3 (Appendix L.1,
  Principle 8). A separate validator stack — unnecessary: the same Standard Schema validates.

## D8 — llms.txt content-selection rule  `[NEEDS CLARIFICATION]`

- **Decision (proposed default, to be ratified)**: `/llms.txt` is a **concise** index — one
  line per top-level collection/page with title + stable URL; `/llms-full.txt` is the
  **expanded** index — the same entries with their Markdown bodies (the content-negotiated
  `.md` projection) inlined. Both are statically generated from repo content and rebuilt when
  the repo changes; ordering follows the repo's declared navigation/convention order.
- **Rationale**: §36 Table 18 — `@ever-zero/llms-txt`, "static generation", "content → index";
  §72.5. §36 also ties this to the content-negotiated Markdown read surface ("the format
  behind llms.txt and the .md views"). The doc gives **no field-level spec** for what each
  file lists or its ordering → `[NEEDS CLARIFICATION: structure/required fields of /llms.txt
  vs /llms-full.txt and the content-selection rule are not detailed beyond "content → index"]`
  (spec Clarifications). FR-006.
- **Alternatives considered**: Identical content in both files — rejected: the `-full` variant
  exists to carry bodies. A dynamic endpoint — rejected: Table 18 says "static generation"
  and NFR-006 wants stable crawlable artifacts.

## D9 — Conflict on `ProtocolPoint` is surfaced, never silently merged

- **Decision**: When two contributions claim the same `path` or capability, registration
  fails deterministically with a clear conflict report; the kernel does not last-write-wins.
- **Rationale**: Spec Edge Case — "Two protocol plugins attempt to claim the same path or
  capability — the kernel MUST resolve protocol contributions deterministically and the
  conflict MUST be surfaced rather than silently merged." Constitution §8/§9. FR-017.
- **Alternatives considered**: Silent override / merge — rejected (explicitly forbidden).
  First-write-wins without a report — rejected: non-deterministic and unobservable.

## D10 — GraphQL is addable as a pure config diff, coexisting with the rest

- **Decision**: `proto-graphql` lowers `dataSchema.types` to Pothos `objectType`s and serves
  them with `createYoga` (a Fetch handler h3 mounts at `/graphql`). Adding it is `ever.yml:
  extensions += graphql`; REST + MCP + llms.txt are untouched. It is **not** day-0.
- **Rationale**: §36 Table 18 — "Pothos + graphql-yoga", "schema → types + resolvers", "later".
  §74.1 worked example and listing: `for (const t of dataSchema.types)
  b.objectType(t.name, mapFields(t))` then `createYoga({ schema: b.toSchema() })`; the CLI
  trace shows "+ /graphql live (yoga) · /api (REST) + /mcp unchanged". Impl refs 15
  (Pothos), 16 (graphql-yoga). FR-007, FR-009; spec Out of Scope (GraphQL day-0).
- **Alternatives considered**: SDL-first / Apollo Server — rejected: §36 Table 18 picks
  code-first Pothos + Yoga (Fetch-native, edge-portable); a non-Fetch server would not slot
  into the h3 substrate.

## D11 — Auth / authorization / rate-limiting of public surfaces  `[NEEDS CLARIFICATION]`

- **Decision**: **Deferred** — out of MVP scope and unspecified in the cited design sections.
  Recorded as an open Governance question that MUST be resolved before the REST/MCP/GraphQL
  surfaces are exposed publicly.
- **Rationale**: §65.2 lists auth as a provider and "optional Skills" beyond MVP, but §36 /
  §72.5 / §44 / Appendix L do **not** state how the protocol surfaces gate or throttle
  agent/program access. Spec Out of Scope + Clarifications mark this `[NEEDS CLARIFICATION]`.
  The auth *provider* itself is `auth-betterauth` behind `AuthProviderRef` (§72.7) — but
  *applying* it to these surfaces (and rate-limiting) is undecided.
- **Alternatives considered**: Ship surfaces open by default — rejected as unsafe for public
  exposure. Bake a gate into a plugin now — rejected: premature without a ratified policy.

## D12 — OpenAPI / GraphQL versioning & backward-compat  `[NEEDS CLARIFICATION]`

- **Decision**: **Deferred** — the policy for evolving the published OpenAPI spec and GraphQL
  SDL as the underlying data definition changes (FR-015) is not addressed in the cited
  sections; recorded as an open question.
- **Rationale**: FR-015 requires surfaces to reflect schema changes on regeneration, but the
  doc says nothing about *compatibility* (deprecation windows, spec versioning). Spec
  Clarifications mark this `[NEEDS CLARIFICATION]`.
- **Alternatives considered**: Auto-break on every change — rejected: hostile to API
  consumers. Pin a frozen spec — rejected: contradicts "surfaces reflect the change on
  regeneration" (FR-015). Needs a ratified middle policy.

---

## D13 — MCP-Apps is the fourth agent projection (v2)

- **Decision**: `@ever-zero/proto-mcp-apps` (on `@modelcontextprotocol/ext-apps`) registers as a
  fourth **accumulating** `ProtocolPoint` contribution and lowers the **same** UI plan to a
  self-contained inert `ui://` resource (`text/html;profile=mcp-app`, SEP-1865). One plan now
  lowers to four projections (human HTML, JSON/MCP, Markdown, MCP-Apps UI). Tool wiring uses
  `_meta.ui` (visibility default `["model","app"]`; mutating tools require `"app"` + host
  approval); `_meta.ui.csp` allow-lists derive (fail-closed) from the grounded data versions.
  Ever Zero renders **no** iframe on its own human path — the no-iframe rule is scoped to human
  output (§9.4) and the foreign host owns the iframe sandbox.
- **Rationale**: §36 "The MCP-Apps projection"; §44 "MCP Apps … is not deferred"; FR-019,
  FR-020; impl ref 7. The surface contract is owned by 025; the `ui://` projection by 004.
- **As-shipped**: modeled via the `MCP_APP_MIME` constant (`text/html;profile=mcp-app`) + the
  `@ever-zero/kit-html` `src/projection/mcp-apps.ts` projector reused by `projectMcpApp`, NOT a
  fourth `Audience` enum value `'agent-mcp-app'` in `@ever-zero/core`. Shipped as a POST-MVP
  **extension** (`§36 Table 18 "(extension, post-MVP)"`) selectable via `ever.yml`
  `extensions: [mcp-apps]`; mount/discovery token `/mcp-apps` (no crawlable HTTP mount).
- **Alternatives considered**: a separate agent backend — rejected (§65.1, one plan four
  projections). A new `Audience` string in core — not taken; the MIME + kit projector keep the
  audience set stable (`human-html | agent-json | agent-markdown`).

## D14 — Shared helpers inlined per plugin (no `@ever-zero/proto-shared` shipped)

- **Decision (as-shipped reality, recorded)**: the conflict resolver, provenance/injection
  guard, projection adapter, and the typed `DataDefinition` view are authored INSIDE each
  `proto-*` plugin (`<plugin>/src/{conflict,provenance,projection,data-definition}.ts`) and
  re-exported from each `index.ts`, all against the SAME contract shapes pinned in
  `contracts/`. There is **no** standalone `@ever-zero/proto-shared` workspace package.
- **Rationale**: keeps each plugin independently buildable/testable and vendor-isolated with
  zero cross-plugin coupling at runtime; the contract (not the package) is the unit of reuse
  (NFR-012). Code comments preserve the intent ("in the full system this lives in
  `proto-shared`").
- **Alternatives considered**: a real `@ever-zero/proto-shared` internal (the plan's original
  design) — a valid, additive future refactor; deferred, not removed. Either packaging
  satisfies "written once per contract".

## D15 — Each plugin depends on `@ever-zero/core`/`@ever-zero/plugin`, not `@standard-schema/spec` only

- **Decision (as-shipped reality, recorded)**: most plugins import `StandardSchemaV1` and the
  schema-result helpers from `@ever-zero/core` (first-party workspace) — `proto-rest`/`proto-mcp`/
  `llms-txt`; `proto-graphql` imports the type from `@standard-schema/spec` directly, and
  `proto-rest`/`proto-mcp`/`proto-graphql` still list `@standard-schema/spec` as a dep. All
  import `definePlugin`/`ProtocolPoint` from `@ever-zero/plugin`. `proto-rest`/`proto-mcp` also bundle
  `zod` as the default validator.
- **Rationale**: `@ever-zero/core`/`@ever-zero/plugin` are first-party, NOT protocol vendors, so NFR-002
  ("the core carries no protocol-vendor dependency") still holds — the protocol vendor in each
  plugin remains `h3`+`zod` / MCP SDK / Pothos+Yoga / ext-apps respectively, and `llms-txt`
  carries no protocol vendor at all (NFR-011).
- **Alternatives considered**: strict `@standard-schema/spec` types-only seam (the plan's
  default) — a valid future tightening; not blocking, since the shipped seam is first-party.

## Known gaps / follow-ups (code TODOs observed during this docs pass — NOT changed here)

> This pass is docs-only; no code/tests were edited. The following real code markers were
> observed while verifying the spec against the implementation and are recorded for follow-up.

- **`proto-rest` h3 mount (`TODO(M2)`)** — `packages/plugins/proto-rest/src/contribution.ts`
  implements the REST surface as a direct Fetch handler equivalent to the h3 route set rather
  than mounting on a real `h3` app (`createApp`/`createRouter`/`toWebHandler`). The route set
  and validation are identical; the follow-up is to share middleware/mount with the other
  surfaces. Also: OpenAPI is emitted by an in-package zod-openapi-*style* emitter, not the
  `zod-openapi` package, and h3 is **v1** (`^1.13.0`), not the design-doc's "h3 v2".
- **`proto-mcp` SDK transport (`TODO(M4)`)** — `packages/plugins/proto-mcp/src/contribution.ts`
  routes `tools/call` POSTs through the canonical generated server but defers attaching the SDK
  `StreamableHTTPServerTransport` Fetch bridge until its signature is pinned to the deployed
  SDK version. No generated tool/resource/prompt is affected by that swap.
- **`llms-txt` provider-backed loader (`TODO(Mx)`)** — `packages/plugins/llms-txt/src/contribution.ts`
  has the contribution + handler real, but the provider-backed repo loader and the cache-first
  artifact write are typed seams with explicit `TODO(Mx)` markers (day-0 derives content from
  the schema view; live repo loading is the follow-up).
- **`ProtocolContribution` kernel adapter (`TODO(M0)`)** — every plugin's `index.ts` widens its
  richer typed `build(dataSchema)` onto the kernel's structural `{ path; build(...args) }`
  placeholder at the single registration boundary. The follow-up is for `@ever-zero/plugin` to
  re-export the typed `ProtocolContribution` so the conversion becomes a pass-through.

## Summary of open clarifications (routed to Governance)

| ID | Gap | Source | Blocking? |
|----|-----|--------|-----------|
| D5  | Schema→MCP tool/resource/prompt mapping rule (esp. act-tools) | §42 example only | Blocks `proto-mcp` act-tools (read-first default unblocks day-0) |
| D8  | `/llms.txt` vs `/llms-full.txt` content-selection/ordering | §36 Table 18 "content → index" | Non-blocking (proposed default unblocks day-0) |
| D11 | Auth / authorization / rate-limiting of public surfaces | §65.2 (provider only) | **Blocks public exposure** of REST/MCP/GraphQL |
| D12 | OpenAPI/GraphQL versioning & backward-compat policy | not in cited sections | Blocks a stable public contract |

The remaining decisions (D1–D4, D6, D7, D9, D10, D13) are fully grounded and carry no open
gap. D14–D15 record as-shipped packaging realities (no `@ever-zero/proto-shared`; `@ever-zero/core`/
`@ever-zero/plugin` first-party deps) — neither is an open Governance gap; both note valid additive
future refactors and are reflected in the spec's NFR-011/NFR-012 and the plan's as-shipped
deltas. The "Known gaps / follow-ups" list above tracks real code TODO markers (docs-only pass;
no code changed).
