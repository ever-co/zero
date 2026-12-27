# Quickstart — Pluggable durable execution (`DurableExecutionProviderRef`)

How a developer exercises the durable-execution seam once it is built. Steps 1–3 are fully creds-free
(the local `process` default); steps 4–6 show the opt-in Rivet selection, the fail-loud guard, and the
048 status surface. CLI verbs use the `0` binary. Nothing here requires a live backend or credentials
for the default path.

---

## 1. Run a durable console job on the creds-free `process` default (FR-006 · scenario 1)

With no `runner:` in `ever.yml`, the local in-process `process` runner wins `DurableExecutionProviderRef`
and hosts the agent console IN-PROCESS — zero credentials.

```bash
# A code-free data repo, no runner: selection anywhere.
0 ui
# the dashboard's console runs the `0` agent loop in-process; no relay, no env.
```

**Verify:**
- The console streams locally with NO `RIVET_TOKEN` / `TRIGGER_SECRET_KEY` / `CONSOLE_RELAY_URL` set.
- The resolved provider's `runner` is `process` and `DEFAULT_DURABLE_RUNNER === 'process'`.
- `attach()` returns an in-process pipe whose `publishUrl` is `undefined` (no socket).

## 2. Start a re-bake and a generic task on the same default (FR-002 · scenario 3)

The same provider hosts every `kind` it advertises — the seam is generalized beyond the console. Jobs are
started through the booted seam handle `ResolvedRuntime.durable` (`DurableRegistry`), NOT through a CLI
flag: the shipped `0 build` has no `--rebake` flag and there is no `0 run` verb. Drive the seam
programmatically (the shape `packages/runtime/test/process-runner.test.ts` exercises):

```ts
// resolved.durable is the booted DurableRegistry off ResolvedRuntime (kernel-bridge injects the
// creds-free `process` provider when no runner: is selected).
const rebake = await resolved.durable.start({ kind: 'rebake', payload: { /* 031 re-bake spec */ } });
const task = await resolved.durable.start({ kind: 'task', payload: { name: 'my-task' } });
```

**Verify:**
- `provider.kinds` includes `console`, `rebake`, and `task`; `durable.start(spec)` returns a `DurableJobHandle`.
- A re-bake runs as a durable job, NOT on the request hot path (cache-first preserved, Principle 4).
- Starting a `kind` not in `provider.kinds` throws the typed `UnsupportedDurableJobKindError` (no silent no-op).

> Honest scope (055 DEFERRED — see `packages/kernel/src/registry/durable-registry.ts` and
> spec.md/tasks.md): the seam is BOOTED and resolves a winner, but no in-repo OSS caller yet drives
> `start`/`attach`/`end` — the `0 ui` console still uses its own PTY spawner and the 031 re-bake path
> does not yet enqueue a `kind:'rebake'` job. The first real consumer is the hosted platform's wrap. So
> selecting `runner: rivet`/`temporal` resolves the winner but changes nothing observable in the OSS
> CLI until that consumer lands; the seam API above is what the platform wrap and tests drive today.

## 3. Round-trip bytes and events over the in-process channel (FR-007 · scenario 4)

The channel is a bidirectional byte/event pipe — not a relay URL.

```bash
# Attach to a running job and drive its bidirectional stream from the console island.
0 ui            # the browser island calls attach(id) → DurableChannel; send/onMessage round-trip
```

**Verify:**
- `channel.send({ kind:'bytes', data })` (stdin) and `channel.send({ kind:'event', name:'resize', data })` both reach the job.
- `channel.onMessage(...)` yields downlink `bytes` (stdout) and `event` messages; `onClose(reason)` fires once.
- No core field is a relay URL except the OPTIONAL `publishUrl`, which is `undefined` for the local pipe.

## 4. Switch to the opt-in Rivet backend (FR-005, FR-007 · scenario 2)

Select Rivet declaratively; set its token by NAME; install the plugin. No value ever lands in `ever.yml`.

```yaml
# ever.yml — declarative selection only (secrets by name)
runner: rivet
runners:
  rivet:
    endpoint: https://rivet.internal.example   # non-secret config
```

```bash
export RIVET_TOKEN=...        # the SECRET, by NAME in the environment — never in ever.yml
# the endpoint is NON-SECRET config — it lives in ever.yml (runners.rivet.endpoint), not a secret env var
0 add plugin-runner-rivet     # resolves through @ever-zero/catalog, least-privilege grant
0 ui                          # durable jobs now run on Rivet's actor model
```

**Verify:**
- The resolved provider's `runner` is `rivet`; the `process` default has stepped aside (one winner).
- `start`→`actor.getOrCreate+connect`, `status`→actor/workflow state, `attach`→the actor's WS stream as a `DurableChannel`, `end`→`terminate`.
- The Rivet manifest shows `provides:['ever.durable-execution']`, `selectionKey:'runner'`, `selectionId:'rivet'`, `needs.secrets:['RIVET_TOKEN']` (the bearer credential, by name), and the non-secret endpoint as a `needs.net` host / `ever.yml` `runners.rivet.endpoint` option (not a secret); `RIVET_TOKEN` never appears in `ever.yml` or logs.

## 4b. Switch to the opt-in Temporal backend (FR-007a, FR-008 · scenario 13)

Select Temporal declaratively; set its address/namespace as NON-SECRET config and its credential by NAME;
install the plugin. Temporal is MIT OSS but opt-in. The channel's byte transport binds to the platform
relay (Temporal is a durable orchestration engine, not a native byte stream).

```yaml
# ever.yml — declarative selection only (secrets by name)
runner: temporal
runners:
  temporal:
    address: temporal.internal.example:7233   # non-secret config (TEMPORAL_ADDRESS — host:port)
    namespace: ever-prod                       # non-secret config (TEMPORAL_NAMESPACE)
    taskQueue: ever-durable                     # non-secret config (the Worker's Task Queue)
```

```bash
export TEMPORAL_API_KEY=...    # the SECRET, by NAME (Temporal Cloud bearer) — never in ever.yml
# self-host-with-TLS instead lists the mTLS cert/key by NAME; a local `temporal server start-dev` needs none
# the address/namespace/taskQueue are NON-SECRET config — they live in ever.yml, not secret env vars
0 add plugin-runner-temporal   # resolves through @ever-zero/catalog, least-privilege grant
0 ui                           # durable jobs now run as Temporal Workflows
```

**Verify:**
- The resolved provider's `runner` is `temporal`; the `process` default has stepped aside (one winner).
- A `console`/`rebake` job starts as a durable Workflow (`client.workflow.start`, `starting` → `running`); `status`→`handle.describe()`→a `WorkflowExecutionStatus`; `end`→`handle.terminate`/`handle.cancel`.
- `attach(id)` returns a `DurableChannel` whose byte transport is BOUND TO THE PLATFORM RELAY (`publishUrl` = the relay publish endpoint), while uplink `send` (stdin/control) rides Temporal SIGNALS (`handle.signal('input', …)`) — the relay URL is the channel's optional `publishUrl`, never a core field.
- The Temporal manifest shows `provides:['ever.durable-execution']`, `selectionKey:'runner'`, `selectionId:'temporal'`, `needs.secrets:['TEMPORAL_API_KEY']` (the credential, by name), and the non-secret address/namespace/taskQueue as a `needs.net` host / `ever.yml` `runners.temporal.*` options (not secrets); `TEMPORAL_API_KEY` never appears in `ever.yml` or logs, and a blank credential is treated as absent (never sent empty).

## 5. Point `runner:` at a missing plugin → fail loud (FR-014 · scenario 9)

```yaml
runner: nonesuch     # but @ever-zero/plugin-runner-nonesuch is NOT installed
```

```bash
0 ui
# boot fails with a clear, typed selection error naming the missing plugin — NOT a silent process fallback.
```

**Verify:**
- The error names `@ever-zero/plugin-runner-nonesuch` and is distinct from a resolution-time not-provisioned error.
- The kernel does NOT silently fall back to the `process` default (CL-1 shipped default: hard-fail).

## 6. Read the active runner on the 048 "Durable runner" status page (FR-013 · scenario 12)

```bash
0 ui            # navigate to Project ▸ Durable runner
```

**Verify:**
- The page (contributed via 048's `UiSurfacePoint`, `tier:'cached'`) resolves the provider through `PageContext.resolve(DurableExecutionProviderRef)` and shows a value-free `DurableRunnerStatus` (runner token + supported kinds + `credsFree` flag + a non-secret endpoint label).
- With no provider bound (`ctx.resolve(...)` undefined) it renders 048's honest empty state (`table.emptyText` "no durable backend resolved — `process` default in use"), never a hard "not provisioned" error and never a secret value.
- `GET /_ever/api/v1/pages` lists the page with its `plugin` attribution.

---

## Acceptance trace

| Step | FR(s) | Spec scenario |
|---|---|---|
| 1 | FR-001, FR-006 | 1 |
| 2 | FR-002, FR-009 | 3, 11 |
| 3 | FR-007, NFR-001 | 4 |
| 4 | FR-005, FR-007, FR-008, FR-011 | 2, 8 |
| 4b | FR-007a, FR-008, NFR-001, NFR-006 | 13 |
| 5 | FR-014 | 9 |
| 6 | FR-013 | 12 |

Cross-cutting, asserted throughout: the `process` default is creds-free OSS and never auto-replaced
(FR-006/NFR-005); secrets by name, never values (NFR-006); the channel is a byte/event pipe, never a
core relay URL (NFR-001); job output stays `Untrusted` until §58 (FR-011); 055 stays orthogonal to 035
(a hosted session/schedule rides 055 as `kind:'task'`) (FR-009).
