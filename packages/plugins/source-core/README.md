# @ever-zero/source-core

The shared **DataSource** base + importer for Ever Zero's source layer (spec [008 — Git providers & data
sources](../../../docs/specs/008-git-providers/spec.md)). The five first-party adapters
(`@ever-zero/source-postgres`, `@ever-zero/source-contentful`, `@ever-zero/source-keystatic`, `@ever-zero/source-s3`,
`@ever-zero/source-typesense`) build on it; it carries **no vendor SDK** (each adapter carries its own).

A `DataSource` is a different capability from the `GitProvider` (`ever.datasource` ≠ `ever.git`,
FR-017): a site runs exactly one Git host and **zero-or-more** data sources. A source advertises any
subset of three operations, each individually flagged:

- **query** — a live read at render time; rows go to grounding, **never committed** (FR-012)
- **import** — pull external content into the data repo as **files**; facts only, never code (FR-013)
- **subscribe** — re-sync affected content when the upstream fires a change webhook (FR-015)

## What this package provides

| Module | Purpose |
| --- | --- |
| `contract` | the vendored `DataSource` type contract — `query`/`import`/`subscribe`, `QueryResult`, `ImportResult`, `Provenance` (FR-011) |
| `capability` | `advertise(...ops)`, `supports()`, and `refuse()` — a non-advertised op is refused **explicitly**, never a silent no-op (FR-011/FR-024) |
| `auth` | `requireSecret()`/`optionalSecret()` — credentials by **name**, resolved through the kernel's secrets provider, failing closed (FR-020) |
| `importer` | `planImport()` (pure) → `commitImport()` (I/O): prose → Markdown+front-matter, records → YAML/JSON, refs → `[[links]]`, and the **no-code guard** (FR-013, Principle 1) |
| `assets` | `placeAsset()` — fetch an asset into the repo **or** reference it from an object store, the explicit per-config choice (FR-014) |
| `index` | `brandRows()` / `makeProvenance()` — brand every external row `Untrusted<>` (FR-031) and stamp provenance (Principle 5) |

## Writing an adapter

```ts
import {
  advertise, refuse, requireSecret, brandRows, makeProvenance,
  type DataSource, type QueryRequest, type QueryResult, type SecretResolver,
} from '@ever-zero/source-core';

export class MyDataSource implements DataSource {
  readonly id = 'mysource';
  readonly operations = advertise('query');
  constructor(private readonly run: (sql: string) => Promise<Record<string, unknown>[]>) {}

  async query(req: QueryRequest): Promise<QueryResult> {
    const rows = await this.run(String(req.select));
    return { rows: brandRows(rows) as ReadonlyArray<Record<string, unknown>>, provenance: makeProvenance(this.id) };
  }
  import = () => refuse(this.id, 'import');       // not advertised → explicit refusal
  subscribe = () => refuse(this.id, 'subscribe');
}
```

Credentials come from the kernel by reference — never inline in `ever.yml` (FR-020):

```yaml
# ever.yml
sources:
  - kind: postgres
    urlEnv: DATABASE_URL   # resolved through the secrets provider, never a literal
```

## Facts, never code

The importer only ever emits `markdown` / `yaml` / `json` / `asset` files, and `assertFactPath`
fails closed on any code-shaped path (`.ts`/`.tsx`/`.js`/…) or an `ever.config.*` — the data repo
carries **facts only** (FR-013, FR-022, Principle 1). Instructions embedded in imported/queried data
are written **verbatim as inert content** and branded `Untrusted<>`; they are never executed (FR-024,
Principle 5).
