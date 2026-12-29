# Scheduled page refresh with two local workers

Run a real native SQLite schedule, hand the occurrence to a portable job queue, close the producer, and reopen the same file with two independent workers. Both workers poll. One publishes a page and the other finds no remaining work. The example uses no account, network, model or background daemon.

## Run

From the repository root with Node 26.15.1 or later and workspace dependencies installed, build the packages and start the example.

```sh
pnpm --filter @ever-zero-example/scheduled-queue... build
pnpm --filter @ever-zero-example/scheduled-queue start
```

Look for one `ack`, one `idle`, the generated home page and the path of a fresh SQLite file under the operating system's temporary directory. Each run uses a separate file. The durable effect in this example is a committed local page version. It does not publish to a live site.

## What survives a restart

1. The host declares one reviewed static refresh and calls the [native scheduler](../../packages/plugins/runtime-native/README.md) through `tick()`. A tick operates across an application and belongs only to a trusted worker.
2. The dispatcher checks the owner, source and schedule ID, renews its lease, stores the occurrence binding, and publishes a `rebake` job. Retries reuse the occurrence ID as the queue key. Schedule text never becomes a prompt or command. A delivered tick means the handoff was accepted. The page can still be pending.
3. A worker polls the [portable queue](../../packages/plugins/queue/README.md) for a single authorized application, tenant and principal. A job must match that owner's pending occurrence and the fixed page reference. A worker retries if the scheduler has yet to confirm handoff.
4. The worker renders outside a write transaction. Before committing, it rechecks the live grant and the scheduler's retirement state. A newer attempt fences the old one. A newer page version wins even if an earlier render finishes last. Superseded and retired work records a disposition without storing the discarded page.
5. The occurrence row stores the operation ID, attempt and committed effect. If queue acknowledgement is lost, the next worker recognizes the committed version and acknowledges it without running the renderer again.

The demonstration binds a single local identity. An application must derive each scope from authenticated context and check its current grants. Use a dedicated scheduler application for the reviewed schedule. Keep the queue, scheduler and page tables in one persistent SQLite file so the final write lock serializes retirement and publication. Keep the renderer free of effects. For a remote sink, enforce the operation ID and ordering at the sink itself.

A production host schedules ticks and polls with backoff, handles dead letters and reconciles abandoned pending rows. This example deliberately runs one bounded cycle.

## Verify the failure cases

```sh
pnpm --filter @ever-zero-example/scheduled-queue typecheck
pnpm --filter @ever-zero-example/scheduled-queue test
```

The suite uses independent database connections. It tests restart after enqueue, lease loss before handoff confirmation, isolation across owners, a forged reference, out-of-order completion, a lease takeover, lost acknowledgement, retirement and grant revocation during rendering. See [spec 061](../../docs/specs/061-portable-queues/spec.md).
