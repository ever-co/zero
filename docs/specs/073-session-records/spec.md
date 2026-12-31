# Conditional session records

**Feature key** 073 · **Product** framework · **Status** In progress

A host flushing several pending events can reduce storage round trips by sending the operations together. A retried delivery still needs its original receipt after a restart. Applications can keep the existing conversation store or select this lower-level storage interface for a service, scheduler or a custom runtime. Records carry private, opaque strings. The store grants no authority to open a session.

## FR-001. Private namespace

Bind every operation to one host-chosen, immutable deployment and tenant namespace. Never select it from a message. Require a dedicated database or trusted local access. Isolate identical keys and prefix queries across namespaces. A version is an opaque token that changes on each successful write, including a write of an identical value or insertion after removal. Never reuse a previous token to create a missing key. Return a conflict for a mismatched token. Keep raw records, keys and storage errors out of diagnostics.

## FR-002. Ordered conditional writes

Implement a single compare-and-swap and a batch form in TypeScript and Rust. Each operation names a key, expected version or absence, and the next value. Return one success with a new version or one conflict for each valid operation in order. Evaluate repeated keys in input order. A conflict leaves its siblings intact. An empty batch succeeds without a write. Validate input limits before mutation. The SQLite implementations must roll back a storage error across the entire batch. Never await external work while holding a lock.

## FR-003. Enumeration and release

Return a sorted list of matching keys by UTF-8 byte order. Interpret prefixes literally, including case, percent signs, underscores and Unicode. Exact and prefix removal must be idempotent and restricted to the bound namespace. Disallow empty-prefix removal. Use indexed key ranges for historical sessions. No unbounded materialization when a limit is exceeded.

## FR-004. Optional service provider

Adapt the versioned record interface through a separate provider entry. Support the provider's single-write storage contract as well as an optional batch path. Validate both with the public verifier. Check interrupted transactions and restarted workers independently. Event storage does not enable a shared blob service, wake scheduler, user authentication or cross-worker notifications on its own.

[Host guide](./guide.md) · [Storage layout](./rows.md) · [Acceptance tasks](./tasks.md)

## FR-005. Session-specific offers

In an embedded application the host can mount a reviewed tool set and discover available names dynamically. Recheck the caller's grants before each model invocation. Permit caching only bounded discovery names by definition, session, caller scope and revision. Intersect the answer with the mounted tools and the fresh grant. Never cache executable callbacks, credentials or effect approval. An executor must repeat authorization when making a change. Browser code must not hold service credentials or act as the authority for private data.

## FR-006. Local browser storage

Allow a public application to select transient memory or a named IndexedDB database instead of a server store. Require an explicit selection. Test a reload, a previous delivery ID and a fresh user scope with a self-contained browser bundle and no remote model. Cache only data suitable for every script on the origin. A browser account change must use a separate namespace and a separate session.

## FR-007. Process-local conditional records

Supply an in-memory adapter for both hosts. Each instance owns an isolated namespace until the host drops it. Require no database or filesystem access. Preserve the same batch, version, prefix, byte-order and per-operation limits as the persistent store. A failed operation due to malformed input or capacity must leave the entire batch unchanged. Account for keys and values in UTF-8 bytes and also cap the number of records. Reject excess writes before committing them. Never evict a live receipt implicitly. Do not promise restart recovery with this adapter.

Use the same [selection contract](../063-turn-composition/selection.md) with either storage provider. Exercise the service provider's single and batched conditional writes against both. Application shutdown, authorization, retention and any transition to durable storage remain host decisions.
