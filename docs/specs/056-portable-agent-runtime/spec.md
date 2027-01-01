# Portable agent runtime

An operator can change the service runtime without changing a data repo or its renderer. A developer can keep a conversation open while a cache miss can request one isolated render.

- FR-001. Load an optional service client only inside its runtime plugin. Accept both service origins and existing URLs ending in the protocol prefix. Preserve reverse proxy paths. Read secrets by name. An operator-only inspection call is not a readiness probe.
- FR-002. Create a session when opening, attach by opaque ID when resuming, send all turns to the selected handle and terminate that handle on explicit close. Distinguish cancellation on the server from detaching a reader. Never silently replace a stranded session.
- FR-003. Request structured output, retain the distinction between instructions and grounded data, forward cancellation and verify the terminal plan. Ignore reasoning and unrelated turns. Failed, paused, cancelled, missing or malformed results cannot yield a successful render. A legacy client remains supported behind the adapter.
- FR-004. Bind supervised traffic to loopback. Keep the port, health target and route prefix consistent. Check availability of the supervised port before launching. Reap only owned children on startup failure and shutdown. Load no credentials outside declared names.
- FR-005. Retain the existing inference, streaming, cost, tool, memory and sandbox contracts when refreshing SDKs. Validate against real package types and an actual client with an offline transport.

- FR-006. When the current service cannot resume an older session, return a [recovery signal](../059-agent-operations/maintenance.md#when-a-provider-defers-replay). Distinguish a refused submission from a read after admission and an observation of stored history. Keep history and receipts available to authorized readers. Never replay a message, clear a handle or transfer approval automatically.

### Provider compatibility

The optional Eve provider targets 1.32.0. Its public client owns session creation, attachment and delivery reads. Treat session IDs as scoped to an agent, deployment and caller. Keep the original route prefix during upgrades. Drain older in-flight work before changing identity or stores. Back up state and rehearse migrations separately. Operators must check storage retention, workflow schema and callback routing before cutover. The Vercel AI Gateway and Sandbox adapters can be replaced independently.

[Delivery plan](../056-portable-agent-runtime/plan.md) · [Acceptance tasks](./tasks.md)
