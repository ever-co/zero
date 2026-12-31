# Running two worker languages

A site rebuild can be requested by a TypeScript calendar consumer and completed in Rust. A Rust worker can also enqueue a private agent task for a TypeScript consumer. Both workers keep the same application, tenant, principal and queue name. Use the same persistent SQLite database on a machine that supports locking. Require a host-owned grant to publish or consume. No permission transfers with a job.

## Storage contract

1. Hash the compact UTF-8 JSON string array of `queue-v1`, application, tenant, principal and queue with SHA-256. Encode the digest as lower-case hexadecimal. Derive a job operation the same way using `operation`, that partition and the idempotency key. A key belongs to a single logical effect.
2. Store the scoped partition, operation and version 1 body in `zero_queue_jobs`. Use a unique row per partition and operation. Store only a kind, private resource reference and key in the job. Restrict identifiers to the shared ASCII vocabulary. Reject unknown fields and payloads over 4096 bytes.
3. Claim one ready job by availability and row ID. Increment the attempt and fence this lease with an independent random token. Claim the correlated `zero_queue_receipts` row before running any effect. Busy receipts defer delivery. Terminal receipts suppress repeated work. Quarantine permanent failures under a reason code with no message body.
4. Commit a receipt before acknowledging the queue. Each lease lasts 300 seconds. Compare expiry and token on both writes. A retry releases the receipt and delays queue availability. A worker crash leaves bounded leases. No lock spans application code. The sink remains responsible for deduplicating by operation ID even if the worker crashes before writing a receipt.

## Verification plan

Use the portable interface first, then enable file storage. Test denial before schema initialization, independently revoked consume authority, a changed schedule binding, duplicate publication, malformed envelopes, exhaustion and concurrent polls. In a separate process, publish a scheduled job, let the other host retry and resume after the delay. Reverse direction. Force a worker past both leases, let the other host take over and confirm stale settlement fails. Simulate an interrupted acknowledgement and confirm a final receipt prevents the handler from running again.

## Rust application

Select the `queues` feature on `ever-zero-agent` to implement `JobQueue` or to admit an authenticated occurrence with `ScheduledRoute::admit`. Select `sqlite-queues` for local SQLite delivery. These switches are independent of session storage and the native timer. Keep the connection in autocommit mode. A worker can consume a private task or a page rebuild with the same polling contract.

```rust
use ever_zero_agent::queues::{Access, Decision, JobQueue, Kind, Options, Scope, SqliteQueue};

let scope = Scope {
    application: "desk", tenant: "north", principal: "reader", queue: "refresh",
};
let permit = |s: Scope<'_>, action: Access| {
    action == Access::Consume && host.can_consume(s)
};
let queue = SqliteQueue::new(&db, scope, Options::default(), &permit)?;
let outcome = queue.poll(&mut |delivery| {
    if delivery.job.kind != Kind::Rebake || delivery.job.reference != "page:home" {
        return Decision::Reject;
    }
    match host.refresh_once_if_authorized(scope, &delivery.operation_id) {
        Ok(true) => Decision::Ack,
        Ok(false) => Decision::Reject,
        Err(_) => Decision::Retry,
    }
})?;
```

Here `host` and `db` belong to the application. The callback checks current authority and returns success only after committing the idempotent update. Translate temporary failures to `Retry`. A process exit or panic leaves claimed work pending until its lease expires. Keep work below the lease duration or atomically hand off a durable effect before acknowledging. The default allows five attempts and delays retries by 30 seconds.

## Reproduce the handoff

From the repository root with the workspace installed, run the focused suite. It starts Node workers, uses a temporary database and exercises both producer orders. A retry or acknowledged delivery uses the same operation ID regardless of the host.

```sh
pnpm --filter @ever-zero/queue... build
pnpm --filter @ever-zero/queue test
cargo test --locked --manifest-path rust/agent/Cargo.toml --features queues --test queues
cargo test --locked --manifest-path rust/agent/Cargo.toml --features sqlite-queues --test queues -- --include-ignored
```

For a hosted clock, let the [schedule adapter](./scheduled-providers.md) admit verified occurrences to the application queue. Sharing the database requires a common persistent filesystem with reliable SQLite locking. On separate machines choose a shared transport and journal instead.
