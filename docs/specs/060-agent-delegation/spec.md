# 060 · Private agent delegation

A trusted host can give an authenticated root run a small roster of reviewed agents. Each child receives an explicit prompt, a subset of available tools and a bounded share of the root budget. The host can run that same agent locally or through a service runtime. Delegation is opt-in. The request path, default agent, instruction loader and public route cache stay unchanged.

## Contract

- **FR-001** Bind one dispatcher to one authenticated application, tenant, principal and root run. The trusted resolver supplies the roster, tool definitions, policy gate and limits. A child request supplies only an agent name, text, optional tool names and an optional smaller step cap. Never take authority, credentials, endpoints, executors or prices from a prompt.
- **FR-002** Intersect tool permissions at every edge. A tool must be available to the parent, allowed for the selected agent and explicitly requested. Default to no tools. Reject attempts to widen permissions. Check the root policy gate before every executable call. Only a branch with an explicit next-agent list can delegate again.
- **FR-003** Reserve integer steps and cost units synchronously against one root ledger before invoking an executor. Price each reservation at the reviewed agent's maximum cost per step. No refunds on failure, cancellation or partial completion. Enforce depth and one absolute deadline on every branch. A failed admission cannot consume a partial reservation.
- **FR-004** Support foreground calls and cancellable background handles. Propagate root, parent and caller cancellation to every affected branch. Close the child scope on completion. Reject late results, stale tools and orphaned descendants. Cancellation of one child leaves siblings usable.
- **FR-005** Use the existing agent request contract (§34, 027) and an attached service runtime (035). In both modes pass the narrowed tool set, bounded stop condition and abort signal. A remote binding must attest its grant and support private execution, gated tools, step and cost ceilings, cancellation and deadline enforcement. Reject an incompatible binding before sharing the prompt or resolving its request facet.
- **FR-006** Return only an untrusted, detached plan through a private handle. Keep schemas, parent history, memory, credentials and provider errors out of child results. No public lookup, transcript publishing, caching or rendering here. The consumer must apply the usual schema and §58 policy checks.

## Boundaries and verification

The host authenticates the root once and supplies an isolated local agent or a grant-bound service session. The execution boundary must enforce its own model and transport limits. A JavaScript budget reservation bounds admission and cannot restrain a misconfigured external billing account. State is private to one live dispatcher. Cross-process resumption, durable storage and a distributed ledger are separate concerns.

Run the package tests with no credentials. Exercise both executors through the same grant, verify rejection before a service prompt is sent, race concurrent reservations and cancellation, and try to reuse closed tools and scopes. See the [host guide](../../../packages/plugins/agent-delegation/README.md).
