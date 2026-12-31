# `@ever-zero/llms-txt`

> **The static `/llms.txt` + `/llms-full.txt` discovery index — "Markdown for agents that read,
> MCP for agents that act." No third-party dependency.** Spec
> [`docs/specs/009-interface-protocols/`](../../../docs/specs/009-interface-protocols/) (contract:
> `contracts/llms-txt.surface.md`). License: Apache-2.0. Private/`restricted` publish.

The cheapest agent surface: static generation from repo facts + the one Standard-Schema data
definition (FR-001, FR-003, FR-006). Its runtime dependencies are exactly `@ever-zero/core` +
`@ever-zero/plugin` — no third-party protocol library. The rendered artifacts are build outputs
written to the cache, **never** committed to the data repo (Principle 1). Constitution
Principles 1, 4, 5, 7, 11.

## What ships here (IMPLEMENTED)

- **One contribution, two stable paths** — `llmsTxtContribution()` registers a single
  `ProtocolContribution` with `capabilities: ['read']` that owns both `LLMS_TXT_PATH`
  (`/llms.txt`) and `LLMS_FULL_TXT_PATH` (`/llms-full.txt`) (`LLMS_TXT_PATHS`), per the contract
  ("both registered as one ProtocolContribution"). Declares least-privilege `needs.fs` for the
  data-repo read (FR-016, NFR-009).
- **`content → index`** — `indexFromContent(repo)` builds the `LlmsTxtIndex { concise, full }`:
  - `/llms.txt` (concise): one entry per top-level collection/page, headed by the site title;
  - `/llms-full.txt` (full): the concise set plus per-item entries with their `agent-markdown`
    bodies inlined, so a reading agent ingests the site in one fetch.
  Ordering is deterministic — declared nav `order`, ties broken on `route` (NFR-005).
  Markdown from Windows checkouts uses LF in the index, so CRLF and LF versions of
  the same source produce identical output. The grounding check still applies.
- **Renderers** — `renderLlmsTxt` (opt-in `## Collections` / `## Content` sectioning) and
  `renderLlmsFullTxt`, both pure functions of repo facts.
- **The Fetch handler** — `buildLlmsTxtHandler(dataSchema, content?, options?)` serves both
  artifacts as `text/plain; charset=utf-8` (`LLMS_TXT_CONTENT_TYPE`), `GET`/`HEAD` only,
  deterministic 404/405 otherwise. Inbound is sanitized and **every body passes the grounding
  gate** (`provenanceGuard.assertGrounded`) before it leaves the surface (FR-014, Principle 5).
- **A creds-free grounded default** — `localDataRepoContentSource` reads real facts from the
  local data repo (`./data`) over `node:fs` (`parseYamlDoc` / `parseJsonDoc` /
  `splitFrontmatter`), degrading to the schema-derived day-0 content
  (`deriveRepoContentFromSchema` / `schemaDerivedContentSource`) when no repo is present —
  titles/routes are mechanical functions of declared facts, never a model assertion.

## Register + select in `ever.yml`

The default export adds the single contribution to the accumulating `ProtocolPoint`; it coexists
with `proto-rest` and `proto-mcp` (and later `proto-graphql`) — contributions accumulate, never
replace (FR-008, FR-009).

```yaml
# ever.yml — selection is a declarative diff (docs/specs/009 quickstart §1)
extensions:
  - llms-txt        # /llms.txt + /llms-full.txt
```

`0 add llms-txt` (alias `llms`) resolves to this package via `@ever-zero/catalog`.

## Public API surface (named exports)

| Export | Purpose |
| ------ | ------- |
| `default` (`definePlugin`), `llmsTxtContribution` | the plugin + its single `ProtocolContribution` |
| `buildLlmsTxtHandler`, `LLMS_TXT_PATH`, `LLMS_FULL_TXT_PATH`, `LLMS_TXT_PATHS`, `LLMS_TXT_CONTENT_TYPE` | the Fetch handler + the stable paths/content type |
| `deriveRepoContentFromSchema`, `schemaDerivedContentSource` | the schema-only day-0 content fallback |
| `localDataRepoContentSource` | the creds-free fs-grounded content source |
| `parseYamlDoc`, `parseJsonDoc`, `splitFrontmatter`, `getString` | dependency-free fact parsing |
| `indexFromContent`, `renderLlmsTxt`, `renderLlmsFullTxt` | `content → index → text` (FR-006) |
| `markdownProjection`, `provenanceGuard`, `UngroundedProjectionError` | the projection + grounding gate (FR-014) |
| `hasCollection`, `getCollection`, `collectionNames`, `filterableFields`, `collectionRoute`, `titleCaseName` | the typed data-definition view |

Plus the types: `RepoContentSource`, `DeriveOptions`, `LlmsTxtHandlerOptions`,
`LocalDataRepoOptions`, `FactDoc`, `FactValue`, `IndexOptions`, `RenderOptions`,
`ProvenanceGuard`, `Audience`, `Capability`, `CollectionDef`, `ConflictReport`, `ContentSource`,
`DataDefinition`, `FetchHandler`, `FieldDef`, `LlmsTxtEntry`, `LlmsTxtFullEntry`, `LlmsTxtIndex`,
`Projection`, `ProtocolContribution`, `RepoContent`, `ResourceNeeds`, `SiteMeta`.

## Honest seams (TODO-gated)

- **`TODO(M2)` — the provider-backed loader.** The default `RepoContentSource` reads the local
  data repo directly; the real implementation reads site config + per-page Markdown through the
  resolved `GitProvider`/`GroundingProvider` at the pinned `dataVersion` and writes the rendered
  artifacts through the cache (cache-first, Principle 4).
- **`TODO(D8)` — proposed defaults routed to Governance.** The design doc specifies only
  "content → index"; the concise/full split, the Collections-vs-Content sectioning, and the
  ordering rule are proposed defaults pending ratification (see the contract's
  `[NEEDS CLARIFICATION]`).
- **`TODO(M0)`/`TODO(M1)` — contract consolidation.** The kernel adapter and the inlined typed
  view/projection collapse to re-exports once `@ever-zero/plugin` / `@ever-zero/core` publish the typed
  `ProtocolContribution` and `Audience`/`Projection` types. There is **no** `@ever-zero/proto-shared`
  package — each proto-\* plugin inlines its helpers against one shared contract, by design.

## Boundaries (by design, not gaps)

- This surface is for agents that **read**; agents that **act** use `@ever-zero/proto-mcp` (§36).
  The per-route `.md` / `Accept: text/markdown` projection needs **no** plugin at all — it is a
  projection of the shared plan, not a contribution (FR-012).
- The runtime owns grounding and the cache; the kernel owns `ProtocolPoint`. Sibling surfaces:
  `@ever-zero/proto-rest`, `@ever-zero/proto-mcp`, `@ever-zero/proto-graphql`, `@ever-zero/proto-mcp-apps`.

## Develop

```bash
pnpm build       # tsc -p tsconfig.json
pnpm typecheck   # tsc --noEmit -p tsconfig.json
pnpm test        # vitest run   (test/*.test.ts)
pnpm test:watch  # vitest
```

Runtime deps: `@ever-zero/core`, `@ever-zero/plugin` — nothing else.

## License

[Apache-2.0](../../../LICENSE).
