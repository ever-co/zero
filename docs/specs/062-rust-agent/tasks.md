# Acceptance tasks

- [x] T001 Define a text provider and scoped store port with atomic version changes.
- [x] T002 Run the shared JSON cases against memory and file-backed stores.
- [x] T003 Verify restart, concurrent connections, failed providers, bounds,
  idempotency, clear and late completion after close.
- [x] T004 Run the offline local retrieval example with a replaceable provider.
- [x] T005 Check formatting, lint, locked builds, tests and the memory-only build.
- [x] T006 Run the same JSON cases through the TypeScript session adapter.

The 29 shared cases run in order on fresh in-memory and SQLite stores in each
language. Rust coverage includes an offline provider, a journal write failure,
provider replacement, byte limits, a second connection during generation and
late completion after close.

See the [contract](./spec.md) and [host usage](./usage.md).
