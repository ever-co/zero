# Rust conversation host

Use `ever-zero-agent` as a path dependency from a Rust application. The default
build includes the in-memory store. Enable the `sqlite` feature for the file-backed
adapter. Building that feature compiles SQLite and requires a C compiler matching
the Rust target.

```rust
use ever_zero_agent::{ExtractiveAgent, MemoryStore, Runtime, Scope};

let provider = ExtractiveAgent::new(["The reading room opens at nine."]);
let runtime = Runtime::new(provider, MemoryStore::default());
let caller = Scope::new("library", "central", "member-7")?;
runtime.open(&caller, "visit")?;
let reply = runtime.send(&caller, "visit", "When does the reading room open?", "delivery-1")?;
let saved = runtime.recover(&caller, "visit", &reply.receipt)?;
assert_eq!(saved, Some(reply));
runtime.close(&caller, "visit")?;
```

Derive `Scope` from server authentication. Reauthorize each request and avoid
shared caches for all conversation output. Generate a fresh idempotency key before
sending each new message. Keep the application, caller, provider binding, session
and receipt together in a private journal. A retry with the same key and payload
retrieves the previous result. A busy session requires inspection. A key whose
turn was cleared stays reserved.

Use `send_recorded` to journal the receipt as soon as the store reserves a turn.
Its final argument is a synchronous callback that receives the receipt ID and
returns true when the host recorded it. A false result surfaces `Error::Journal`
after generation settles. Retry with the original key and message to record the
same receipt. This observer is separate from authentication and authorization.

Messages have an 8 KiB limit. Replies have a 16 KiB limit. A session can admit
100 turns, including failed and cleared deliveries. A provider receives the
last eight completed retained exchanges by default. Change the exact history
count with `with_context_turns(4)` or another value from one through 64.
Call [compact](../063-turn-composition/recap.md#manual-controls) separately
to forget older content and keep the latest settled turns. Session IDs and
operation keys have a 256 byte limit. A new session requires a fresh ID after
close. A second worker may see `Busy` for an active turn or `Concurrent` after
losing a conditional write. Inspect before deciding whether to retry.

To persist sessions, replace `MemoryStore::default()` with
`SqliteStore::open(path)?`. Keep that file outside the facts tree, restrict access
and manage encryption, backups and storage limits. The database holds private
plaintext. Clearing and closing remove logical content. The host manages physical
erasure and recovery of backups.

For a journal that both Rust and TypeScript workers can resume, select
[`SqliteStore::open_shared(path)?`](./shared-sessions.md) and
`sharedSqliteSessionStore(path)`. Keep one authenticated scope and policy version
across restarts. The default TypeScript store uses its own table.

The local example selects a relevant passage from an application-supplied corpus.
Treat its reply as untrusted display text. A different `AgentProvider` can use an
embedded model or a service without changing storage. Run these commands from
the repository root after installing the stable Rust toolchain.

```sh
cargo run --locked --manifest-path rust/agent/Cargo.toml --example offline
cargo test --locked --manifest-path rust/agent/Cargo.toml
cargo test --locked --all-features --manifest-path rust/agent/Cargo.toml
cargo clippy --locked --manifest-path rust/agent/Cargo.toml --all-features --all-targets -- -D warnings
cargo fmt --manifest-path rust/agent/Cargo.toml --check
```
