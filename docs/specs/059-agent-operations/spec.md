# Durable conversations and agent operations

An operator can stop a worker, resume outstanding work, inspect an audit record and change the runtime for new sessions. Durable features must be available through a portable contract before a host promises them.

| Requirement | Provider work | Failure to test |
|---|---|---|
| FR-001 Sessions | Persist cursor, inbox, delivery and principal binding. Support messages with files, reconnect, steering, clear, compact, end, transcript and usage. | Replay overlap, stranded or expired session, wrong tenant, partial result. |
| FR-002 Human input | Approval, question, sign-in and budget continuation reference one pending interaction. Use named credentials and scoped grants. | Stale, replayed or foreign response and concurrent cancellation. |
| FR-003 Composition | Resolve instructions, skills, discovery, namespaces, tools, hooks, dynamic policy, local subagents and remote dispatch per turn. | Shadowed tools, exhausted budget, untrusted input and child result confused with a root reply. |
| FR-004 Scheduling | [Static and caller-owned schedules](./schedules.md) have a single owner and deduplicate by occurrence. Share UTC instants, named-zone calendar rules and leased dispatch across native hosts. Bind workflow steps, tasks, sleep, signals and queues to run IDs. | Worker crash, retry after external effect, overlapping clocks, deployment move. |
| FR-005 Transport | Normalize web, chat, editor, MCP and agent-to-agent requests. Validate audience, origins, callbacks and attachments before ingress. | Forged callback, duplicate webhook, cross-agent token reuse. |
| FR-006 Operations | Export redacted traces, spend, retention events, evaluations and regression fixtures. Support bundles and self-hosted stores. | Trace contains private content, storage migration or partial deployment. |
| FR-007 Extensions | Offer code, browser, media and reviewable improvement extensions. Gate generated changes through tests and a human-reviewed diff. | An extension tries to bypass policy, publish directly or alter its own gate. |
| FR-008 Handoff | Transfer a [reviewed excerpt](./transfer.md) between independent private bindings. | Reused permission, replay to another thread, wrong source receipt or ambiguous delivery. |
| FR-009 Private views | Select retained turns, failures, open prompts and the latest answer from a [single snapshot](./views.md). | Snapshot mutation, changed policy or a cleared turn. |
| FR-010 Ownership | Resolve the server's admission chain against the exact deliveries in a turn. | Ambiguous receipts, independent batched messages or an edit acting as an opening operation. |
| FR-011 Delivery state | Keep provisional output and recovered answers separate on each observation. | A stale projection or an unrelated receipt bypasses ownership. |
| FR-012 Release verification | [Compare accepted deliveries](./receipt-check.md) across two authorized reads without replay. | The report leaks content or calls the provider. |
| FR-013 Continuity | Separate missing, ambiguous, changed and unfinished work. | Changed membership or a lost terminal answer appears stable. |

See [committed session events](./session-events.md) for FR-014–018, the optional private journal, recoverable hook delivery and guarded follow-up turns on native and service hosts.

See [private application data](./application-data.md) for FR-019–022, structured updates during a turn, recovery on either native host and an optional service projection.

Experimental harness controls, workspace composition and dynamic context providers require explicit feature detection. No internal provider imports.

[Private backup and restore](./maintenance.md) · [Telemetry and upgrades](./telemetry.md) · [Reading desk](./reading-desk.md) · [Native composition](../063-turn-composition/guide.md) · [Rust host](../062-rust-agent/usage.md) · [Caller identity](./caller-identity.md) · [Private session input](./conversation-input.md) · [Durable action receipts](./durable-ledger.md) · [Concurrency](./concurrency.md) · [Private progress](./progress.md) · [Reply recovery](./recovery.md) · [Conversation actions](./application.md) · [Delegation](../060-agent-delegation/spec.md)

[Conversation evaluations](./evaluations.md) · [Delivery plan](../056-portable-agent-runtime/plan.md) · [Acceptance tasks](./tasks.md)
