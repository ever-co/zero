# @ever-zero/source-postgres

A SQL `DataSource` for Ever Zero (spec [008](../../../docs/specs/008-git-providers/)). It advertises **one**
operation — `query` — a **live read at render time** whose rows go to grounding: branded `Untrusted<>`
(FR-031) and stamped with `Provenance` (Principle 5), and **never** written back into the data repo
(FR-012). It advertises neither `import` nor `subscribe` (a SQL database is queried live, not pulled
into the repo as files) — both **refuse explicitly** rather than silently no-op'ing.

## Credential (by reference)

The database is supplied **by name**: `DATABASE_URL` (FR-020, Principle 9). It is resolved lazily on the
first query — construction touches neither the secret nor the network (creds-free boot).

## Usage

```ts
import { createPostgresDataSource } from '@ever-zero/source-postgres';

// Inject any transport implementing `QueryExecutor` (a fake in tests, the real one in prod):
const source = createPostgresDataSource({ executor });

const { rows, provenance } = await source.query({
  select: 'select id, title from jobs where team = $1',
  params: { team: 'eng' },
});
// rows → grounding (Untrusted<>), provenance.source === 'postgres'. Never committed.
```

Add it as a plugin with `0 add @ever-zero/source-postgres`; the default binding resolves `DATABASE_URL` and
builds the real `drizzle-orm` + `postgres` transport lazily on first query.

## Vendor SDK is optional

`drizzle-orm` (and `postgres`) are **optional peer dependencies**. The `QueryExecutor` transport is
injected, so the always-run test suite exercises the real code path with a fake — no SDK, no network, no
secret. `defaultExecutor(url)` loads the SDK via a variable-specifier dynamic import and throws a clear
`install drizzle-orm` error if it is absent (real path only).

## Failure = ungrounded, never fabricated

If the transport is unreachable or a statement fails, `query` returns an **ungrounded** result — empty
`rows` + `provenance.detail.unavailable === true` — so grounding degrades honestly. It never invents a
row (NFR-006).
