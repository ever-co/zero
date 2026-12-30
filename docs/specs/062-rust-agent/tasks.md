# Acceptance tasks

- [x] T001 Define a text provider and scoped store port with atomic version changes.
- [x] T002 Run the shared JSON cases against memory and file-backed stores.
- [x] T003 Verify restart, concurrent connections, failed providers, bounds,
  idempotency, clear and late completion after close.
- [x] T004 Run the offline local retrieval example with a replaceable provider.
- [x] T005 Check formatting, lint, locked builds, tests and the memory-only build.
- [x] T006 Run the same JSON cases through the TypeScript session adapter.
- [x] T007 Reopen a progress cursor after writer loss and reject a stale preview after close.
- [x] T008 Test native continuations and withdrawal with both stores, policy replacement, expiry, replay and a concurrent decision. Execute shared cases in TypeScript and Rust.
- [x] T009 Run shared attachment decisions, approval restart and content-bound replay in both languages.

The 29 shared cases run in order on fresh in-memory and SQLite stores in each
language. A further [21 continuation cases](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/docs/specs/062-rust-agent/continuations-v1.json) cover answers, rejections, withdrawal, cancellation, owner changes, verification and replay on both stores. Rust coverage includes an offline provider, a journal write failure,
provider replacement, byte limits, a second connection during generation and
late completion after close.

See the [contract](./spec.md) and [host usage](./usage.md).

- [x] T010 Encode chat completions in Rust and exercise the same [provider exchange](./chat.md) through the installed TypeScript adapter. Cover history, attachments, summaries and replay.
- [x] T011 Validate a full search and call loop with a running output budget and a per-request input check. Refuse ambiguous calls, truncation, duplicate IDs and invalid usage.
- [ ] T012 Verify transport identity, model token accounting, cancellation and retention for each live compatible endpoint selected by an operator.

- [x] T013 Decode bounded [live chat completions](./chat-stream.md) and test stored progress, cancellation, terminal validation and recovery with both language bindings.
- [x] T014 Exercise split tool calls through the catalog and prove that premature termination or a late transport failure prevents invocation.

- [x] T015 Bind [shared sessions](./shared-sessions.md) in both native hosts without changing either default store. Check malformed rows, record limits, scope and expiration.
- [x] T016 Reopen actual SQLite sessions across languages. Verify receipt replay, attachment and answer identity, policy replacement, cancellation, correction ownership and late settlement.
- [x] T017 Advertise both shared store bindings in offline plans. Reject unsupported host limits before a new session opens.
