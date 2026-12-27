# `@ever-zero/proto-graphql`

> **GraphQL projection — lowers the data definition to Pothos object types + resolvers served at
> `/graphql` via graphql-yoga. Scaffolded now, ships later.** Spec
> [`docs/specs/009-interface-protocols/`](../../../docs/specs/009-interface-protocols/) (the §74.1
> "0 add graphql" worked example; post-MVP per §36 Table 18 "later"). License: Apache-2.0.
> Private/`restricted` publish.

GraphQL is **post-MVP**: it is not part of the day-0 `extensions:` selection. The package exists
now so coexistence is provable — adding `/graphql` must leave REST, MCP, and llms.txt
byte-for-byte unchanged (FR-007, FR-009). Constitution Principles 5, 6, 7, 8, 11.

## What ships here — scaffold vs. implemented, honestly

**Implemented and tested** (this is more than an empty stub):

- **The Pothos lowering** — `schemaToPothos(dataSchema, reader)` generates one object type +
  one query field per declared collection from `dataSchema.types`; no resolver is hand-written
  (FR-007, §74.1). Field schemas map onto the coarse deterministic scalar set
  (`String | Boolean | Int | Float`, `scalarForField`); `typeNameFor` / `queryFieldFor` are the
  naming rules. The dynamic-construction boundary over Pothos's static builder is a small,
  audited facade — everything around it stays typed.
- **The yoga Fetch handler** — `buildGraphQLSurface(dataSchema, opts?)` wraps the generated
  schema in `createYoga`, mounted at `/graphql` (NFR-006). Landing page and GraphiQL are **off**
  by default (a machine surface emits data, not client script — Principle 6); host `yoga`
  overrides can add CORS/health/plugins but can never detach the generated `schema` or the
  stable endpoint.
- **The contribution + plugin** — `graphqlContribution`
  (`{ path: '/graphql', capabilities: ['read'], needs: {}, build }`) and the default-export
  plugin that adds it to the accumulating `ProtocolPoint`.
- **A creds-free grounded default** — `localDataRepoReader` (with `parseFacts`) reads real rows
  from the local data repo (`./data`) over `node:fs`, degrading **fail-closed to no rows**
  (`emptyGroundedReader`) when no repo is present — the schema stays introspectable, facts are
  never invented (FR-014, Principle 5).

**Scaffold / deferred** (why the root README says "ships later"):

- **`TODO(M5)` — the shared-plan pipeline is not wired.** Resolvers read through the minimal
  `CollectionReader` seam, not yet through 004's `RenderEngine.project(plan, 'agent-json')`, so a
  GraphQL result is grounded but is not yet literally "the same plan a human GET resolves"
  (FR-010, FR-011). That adapter lands when the runtime mounts protocol handlers.
- **Mutations are not generated.** Read-only capability; `act` is gated on the auth decision
  (D11).
- Day-0 site selections do not include it; it is the "add later, disturb nothing" proof
  (quickstart §7).

## Register + select in `ever.yml`

```text
~/acme $ 0
> expose a graphql endpoint for the same content
  + 0 add @ever-zero/proto-graphql        # contributes to /graphql alongside REST + MCP
  + ever.yml: extensions += graphql
```

`0 add graphql` resolves the alias via `@ever-zero/catalog` (`graphql` / `proto-graphql` →
`@ever-zero/proto-graphql`); the selection is the declarative `extensions:` diff — never a build edit
(Principle 9). The kernel calls `build(dataSchema)` with the resolved definition and h3 mounts
the returned Fetch handler.

## Public API surface (named exports)

| Export | Purpose |
| ------ | ------- |
| `default` (`definePlugin`) | registers the `/graphql` contribution on `ProtocolPoint` |
| `graphqlContribution`, `buildGraphQLSurface`, `emptyGroundedReader` | the contribution, the yoga Fetch handler, the fail-closed reader |
| `schemaToPothos`, `scalarForField`, `typeNameFor`, `queryFieldFor` | data definition → Pothos schema (FR-007) |
| `localDataRepoReader`, `parseFacts` | the creds-free grounded default reader |
| `withTypesAlias` | the `dataSchema.types` view helper |

Plus the types: `GraphQLContribution`, `BuildOptions`, `Capability`, `FetchHandler`,
`ResourceNeeds`, `CollectionReader`, `GraphQLScalarName`, `ProtoGraphQLTypes`,
`LocalDataRepoOptions`, `FactRecord`, `CollectionDef`, `DataDefinition`, `FieldDef`.
(No `VERSION` marker is exported here yet, unlike its siblings.)

## Boundaries (by design, not gaps)

- The runtime owns resolution, grounding, and the cache (§42); this surface only lowers rows.
- `definePlugin` / `ProtocolPoint` / `Registrar` are owned by the kernel (001, `@ever-zero/plugin`);
  the `DataDefinition` view follows the 009 contract; `RenderEngine.project` is 004's.
- Sibling surfaces are sibling packages: `@ever-zero/proto-rest`, `@ever-zero/proto-mcp`, `@ever-zero/llms-txt`,
  `@ever-zero/proto-mcp-apps`.

## Develop

```bash
pnpm build       # tsc -p tsconfig.json
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run   (test/*.test.ts)
pnpm test:watch  # vitest
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`, `@pothos/core` (`^4`), `graphql` (`^16.9`),
`graphql-yoga` (`^5.7`), `@standard-schema/spec`.

## License

[Apache-2.0](../../../LICENSE).
