# Private conversation client acceptance

- [x] T001 Mount authenticated actions with host-owned receipt lookup. Verify separate grants, action replay, late revocation, stale prompts and refused cross-reader reads.
- [x] T002 Implement a replaceable browser transport, bounded response parser and subscription store. Verify cancellation of local requests, stale results, malformed replies, endpoint isolation and no automatic writes.
- [x] T003 Exercise a real native session and a local service session, including disconnection, recovery and an explicit response to a prompt.
- [x] T004 Exercise the same state with optional React, Vue, Svelte and Solid bindings. Verify subscription cleanup.
- [x] T005 Send to the Rust reading desk, test a retry and confirm the private transcript contains one question.
- [ ] T006 Add authenticated Rust progress and controls. Exercise framework build integrations and hosted identity with isolated test accounts.
