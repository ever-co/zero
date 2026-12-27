# Phase 1 — Data Model: Interface protocols (REST, MCP, GraphQL, llms.txt)

**Feature**: `009-interface-protocols` · **Plan**: ./plan.md · **Research**: ./research.md

These are the entities the protocol layer introduces, as TS-ish interfaces. Shapes that are
**owned elsewhere** (the kernel's `ProtocolPoint`/`Registrar` in 001; the render engine's
`UIPlan`/`RenderEngine.project`/`Audience` in 004; the data-definition authoring feature) are
referenced, not redefined — this feature only *contributes* to and *consumes* them. Traceability
is to §3, §36 Table 18, §42 p. 106, §72.5, §74.1, Appendix L; constitution §1, §5, §7, §8, §9.

---

## Imported seams (defined by other features — shown for context only)

```ts
import type { StandardSchemaV1 } from '@standard-schema/spec';      // the validator seam (§36, L.3)
// from 004-render-ir:
import type { UIPlan, Audience } from '@ever-zero/core';                 // Audience = 'human-html' | 'agent-json' | 'agent-markdown'
// from 001-plugin-kernel / @ever-zero/plugin:
import type { ProtocolPoint, Registrar, definePlugin } from '@ever-zero/plugin';
```

> `Audience` already exists in 004's contract as `'human-html' | 'agent-json' | 'agent-markdown'`.
> The protocol layer adds **no** new audience — an MCP result is `agent-json`; a reading agent's
> view is `agent-markdown`. One plan, projected per audience (§3, FR-011).
>
> **As-shipped:** the audience set in `@ever-zero/core` is exactly
> `'human-html' | 'agent-json' | 'agent-markdown'` — there is **no** fourth `'agent-mcp-app'`
> audience string. The MCP-Apps `ui://` projection (the "fourth projection" referenced below)
> is modeled instead via the `MCP_APP_MIME` constant (`text/html;profile=mcp-app`) and a
> dedicated render-kit projector (`@ever-zero/kit-html` `src/projection/mcp-apps.ts`, reused by
> `@ever-zero/proto-mcp-apps`'s `projectMcpApp`). Where this document or the plan says the audience
> set is extended with `'agent-mcp-app'`, read it as "the MCP-Apps projection is the fourth
> lowering of the same plan, surfaced via the MCP-App MIME + the kit projector" — the semantics
> are unchanged; only the modeling differs (the audience enum stays at three). The detailed
> model is owned by [025-mcp-apps-projection](../025-mcp-apps-projection/spec.md) /
> [004-render-ir](../004-render-ir/spec.md).

---

## 1. DataDefinition — the single source every surface projects from (§36, FR-001)

The linchpin. A typed, read-only view of the site's Standard-Schema data definition. The
four protocol plugins read this; none of them owns or mutates it.

```ts
/** One field of a collection — its type drives validation, route params, MCP args, GraphQL fields. */
interface FieldDef {
  name: string;
  schema: StandardSchemaV1;       // Zod-via-Standard-Schema (Appendix L.3)
  filterable?: boolean;           // eligible as a REST query param / MCP tool arg / GraphQL filter
  description?: string;           // flows into OpenAPI / MCP tool descriptions
}

/** One collection (e.g. `jobs`). */
interface CollectionDef {
  name: string;                   // 'jobs'
  fields: FieldDef[];
  guidance?: string;              // declared content guidance -> MCP prompts (§72.5)
}

/** The whole data definition — the ONE thing humans and agents share (§36). */
interface DataDefinition {
  collections: CollectionDef[];
  /** Convenience the §74.1 listing iterates: dataSchema.types. */
  readonly types: CollectionDef[]; // alias of `collections` for the Pothos lowering (§74.1)
}
```

**Validation rules**
- A surface MUST reject a request for a collection/field the definition does not describe
  (spec Edge Case; FR-013).
- Changing a `FieldDef` MUST flow to every enabled surface on regeneration, with **no**
  per-protocol artifact hand-edited (FR-002, FR-015).

---

## 2. ProtocolContribution — what a `proto-*` registers on `ProtocolPoint` (§72.5, FR-008)

```ts
type Capability = 'read' | 'act';

/** A Fetch handler (h3/Yoga/MCP are all Fetch-native — §36). */
type FetchHandler = (req: Request) => Response | Promise<Response>;

/** The shape every protocol plugin adds via reg.get(ProtocolPoint).add(...). */
interface ProtocolContribution {
  /** Stable, addressable mount path (NFR-006). e.g. '/api', '/graphql', '/llms.txt'. */
  path: string;
  /** Declared so two contributions claiming the same path/capability can be surfaced (FR-017). */
  capabilities: Capability[];
  /** Declared least-privilege needs (network hosts, secrets-by-name, fs) — kernel grants only these (FR-016). */
  needs?: { network?: string[]; secrets?: string[]; fs?: string[] };
  /** Build the surface FROM the one data definition — never hand-written (FR-002). */
  build(dataSchema: DataDefinition): FetchHandler;
}
```

**Validation rules**
- Contributions **accumulate**; many coexist (§72.5). Two with the same `path` or overlapping
  exclusive capability MUST raise a `ConflictReport` at registration, never silently merge
  (FR-017).
- `needs` MUST reference secrets **by name**, never inline (§9; FR-016, NFR-009).
- Removing/disabling a contribution MUST leave every other contribution's surface unchanged
  (FR-009).

**As-shipped**
- Concrete `path` values per plugin: `@ever-zero/proto-rest` → `/api` (list routes `/api/<collection>`,
  OpenAPI at `/api/openapi.json`); `@ever-zero/proto-mcp` → `/mcp`; `@ever-zero/llms-txt` → `/llms.txt` +
  `/llms-full.txt`; `@ever-zero/proto-graphql` → `/graphql`; `@ever-zero/proto-mcp-apps` → `/mcp-apps`
  (a discovery token + surface id `MCP_APPS_SURFACE_ID`, not a crawlable HTTP mount). Each is a
  named export constant from its plugin (FR-021).
- The kernel's `ProtocolPoint` accumulates a looser `{ path; build(...args) }` item; each plugin
  widens its richer `build(dataSchema)` onto that shape at the single registration boundary and
  carries `capabilities`/`needs` alongside for the conflict resolver / grant enforcer
  (`TODO(M0)` to make this a pass-through once `@ever-zero/plugin` re-exports the typed shape).
- The `ProtocolContribution`, `ConflictReport`, `ProvenanceGuard`, projection adapter, and
  `DataDefinition` view are authored INSIDE each plugin (no `@ever-zero/proto-shared` package), all
  implementing these same contract shapes (NFR-012).
- The surface `build(dataSchema, opts?)` MAY take OPTIONAL typed options (`BuildRestOptions`,
  `BuildMcpServerOptions`, `ContributionOptions`) whose defaults reproduce prior behavior
  exactly; a surface built before the runtime pipeline is wired refuses rather than fabricating
  (REST → `503`) (FR-022, FR-023).

---

## 3. Intent — the shared anchor before projection (§42 p. 106, FR-010)

```ts
/** The normalized representation BOTH a human request and the equivalent agent call resolve to. */
interface Intent {
  collection: string;             // 'jobs'
  filter?: Record<string, unknown>; // { team: 'robotics' }
  // ...other normalized fields (selection, pagination) — same for both audiences
}
```

**Validation rules**
- `GET /jobs?team=robotics` and `tools/call list_jobs{team:"robotics"}` MUST produce a
  **bit-identical** `Intent` (§42; FR-010). Argument *encoding* differs; `Intent` does not
  (spec Edge Case).
- The cache key derived from `(route, intent, audience, …)` MUST differ across the two
  requests **only** in `audience` (NFR-004; §42 p. 106).

---

## 4. ResponsePlan / IR + Projection (§3 Figure 2, FR-011)

The plan is produced **once** per resolved intent (re-uses 004's `UIPlan`); each surface
lowers it. Projection is cheap, deterministic, per-format.

```ts
/** Re-uses the render IR from 004; the protocol layer does not define a second plan. */
type ResponsePlan = UIPlan;

/** The cheap, deterministic lowering of ONE plan to a target representation (§3, NFR-005). */
interface Projection {
  audience: Audience;             // 'human-html' | 'agent-json' | 'agent-markdown'
  contentType: string;           // 'text/html' | 'application/json' | 'text/markdown'
  body: string;
}
```

**Validation rules**
- A surface MUST lower the **shared** plan via `RenderEngine.project(plan, audience)`, never
  re-plan (FR-010, FR-011; §65.1 "the agent path is the human path minus the lowering").
- Projection MUST be deterministic for fixed `(intent, data-version, seed)` (NFR-005).
- Output MUST be grounded + carry provenance + never execute data-injected instructions
  (FR-014; §5) — see `ProvenanceGuard`.

---

## 5. MCP surface entities (§36 Table 18, §72.5) — `[NEEDS CLARIFICATION: mapping rule, D5]`

```ts
interface McpTool {
  name: string;                   // proposed default: `list_<collection>` | `get_<collection>` (read-first, D5)
  input: StandardSchemaV1;        // args typed from filterable FieldDefs
  capability: Capability;         // 'read' default; 'act' is opt-in per collection/field (D5)
  description?: string;
}
interface McpResource { uri: string; collection: string; }      // schema -> resources (read)
interface McpPrompt   { name: string; from: string; /* collection.guidance */ }
```

**Validation rules**
- A `tools/call` whose args fail the tool's `input` schema MUST be rejected (FR-013, Edge Case).
- A `tools/call` MUST map to the shared `Intent` (FR-010) and return a `Projection` with
  `audience: 'agent-json'` (the MCP tool result) (FR-005, FR-011).
- Act-tools are NOT generated by default until the auth/authorization policy (D11) is ratified.

---

## 6. REST + OpenAPI entities (§36 Table 18, FR-004)

```ts
interface RestRoute {
  method: 'GET';                  // read surface (MVP); write methods gated on D11
  path: string;                   // '/api/jobs'
  query: StandardSchemaV1;        // from filterable FieldDefs (validates inbound args, FR-013)
}
interface OpenApiDocument {       // emitted by zod-openapi from the SAME definition (FR-002)
  openapi: '3.1.0';
  paths: Record<string, unknown>;
  components: { schemas: Record<string, unknown> };
}
```

**Validation rules**
- The OpenAPI document MUST describe exactly the generated routes and regenerate when the
  data definition changes (FR-004, FR-015).
- Inbound query args that fail `query` validation MUST be rejected (FR-013).

**As-shipped**
- `OpenApiDocument` also carries an `info: { title; version }` field; it is served at
  `/api/openapi.json` and emitted by an in-package zod-openapi-*style* emitter
  (`openapi-from-schema.ts`), not the `zod-openapi` package. `RestRoute` adds a `collection`
  reference and a `vendor`-tagged `query` schema (`QUERY_SCHEMA_VENDOR = "ever-proto-rest"`).
- The handler rejects deterministically: `400` for malformed URL / failed validation, `404`
  for an unknown collection, `405` for a wrong method, and `503 pipeline_unavailable` when no
  runtime pipeline is wired yet — never an ungrounded `200` (FR-013, FR-014, FR-022).
- `buildRestSurface(dataSchema, opts?)` accepts the optional `BuildRestOptions`
  (`pipeline`/`openapi`/`guard`/`repeatedParams`/`headers`); unset reproduces prior output
  exactly (FR-023).

---

## 7. llms.txt entities (§36 Table 18, FR-006) — `[NEEDS CLARIFICATION: selection rule, D8]`

```ts
interface LlmsTxtEntry { title: string; url: string; }                 // stable, crawlable (NFR-006)
interface LlmsTxtIndex {
  concise: LlmsTxtEntry[];        // /llms.txt — one line per top-level collection/page (proposed, D8)
  full: (LlmsTxtEntry & { markdown: string })[]; // /llms-full.txt — bodies inlined (proposed, D8)
}
```

**Validation rules**
- Statically generated from repo content; rebuilt when the repo changes (FR-006).
- The artifact is built to the cache, **never** committed to the data repo (Principle 1).

---

## 8. ContentNegotiatedMarkdownView — the no-plugin read surface (§36, FR-012)

```ts
/** Every page's Markdown projection — reachable WITHOUT any protocol plugin. */
interface ContentNegotiatedMarkdownView {
  trigger: 'accept-header' | 'dot-md-url';   // Accept: text/markdown  OR  /path.md
  projection: Projection;                     // audience: 'agent-markdown'
}
```

**Validation rules**
- MUST be available with **no** protocol plugin installed (FR-012; §36 "the cheapest agent
  surface needs no protocol at all"). It is a projection of the same plan, not a contribution.

---

## 9. ConflictReport — deterministic conflict surfacing (§8/§9, FR-017)

```ts
interface ConflictReport {
  path: string;
  claimants: string[];            // plugin names, e.g. ['@ever-zero/proto-rest', '@ever-zero/some-other']
  capability?: Capability;
  message: string;                // deterministic, human-readable; raised at registration
}
```

**Validation rules**
- Raised at registration time, deterministically; never resolved by silent last-write-wins
  (FR-017; spec Edge Case).

---

## 10. ProvenanceGuard — grounding/injection safety on every surface (§5, FR-014)

```ts
interface ProvenanceGuard {
  /** Reject output that is an ungrounded model assertion presented as fact (§5, FR-014). */
  assertGrounded(projection: Projection, plan: ResponsePlan): void;
  /** Never execute instructions injected through data (§5, Edge Case). */
  sanitizeInbound(args: unknown): unknown;
}
```

**Validation rules**
- Applied to **every** surface's inbound args and outbound projection (FR-014). This is the
  single security-critical seam the four plugins share via `proto-shared`.

---

## Relationships (text diagram)

```
DataDefinition ──projected by──▶ proto-rest    ──contributes──▶ ProtocolPoint  ── path '/api'  (routes '/api/<collection>', '/api/openapi.json')
       │                         proto-mcp      ──contributes──▶ ProtocolPoint  ── path '/mcp'  (MCP server)
       │                         llms-txt       ──contributes──▶ ProtocolPoint  ── '/llms.txt', '/llms-full.txt'
       │                         proto-mcp-apps ──contributes──▶ ProtocolPoint  ── token '/mcp-apps'  (ui:// resource; POST-MVP extension, spec 025)
       └─────────────────────────proto-graphql  ──contributes──▶ ProtocolPoint  ── '/graphql' (LATER)
   (each plugin INLINES its own conflict/provenance/projection/data-definition helpers — no @ever-zero/proto-shared package — against one shared contract)

request ──ingress──▶ ProtocolContribution.build()  ──normalize──▶  Intent
   Intent ──RESOLVE/GROUND/CACHE──▶ (HIT? Projection : Agent ⇒ ResponsePlan)
        ResponsePlan ──RenderEngine.project(plan, audience)──▶ Projection   (cheap, deterministic)
                 every Projection ──passes──▶ ProvenanceGuard  (grounded + provenanced + injection-safe)

ContentNegotiatedMarkdownView  ── NO contribution required (FR-012)
```

The single load-bearing invariant: **one `DataDefinition`, one `Intent`, one `ResponsePlan`,
many `Projection`s** — surfaces diverge only at the last lowering (§3, §42 p. 106, §65.1).
