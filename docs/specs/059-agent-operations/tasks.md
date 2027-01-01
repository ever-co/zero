# Durable conversations and agent operations acceptance tasks

- [x] T001 Define typed capabilities and require two implementations or report unavailable.
- [x] T002 Add continuations, session replay and remote delivery tests.
- [x] T003 Exercise static and dynamic scheduling with two workers.
- [x] T004 Add auth, redaction, tracing, storage and upgrade drills.
- [x] T005 Run one scenario across two providers, both languages and both public and private representations.

- [x] T006 Exercise [private progress reads](./progress.md) with a new handle, overlapping journal, detach, stale writer and durable restart.

- [x] T007 Verify [concurrent actions](./concurrency.md) and support only the scope advertised by each provider.

- [x] T008 Verify [shared action receipts](./portable-receipts.md), interruption and recovery between languages.

- [x] T009 Exercise [maintenance and restore](./maintenance.md) with a late callback, an abandoned turn, expired storage and a refused tenant.

- [x] T010 Verify [reviewed conversation handoff](./transfer.md) with two languages and two session providers.

- [x] T011 Compare [portable conversation cases](./evaluations.md) across the two native runtimes and a supervised service.

- [x] T012 Exercise private reports, budget checks, failure handling and the optional provider CLI with synthetic questions.

- [ ] T013 Verify scoped remote reporting, expiry, consented live judges and billing reconciliation on an isolated deployment.

- [x] T014 Select [private conversation views](./views.md) from one revision in TypeScript and Rust. Test pending input, corrections, overlapping receipts and recovery without another provider read.

- [x] T015 Compare accepted receipts across releases in both hosts. Check the same cases, an interrupted worker and a restored question on the optional service.

- [x] T016 Run the same cadence cases in Rust and TypeScript. Check leap years, deployment time zones, local clock changes, invalid schedules and existing UTC definitions.
- [x] T017 Verify leases, scope, cancellation and repeated work through both implementations. Switch workers in each direction on one SQLite database after a failed or abandoned dispatch.
- [x] T018 Preserve declared zones in optional service descriptors and verify native provider discovery and runtime behavior.

- [x] T019 Pause and resume dynamic work in both directions. Check owner isolation, an in-flight lease, permanent cancellation, revoked creator and a temporary identity outage.

- [x] T020 Capture [committed events](./session-events.md) in both native hosts. Cover conflicting writes, duplicate submissions, rollback, approvals, coalesced progress, pruning, expiry and close. A plain writer must not create holes.
- [x] T021 Poll independent named hooks with current grants, durable cursors and a stable delivery key. Check failure, retry, lease takeover, late acknowledgement and revocation without changing a conversation.
- [x] T022 Alternate TypeScript and Rust writers and consumers across real process exits on one database. Exercise a pending approval and an interrupted handler. Verify scoped isolation and no retained message content in the feed.

- [x] T023 Admit a bounded, visibly automated [follow-up](./session-events.md#request-a-follow-up) through ordinary conversation policy in both native hosts. Test authorization, a competing message, two hooks, replay and clearing.
- [x] T024 Lose a subscriber acknowledgement after reserving a follow-up. Exchange the pending turn and the original hook delivery across TypeScript and Rust. Confirm one approval and one settlement per turn.

- [x] T025 Bind a [service completion hook](./session-events.md#use-a-service-callback) through an optional provider import. Test identity, cancellation, stale context, channel selection, denied access, permission failure and absolute bounds. Run a real local worker and inspect completed turns as two separate readers.

- [x] T026 Add [private application data](./application-data.md) with scoped authorization, schema validation and rechecks after storage calls. Test during live generation and after pruning.
- [x] T027 Reconcile stable IDs, keep anonymous events, deduplicate a lost acknowledgement and reject stale edits. Test independent writers, malformed data, pagination and bounds in both native hosts.
- [x] T028 Exchange updates on the same pending conversation and SQLite records across real Node and Rust processes. Verify that updates leave the conversation and lifecycle journal unchanged.

- [x] T029 Expose one application reader across TypeScript providers. Use a public service callback and snapshot projection. Verify a real completion, replacement by ID, schema rejection, missing grants and reader isolation. Never promise provider-independent write receipts on an inline callback.

## Verification boundaries

- T001 covers the shared conversational contract, [private file input](./conversation-input.md), session inspection and two runtime paths. Capability checks remain mandatory for optional controls.
- T002 includes session-bound renders, persisted native approvals and questions, [recovery by receipt](./recovery.md), scoped history, cancellation and restart. Native sign-in and budget requests require independent host verification. The local service example verifies a real inline file, token totals and reply recovery. A running service asks a question. A fresh handle restores the prompt, rejects a foreign reader and resumes on the owner's answer. The transport fixture also checks ambiguous responses. A hosted authentication and approval exercise remains open.
- T004 covers [caller-bound credentials](./caller-identity.md), scoped reads, two-reader isolation on a running service and [worker interruption](./durable-ledger.md). The [telemetry and upgrade checks](./telemetry.md) cover exporter failure, usage, redaction and a SQLite format upgrade across a pending approval. Test external identity, trace retention and a deployment upgrade separately.
- T005 runs the [same library application](./reading-desk.md) against native TypeScript sessions, the optional service adapter and the [Rust reading desk](../062-rust-agent/site.md). All three execute the same 17 requests. A separate [private action](./application.md) covers concurrent requests. The [trail guide](../058-portable-web/application.md) demonstrates a browser form with guest sessions.
- T003 uses independent SQLite connections, expiring leases, fenced completion and stable occurrence IDs. The scheduled queue example exercises a native tick, a durable handoff and two workers. Its local publication deduplicates by operation ID.
- A `@ever-zero/plugin-runner-workflow` adapter provides run grants, status, cancellation and bidirectional streams. The local fixture supplies dispatch. A worker and external queue still need an end-to-end check.
