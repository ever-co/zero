# Persistent sandbox sessions

A long-running job can suspend compute between turns while retaining its private files. The session host owns admission, scope and release policy. A sandbox provider owns process isolation, physical storage and the choice of a backend. Existing [single-job adapters](../057-optional-integrations/guide.md) keep their short lifetime.

## FR-001. One placement per authorized owner

Bind the project installation, tenant, principal and owning session to an opaque slot. Host workers receive these values after authorization. A child sharing a parent workspace uses its owner's session identity. A dedicated child and a keyed tool call use their own identities. Never accept scope, provider credentials or a machine ID from generated text. Pin a backend, a generation and the selected template on first placement. Another build with a different template can reuse an existing placement. Switching providers cannot silently copy or move it.

## FR-002. Shared lifecycle

Both native hosts use the [journal protocol](./journal.md) to arbitrate opening, reconnecting, idle suspension and final shutdown. The host can replace SQLite with a store enforcing the same atomic transitions. Never hold a storage transaction across network I/O. Fence late completions and duplicate attempts. Distinguish an unavailable backend, a confirmed missing machine and an absent or corrupt journal. A failed reconnect must never allocate a new machine. Suspend only an existing running instance. End only the owned generation and retain a tombstone. Retrying shutdown must be safe.

## FR-003. Independent drivers

A trusted driver offers create with a durable idempotency key, exact lookup, attach, suspend and end. Require a deployment-owned provider account and enforce denied networking on every new instance. Reject unexpected network or ownership metadata on reconnect. A remote deadline, session TTL, bounded output and cancellation are independent of identity. A dropped connection releases the client. A provider stop or idle request suspends compute. Only a separate, authorized session-end operation can reclaim an owned ephemeral instance.

## FR-004. Service environment

Expose the lifecycle through an optional public provider adapter. Keep SDKs out of native contracts. Build-time preparation seeds a disposable workspace via the service's resource callback and captures a template. Never use live user state for a build. Resume the saved generation regardless of a newer template. Propagate a confirmed loss through the provider's gone signal. Keep machine identifiers, secrets and paths out of portable state. A worker without access to the shared journal must refuse to create a parallel workspace.

## FR-005. Admission before enablement

Provider registration and local tests require no account. Test cross-process ownership, interruption, cancellation, limits, missing state, invalid metadata, disconnected execution and repeated shutdown without live credentials. Before selecting a hosted target verify its declared isolation, idempotency, persistence and retention settings in an operator-approved temporary project. A host should grant shell execution only to preapproved tools or a separately authorized private execution context.

## FR-006. Native execution

A Rust host must be able to run the same lifecycle with a host-supplied driver and connection type, without a JavaScript process or a required network library. Bound each operation by both the transport deadline and the journal lease. Drop a late connection. An interrupted attach could have woken the machine, so a later idle request must still be able to suspend it. A service start may wait for a competing owner claim. A keyed start can allocate after confirming expiry. Resume must never take this path.

[Host guide](./guide.md) · [Acceptance tasks](./tasks.md)

[FR-007 to FR-009](./daytona.md) define a file-only driver with cold snapshots, bounded retention and exact recovery.
