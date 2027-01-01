# `@ever-zero/proto-mcp`

> **MCP server projection — exposes the data definition as MCP tools / resources / prompts
> (read-first, day-0). The agent path is the human path minus the lowering.** Spec
> [`docs/specs/009-interface-protocols/`](../../../docs/specs/009-interface-protocols/) (contract:
> `contracts/mcp-surface.contract.ts`). License: Apache-2.0. Private/`restricted` publish.

A `tools/call` maps to the **same** typed `Intent` a human `GET` resolves to; the runtime
produces the plan once, and this surface only lowers it to `agent-json` (FR-005, FR-010, FR-011;
§65.1). Constitution Principles 5, 7, 8, 11.

## What ships here (IMPLEMENTED)

- **The generated MCP surface** — `mcpSurfaceFromSchema(dataSchema)` projects the one
  Standard-Schema data definition (FR-002) to:
  - **tools**: read-first defaults `list_<collection>` + `get_<collection>`
    (`mcpToolsFromSchema`, vendor tag `MCP_SCHEMA_VENDOR`),
  - **resources**: one per collection (`mcpResourcesFromSchema` / `resourceUri`),
  - **prompts**: from collection guidance (`mcpPromptsFromSchema`).
- **A real Streamable-HTTP endpoint at `/mcp`** (`MCP_PATH`, NFR-006). The contribution's
  `build(dataSchema)` returns a Fetch handler: `GET /mcp` answers a crawlable discovery payload
  (server identity + generated tool/resource/prompt counts); a JSON-RPC `POST` is served through
  the official `@modelcontextprotocol/sdk` Web-standard transport, run **stateless** with a fresh
  per-request transport + server (`enableJsonResponse: true`), so `tools/call`, `tools/list`,
  `resources/*`, and `prompts/*` return real JSON-RPC results.
- **Intent convergence** — `mapCallToIntent` runs the **authoritative** Standard-Schema arg
  validation and resolves the call to the shared `Intent`; a malformed/unmappable call returns a
  typed `McpCallError` / `mcpErrorResult`, never an ungrounded result (FR-013).
- **Grounding + provenance** — `projectToMcpResult` lowers the resolved plan;
  `defaultProvenanceGuard` / `createProvenanceGuard` gate every outbound body, and injected
  instructions in string fields are never executed (FR-014, Principle 5). `UngroundedOutputError`
  is the loud failure.
- **A creds-free default resolver** — `localDataRepoResolver` reads grounded facts from the local
  data repo (`./data`) over `node:fs` (`parseFacts`), so the server serves real rows out of the
  box; the kernel-supplied runtime resolver overrides it whenever present.
- **Conflict surfacing** — `detectConflicts` / `assertNoConflicts` over contribution claims
  (FR-016, FR-017).

## Register + select in `ever.yml`

The default export registers **one** contribution (`mcpContribution()`) on the accumulating
`ProtocolPoint`, carrying its declared `capabilities` / `needs` for the conflict resolver and
grant enforcer. It coexists with REST + llms.txt (+ GraphQL later); adding it leaves the others
byte-for-byte unchanged (FR-008, FR-009).

```yaml
# ever.yml — selection is a declarative diff (docs/specs/009 quickstart §1)
extensions:
  - proto-mcp       # MCP server (tools/resources/prompts) at /mcp
```

`0 add mcp` resolves the alias via `@ever-zero/catalog` (`mcp` / `proto-mcp` → `@ever-zero/proto-mcp`).
Note the direction: this package is MCP-**as-output** (the site exposes an MCP server). MCP
**as tools** consumed by the render loop is a different row, owned by the catalog/provider side.

## Public API surface (named exports)

| Export | Purpose |
| ------ | ------- |
| `default` (`definePlugin`), `mcpContribution`, `MCP_PATH` | the plugin + its `ProtocolContribution` at `/mcp` |
| `buildMcpServer`, `SERVER_NAME`, `SERVER_VERSION`, `EMPTY_RESOLVER` | data definition → the wired MCP server |
| `localDataRepoResolver`, `parseFacts` | the creds-free grounded default resolver |
| `mcpSurfaceFromSchema`, `mcpSurfaceFromCollection` | the whole generated surface |
| `mcpToolsFromSchema`, `mcpToolsFromCollection`, `MCP_SCHEMA_VENDOR` | generated tools |
| `mcpResourcesFromSchema`, `resourceUri`, `mcpPromptsFromSchema` | generated resources + prompts |
| `mapCallToIntent`, `findTool`, `McpCallError` | call → shared `Intent` (FR-010, FR-013) |
| `toRuntimeIntent`, `canonicalFilterValue`, `DEFAULT_INTENT_LOCALE`, `RuntimeIntent` | lower the surface `Intent` to the runtime-canonical `{ collection?, filters, locale }` so an agent MCP call and a human REST GET warm ONE cache key (differs only in `audience` — FR-010, NFR-004) |
| `projectToMcpResult`, `mcpErrorResult` | plan → `agent-json` MCP result (FR-011) |
| `defaultProvenanceGuard`, `createProvenanceGuard`, `DEFAULT_GUARD_LIMITS`, `UngroundedOutputError` | the provenance/injection gate (FR-014) |
| `detectConflicts`, `assertNoConflicts` | contribution conflict surfacing (FR-017) |
| `findCollection`, `findField`, `filterableFields`, `isCapability`, `assertValidDataDefinition`, `InvalidDataDefinitionError`, `CAPABILITIES` | the typed data-definition view |
| `VERSION` | pre-alpha version marker |

Plus the types: `McpProtocolContribution`, `FetchHandler`, `ResourceNeeds`,
`BuildMcpServerOptions` (alias `McpServerOptions`), `PlanResolver`, `McpServerInfo`,
`LocalDataRepoOptions`, `FactRecord`, `RenderEngineLike`, `EngineProjection`, `ProvenanceGuard`,
`GuardLimits`, `ConflictReport`, `ContributionClaim`, `DataDefinition`, `CollectionDef`,
`FieldDef`, `Capability`, `Intent`, `Audience`, `Projection`, `ResponsePlan`, `McpSurface`,
`McpTool`, `McpResource`, `McpPrompt`, `McpToolResult`, `McpTextContent`.

## Honest seams (TODO-gated)

- **`TODO(M4)` — runtime wiring.** `PlanResolver` is the structural seam for
  `@ever-zero/runtime`'s `Runtime.render(request)`; until the kernel injects it, the creds-free
  `localDataRepoResolver` grounds the surface. Likewise `RenderEngineLike` falls back to a JSON
  projection when no 004 engine is passed, and the provenance guard collapses to a `@ever-zero/core`
  re-export once core publishes the canonical one.
- **`TODO(M4)` — SDK facade.** Registration calls go through a minimal structural facade over the
  SDK's `McpServer` (the three documented `register*` methods) until the SDK version is pinned.
- **Read-first by design.** Mutating tools (`act`) are gated on the auth decision (D11).

## Boundaries (by design, not gaps)

- The runtime owns planning, grounding, and the cache; this surface never re-plans (§42, §65.1).
- The kernel (`@ever-zero/plugin`) owns `ProtocolPoint`; sibling surfaces are sibling packages
  (`@ever-zero/proto-rest`, `@ever-zero/llms-txt`, `@ever-zero/proto-graphql`, `@ever-zero/proto-mcp-apps` — the
  interactive `ui://` projection lives in 025, not here).

## Develop

```bash
pnpm build       # tsc -p tsconfig.json
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run   (test/*.test.ts)
pnpm test:watch  # vitest
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin`, `@modelcontextprotocol/sdk` (`^1.12.0`),
`@standard-schema/spec`, `zod`.

## License

[Apache-2.0](../../../LICENSE).

## Calling a remote tool

`callIntegration(grant, tool, input, signal?)` is the optional outbound client. The host chooses a catalog connection, grants the exact destination and tool, and supplies a policy function. A caller may also supply a named credential resolver. The result remains untrusted. Each call opens its own SDK client and closes it after completion. See the [integration guide](../../../docs/specs/057-optional-integrations/guide.md).
