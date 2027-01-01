# 060 · Delivery checklist

- [x] T001 Bind a host-authenticated root and copy the approved roster and grants (FR-001).
- [x] T002 Implement narrowing and per-invocation gate checks across nested children (FR-002).
- [x] T003 Share one reservation ledger, deadline and cancellation tree across foreground and background work (FR-003, FR-004).
- [x] T004 Implement interchangeable local and verified service executors with private output (FR-005, FR-006).
- [x] T005 Exercise the trust boundaries in offline tests and document host duties and limits (FR-001–006).
- [x] T006 Reserve shared steps and cost with two connections. Refuse repeated assignments and policy changes. Verify budget after restart.
- [x] T007 Persist the narrowed grant and a monotonic progress indicator. Stop a subtree from another worker, isolate siblings and reject late output.
- [x] T008 Retain terminal notifications until a deduplicating sink accepts them. Simulate an interrupted queue publication, lease takeover and an abandoned assignment.
- [x] T009 Exercise TypeScript and Rust workers on the same journal. Race the last reservation, cancel a task across processes, and resume a terminal notification in the other language (FR-010).

- [x] T010 Exercise single and multiple [assignment targets](./routing.md), revocation, provider failure and durable replay in TypeScript and Rust.
- [x] T011 Compile a dynamic service model menu, run a delegated task with an offline model and verify the denied path. Keep the optional provider package outside native code.
