# Portable private action receipts

058 FR-004, 059 FR-001 · [Recovery procedure](./durable-ledger.md)

A site can run a Rust worker and a TypeScript worker on the same host. Both authenticate each attempt and validate route, permissions, CSRF, content type, size and schema before lookup. For endpoints that intentionally share one mutation contract, the workers can opt into a shared SQLite receipt file. Session journals and action receipts remain separate.

## Interoperability

Use the trusted canonical endpoint URL, action name, tenant, principal and idempotency key in that order. Encode the tuple as a compact JSON array of strings and the fingerprint as the lowercase SHA-256 digest of the original request bytes. The storage adapter digests each string independently before lookup. Match exact bytes, including whitespace. Use the same response status, content type and body contract across workers. Keep authentication, private headers and permission checks outside replay storage.

One local file coordinates reservations, lease expiry and settlement. Match the retention period, capacity and invalidation lease across both workers. Only settled entries expire. Pending mutations have no automatic takeover. A host may inspect a stranded reservation and reconcile its exact token and start time after verifying the external outcome. Invalidation may be retried after failure or lease expiry. A stale completion cannot publish or replace the result.

## Acceptance

1. Admit in each language and replay from the other using a fresh connection. Assert no second mutation. Reject a changed payload and isolate a different principal.
2. Interrupt after reservation and after the effect. Reject duplicate dispatch until an operator reconciles the exact reservation. Invalidate once on an authorized retry.
3. Exercise invalid outcomes, concurrent invalidation, lease loss, expiry and capacity. Never keep a database lock around a callback.
4. Keep SQLite optional. Build and test the web crate with and without storage.

## Rust worker

Enable the web crate's `sqlite` feature and open `ledger::SqliteActionLedger` with the private file and `Limits::default()`. After authorization and input checks, build `ActionKey::new` using the canonical URL, action name, tenant, principal, idempotency key and exact request bytes. Pass this key to `run` with a mutation and an idempotent invalidation callback. The mutation returns a response and a flag indicating whether to invalidate. Return `None` if an effect may have committed without a verified result.

For the private conversation handler use `ActionKey::conversation` and the same server-selected binding as `createConversationAction`. The bound receipt hashes a compact array containing the binding and the original tuple's JSON string. The second returned value is the provider's idempotency key. Use the same canonical URL string in both hosts. Rotate the binding whenever the provider or authorized conversation changes. Do not send the binding, ledger key or provider key to a browser.

Run `cargo test --locked --features sqlite --test ledger -- --ignored` from the web crate after building the TypeScript runtime. This explicit test starts Node workers, exchanges settled responses in both directions, transfers pending invalidation, interrupts a worker and verifies a bound private conversation action. Each test uses a new temporary directory.
