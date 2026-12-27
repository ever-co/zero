# @ever-zero/plugin-runner-temporal

The **OSS opt-in Temporal durable-execution provider** for Ever Zero (feature
`055-durable-execution-providers`, FR-007a — shipped parallel to the sibling Rivet provider).

Binds `DurableExecutionProviderRef` (`'ever.durable-execution'`) — the framework's swappable durable
JOB/COMPUTE HOST seam — to [Temporal](https://github.com/temporalio/temporal)'s workflow model
(MIT, self-hostable / Temporal Cloud): a long-running Workflow orchestrates a heartbeating Activity
that hosts the actual process (the `0` agent loop + PTY for `kind:'console'`, the re-bake for
`kind:'rebake'`, generic durable `task`s), with durable RESUME from the Event History.

## Selection (opt-in — never a default)

```yaml
# ever.yml
runner: temporal
runners:
  temporal:
    address: temporal.internal.example:7233   # NON-SECRET config
    namespace: ever-prod                      # NON-SECRET
    taskQueue: ever-durable                   # NON-SECRET
    # allowInsecure: true                     # local `temporal server start-dev` (no credential)
```

Then `0 add plugin-runner-temporal` and set the secret **`TEMPORAL_API_KEY`** *by name* (the
Temporal Cloud bearer — or the mTLS cert/key NAMES for self-host-with-TLS). A blank/absent
credential is **absent** (typed not-provisioned), never sent empty; a local no-TLS dev server
needs no credential (`allowInsecure: true`) — but Temporal remains **opt-in** (the creds-free
in-process `process` runner is the zero-config default; the rule is about default SELECTION, not
licensing).

## The workflow → job mapping (and the KEY NUANCE)

| Seam method | Temporal |
|---|---|
| `start(spec)` | `client.workflow.start(everDurableJob, { taskQueue, workflowId, args: [spec] })` |
| `status(id)` | `handle.describe()` → `WorkflowExecutionStatus` → `DurableJobState` (+ `ready`) |
| `attach(id)` | `adaptTemporalToChannel(id, handle, relayPublishUrl)` — see below |
| `end(id, reason)` | `handle.terminate(reason)` (hard) / `handle.cancel()` (graceful, `completed`) |

**Channel-binds-to-relay:** Temporal is a durable ORCHESTRATION/LIFECYCLE engine, **not** a native
byte-stream transport. So the channel's BYTE transport binds to the **host relay**: the Worker
hosting the agent publishes stdout frames to the relay via the channel's OPTIONAL `publishUrl`
(`runners.temporal.relayPublishUrl`), while inbound stdin rides Temporal **Signals**
(`channel.send` → `handle.signal('input', bytes)`; events → `'control'`) and state rides Queries.
This is exactly what the transport-agnostic seam allows — the relay URL is one *binding* of the
channel, never a core seam field (NFR-001).

The `@temporalio/*` SDK is a **structural surface** (`TemporalClientSurface` /
`TemporalWorkflowHandle`) loaded lazily at first use — this package typechecks and tests with the
SDK absent. The Worker runtime + the actual workflow/activity code are the DEPLOYMENT's (spec Out
of Scope): this package is the CLIENT-side provider.

Job output stays `Untrusted<…>` until the §58 policy gate clears it; the channel carries bytes and
never executes them (Constitution P6).

## Scripts

`pnpm build` · `pnpm typecheck` · `pnpm test` (vitest; a FAKE client surface — no live server, no creds).

## Live test (`test/live/temporal.live.test.ts`) — TODO(live)

A REAL `@temporalio/client` workflow round-trip, gated + SKIP-green by default. The client SDK is an
OPTIONAL peer this package deliberately does NOT depend on (structural surface), and the workflow needs
a running Temporal server — so the live leg SKIPS green unless BOTH are present:

- **Env (by name):** `TEMPORAL_API_KEY` (the secret) + the non-secret `TEMPORAL_ADDRESS`
  (the `runners.temporal.address` value), from the local `*.env` credentials folder.
- **Prerequisite (TODO(live)):** install `@temporalio/client` (resolved via the lazy loader) and run a
  Temporal worker hosting the `everDurableJob` workflow on the `ever-durable` task queue.
- **Exercised live:** the REAL provider through the lazy SDK loader (NO injected fake) — `start({kind:'task'})`
  → `status` → `end` (terminate the durable Workflow Execution).
- **Always-run (creds-free):** a configured address + a BLANK `TEMPORAL_API_KEY` (no `allowInsecure`)
  fails `start()` with the typed `DurableNotProvisionedError`.
