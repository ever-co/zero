# Ever Zero conversations for Rust

`ever-zero-agent` runs scoped text conversations inside a Rust host. Its default
configuration needs no model account. The local extractive provider answers from
sentences in an application-supplied corpus. Implement `AgentProvider` to change
generation and `SessionStore` to replace persistence.

```sh
cargo run --locked --manifest-path rust/agent/Cargo.toml --example offline
cargo test --locked --manifest-path rust/agent/Cargo.toml
cargo test --locked --manifest-path rust/agent/Cargo.toml --all-features
```

The optional `sqlite` feature compiles a bundled SQLite library with a C compiler.
See [host usage](../../docs/specs/062-rust-agent/usage.md) for private storage,
receipt recovery and admission semantics. The [shared cases](../../docs/specs/062-rust-agent/conversation-v1.json)
also exercise TypeScript conversations. Web request policy remains independently
available in [the Rust web crate](../web/README.md).

For [private progress](../../docs/specs/059-agent-operations/progress.md) implement `AgentProvider::generate_with_progress` and publish plain text snapshots. Read `Runtime::progress` with the last cursor or `None`. Continue to use `recover` for the final reply.

Use [native continuations](../../docs/specs/062-rust-agent/continuations.md) for private questions and approvals. `Runtime::with_interactions` requires a policy version and deadline. `pending`, `respond`, `withdraw` and `cancel` each require authenticated scope. A provider must explicitly support token ceilings before the host may request a budget.

The [file contract](../../docs/specs/062-rust-agent/attachments.md) covers inline text evidence and replay. A provider explicitly opts in through `accepts_files`. Use `send_files` for current input and `files` for retained descriptors.

For a [release and restore drill](../../docs/specs/059-agent-operations/maintenance.md), set the lifetime on new sessions, join all workers, use `into_store()` and snapshot to a fresh protected file. The stored deadline survives reopening.

Use `Runtime::receipt_for(scope, session, operation)` to resolve the private receipt of an admitted operation. A cleared turn has no recoverable receipt. The [browser contract](../../docs/specs/067-conversation-clients/guide.md) keeps this identifier on the server.
