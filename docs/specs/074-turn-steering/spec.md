# 074 · Steering a private turn

## Outcome

A reader corrects a question while a text model is working. Both native hosts must apply the correction to the same turn, discard an obsolete draft and return one answer to both deliveries. A provider with its own steering harness can implement the same intent under its documented timing and tool rules.

## Admission

- **FR-001** Keep ordinary sends and the default queue unchanged. Enable native steering only for a host-declared repeatable text generator with an explicit versioned policy. Never repeat a tool, approval, upload, external write or published preview. A model call may still incur charges. Enforce a limit of four corrections and 8,192 UTF-8 bytes for the joined text, counting a newline before each correction.
- **FR-002** Bind the original turn to an application, tenant, principal, session and policy. Each edit requires a live decision on the full proposed input, a distinct operation key and a conditional update to that same running turn. An explicit stale target fails. Refuse changes to waiting, cancelled, closed or expired work. Never silently enqueue a failed correction.
- **FR-003** Give each delivery its own receipt. A repeated key for the same intent returns the earlier receipt. A different body or operation under a used key conflicts. Keep keys scoped to the session, preserve initial-message replay and prevent reuse after clearing content.
- **FR-004** Only the originally admitted worker generates the answer. A new revision invalidates the prior result, even if a model ignores cancellation. Settlement and edits compete for the same storage revision. The original turn ID controls cancellation. Both receipts can read a retained answer and progress under their own binding. A joint turn exposes no draft. A worker restart never authorizes fresh inference for an unresolved reservation.
- **FR-005** Deliver the combined user text in arrival order as a single untrusted message. Store one exchange in history. Read access and retention rules remain in force. Do not mix hosts with different record support while a turn is active.

## Delivery order

1. Pin [shared inputs](./cases-v1.json), ownership rules and bounded replay.
2. Implement opt-in generation and settlement in TypeScript and Rust.
3. Exercise an interrupted generator, two storage connections, repeat and conflicting requests, cancellation, expiry, revoked access, and recovery after a restart.
4. Publish [host usage](./guide.md) and [verification results](./tasks.md) with the limits of the selected generator.
