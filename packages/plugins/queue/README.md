# @ever-zero/queue

The host can hand off a web rebake or an agent task without selecting a queue vendor in the request handler. A queue accepts job references. A separate authorized worker resolves them and runs the existing agent or durable execution provider. No queue is selected globally.

## Start a local worker

Use the built-in SQLite engine on a persistent filesystem outside the data repo. The host chooses the path and owns the connection. Create one queue per authenticated application, tenant, principal and queue name. Use the same identity in the producing and consuming service. The permission callback must check **the current caller** against that scope and action.

```js
import { Database } from "node:sqlite";
import { sqliteQueue } from "@ever-zero/queue/sqlite";

const db = new Database(workerDatabasePath, { timeout: 5000 });
const queue = sqliteQueue(db, {
  scope: { application: "site", tenant: "north", principal: "scheduler", queue: "jobs" },
  allow: (scope, action) => authorize(currentIdentity(), scope, action),
  retrySeconds: 30,
  maxAttempts: 5,
});

try {
  await queue.publish({ kind: "rebake", ref: "pages:home", key: "revision-4" });
  const result = await queue.poll(async ({ job, operationId }) => {
    // Resolve the reference within this authenticated scope and apply normal policy checks.
    const work = await resolveAuthorizedJob(job);
    if (!work) return "reject";
    await commitOnce(operationId, work);
    return "ack";
  });
  observe(result);
} finally {
  db.close();
}
```

`poll` claims at most one job. Schedule additional polls in the worker and back off on idle or transport errors. The host can replace the queue at construction using the [managed polling adapter](../queue-vercel/README.md). The same worker callback and grants apply.

## Contract

- A job has exactly `kind` (`task` or `rebake`), `ref` and `key`. Scope fields, references and keys use 1–256 ASCII letters, digits or `._:/-`. They are opaque identifiers. Never use a reference directly as a path or URL. Keep secrets, page content, prompts, executable code and session data out of messages.
- Pick a new key for each logical change and reuse it across publish retries. The first accepted operation for a given scope and key wins. The returned `operationId` binds that pair. It conveys no authority or guarantee of completion.
- Authorize publish and consume independently. A poll checks consume access again before calling the handler. The worker receives an untrusted reference and a one-based attempt number. Enforce schema and policy checks before acting on that reference.
- An explicit `ack` records completion. A `retry`, exception or missing decision delays another attempt. The default delay is 30 seconds, configurable from 1 to 3,600 seconds. The default maximum is five attempts, configurable from 1 to 100. A permanent `reject`, exhausted delivery, malformed payload or foreign envelope records a dead letter.
- Polls return `idle`, `ack`, `retry`, `duplicate` or `quarantined`. A transport or journal error rejects the poll. Treat the outcome as unknown and preserve the original operation key.
- Delivery is at least once. Make the effect and its operation ID one atomic transaction in the destination, or pass the ID to an idempotent downstream API. A crash can occur after an external effect and before the queue commits its receipt.

## Storage and recovery

The adapter creates `zero_queue_jobs` and `zero_queue_receipts` in the supplied database. Use a dedicated worker connection in autocommit mode. Claims use single SQL updates and a five-minute lease. No transaction spans asynchronous work. Finish within the lease or dispatch a longer task through a durable runner and acknowledge its accepted start. Another worker can reclaim abandoned work and a stale writer cannot overwrite its successor's receipt.

Read the journal from an authorized operator context. Dead letters contain only a scope digest, operation ID, attempt and reason alongside internal lease metadata.

```sql
SELECT partition, operation, attempt, reason
FROM zero_queue_receipts
WHERE status = 'quarantined';
```

The SQLite tables retain references and final receipts until the operator's retention policy handles them. Keep receipts through the entire replay window. After resolving a failure, authorize a fresh operation with a new key. Keep backups and access policies on the worker database separate from public content. The local adapter uses no account, network or background process.

## Verify

```sh
pnpm --filter @ever-zero/queue... build
pnpm --filter @ever-zero/queue typecheck
pnpm --filter @ever-zero/queue test
```

The offline suite uses real in-memory and file-backed databases. See [spec 061](../../../docs/specs/061-portable-queues/spec.md) and [Node SQLite](https://nodejs.org/api/sqlite.html).

## Scheduled delivery

Use [scoped schedule delivery](../../../docs/specs/061-portable-queues/scheduled-providers.md) to bind a verified occurrence to a saved task or page and a queue with the same scope. The optional `/schedules` entry imports no hosted SDK.

The local worker can also [exchange jobs with a Rust process](../../../docs/specs/061-portable-queues/mixed-workers.md). Keep the shared connection in autocommit mode. Both implementations reject attempts to settle expired leases or deliver a stored key under a different operation ID.
