# Durable conversations and agent operations acceptance tasks

- [x] T001 Define typed capabilities and require two implementations or report unavailable.
- [x] T002 Add continuations, session replay and remote delivery tests.
- [x] T003 Exercise static and dynamic scheduling with two workers.
- [ ] T004 Add auth, redaction, tracing, storage and upgrade drills.
- [ ] T005 Run one scenario across two providers, both languages and both public and private representations.

## Verification boundaries

- T001 covers the shared conversational contract and two runtime paths. Capability checks remain mandatory for optional controls.
- T002 includes session-bound renders, persisted native approvals and questions, [recovery by receipt](./recovery.md), scoped history, cancellation and restart. The installed client uses a deterministic transport for remote deliveries. A hosted authentication and approval exercise remains open.
- T005 includes one [private action](./application.md) run against both TypeScript providers. TypeScript and Rust share admission, routing and stream cases. Rust execution of the full application remains open.
- T003 uses independent SQLite connections, expiring leases, fenced completion and stable occurrence IDs. Hosts drive the tick and deduplicate downstream effects.
- A [Workflow runner](../../../packages/plugins/runner-workflow/README.md) provides run grants, status, cancellation and bidirectional streams. The local fixture supplies dispatch. A worker and external queue still need an end-to-end check.
