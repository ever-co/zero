# @ever-zero/source-typesense

A **search/vector `DataSource`** over [Typesense](https://typesense.org) for Ever Zero's source layer
(spec [008 — Git providers & data sources](../../../docs/specs/008-git-providers/spec.md), FR-016,
NFR-006). Built on [`@ever-zero/source-core`](../source-core).

- **Operation:** `query` only — a live search at render time. Rows go to grounding, **never
  committed** (FR-012). `import`/`subscribe` are refused (a search index is a read-only projection).
- **Grounded + provenance-bearing:** every row is branded `Untrusted<>` (FR-031, Principle 5) and the
  result carries `Provenance` (`source: 'typesense'`, `retrievedAt`, `detail: { collection, found }`).
- **Unavailable, never fabricated (NFR-006):** an unreachable/rate-limited transport yields an
  **ungrounded** result — empty rows + `provenance.detail.unavailable === true` carrying the error.
- **Credential by reference:** the `TYPESENSE_KEY` secret is resolved **by name** and only on the
  first search — plugin boot is creds-free (FR-020).

## Vendor SDK is an optional peer

The `typesense` SDK is an **optional peer dependency**, not a normal dependency: the source takes an
**injected** `SearchClient` transport, so the test suite (and any custom transport) runs with no SDK,
no network, and no secret. The default env-backed transport loads the SDK lazily and throws a clear
`install typesense` error only if it is absent on the live path.

```ts
import { createTypesenseDataSource, type SearchClient } from '@ever-zero/source-typesense';

// Inject any transport implementing SearchClient (a fake in tests, the SDK in production).
const client: SearchClient = /* ... */;
const source = createTypesenseDataSource({ client });

const result = await source.query({
  select: { collection: 'jobs', q: 'engineer', query_by: 'title,body' },
  params: { per_page: 5 },
});
// result.rows      → branded Untrusted<> rows: hit document fields + `_score` (text_match)
// result.provenance → { source: 'typesense', retrievedAt, detail: { collection, found } }
```

Registered as a discoverable plugin (`0 add @ever-zero/source-typesense`) binding `DataSourceRef` with a
lazy, env-backed default transport.
