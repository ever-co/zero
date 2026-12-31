# API connection acceptance tasks

- [x] T001 Check operation identity, unsupported schemas, host binding and path/query serialization.
- [x] T002 Exercise a caller credential and application credential, denied access, changed owner and argument injection attempts.
- [x] T003 Bound response size, cancellation and stalled calls. Suppress redirects, non-JSON data and diagnostic content.
- [x] T004 Exercise the public operation tool from a private catalog and verify the host-supplied account ID cannot be set by the agent.

- [x] T005 Compile a reviewed POST, reject unsupported shapes and require a host-bound key, account and specific confirmation.
- [x] T006 Verify a single write across racing hosts, reopened receipts and ambiguous failures. Deny expired or changed grants, changed bodies, cross-account replay and cancelled work.
- [x] T007 Verify refreshed grants and reauthorization with an isolated account broker, including concurrent callers, revocation and stale credential resolution.
- [x] T008 Bind a signed subscription to a live account and topic. Exercise duplicate, stale, changed and revoked deliveries without trusting payload addresses.
- [ ] T009 Verify each configured hosted account, callback transport and remote idempotency policy with its real provider before enabling writes.

- [x] T010 Exercise activation, owner isolation, expiry, gap recovery, stale versions and terminal stop against the same registration contract in both languages.
- [x] T011 Share a registration across native workers. Confirm a signed callback checks live state and an optional managed watch can supply the confirmed subscription identity.
