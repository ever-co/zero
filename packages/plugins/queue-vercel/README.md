# @ever-zero/plugin-queue-vercel

Optional managed transport for the [portable queue contract](../queue/README.md). It uses the public polling client from `@vercel/queue`. Application workers keep the same `publish` and `poll` calls as the SQLite provider.

## Bind a worker

Install this package and `@ever-zero/queue` in the host. Configure an explicit region and grant outbound access to that regional queue service only. The package lists the provider domain pattern for discovery. Resolve it to the selected host, for example `iad1.vercel-queue.com` for `iad1`, when setting network policy. Resolve the named identity from the host at each operation. The adapter rejects blank credentials and a local broker override. It never accepts a destination from a job.

```ts
import { vercelQueue } from "@ever-zero/plugin-queue-vercel";
import { sqliteJournal } from "@ever-zero/queue/sqlite";

const queue = vercelQueue({
  scope: trustedWorkerScope,
  allow: (scope, action) => authorize(currentIdentity(), scope, action),
  maxAttempts: 5,
  retrySeconds: 30,
}, {
  region: "iad1",
  secret: name => hostSecrets.resolve(name), // VERCEL_OIDC_TOKEN
  journal: sqliteJournal(persistentWorkerDatabase),
});

const receipt = await queue.publish({
  kind: "task", ref: "session:42", key: "session-42-turn-9",
});
const status = await queue.poll(authorizedWorker);
```

All workers for a scope must use the same project, environment, region and durable receipt journal. The client opts out of deployment pinning. This example assumes a persistent worker database on one host. Never use an in-memory database or per-instance ephemeral filesystem as a shared production journal. For workers on different hosts, supply a shared transactional implementation of `DeliveryJournal`.

## Delivery semantics

- A scope maps to a digest-based topic and one logical consumer group. Each poll requests a single message from the earliest available cursor. No inbound callback or deployment route is required. The application schedules polls and backs off on idle and transient errors.
- Each send uses the scoped operation ID for publish idempotency and seven days of retention. Acceptance can be deferred. The portable receipt carries a stable operation ID even when no immediate broker ID exists. Reuse the same key after an uncertain publish.
- The adapter requests a five-minute visibility timeout. The SDK can extend its transport lease. The supplied SQLite journal has a separate five-minute limit. Keep effects shorter or hand off a durable job. Retry requests use the SDK visibility change. If a visibility update fails, redelivery can occur after the old lease expires.
- The client uses a byte transport so invalid JSON reaches the same bounded decoder as local jobs. A malformed, foreign, rejected or exhausted delivery becomes a content-free dead letter. Only after a durable disposition does the adapter return successfully to acknowledge the broker message. A receipt failure leaves the message unacknowledged.
- Implement `journal.once` as an atomic claim on the partition and operation ID. A concurrent live claim returns `retry`. A final receipt returns `duplicate`. Fence stale lease holders, persist a quarantine reason before returning and never swallow persistence errors. Preserve receipts across the entire replay window. Make the worker's effects idempotent independently of the journal.

See [queue concepts](https://vercel.com/docs/queues/concepts), [polling](https://vercel.com/docs/queues/poll-mode) and the [JavaScript SDK](https://vercel.com/docs/queues/sdk).

## Verify offline

```sh
pnpm --filter @ever-zero/plugin-queue-vercel... build
pnpm --filter @ever-zero/plugin-queue-vercel typecheck
pnpm --filter @ever-zero/plugin-queue-vercel test
```

Tests run the installed SDK against intercepted HTTP responses, including multipart deliveries, lease changes and acknowledgements. They use a real SQLite journal. No hosted account, remote queue or live deployment is exercised.

## Managed calendars

The optional [schedule adapter](../../../docs/specs/061-portable-queues/scheduled-providers.md) uses `@vercel/schedules` through the separate `/schedules` entry. Ordinary polling needs no calendar credential or access to `vercel-schedules.com`. Use a dedicated authenticated schedule topic and route approved occurrences to a scoped application queue.
