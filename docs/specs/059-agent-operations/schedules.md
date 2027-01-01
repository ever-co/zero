# Portable scheduled work

A schedule belongs to one application, tenant, principal and source. The application host chooses those values from authenticated state. A site can declare work and retire it. A caller can create and cancel only their own dynamic schedules. A static and a dynamic job may share a name without sharing authority. Keep every message as untrusted data.

## Timing contract

Use UTC epoch milliseconds for clocks, starts, leases and receipts. A one-time job completes after success. An interval first runs at its start and has a minimum period of one second. On success, advance to the first occurrence strictly after completion, skipping missed periods. On failure retain the original due time and occurrence ID.

A calendar accepts five numeric fields with sets, inclusive ranges and positive steps over wildcards or ranges. Sunday accepts 0 or 7. When both day fields are constrained, either may match. An omitted zone uses UTC. A named IANA zone follows the local civil clock. At a spring transition skip nonexistent minutes. At a fall transition use the earlier instant for a repeated minute. For example, a daily 02:30 job in New York skips the spring change date. A daily 01:30 job runs once on the fall change date. Pin compatible time zone data on workers and test regional rule updates before a rollout.

## Ownership and dispatch

1. Store a normalized immutable definition under the SHA-256 digest of the compact JSON array of application, tenant, principal, source and ID strings, encoded in UTF-8. Repeating a definition does not reactivate it. Changing a definition requires a new ID.
2. Select the earliest eligible row by ready time and key and claim it with one atomic update. Limit a tick to 1–100 deliveries and retain its initial cutoff. Do not hold a transaction during external work.
3. Derive the occurrence ID from the compact JSON array containing the key and numeric due instant. Renew before making effects and pass this ID to a queue, ledger or idempotent downstream operation. Recheck current permissions each time. A lease is coordination, never authorization.
4. Only an unexpired lease with the matching token can extend, complete or retry an occurrence. Cancellation fences completion. On worker loss a replacement claims the same due instant with the next attempt number. Persist no provider diagnostic text in the schedule.

The shared SQLite table keeps existing UTC definitions byte compatible. Non-UTC cron rows use a reserved application partition prefixed with U+001F and `zone/v1/`. The prefix cannot occur in an application ID. Legacy UTC-only workers leave those rows unclaimed. The public owner and receipt identity always use the original application. Use one lock-capable local filesystem and a common authoritative clock. Give other deployment topologies their own scheduler provider.

## Management and current authorization

Keep the tick and static controls private. Offer pause and resume only on the dynamic caller handle. Pause clears the lease and blocks dispatch, including completion of a prior attempt. Resume makes the original due instant eligible again without changing its occurrence ID. An overdue job runs once and coalesces missed intervals on successful completion. Cancellation and completed one-time schedules remain terminal.

A host may delegate creator revalidation to the scheduler. Resolve the saved identity against current application, tenant, account and resource policy before each callback. Return a definite denial to skip this occurrence without invoking the dispatcher. The result is `denied` and recurring schedules advance normally. Report an identity outage as an error to retry the same occurrence. Renew after the lookup and before dispatch. If the host handles authorization in its own dispatcher it must make the same checks. Never rely on permissions captured at creation.

## Configure a worker

Choose `0 integrations plan host/schedule/sqlite --host typescript` or `--host rust`. Use `host/schedule/custom` to implement the same contract against another provider. Keep the application clock, authenticated owner, dispatch function and receipt store under application control.

### TypeScript

```ts
import { nativeCadence, sqliteScheduleProvider } from "@ever-zero/runtime-native";

const worker = await sqliteScheduleProvider({
  filename, application: "desk", now: Date.now,
  authorize: ({ scope, id, source }) => directory.mayRun(scope, source, id),
  async dispatch(job) {
    if (!job.renew()) throw new Error("Lease lost");
    await inbox.enqueue(job.scope, job.schedule.id, job.occurrenceId);
  },
});
const schedules = worker.forCaller(currentOwner);
schedules.create({
  id: "opening", message: "Prepare opening summary",
  when: nativeCadence("0 9 * * 1-5", startAt, "America/New_York"),
});
const results = await worker.tick(10);
```

Use a stable start time for declaration retries. The clock driver calls `tick` periodically and closes the worker during shutdown. The caller handle re-resolves its owner for each operation. `list()` returns active cron descriptors. Only expose `entries()` to principals permitted to read the saved message. The application can also dispatch an [approved follow-up](../066-conversation-channels/notices.md) using the occurrence ID and lease check.

### Rust

Enable `ever-zero-agent/schedules` for `Cadence`, `ScheduleProvider`, `ScheduleControl` and `ScheduleLease`. The `sqlite-schedules` feature also provides the shared store. The host supplies a dedicated connection, the clock and the identity directory.

```rust
use ever_zero_agent::schedules::*;

let worker = SqliteScheduler::new(connection, "desk", Options::default())?;
let control = worker.for_caller(verified_owner)?;
control.create(&Schedule {
    id: "opening".into(),
    message: "Prepare opening summary".into(),
    when: Cadence::Cron {
        start_at, cron: "0 9 * * 1-5".into(),
        timezone: Some("America/New_York".into()),
    },
})?;
let results = worker.tick_authorized(10, now_ms, may_run, |job, renew| {
    if renew() && enqueue(job) { Dispatch::Delivered } else { Dispatch::Retry }
})?;
```

Use `claim` and the lease methods for work outside a synchronous tick. Carry the original creator reference and revalidate it before use. A failed authorization lookup must remain distinguishable from a revoked account. Keep creator and tenant identifiers separate from the message and never embed credentials.

### Calendar compatibility

The portable subset uses UTC or case-sensitive IANA region names such as `Asia/Kathmandu`. Use Node 26 with Temporal for named zones. The Rust calendar uses Jiff with bundled zone data. Named calendar years must fit the shared range through year 9999. The [shared cases](./cadence-v1.json) cover jumps, repeated times, fractional offsets and leap years. The optional Eve provider reports the zone declared in its schedule descriptor. Its project owns actual timing and dispatch. A descriptor alone never starts a worker.

Before enabling named calendars, verify time zone rules on every worker, including changes announced after the packaged database release. Exercise a declared job and a caller job with the same ID. Stop one process after admission and verify the replacement uses the same occurrence key before enabling external effects.
