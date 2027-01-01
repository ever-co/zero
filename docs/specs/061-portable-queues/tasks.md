# 061 · Delivery checklist

- [x] T001 Define the scoped job, live authorization and bounded delivery decisions (FR-001–003).
- [x] T002 Implement durable claims, deduplication, retry and dead letters using SQLite (FR-003–005).
- [x] T003 Add the isolated managed polling adapter and named grant requirements (FR-001, FR-004–005).
- [x] T004 Run offline conformance and SDK tests and document worker obligations (FR-006).
- [x] T005 Bind native scheduler ticks to explicitly authorized queue partitions (FR-007).
- [x] T006 Commit page updates idempotently and exercise restart, takeover, retirement, isolation and late results in the local example (FR-007–008).
- [x] T007 Bind an optional managed scheduler through the published SDK and verify the full management lifecycle with an intercepted transport. Exercise mismatched projects, changed identities, failed delivery and revoked access.
- [x] T008 Admit a verified occurrence only for its saved owner and resource. Exercise duplicate delivery through a durable queue and deny a changed target.
- [ ] T009 Confirm managed creation, authenticated queue delivery, retry and remote retirement in a dedicated project before enabling a live workload.
- [x] T010 Implement optional Rust queue admission, schedule routing and a local durable worker. Reject invalid grants, changed routes and scope mismatches.
- [x] T011 Exercise independent TypeScript and Rust processes with both producer orders. Prove retry, expiry, quarantine, takeover and lost acknowledgement behavior.
