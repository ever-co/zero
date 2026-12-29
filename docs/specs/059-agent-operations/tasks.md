# Durable conversations and agent operations acceptance tasks

- [x] T001 Define typed capabilities and require two implementations or report unavailable.
- [x] T002 Add continuations, session replay and remote delivery tests.
- [x] T003 Exercise static and dynamic scheduling with two workers.
- [ ] T004 Add auth, redaction, tracing, storage and upgrade drills.
- [ ] T005 Run one scenario across two providers, both languages and both public and private representations.

## Verification boundaries

- T001 covers the shared conversational contract, [private file input](./conversation-input.md), session inspection and two runtime paths. Capability checks remain mandatory for optional controls.
- T002 includes session-bound renders, persisted native approvals and questions, [recovery by receipt](./recovery.md), scoped history, cancellation and restart. Native sign-in and budget requests require independent host verification. The local service example verifies a real inline file, token totals and reply recovery. A deterministic transport tests paused service turns. A hosted authentication and approval exercise remains open.
- T004 covers [caller-bound credentials](./caller-identity.md), scoped reads, two-reader isolation on a running service and [worker interruption](./durable-ledger.md). Test external identity, trace retention and a deployment upgrade separately.
- T005 includes one [private action](./application.md) run against both TypeScript providers. TypeScript and Rust share admission, routing, rendering, public export and stream cases. [TypeScript](../058-portable-web/application.md) and [Rust](../062-rust-agent/site.md) each serve an offline site with a private agent. The examples use different content and identities. Running the same full application against both hosts remains open.
- T003 uses independent SQLite connections, expiring leases, fenced completion and stable occurrence IDs. The scheduled queue example exercises a native tick, a durable handoff and two workers. Its local publication deduplicates by operation ID.
- A `@ever-zero/plugin-runner-workflow` adapter provides run grants, status, cancellation and bidirectional streams. The local fixture supplies dispatch. A worker and external queue still need an end-to-end check.
