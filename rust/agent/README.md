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

Use `Runtime::with_steering` for [corrections to a private text turn](../../docs/specs/074-turn-steering/guide.md). Only opt in for a side-effect-free generator. Amend a named turn with `steer` and read each receipt separately.

For [private progress](../../docs/specs/059-agent-operations/progress.md) implement `AgentProvider::generate_with_progress` and publish plain text snapshots. Read `Runtime::progress` with the last cursor or `None`. Continue to use `recover` for the final reply.

Use [native continuations](../../docs/specs/062-rust-agent/continuations.md) for private questions and approvals. `Runtime::with_interactions` requires a policy version and deadline. `pending`, `respond`, `withdraw` and `cancel` each require authenticated scope. A provider must explicitly support token ceilings before the host may request a budget.

The [file contract](../../docs/specs/062-rust-agent/attachments.md) covers inline text evidence and replay. A provider explicitly opts in through `accepts_files`. Use `send_files` for current input and `files` for retained descriptors.

For a [release and restore drill](../../docs/specs/059-agent-operations/maintenance.md), set the lifetime on new sessions, join all workers, use `into_store()` and snapshot to a fresh protected file. The stored deadline survives reopening.

Use `Runtime::receipt_for(scope, session, operation)` to resolve the private receipt of an admitted operation. A cleared turn has no recoverable receipt. The [browser contract](../../docs/specs/067-conversation-clients/guide.md) keeps this identifier on the server.

## Private agent tasks

The `tasks` module supplies host-owned delegation with a reviewed roster and a replaceable `TaskJournal`. Enable `sqlite` to share assignments, budget reservations, progress, cancellation and pending notifications with TypeScript workers. The host chooses each prompt and executor. Work does not inherit tools, memory or user credentials automatically.

```rust
use ever_zero_agent::tasks::{dispatch, Agent, Request, SqliteTasks};

let mut journal = SqliteTasks::open(private_path, &scope, &limits)?;
let reviewers = [Agent {
    name: "review", tools: &["read"], delegates: &[], max_steps: 2, cost_per_step: 3,
}];
let request = Request { agent: "review", tools: &["read"], steps: 2 };
let draft = dispatch(&mut journal, &reviewers, Some(assignment_id), None, request, |work| {
    work.check()?;
    work.report(10)?;
    run_private_review(work, excerpt)
})?;
```

Supply the authenticated scope, immutable limits and host executor in the application. Check the live policy and `work.check()` before every external effect. Validate any untrusted draft before use. The [worker guide](../../docs/specs/060-agent-delegation/board.md) describes the two-language test, recovery and delivery responsibilities.

## Select a provider for each generation

`RoutedAgent` accepts a reviewed roster and an application-owned selector. Route only on trusted configuration and the counts in `RouteContext`. An unsupported route stops generation. Replaying a committed turn requires no selection. Limit the previous exchanges visible to the model with `Runtime::with_history_bytes`. See [routing and shared history cases](../../docs/specs/063-turn-composition/step-control.md).

Use `validate_files` for preflight checks before accepting [private text attachments](../../docs/specs/058-portable-web/uploads.md). `send_files` enforces these limits again and requires an opted-in generator.

## Private text workspaces

Use `workspace::Workspace` for approved text collections. The caller checks the reader's grants and supplies the selected documents. The five bounded file tools can stage a change. `review` returns the complete diff and content versions, and `publish` applies a separately approved change through a `Storage` adapter. The optional `sqlite` feature includes `workspace::SqliteWorkspace`. See [the host guide and shared worker check](../../docs/specs/069-agent-workspace/guide.md).

Use [manual compaction](../../docs/specs/063-turn-composition/recap.md#manual-controls) to forget content before the newest eight settled turns. Set `Runtime::with_context_turns(keep)` to change this count and the maximum exact history. Call `Runtime::compact` explicitly after authorizing the retention change. Both compaction and clearing preserve operation reservations and cursor positions.

Enable the `catalog` feature for [ranked discovery and execution](../../docs/specs/063-turn-composition/catalog.md). Run `cargo run --locked --features catalog --example catalog` to test a scoped read and a guest denial locally. Bind `CatalogAgent` to a step model, or implement `generate_with_catalog` on a provider that can drive the loop. Each new turn checks current grants.

Use [HistoryRecap](../../docs/specs/063-turn-composition/recap.md) on an opted-in provider to pass a short extract of older retained answers separately from exact turns. The runtime validates byte limits, recomputes from visible exchanges and keeps the full authorized transcript unchanged.

Run [conversation evaluations](../../docs/specs/059-agent-operations/evaluations.md) against dedicated native sessions with `evaluations::evaluate_native`. Implement `evaluations::Session` for another target or a metered provider. Keep the synthetic inputs separate from the report.

Use [tasks::route_assignment](../../docs/specs/060-agent-delegation/routing.md) for a host-selected roster and an existing task journal. A resumed assignment returns authorized metadata. The original task stays charged even if its execution failed.

## Server preferences

Use `controls::evaluate_release` with a per-request `ReleaseScope`, validated settings and a map of borrowed `ReleaseSource` implementations. A `BTreeMap<String, Value>` works offline. Sources handle their own I/O deadlines. The host checks cancellation around each read. A failed read yields a declared fallback with a fixed reason. The [shared cases](tests/controls.rs) work without the SQLite feature. See the [provider contract](../../docs/specs/070-release-controls/spec.md) for privacy and cache rules.

Enable the `recall` feature independently of SQLite for [scoped search](../../docs/specs/064-scoped-recall/providers.md). `recall::LocalIndex::new` snapshots a permitted collection of `recall::Note` values for deterministic offline ranking. Pass the current scope and permission check again to `LocalIndex::search`. Run `cargo run --locked --features recall --example preference` from this crate for a private reader, a guest and duplicate delivery. The [example provider](examples/preference.rs) is bound to one authenticated caller for the duration of a request. For remote retrieval, `recall::Search::run` takes a timeout, a repeatable permission check, a named credential resolver and a bounded HTTPS transport. The host enforces `Post::deadline` and `Post::max_bytes` while reading. It must reject redirects, non-200 statuses and non-JSON responses. Keep `Evidence` out of shared caches and system instructions.

Use `channel_documents::with_documents` to check a [private channel manifest](../../docs/specs/066-conversation-channels/documents.md), recheck permission before each read and pass the batch to `send_files` inside a host-owned claim.

Use `cards::private_card` to present a current private prompt. On an authenticated callback obtain a fresh `pending` interaction and use `cards::private_answer` before `Runtime::respond`. The [native contract](../../docs/specs/066-conversation-channels/cards.md) retains the same action values across hosts.

## Operational telemetry

Use `telemetry::Measurements::bounded(32)` to create a meter and a receiver owned by a separate host worker. Wrap a send with `meter.reply(Operation::ConversationSend, || runtime.send(...))`. The original result is unchanged. The worker sees only [typed observations](../../docs/specs/071-operational-telemetry/spec.md). Use a finite receiver timeout and enforce downstream deadlines. Dropped observations count locally when capacity is exhausted or the reader closes.

## Persistent workspaces

Use `sandboxes::manage` with your own `Driver` and `Journal`. The `sqlite` feature adds `SqlitePlacements` for handing a workspace between Rust and TypeScript workers. The [host guide](../../docs/specs/072-sandbox-sessions/guide.md) describes the transport deadline, ownership and recovery contract.

## Conditional records

Use [`SqliteStore::open_shared`](../../docs/specs/062-rust-agent/shared-sessions.md) with the `sqlite` feature to resume a private conversation from a TypeScript worker. Both workers can answer a pending question, read partial progress or cancel a running turn. Live verification belongs to the receiving application.

Use `records::Records` with your own store or enable the SQLite feature for `records::SqliteRecords`. The [record guide](../../docs/specs/073-session-records/guide.md) shows how a Rust worker updates a record created by TypeScript. Each conditional write has its own outcome.

Place `WindowedAgent` on each model route for [token-aware history selection](../../docs/specs/075-model-context/guide.md). Supply a local counter or enable the optional `tokenizer` feature to use `TextEncoding`. The provider enforces the reserved output ceiling.

## Compatible model providers

Enable the optional `chat` feature for [chat completions](../../docs/specs/062-rust-agent/chat.md). Bind one approved transport to each model. The adapter supports bounded text replies, local request measurement and the scoped catalog loop. Opt into [streaming](../../docs/specs/062-rust-agent/chat-stream.md) with `ChatCompletions::streaming` for live previews. Select the latest answer or a pending prompt from a [private snapshot](../../docs/specs/059-agent-operations/views.md) with `Runtime::view`. To [check receipt continuity](../../docs/specs/059-agent-operations/receipt-check.md) across a release, pass two authorized snapshots and the accepted receipt list to `compare_receipts`. Transport credentials and network enforcement stay with the host. Budget approvals require separate verification of model limits.

## Background queues

Enable `queues` for scoped job references and scheduled admission or `sqlite-queues` for [a worker that shares jobs and receipts with TypeScript](../../docs/specs/061-portable-queues/mixed-workers.md). The host supplies current authorization for each operation. No timer or network client starts automatically.

Use the `catalog` feature and [mounted tool policy](../../docs/specs/063-turn-composition/mounts.md) to reuse tool packages across collections while keeping local grants, budgets and private records separate.

Enable `editor` for the [private ACP binding](../../docs/specs/068-agent-protocols/editor.md). Add `sqlite` to run the local `editor` example and reconnect across language hosts.

Enable `session-data` to store [application progress](../../docs/specs/059-agent-operations/application-data.md) outside model history. `data::SessionData::bind` works with memory or host records. Add `sqlite` to resume a TypeScript worker's writes in a shared file.

For new sessions, `SqliteStore::open_journaled` adds [committed session events](../../docs/specs/059-agent-operations/session-events.md). Authorize reads independently. `events::SessionHook` can also poll a host event source and conditional records without the `sqlite` feature.
