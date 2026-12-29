# Application and agent capability map

Use the smallest capability that satisfies a route. A public page can be served entirely from versioned data. A signed-in workspace can call an agent, pause for review and resume later without giving the model responsibility for access control.

## What changes when a provider changes

| Capability | Framework path | What stays with a provider | Next acceptance case |
|---|---|---|---|
| Request lifecycle | 003 resolves, grounds, constrains and projects after cheap tiers. 035 binds the runtime at boot. | Model, tool loop, context window and reasoning settings. | Compare the same grounded intent across direct and service generation. Reject plans that fail the active kit. |
| Identity and instructions | 041 builds trusted instructions separately from evidence. 036 recognizes layouts. 037 materializes build artifacts. | Agent modules, local skill loaders and model-specific prompt caches. | Retry after changing instructions alone. Invalidate exactly the affected entries. |
| Context management | 027 exposes skills, tools and memory. A service session may support compaction or clearing. | Automatic compaction thresholds, model selection per step, dynamic namespaces, searchable tool sets, context edits and experimental harness changes. | Recompute grants after compaction and ensure recalled text cannot reinstate a revoked tool. |
| Tools | Inference adapters handle tool loops. [063](../063-turn-composition/guide.md) provides native per-turn resources and authorized search. 016 gates execution. 057 offers explicit MCP grants. | Shell and file operations, browser tools, code mode, search, questions, deferred tasks and workflow steps. | Exercise invalid arguments, parallel calls, large results, interrupted file writes and per-caller authorization. |
| State and memory | Scoped stores hold notes. Retrieval supplies evidence. Session history is a third lifetime. | Long-term semantic recall, profiles and automatic capture remain optional services. | Revoke a principal, restore a snapshot under a different tenant and verify no recall. |
| Sessions | 035 owns lifecycle. Optional interactive controls distinguish plain replies from structured rendering. [062](../062-rust-agent/spec.md) shares scoped conversation behavior with the Rust runtime. | Agent identity, persistence, delivery journal, recovery windows, context compaction and retention. | Restart between submit and read. Reuse an idempotency key and restore the cursor without a second effect. |
| Streaming | 056 consumes a delivery using its receipt, turn and committed reply. Text and tool progress are provisional. | Wire format and replay positions. Child streams and reasoning are private by default. | Cancel an old turn while another starts. Ignore foreign, failed or abandoned output. |
| Human input | Interactive sessions expose pending requests and scoped answers. A native host can ask questions or require approval, verification of a named connection or a token allowance before inference. 039 classifies risk. | Account linking, callbacks, payment and enforcement of token limits. | Tie an answer to the authenticated session and outstanding interaction. Reject second use and let a new delivery continue the turn. |
| Subagents | [060](../060-agent-delegation/spec.md) supplies a host dispatcher with scoped grants, bounded depth, deadlines and one shared budget. Its ledger lives in one process. | Local and remote dispatch, background results, step limits and callbacks. | Delegate with narrower authority. Enforce a shared cost ceiling, deadlines and child cancellation. |
| Scheduling | 035 lists declared schedules. Native SQLite workers lease static and dynamic occurrences. 055 tracks durable work. [061](../061-portable-queues/spec.md) covers scoped job delivery through a durable transport. | Dispatch, sleep, signals, deduplication and workflow storage belong to the selected scheduler and runner. A descriptor does not start a timer. | Trigger a static and a per-user schedule across two replicas. A retry of one occurrence must not send twice. |
| Channels | 038 normalizes ingress. 057 identifies installable platform adapters and web templates. | Webhook signatures, media, proactive delivery, threading, delivery confirmation, reactions and account linking. | Replay the same signed webhook, attempt a cross-room reply and expire an upload. |
| Connections | 057 can invoke a permitted MCP tool directly or prepare an integration project. | OAuth refresh, identity delegation, OpenAPI operation filters and subscriptions. | Test one caller-owned credential and one application credential without sharing grants or logs. |
| Hooks and extensions | Kernel hooks and contribution points run in reviewed framework code. 013 and 028 gate improvements. | Runtime-specific before/after-step hooks, code, browser, media and improvement packages. | Inject a failing observer. Ensure it cannot mutate the gate or publish changes. |
| Sandbox | 054 hosts policy-cleared work. Client isolation is separate. | Image, mounts, snapshots, isolation and network enforcement. | Deny unrepresentable policy. Assert a timeout tears down the remote resource. |
| Client and application | 040 and 058 cover transport, stable routes, formats and cache privacy. 009 and 025 publish machine-readable resources. | Embedded chat templates and framework-specific hooks. | Resume a private conversation on another page without serving its response from public cache. |
| Editor and interoperability | 046 exports artifacts. MCP projection and outbound MCP calls are distinct. | Agent-to-agent and editor protocols need their own authenticated transport bindings. | Negotiate versions, validate identity and reject access to undeclared skills. |
| Operations | 017 runs evals. 050 surfaces logs. Runtime spans record lifecycle. | Hosted traces, session history, cost ledgers and third-party reporters. | Compare real and fixture tool calls. Keep trace attributes free of prompts and tokens. Test retention and export failure. |
| Delivery and deployment | 010 and 049 expose deployment adapters. 043 can supervise a built project or attach to a service. | Auth routes, reverse proxies, callback origins, workflow routing and database migrations. | Drain in-flight callbacks before changing identity, exercise persistent storage and prove new sessions resume. |

## Choosing an operating profile

| Workload | Default choice | Escalate only when needed |
|---|---|---|
| Public documentation | Static projections and exact cache keys from Git facts | Constrained inference for misses. Publish a reviewed template when the same intent repeats. |
| Private application | Authenticated host, private responses and principal-scoped memory | Add durable conversations, approval continuations, external tools and isolated execution separately. |
| Multi-agent service | Explicit orchestration provider and reviewed build project | Add remote callbacks, scheduled work and queue-backed execution once identity, retries and audit are tested. |
| Disconnected installation | Native runtime, local storage and offline fixtures | Direct model or locally hosted endpoint. Keep provider registries off the request path. |

## Provider boundaries

The optional [Eve service provider](https://eve.dev/docs/guides/client) uses the supported client and operator-owned project. Its [self-hosted configuration](https://eve.dev/docs/guides/deployment/self-hosting) can keep workflow data on a persistent volume or use a compatible database world. Filesystem state on ephemeral compute is insufficient. A route bearer must match the service's authentication policy. An operator credential for inspection has broader access than a health check.

The [Vercel AI Gateway](https://vercel.com/docs/ai-gateway), [Sandbox](https://vercel.com/docs/sandbox), [Blob](https://vercel.com/docs/vercel-blob), [Connect](https://vercel.com/docs/connect) and [Workflow](https://vercel.com/docs/workflows) providers occupy different roles. Choosing one does not authorize the rest. Managed OAuth belongs to an integration project. A host may instead resolve named keys directly or use a different credential service. Database-backed workflows, private object stores and local memory each need their own retention policy.

The optional [Vercel Queues](https://vercel.com/docs/queues) provider and the SQLite driver can deliver jobs to a worker. They cannot establish exactly-once effects alone. OIDC is a source of identity, separate from the grant to call a tool. Edge configuration, flags, cache invalidation, image transformation, web analytics, tracing and build output are deployment concerns. Add them through the corresponding host or instrumentation adapter with a fail-closed fallback for policy and a non-blocking fallback for diagnostics. They are not implied by selecting a runtime.

## Compatibility checks for a service upgrade

1. Check the service version and the client together. Use a typed agent configuration, protocol-specific connections and one sandbox definition. A project with old imports or duplicate static and dynamic names must pass its own build before rollout.
2. Keep the public prefix, agent scope and owner stable. Back up workflow state, record retention rules and finish or drain incompatible pending callbacks. Never try an unscoped session lookup to bypass a missing session.
3. Probe health, create a conversation, attach by ID, observe one delivery to settlement, then end it. Test a refused tool call, a paused request, cancellation and reconnection. Record the deployment ID, occurrence ID and outcome separately.
4. For repeatable evaluations, freeze fact revisions and model settings, stub external effects and capture the proposed plan before projection. Add a live test for provider-only behavior. Do not equate fixture coverage with hosted delivery.
5. For a service using the 1.30 adapter, keep experimental harness snapshots asynchronous and lazy. Older synchronous property reads can evaluate unnecessary context. Keep that interface inside the provider. Versioned session events and the interactive client are separate compatibility boundaries.
