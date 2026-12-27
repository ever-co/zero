# `@ever-zero/plugin-grounding-data-repo`

> **The built-in DEFAULT `GroundingProvider` — a creds-free retriever over the local data repo
> (FACTS, never code), read over `node:fs`. No external backend, no model, no third-party
> dependency.** Spec [`002-core-contracts`](../../../docs/specs/002-core-contracts/) (FR-007,
> FR-009; Acceptance #4/#5). License: Apache-2.0. Private/`restricted` publish.

`@ever-zero/core`'s grounding seam promises a *built-in retriever over the data repo, so grounding works
with NO external backend installed* (FR-009; §34 Table 16; §75.3 GROUND) — but core ships only the
interface. This plugin is that default: it reads the data repo's per-record facts and returns
`Untrusted` `SourceRef` **pointers**, never asserted facts. Its runtime dependencies are exactly
`@ever-zero/core` + `@ever-zero/plugin` — no vector DB, no retrieval engine (FR-016). Constitution
Principles 1, 4, 5.

## What ships here (IMPLEMENTED)

- **`localDataRepoGrounding(opts?)`** — builds the `GroundingProvider`. `retrieve(query, filters)`:
  - resolves the **collection** from the query (`jobs`, or a route `/careers/staff-eng` →
    `careers` — the leading path segment names the collection);
  - reads each record file under `<root>/content/<collection>/*` (preferred) or the flat
    `<root>/<collection>/*` (`.md` / `.mdx` / `.json`) over `node:fs`;
  - returns one branded **`Untrusted` `SourceRef`** per surviving record, each carrying a
    conventional `datarepo:<path>` URI (`@ever-zero/core`'s `dataRepoUri`) + a content `dataVersion`
    that feeds the deterministic cache key (§10; §75.3), and a body **snippet** for Markdown
    records (the JSON record has none);
  - **honors `filters`** — a record survives only when every scalar filter (`{ team: "ml" }`)
    equals the record's frontmatter/JSON field;
  - on **no match** (absent repo, unknown collection, or none surviving the filters) resolves to a
    **well-formed EMPTY array** — **never** a fabricated fact (FR-007 edge; Principle 5);
  - exposes **no `embed`** — a backend that cannot embed is still a valid `GroundingProvider`
    (FR-007 / Acceptance B3).
- **`collectionFromQuery(query)`** — the pure query → collection resolver (exported for reuse/tests).

The data-repo conventions (the same `content/<collection>/*` shape `hello-ever/data` and the
E-F8 jobs flow use):

```
<root>/content/<collection>/<id>.{md,mdx,json}   # preferred per-record facts
<root>/<collection>/<id>.{md,mdx,json}           # flat per-record facts
```

Markdown records carry optional YAML frontmatter (the filterable scalar fields) + a body (the
grounding snippet); JSON records are read as a flat scalar field bag.

## Register + select in `ever.yml`

The plugin `provides` the winning `GroundingProviderRef` implementation (exactly one
`GroundingProvider` wins per environment). Selecting it — or running with no other grounding backend
— gives the creds-free default retriever:

```yaml
# ever.yml
grounding: grounding-data-repo   # the built-in data-repo retriever (FR-009)
```

When the host wires a boot context, the provider grounds against `<ctx.boot.dir>/data` (the resolved
project root); otherwise it falls back to `./data` against the process cwd. Pass an explicit `root`
to `localDataRepoGrounding({ root })` to point elsewhere.

## Public API surface (named exports)

| Export | Purpose |
| ------ | ------- |
| `default` (`definePlugin`) | the plugin; `provides` the data-repo retriever behind `GroundingProviderRef` |
| `localDataRepoGrounding` | build the creds-free fs-grounded `GroundingProvider` |
| `collectionFromQuery` | resolve a query (collection name or route) to its data-repo collection |

Plus the type `LocalDataRepoGroundingOptions` (`{ root?, cwd?, snippetChars? }`).

## Boundaries (by design, not gaps)

- This is the **default** retriever — a vector DB / LlamaIndex backend is just a different
  `GroundingProvider` adapter that wins the same ref (FR-016, Principle 5). Swapping it touches
  neither core nor another seam.
- It returns **pointers** (`SourceRef`), never asserted facts; the runtime's faithfulness gate
  decides what survives into the rendered output (FR-010). It never executes instructions arriving
  through a fact (NFR-007, Principle 5).
- Grounding is a **separate seam** from the Agent (`GroundingProvider`, not a `generate()` method).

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
