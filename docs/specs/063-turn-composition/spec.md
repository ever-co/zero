# Composing a private agent turn

A host can change the model, skills, memory and tool catalog between turns without switching the application route. A tool discovered before an account change cannot rely on its earlier visibility to execute. The host chooses the resources after admission and any required human input. The default runtime makes no new selection.

## Contract

- **FR-001.** A trusted composition provider selects a bounded set of resources for one native turn. Bind the selection to the verified application, tenant, principal, session and turn. Supply the cancellation signal. Recompute the selection on the next new turn. Replay a committed answer without resolving resources again.
- **FR-002.** Use a namespace plus tool name as a unique identity. Expose a small search and call pair to the inference adapter. Do not copy all tools and their descriptions into every prompt. Never expose a hidden tool's metadata. A guessed name is insufficient to invoke it.
- **FR-003.** Require live authorization for discovery and a separate decision on a schema-validated invocation. Verify the turn is still active after asynchronous checks. Share a bounded operation count between concurrent calls. Keep the existing inference adapter gate. Return generic failures without leaking tool errors to the model.
- **FR-004.** Restrict tool inputs and results to bounded JSON. Keep the context budget, maximum response tokens, human checks, output schema and deadline under runtime control. Frame tool results as untrusted evidence. Do not allow this interface to install code or alter facts.
- **FR-005.** Optional lifecycle observers receive only an immutable event name, an operation category and a small set of outcomes. Observer errors are isolated. Authorization, validation and resource selection failures are authoritative. Revoke the catalog when a turn completes or the host loses its scope.
- **FR-006.** Route an explicitly selected turn model through the configured inference adapter for generation, streaming and repair. Keep that route pinned. Without an explicit selection the configured failover policy remains in effect.
- **FR-007.** A host may require an authenticated decision before each ordinary model step. Pass only counts and the verified turn context. Bound decisions across retries and repairs. Permit a different approved model, a smaller output ceiling, reasoning effort and a cache preference. Keep provider-specific controls inside the adapter. Refuse an unsupported policy before sending private input.
- **FR-008.** A step may reveal a subset of reviewed skill metadata and tool namespaces. Check the skill gate before disclosure and retain no old skill announcement. Revoke prior discovery on namespace removal and context trimming. Reauthorization is required even if a model fabricates a tool call.
- **FR-009.** Optionally bound prior conversation data by UTF-8 bytes and trim older model steps as whole exchanges. Preserve the current question, complete tool call and result groups and committed receipts. Automatic trimming affects only model input. It cannot grant permissions or rewrite history.
- **FR-010.** A Rust host may route each generation among approved providers using an application callback and counts. Keep user text, receipts and file contents out of the routing context. Reject an unknown selection. Advertise file or token enforcement only when all selectable providers support it. Use [the same history limits](https://github.com/ever-co/zero/blob/34295e1af1d268a2172073f7ebbb387138c92ec3/docs/specs/063-turn-composition/history-v1.json) in both native runtimes.

## Implementation boundary

The TypeScript native session adapter passes standard generation options to a selected inference provider. A host may supply trusted skill and memory instances from that caller's grants. Providers must support the corresponding tools and use the policy gate on their direct memory and skill paths. A service runtime builds its own tool set from its project. A host must never infer that a service accepts injected local functions.

Use this composition mechanism for reviewed, read-only tools or tools that enforce idempotency and authorization at the external effect. Cancelling an observation does not reverse work already accepted by another system. Keep private catalogs, grants and responses out of public caches.

[Agent operations](../059-agent-operations/spec.md) · [Acceptance tasks](./tasks.md)

## Catalog commands

**FR-011.** If the first word of a native catalog query names either of the two discovery or execution commands, return a fixed correction before inspecting entries or checking discovery grants. Count the attempt against the operation limit. Do not echo the query or suggest a hidden entry. Qualified tools whose namespace resembles a command remain searchable. Other providers own the names and admission rules of their own built-ins.

## Discovery in both hosts

The [catalog contract](./catalog.md) defines ranking, authorization, byte ceilings and the optional native Rust tool loop.

## Optional private selection inputs

[Private selection inputs](./selection.md) cover scoped reads (FR-018), portable data (FR-019), conditional publication (FR-020), live catalog authority (FR-021) and cross-host reuse (FR-022).

## Tool extensions

[Reusable tool mounts](./mounts.md) define namespaced selection (FR-023), live authority (FR-024) and private, versioned state (FR-025). They use the existing native catalog. They cannot choose a model, install code, declare an extra grant or change the turn budget.

## Optional isolated programs

[Program review](./programs.md) covers an explicit execution mode and child budget (FR-026), reconciliation against a reviewed static inventory (FR-027), a separate service adapter (FR-028) and result validation (FR-029). Both native hosts retain the [scoped catalog](./catalog.md) when a program runtime is unavailable.

[Native program review](./programs.md#fr-030-share-the-review-across-hosts) defines a fixed inventory, per-run child budget and completion checks in TypeScript and Rust (FR-030).
