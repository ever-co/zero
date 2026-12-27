# @ever-zero/source-keystatic

A **git-native** [Keystatic](https://keystatic.com) `DataSource` for Ever Zero (spec [008](../../../docs/specs/008-git-providers/), FR-016).

Keystatic is a Git-backed CMS: its collections **are** files that already live in the data repo. So this source:

- **advertises `query` only** — a render-time read over the repo-native collections;
- **advertises no `import`** — there is no external system to pull from, and no separate import step is needed (FR-016, the git-native property);
- **advertises no `subscribe`** — Keystatic writes are ordinary Git commits owned by the GitProvider bus, not an external upstream.

Non-advertised operations refuse **explicitly** (a typed `UnsupportedOperationError`), never a silent no-op (FR-024).

## By-reference credential

**None.** Keystatic is git-native (`"ever": { "provides": ["ever.datasource"], "needs": {} }`) — no vendor SDK, no network, no secret. The source reads through an injected `CollectionReader`; the kernel-discoverable default binds a lazy env-backed reader (resolved on first use, never at construction — creds-free boot).

## Usage

```ts
import { createKeystaticDataSource, type CollectionReader } from '@ever-zero/source-keystatic';

// Inject any reader that returns the parsed entries of a repo-native collection.
const reader: CollectionReader = {
  async list(collection) {
    // read + parse the collection's entries from the data repo working tree
    return [{ slug: 'hello', title: 'Hello' }];
  },
};

const source = createKeystaticDataSource({ reader });

const result = await source.query({ select: 'posts' }); // or { collection: 'posts' }
// result.rows        -> Untrusted<> parsed entries (branded before grounding, FR-031)
// result.provenance  -> { source: 'keystatic', retrievedAt, detail: { collection, count } }
```

An unreachable/failing reader degrades to an **ungrounded** result (empty rows + `provenance.detail.unavailable`), never a fabricated value (NFR-006).

## Plugin

The default export is a discoverable plugin providing `ever.datasource`, so `0 add @ever-zero/source-keystatic` works and the kernel resolves it at boot. Built on [`@ever-zero/source-core`](../source-core/).
