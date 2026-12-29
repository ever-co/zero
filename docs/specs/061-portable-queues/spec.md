# 061 · Portable job queues

An authenticated producer can hand off a web rebake or agent task by reference. An authorized worker can claim it later, independently of request latency and provider choice. The queue delivers a request for work. Existing agent and durable execution providers retain responsibility for doing that work.

## Requirements

- **FR-001** Bind a queue instance to an application, tenant, principal and queue name supplied by the host. Require an explicit, live permission check separately for publish and consume. Deny missing or invalid grants before any queue operation. Never derive a destination, endpoint, credential or tenant from a message.
- **FR-002** Accept only versioned, bounded job references and stable idempotency keys. Reject arbitrary fields. Bind both storage and wire envelopes to a collision-resistant digest of the complete scope. Workers receive untrusted references. Recheck access when resolving the referenced resource.
- **FR-003** Reserve one delivery at a time. Return an explicit acknowledgement only after the handler has committed its effect. Handler exceptions and missing decisions must retry. Bound retries, distinguish permanent rejection and isolate malformed, foreign and exhausted deliveries. Persist a content-free dead letter before acknowledging a poison delivery.
- **FR-004** Suppress duplicate publishes and completed deliveries. A durable receipt journal must claim atomically across competing consumers, expire abandoned leases, fence stale writers and record final dispositions before transport acknowledgement. A sink must still deduplicate by the scoped operation ID across crashes between its own effect and the receipt.
- **FR-005** Provide a local SQLite implementation with a host-owned connection, file-backed restarts and no network or credential requirements. Provide an optional managed polling adapter with explicit region, named credential, single-message leases, publish idempotency and delayed retries. No automatic provider fallback, public route, background daemon or SDK dependency in the portable package.
- **FR-006** Verify scope isolation, revocation, poisoned payloads, duplicate suppression, concurrent processing, stale leases, retry exhaustion, restarts and provider failures without a remote account. Exercise the installed SDK against intercepted responses.

## Boundaries

Workers poll explicitly. Each scope has one logical consumer group. Delivery is at least once. Ordering, fan-out, cross-region failover and automatic pruning are outside this contract. The host owns authentication, secret rotation, storage retention, schema migrations and idempotent downstream execution. Queueing alone never clears the policy gate or publishes a result.

See the [local worker guide](../../../packages/plugins/queue/README.md) and [managed polling guide](../../../packages/plugins/queue-vercel/README.md).
