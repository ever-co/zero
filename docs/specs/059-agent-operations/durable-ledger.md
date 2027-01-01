# Durable private action receipts

An authenticated action can use a shared SQLite ledger to survive a restart and
avoid a second mutation across workers. Use one private file per application and
environment on a host with reliable SQLite file locking. All workers must use the
same clock convention, capacity, retention and invalidation lease. Separate file
copies do not coordinate writes.

## Host contract

Open `await createSqliteActionLedger({ filename })` once per worker. Pass the
result as `ledger` to `createConversationAction` or `createServerAction`. Bind
conversation actions to a stable, server-owned `binding` and rotate it whenever
the underlying authorized session or provider changes. Apply authentication,
authorization, origin, CSRF and input checks on every request, including replay.
Drain active requests before calling `ledger.close()`.

The database stores digests of the exact scope and request fingerprint, a random
reservation ID, state, timing and the bounded private response. Keep credentials,
headers, prompts and raw provider events out of response records. Response bodies
may contain confidential conversation text. Place the file outside the facts tree
and public caches. The host manages access, encryption, backups and physical
erasure. Expiry is logical. Reclaim expired receipts on admission.

## State transitions

1. Atomically reserve a new scope before executing any mutation. A mismatched
   fingerprint returns 409. A matching request awaiting completion returns
   503 `mutation-pending`. No database transaction spans an external callback.
2. Persist the outcome before attempting invalidation. An exception or an invalid
   response becomes 500 `mutation-indeterminate` and requires invalidation.
   A failed or concurrently running invalidation returns 503
   `invalidation-pending`. An authorized retry with the same scope and payload can
   repeat only invalidation. An expired invalidation lease can be claimed by
   another worker. A stale completion cannot replace its result.
3. Replay the settled status and body until the retention window ends. Neither
   replay nor a conflicting request extends this window. A key can be admitted as
   new after expiry. Independently deduplicate business effects by operation key
   over their full lifetime.
4. Never evict outstanding work for capacity. Defaults are 256 entries, 65,536
   UTF-8 bytes per response, 15 minutes of retention after settlement and a
   60-second invalidation lease. A full ledger returns 503 `receipt-capacity`.
   Invalidation must be safe to repeat. A blocked mutation requires host review.

## Recovery after an interrupted mutation

A missing result cannot establish whether a backend committed. A mutation
reservation has no automatic takeover. Keep an authorized private journal with
the original scope and fingerprint from `ActionLedger.run`, application binding
and [accepted receipt](./recovery.md). Keep this journal out of logs. The ledger
cannot atomically commit a remote effect and its local receipt.

After stopping the original worker, a trusted operator can use
`ledger.inspect({ scope, fingerprint })` to obtain the outstanding reservation.
Verify the backend's outcome or recover the original settled reply using the
private journal. Call `ledger.reconcile(key, reservation, { status, body })`
with that verified result. Omitting the result records
`mutation-indeterminate`. A stale reservation returns false. The next authorized
retry performs invalidation and replays the saved outcome. Never expose inspection
or reconciliation as client actions or use an unverified caller-provided result.

## Acceptance checks

Exercise two independent connections and reopening a file. Verify one mutation,
conflict and scope isolation, bounded results and capacity, interrupted execution,
stale writer rejection, failed and expired invalidation, recovery after restart,
and a private conversation action that rechecks access on replay.

The optional [Rust storage adapter](./portable-receipts.md) can coordinate the same receipt file across local application workers. Each host authenticates the request and owns its HTTP response headers.
