# Private conversation client acceptance

- [x] T001 Mount authenticated actions with host-owned receipt lookup. Verify separate grants, action replay, late revocation, stale prompts and refused cross-reader reads.
- [x] T002 Implement a replaceable browser transport, bounded response parser and subscription store. Verify cancellation of local requests, stale results, malformed replies, endpoint isolation and no automatic writes.
- [x] T003 Exercise a real native session and a local service session, including disconnection, recovery and an explicit response to a prompt.
- [x] T004 Exercise the same state with optional React, Vue, Svelte and Solid bindings. Verify subscription cleanup.
- [x] T005 Send to the Rust reading desk, test a retry and confirm the private transcript contains one question.
- [x] T006 Add authenticated Rust progress and controls. Restore an operation without sending it. Bind a reply to the current prompt and reject attempts to act on a different operation. Test cancellation on an active generation, replay, clearance and cross-reader denial.
- [x] T007 Build plain JavaScript, React, Vue, Svelte and Solid clients against the published entry points. Run each in Chromium on loopback with an authenticated action, escaped text and recovery after reload.
- [x] T009 Check opt-in corrections through the typed client, a separate grant and the authenticated TypeScript and Rust actions. Exercise operation ownership, revocation, replay, detached observation, correction limits and unrelated deliveries.
- [ ] T008 Verify hosted application routing and identity with isolated test accounts.

- [x] T010 Implement a private operation-bound card action in TypeScript and Rust with a shared set of output cases. Test missing and cleared operations, separate grants, strict input and fresh updates.
- [x] T011 Add the opt-in browser transport. Verify native access while paused and a live service timeline after reconnect. Confirm that reads cannot submit questions or reveal provider metadata.
