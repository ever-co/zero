# Conversation telemetry and upgrade checks

059 FR-006. A host may attach a telemetry adapter to the common conversation controls. Authentication, authorization and durable audit run independently. A missing or broken trace exporter must never authorize, reject or repeat a turn.

## Transport boundary

Use `traceConversation(controls, telemetry)` at the point where a host resolves an authorized conversation. Retain the original session for closing it. The wrapper projects only the shared controls. A host that needs a native transcript or a service-specific control uses the underlying session separately.

- Create one span per attempted control operation. Use fixed names under `conversation.` for send, file send, respond, cancel, recover, inspect, clear, compact and prewarm. Do not invent support for an absent control.
- Set `outcome` to an allowlisted reply status, `missing` for an unavailable receipt, `ok` for other successful operations and `error` for exceptions. Never export exception messages, stacks, prompts, files, answers, caller names, receipts or turn IDs. An interrupted read leaves the underlying delivery unchanged.
- Only inspect can emit usage. Treat bounded, nonnegative token and cost observations as cumulative session snapshots. A second inspection does not represent a second charge. Missing values are unknown. No extra reads, generation calls or writes are allowed for telemetry.
- A host configures its own exporter and retention window. Limit access to operators. Exclude automatic request capture and tracing of headers or user input from the surrounding transport.

## Upgrade drill

1. Preserve a private copy of the session database before a version change. Open a retained completed turn and a pending approval from a previous writer. Keep the original application, tenant, principal, session and policy binding.
2. Start a fresh worker. Verify the pinned receipt and the absence of another generation. Reject a different principal and a different approval policy. Resume the authorized approval once. Never reset the store when encountering an unsupported format.
3. Inject a failing exporter during send and recovery. Confirm the same return value or exception and one operation. Export only the fields above. Repeat with an attachment and inspect usage where available.
4. Before a hosted upgrade, drain callbacks, verify backup restoration, retest attachment with real authentication, confirm accounting and exercise the operator's trace expiry policy. The local contract cannot attest to a hosted retention policy.
