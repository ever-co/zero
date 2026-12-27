# @ever-zero/plugin-runner-rivet

The **OSS opt-in Rivet durable-execution provider** for Ever Zero (feature `055-durable-execution-providers`).

Binds `DurableExecutionProviderRef` (`'ever.durable-execution'`) — the framework's swappable durable
JOB/COMPUTE HOST seam — to [Rivet](https://github.com/rivet-dev/rivet)'s actor model (Apache-2.0,
self-hostable), so the hosted agent console (`kind:'console'`), the re-bake jobs (`kind:'rebake'`),
and generic durable tasks (`kind:'task'`) run on a Rivet backend the deployment provisions.

## Selection (opt-in — never a default)

```yaml
# ever.yml
runner: rivet
runners:
  rivet:
    endpoint: rivet.internal.example:8080   # NON-SECRET config (never a credential)
```

Then `0 add plugin-runner-rivet` and set the secret **`RIVET_TOKEN`** *by name* in your
environment / secrets provider. A blank/absent token is treated as **absent** (a typed
not-provisioned error at use) — an empty credential is never sent on the wire. With no `runner:`
selection, the creds-free in-process **`process`** runner stays the zero-config default
(OSS-only-defaults: even an OSS distributed orchestrator is opt-in, because it requires a backend
you provision).

## The actor → job mapping

| Seam method | Rivet |
|---|---|
| `start(spec)` | `actors.getOrCreate(jobId, spec)` — a durable, workflow/queue-backed actor hosts the job body |
| `status(id)` | the actor/workflow `state()` → `DurableJobState` (+ `ready`) |
| `attach(id)` | the actor's bidirectional **WebSocket event stream**, adapted to a transport-agnostic `DurableChannel` via `adaptRivetConnectionToChannel` (a byte/event pipe — **not** a relay URL; an optional hosted `publishUrl` is the only URL binding) |
| `end(id, reason)` | `terminate(reason)` |

The RivetKit SDK is a **structural surface** (`RivetActorSurface`) loaded lazily at first use —
this package typechecks and tests with the SDK absent; a missing SDK reports the same typed
not-provisioned state.

## Platform-consume picture (FR-012 — additive)

The platform's existing hosted `ConsoleRunner` (`start`/`status`/`attach`/`end` + its relay) is
expressible behind this same ref as a `kind:'console'` provider: its `relayUrl` binds onto the
channel's OPTIONAL `publishUrl` at the platform adapter — never a field of the core seam. Nothing
existing is removed; the per-deployment backend selection UI is the hosted platform's (034).

Job output stays `Untrusted<…>` until the §58 policy gate clears it; the adapted channel carries
bytes and never executes them (Constitution P6).

## Scripts

`pnpm build` · `pnpm typecheck` · `pnpm test` (vitest; a FAKE actor surface — no live backend, no creds).

## Live test (`test/live/rivet.live.test.ts`) — TODO(live)

A REAL RivetKit actor round-trip, gated + SKIP-green by default. The RivetKit SDK is an OPTIONAL peer
this package deliberately does NOT depend on (structural surface), and the durable actor needs a
running Rivet endpoint — so the live leg SKIPS green unless BOTH are present:

- **Env (by name):** `RIVET_TOKEN` (the bearer secret) + the non-secret `RIVET_ENDPOINT`
  (the `runners.rivet.endpoint` value), from the local `*.env` credentials folder.
- **Prerequisite (TODO(live)):** install the RivetKit SDK (`rivetkit`, resolved via the lazy loader)
  and point `RIVET_ENDPOINT` at a reachable Rivet backend.
- **Exercised live:** the REAL provider through the lazy SDK loader (NO injected fake) — `start({kind:'task'})`
  → `status` → `attach` (the real WS event stream) → `end` (terminate the actor + its workflow).
- **Always-run (creds-free):** a configured endpoint + a BLANK `RIVET_TOKEN` fails `start()` with the
  typed `DurableNotProvisionedError` (never an empty credential on the wire).
