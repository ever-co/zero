# `@ever-zero/proto-rest`

> **REST + OpenAPI 3.1 at `/api` — the one data definition projected to addressable h3 routes
> serving the same fields as JSON for agents.** The day-0 machine-facing protocol surface of spec
> [`docs/specs/009-interface-protocols/`](../../../docs/specs/009-interface-protocols/) (contract:
> `contracts/rest-openapi.surface.ts`). License: Apache-2.0. Private/`restricted` publish.

Nothing here is hand-written per collection. From the one Standard-Schema data definition the
plugin **generates** the route set, the query validators, and the OpenAPI document (FR-001,
FR-002, FR-004) — a schema change reflows to every route on regeneration (FR-015). Constitution
Principles 3, 5, 7, 8, 11.

## What ships here (IMPLEMENTED)

- **Generated read routes** — `GET /api/<collection>` per declared collection
  (`routesFromSchema` / `routesFromCollection`), stable and crawlable (NFR-006). MVP is
  read-only; write methods are gated on the auth decision (D11) and are **not** generated.
- **OpenAPI 3.1** — `openApiFromSchema` publishes the document at `/api/openapi.json`
  (`OPENAPI_PATH`), describing exactly the generated routes (FR-004).
- **Inbound validation** — each route carries a composed Standard-Schema query validator
  (`querySchemaForCollection`, vendor tag `QUERY_SCHEMA_VENDOR`); unknown params and
  schema misses are **rejected with 400**, never passed through (FR-013). Repeated query keys
  collapse per the additive `RepeatedParamPolicy` (`"last"` default, `"first"`, `"array"`).
- **The Fetch handler** — `buildRestSurface(dataSchema, opts)` returns a
  `(Request) => Promise<Response>`: it matches the generated route, validates, brands args
  untrusted, normalizes them to the shared `Intent` (FR-010), resolves through the injected
  `RestPipeline`, lowers the plan to `agent-json` (FR-011), and passes the result through the
  provenance/injection guard before responding (FR-014). `toRestH3App` mounts the **same**
  handler on a real h3 app for shared middleware ordering — byte-identical routes either way.
- **Creds-free fs `RestPipeline`** — `localDataRepoPipeline(opts?)` reads GROUNDED records from a
  local data repo over `node:fs` (the SAME data-repo convention + dependency-free FACTS parser the
  sibling surfaces use) and projects them to `agent-json` via `localDataRepoProjection`, stamping
  each served record with its `datarepo:<collection>/<id>` provenance pointer so the guard admits it
  (FR-010/FR-011/FR-014). This is a purely-additive day-0 default — no model, no network, no
  credential; the runtime-injected cache-first pipeline still wins whenever supplied. An absent repo
  serves a grounded **empty** list (fail-closed), never invented records.
- **Conflict surfacing** — `resolveContributions` / `ProtocolConflictError` report duplicate
  path/capability claims deterministically.

## Register + select in `ever.yml`

The default export is a `definePlugin` whose `register(reg)` **adds** one contribution
(`restContribution()` — `{ path: '/api', capabilities: ['read'], needs: { network: [] }, build }`)
to the accumulating `ProtocolPoint`. Contributions accumulate: REST coexists with MCP, llms.txt,
and later GraphQL, and adding/removing one leaves the others unchanged (FR-008, FR-009).

```yaml
# ever.yml — selection is a declarative diff (docs/specs/009 quickstart §1)
extensions:
  - proto-rest      # REST + OpenAPI at /api
```

`0 add rest` resolves the alias to this package via `@ever-zero/catalog` (`rest` / `proto-rest` →
`@ever-zero/proto-rest`) and appends the same reviewable diff.

## Public API surface (named exports)

| Export | Purpose |
| ------ | ------- |
| `default` (`definePlugin`), `restContribution`, `REST_PATH`, `REST_CAPABILITIES` | the plugin + its typed `ProtocolContribution` |
| `buildRestSurface`, `toRestH3App` | data definition → Fetch handler; the h3-app adapter |
| `localDataRepoPipeline`, `localDataRepoProjection`, `parseFacts` | the creds-free fs-grounded `RestPipeline` (reads `./data` over `node:fs`) + its `agent-json` projection + the FACTS parser |
| `routesFromSchema`, `routesFromCollection`, `querySchemaForCollection`, `API_PREFIX`, `OPENAPI_PATH`, `QUERY_SCHEMA_VENDOR` | generated routes + query schemas |
| `openApiFromSchema` | the OpenAPI 3.1 document |
| `validateQuery`, `filterableFields`, `filterableFieldMap`, `unknownParamMessage` | inbound validation (FR-013) |
| `normalizeIntent`, `defaultProvenanceGuard`, `trustInbound`, `UngroundedOutputError` | the shared-Intent + provenance layer |
| `toRuntimeIntent`, `canonicalFilterValue`, `DEFAULT_INTENT_LOCALE`, `RuntimeIntent` | lower the surface `Intent` to the runtime-canonical `{ collection?, filters, locale }` so a human GET and an agent MCP call warm ONE cache key (differs only in `audience` — FR-010, NFR-004) |
| `resolveContributions`, `ProtocolConflictError` | deterministic conflict surfacing |
| `VERSION` | pre-alpha version marker |

Plus the types: `BuildRestOptions`, `RepeatedParamPolicy`, `RestPipeline`, `RestH3App`,
`RestRoute`, `OpenApiDocument`, `OpenApiOptions`, `OpenApiServer`, `ValidationResult`,
`ValidationIssue`, `Intent`, `Projection`, `ProjectionEngine`, `ProvenanceGuard`, `ResponsePlan`,
`RestAudience`, `LocalDataRepoOptions`, `LocalDataRepoPlan`, `FactRecord`,
`ConflictReport`, `NamedContribution`, `ResolveOptions`, `Capability`,
`CollectionDef`, `DataDefinition`, `FieldDef`, `FetchHandler`, `JsonSchemaHint`,
`JsonSchemaType`, `ProtocolContribution`, `ResourceNeeds`.

## Honest seams

- **`RestPipeline` is injectable, with a creds-free fs default.** `resolve(intent)` enters the
  cache-first pipeline and `render` lowers the shared plan (004's `RenderEngine.project`); the
  kernel/runtime supplies the real cache-first implementations at build time and the surface never
  re-plans. When no pipeline is injected, `localDataRepoPipeline()` serves GROUNDED records read from
  `./data` over `node:fs` out of the box (the SAME creds-free default the sibling surfaces ship),
  degrading to a grounded empty list when no repo is present.
- **Read-only by design (D11).** Write methods wait on the auth/authorization decision; the
  `act` capability is gated, not forgotten.
- There is **no** `@ever-zero/proto-shared` package — the conflict/provenance/projection helpers are
  inlined here against the shared 009 contract, by design.

## Boundaries (by design, not gaps)

- Planning, grounding, and the cache live in the runtime (§42: one pipeline, two traces — the
  human `GET` shares it and differs only at projection). This package only lowers.
- The kernel (`@ever-zero/plugin`) owns `ProtocolPoint` / `definePlugin`; the data-definition shape is
  the 009 contract (`contracts/data-definition.schema.ts`).
- Sibling surfaces are sibling packages: `@ever-zero/proto-mcp`, `@ever-zero/llms-txt`,
  `@ever-zero/proto-graphql`, `@ever-zero/proto-mcp-apps`.

## Develop

```bash
pnpm build       # tsc -p tsconfig.json
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run   (test/*.test.ts)
pnpm test:watch  # vitest
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`, `@standard-schema/spec`, `h3`, `zod`.

## License

[Apache-2.0](../../../LICENSE).

## Optional outbound operations

Use `createReadOperation` to expose one reviewed read-only operation to an agent. The application binds the HTTPS endpoint, hidden account parameters, per-request authorization and named credential policy. This is separate from publishing an OpenAPI document for a site. For a change, call `reviewWriteOperation` in an authenticated approval UI, then bind `createWriteOperation` to the approved digest, account and receipt ledger. A POST returns only an acknowledgement. See [the host guide](../../../docs/specs/065-api-connections/guide.md).
