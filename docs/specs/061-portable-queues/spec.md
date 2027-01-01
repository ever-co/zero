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

See the local worker guide in `packages/plugins/queue/README.md` and the managed polling guide in `packages/plugins/queue-vercel/README.md`.

## Native scheduler integration

**FR-007** Compose the native SQLite scheduler (059 FR-004) with the public queue contract in a runnable host in `examples/scheduled-queue`. Bind application, tenant and principal to a trusted resolver. The scheduler may dispatch only a reviewed static page refresh. Keep untrusted schedule text out of queue jobs. Renew the lease before publishing and reuse the occurrence ID on every retry. A delivered tick means durable handoff. The page may still be pending.

**FR-008** Resolve each queued reference against durable occurrence data for that same owner. Recheck authorization and retirement after rendering. Commit each page version once per occurrence and operation. A late older version must never displace a newer one. A redelivery after lost acknowledgement must observe the existing effect. Keep asynchronous work outside SQLite write transactions.

**Acceptance** Close all producer connections after enqueue, reopen the file with two independent workers and observe exactly one page update. Run overlapping occurrences out of order. Exercise retirement mid-render, another tenant with an identical schedule ID, forged work and an expired worker racing a replacement. No cloud account, separate server or model credentials are required.

## Scheduled queue providers

**FR-009** Bind the [managed schedule contract](./scheduled-providers.md) to a current caller and one queue. Support calendar creation, inspection, listing, edits, pause, reactivation, immediate invocation and retirement. Keep the provider, credential, namespace and topic under host control. Recheck ownership before every remote mutation. Never replay an unconfirmed write automatically.

**FR-010** Accept a verified schedule occurrence only on the approved queue, with a matching saved identity and current creator authorization. Resolve the queue job from host state. Derive a stable operation key from the scoped schedule and execution identity, independent of delivery attempt. Prove replay with a durable local consumer.

## Mixed worker queues

**FR-011** Offer opt-in Rust queue and scheduled route interfaces with the same scope, reference validation, occurrence keys and operation IDs as TypeScript. Keep the queue independent of any schedule SDK. Recheck the approved route and the queue grant separately. Support a host-supplied transport and a local SQLite implementation without a service account.

**FR-012** Allow either worker language to publish, claim, retry, quarantine and settle the same file-backed job. Share both queue and receipt tables. Bound delivery attempts and retry delays. An expired holder must fail even if another worker has completed the operation. Preserve a final receipt through a lost acknowledgement.

**Acceptance** Follow the [mixed worker plan](./mixed-workers.md). Use real processes, close and reopen stores and test both directions without a live deployment.
