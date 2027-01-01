# Protocol bindings for private agents

Use a private conversation from an editor, send a task to another agent or publish a reviewed subset of tools to applications. An installation chooses these bindings independently. Basic site rendering and conversation dispatch must require no protocol SDK.

## Requirements

- **FR-001.** A host binds an Agent2Agent (A2A) version 1.0 JSON-RPC endpoint to an exact approved origin and route. Require a reviewed destination for every operation. Use public discovery without a credential. Never follow an advertised interface to a new address. Reject a different version, redirects and unexpected identities.
- **FR-002.** Start a text task, inspect it by handle, respond to pending input and cancel active work. A task handle binds a remote task and context to the authenticated caller. Recheck access for each operation and obtain the credential at the last responsible moment. Treat text, reported state and artifacts as untrusted. Do not retry a submission on a timeout. Keep output bounded and omit transcripts, account links, errors, reasoning and tool arguments.
- **FR-003.** A service host may publish an explicit set of tools and skill resources over the Model Context Protocol (MCP). Keep account identity on the server. Test a real client connection, a permitted read, a caller-specific restriction and the public skill manifest. Direct publication must never expose an unreviewed private tool or file.
- **FR-004.** A local Agent Client Protocol (ACP) binding accepts a trusted workspace and an authenticated host session resolver. Negotiate protocol support before accepting text. A connection has no implicit editor filesystem, terminal, model configuration or extra servers. Route replies through private conversation controls. Recheck caller access and propagate cancellation.
- **FR-005.** An optional Universal Commerce Protocol (UCP) discovery route serves a host-approved public profile only. The profile does not authorize actions or supply checkout, payment, account linking or signing. Those require separate host contracts.

- **FR-006.** An optional [retained editor binding](./editor.md) may restore a private conversation on another authorized TypeScript or Rust worker. Distinguish loading with full text history from resuming without disclosure. Never start a generation to restore context or create a missing thread. Keep editor access independent of file and command execution.

- **FR-007.** Both editor bindings may opt in to [one-time input](./editor-input.md) on an exact pending turn. Enforce separate grant checks for display and settlement. Scope every response to the conversation, prompt and connection that requested it. Require explicit support for question forms. Never infer consent from unrecognized input.

- **FR-008.** [Observe remote work](./task-stream.md) with a negotiated streaming send and a recoverable task subscription. Recheck access for each update and publish completed artifacts only after settlement. Preserve the ordinary request interface.

- **FR-009.** Hosts may opt into [private task history and follow-ups](./task-context.md). Check each task independently, keep pagination private and distinguish starting a new task in a context from answering one already in progress.

- **FR-010.** Offer an independent [Rust task host](./native-tasks.md) with portable task references. Scope its transport, live authorization and continuation rules to the authenticated actor. Verify both directions against the same service.

## Acceptance

Use disposable private identities and loopback endpoints. Run the same task client against a controlled peer and the optional service provider. Exercise the official protocol clients where available. Treat hosted identity, external account access and external effects as separate deployment checks.

[Host guide](./guide.md) · [Acceptance tasks](./tasks.md) · [Host delivery](../056-portable-agent-runtime/delivery.md)
