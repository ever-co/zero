# Composing a private agent turn

A host can change the model, skills, memory and tool catalog between turns without switching the application route. A tool discovered before an account change cannot rely on its earlier visibility to execute. The host chooses the resources after admission and any required human input. The default runtime makes no new selection.

## Contract

- **FR-001.** A trusted composition provider selects a bounded set of resources for one native turn. Bind the selection to the verified application, tenant, principal, session and turn. Supply the cancellation signal. Recompute the selection on the next new turn. Replay a committed answer without resolving resources again.
- **FR-002.** Use a namespace plus tool name as a unique identity. Expose a small search and call pair to the inference adapter. Do not copy all tools and their descriptions into every prompt. Never expose a hidden tool's metadata. A guessed name is insufficient to invoke it.
- **FR-003.** Require live authorization for discovery and a separate decision on a schema-validated invocation. Verify the turn is still active after asynchronous checks. Share a bounded operation count between concurrent calls. Keep the existing inference adapter gate. Return generic failures without leaking tool errors to the model.
- **FR-004.** Restrict tool inputs and results to bounded JSON. Keep the context budget, maximum response tokens, human checks, output schema and deadline under runtime control. Frame tool results as untrusted evidence. Do not allow this interface to install code or alter facts.
- **FR-005.** Optional lifecycle observers receive only an immutable event name, an operation category and a small set of outcomes. Observer errors are isolated. Authorization, validation and resource selection failures are authoritative. Revoke the catalog when a turn completes or the host loses its scope.

## Implementation boundary

The TypeScript native session adapter passes standard generation options to a selected inference provider. A host may supply trusted skill and memory instances from that caller's grants. Providers must support the corresponding tools and use the policy gate on their direct memory and skill paths. A service runtime builds its own tool set from its project. A host must never infer that a service accepts injected local functions.

Use this composition mechanism for reviewed, read-only tools or tools that enforce idempotency and authorization at the external effect. Cancelling an observation does not reverse work already accepted by another system. Keep private catalogs, grants and responses out of public caches.

[Agent operations](../059-agent-operations/spec.md) · [Acceptance tasks](./tasks.md)
