# Data Model — Pluggable durable execution (`DurableExecutionProviderRef`)

The entities the durable-execution seam introduces, as TS interfaces with validation rules. The
authoritative copies live in `contracts/durable-execution-seam.ts` (core) and
`contracts/runner-rivet.ts` (the Rivet integration). All types are vendor-neutral in the core;
backend names appear ONLY in the Rivet section / the documented mappings. Nothing is removed — every
entity EXTENDS the existing seam family (the platform `ConsoleRunner`, 035's `AgentRuntime`, the
server-sandbox seam stay intact).

---

## Entity: DurableExecutionProvider

The swappable durable JOB/COMPUTE HOST. Exactly one wins `DurableExecutionProviderRef` per environment;
the creds-free local `process` runner wins by default.

```ts
type DurableJobKind = 'console' | 'rebake' | 'task' | (string & {});
// GENERIC OPEN UNION: names ONLY the creds-free NATIVE default; opt-in tokens live in the
// provider-mapping sections below, never in the core entity (mirrors contracts/durable-execution-seam.ts).
type DurableRunnerToken = 'process' | (string & {});

interface DurableExecutionProvider {
  readonly runner: DurableRunnerToken;        // a token, NOT a hard-wired vendor (NFR-005)
  readonly kinds: readonly DurableJobKind[];  // honestly advertised; unsupported kind reported, never faked (FR-002)
  start(spec: DurableJobSpec): Promise<DurableJobHandle>;   // provision/reuse → `starting` (FR-003/FR-005)
  status(id: string): Promise<DurableJobHandle>;            // bookkeeping only (FR-004)
  attach(id: string): Promise<DurableChannel>;              // byte/event pipe, NOT a relay URL (FR-007)
  end(id: string, reason: DurableEndedReason): Promise<void>; // idempotent (FR-004)
}
```

**Validation rules:** `runner` is non-empty. `kinds` is non-empty and every started `spec.kind` must be
in `kinds` (else the provider reports the unsupported kind honestly). `attach` MUST NOT be called for a
job whose handle is not `ready`. Output obtained through the channel stays `Untrusted` until §58
(FR-011). The provider depends on no other backend; the core never depends on a provider plugin
(NFR-005).

---

## Entity: DurableJobSpec

What a caller hands a provider to START a durable job. Addresses/handles only.

```ts
interface DataRepoRef {                       // the user's OWN repo, BY REFERENCE (P1, NFR-004)
  readonly host: 'github' | 'gitlab' | 'generic' | (string & {});
  readonly owner: string;
  readonly name: string;
}
interface DurableJobSpec {
  readonly kind: DurableJobKind;              // generalized beyond the console (FR-002)
  readonly ref: string;                       // project/job ref (opaque to the core)
  readonly payload?: Readonly<Record<string, unknown>>; // content-free params; NO secret value, NO content (NFR-006)
  readonly dataRepo?: DataRepoRef;            // read by reference; never copied / written back (NFR-003/NFR-004)
}
```

**Validation rules:** `payload` MUST NOT carry a secret VALUE or project CONTENT (the existing
secret-value guard rejecting `:`/`=` smuggled into a secrets list still holds). `dataRepo` is a
pointer; the provider clones/reads it but copies nothing into the host and commits nothing back (P1).
For a hosted 035 session/schedule, `kind:'task'` and `payload` carries the session/schedule ref
(FR-009).

---

## Entity: DurableJobHandle

Content-free lifecycle bookkeeping.

```ts
type DurableJobState = 'starting' | 'running' | 'ended';
type DurableEndedReason = 'completed' | 'crashed' | 'closed';

interface DurableJobHandle {
  readonly id: string;                        // the SAME id a viewer attaches on (channel-id match)
  readonly runner: DurableRunnerToken;
  readonly ready: boolean;                    // gates attach (FR-005)
  readonly state: DurableJobState;
  readonly endedReason?: DurableEndedReason;  // required iff state === 'ended'
}
```

**Validation rules:** `endedReason` present iff `state === 'ended'`. No project content / no stream
bytes cross the handle (they ride the channel). A job that ends only because a request/HTTP call timed
out is a defect — `state` reports `running`/`starting` across request boundaries; `ended` requires an
explicit `end` or a real terminal job state (NFR-007).

---

## Entity: DurableChannel + DurableMessage

The bidirectional byte/event pipe — NOT a relay URL.

```ts
type DurableMessage =
  | { readonly kind: 'bytes'; readonly data: Uint8Array }
  | { readonly kind: 'event'; readonly name: string; readonly data?: Readonly<Record<string, unknown>> };

interface DurableChannel {
  readonly id: string;                        // channel-id match with DurableJobHandle.id
  readonly bidirectional: true;
  send(data: DurableMessage): void;           // uplink (stdin, resize, control event)
  onMessage(listener: (msg: DurableMessage) => void): () => void;  // downlink; returns unsubscribe
  onClose(listener: (reason: DurableEndedReason) => void): () => void; // fires once; returns unsubscribe
  readonly publishUrl?: string;               // OPTIONAL hosted publish leg; local default omits it (NFR-001)
}
```

**Validation rules:** No field is a relay URL except the OPTIONAL `publishUrl`. The local `process`
default's `publishUrl` is `undefined` (in-process pipe). A hosted provider maps the channel onto its
own transport (the platform relay's `POST <relay>/<id>/publish` + `wss://<relay>/<id>` legs); the
platform's `relayUrl` binds via `publishUrl`, never widens the core seam (FR-007, NFR-001). The channel
NEVER executes received bytes (P6).

---

## Entity: DurableRunnerStatus (the 048 status page model)

A value-free descriptor of the ACTIVE backend, for the contributed "Durable runner" page.

```ts
interface DurableRunnerStatus {
  readonly runner: DurableRunnerToken;        // the genericized open union — e.g. 'process', or an opt-in provider's own token
  readonly credsFree: boolean;                // true for the 'process' default
  readonly kinds: readonly DurableJobKind[];
  readonly endpointLabel?: string;            // non-secret label ('in-process' or a host); NEVER a credential
}
```

**Validation rules:** Carries NO secret value and NO endpoint credential (NFR-006). The page resolves
its provider via 048's `PageContext.resolve(DurableExecutionProviderRef)` / `PageDataResolver`; when
the ref is unbound (`ctx.resolve(...)` is `undefined`) the page renders 048's honest empty state
(`table.emptyText`), never a hard "not provisioned" error (FR-013, 048 FR-032). The page declares
`tier: 'cached'` and uses ONLY existing catalog kinds + the five 048-added kinds — which 048 FR-012
defines as exactly `nav`, `table`, `key-value`, `log-stream`, and `metric` (the shared 049–053
vocabulary). The "Durable runner" page uses only `nav` (its sidebar entry), `key-value` (runner token
+ creds-free flag + endpoint label), and `table` (the supported `kinds`, plus the `emptyText` empty
state) — a strict subset of those five; it introduces NO new kind (FR-013, 048 FR-012). A test
(T019/T033) asserts the page's `RenderedView` nodes are drawn only from `NODE_KINDS` (existing +
those five), so the constraint is concrete and checkable.

---

## Entity: DurableRunnerSelection (the `ever.yml runner:` block)

```ts
interface DurableRunnerSelection {
  readonly token: string;                     // e.g. '@ever-zero/plugin-runner-<x>' | '<x>' (a provider's own token; named ones in the mappings below)
  readonly options?: Readonly<Record<string, unknown>>; // non-secret runner options (endpoint host, queue name)
}
```

**Validation rules:** Declarative `ever.yml` only (never `ever.config.ts`). `options` carries no secret
value — secrets are referenced by NAME in the plugin manifest's `needs.secrets`. Omit `runner:` → the
creds-free `process` default wins (FR-006/FR-010).

---

## Provider mappings (Rivet + Temporal are built; Trigger.dev/AgentOS documented)

### Rivet — `@ever-zero/plugin-runner-rivet` (OSS opt-in, Apache-2.0) — BUILT

Manifest (read without execution, §73.2): `provides:['ever.durable-execution']`, `category:'runner'`,
`kind:'provider'`, `selectionKey:'runner'`, `selectionId:'rivet'`,
`needs:{ net:[<Rivet endpoint host>], secrets:['RIVET_TOKEN'] }`. The Rivet ENDPOINT is NON-SECRET
config — the manifest-static `net` host AND the declarative `ever.yml` `runners.rivet.endpoint`
option — NOT a secret: a manifest read without execution (NFR-009) cannot resolve a value held only
behind a secret, so the endpoint must be static config, and only the `RIVET_TOKEN` bearer credential
is a `needs.secrets` entry resolved by name (NFR-006).

Actor → durable-job mapping (`contracts/runner-rivet.ts`):

| Seam method | Rivet (actor model) |
|---|---|
| `start(spec)` | `actor.getOrCreate(jobId)` + `connect()` — a durable workflow/queue-backed actor running the job body |
| `status(id)` | the actor / workflow run state → `DurableJobState` + readiness |
| `attach(id)` | the actor's WebSocket event stream → adapted to a `DurableChannel` (maps cleanly) |
| `end(id,r)` | `terminate` / complete the actor + its workflow |

### Temporal — `@ever-zero/plugin-runner-temporal` (OSS opt-in, MIT) — BUILT

Manifest (read without execution, §73.2): `provides:['ever.durable-execution']`, `category:'runner'`,
`kind:'provider'`, `selectionKey:'runner'`, `selectionId:'temporal'`,
`needs:{ net:[<Temporal address host>], secrets:['TEMPORAL_API_KEY'] }`. The Temporal server ADDRESS
(`host:port`), NAMESPACE, and TASK_QUEUE are NON-SECRET config — the manifest-static `net` host AND the
declarative `ever.yml` `runners.temporal.{address,namespace,taskQueue}` options — NOT secrets: a manifest
read without execution (NFR-009) cannot resolve a value held only behind a secret, so they must be static
config, and only the connection credential is a `needs.secrets` entry resolved by name — `TEMPORAL_API_KEY`
(the Temporal Cloud bearer) OR the mTLS cert/key NAME(s) for self-host-with-TLS (NFR-006). A LOCAL no-TLS
`temporal server start-dev` needs no credential — but Temporal stays opt-in.

Workflow → durable-job mapping (`contracts/runner-temporal.ts`):

| Seam method | Temporal (durable workflows) |
|---|---|
| `start(spec)` | `client.workflow.start(jobWorkflow, { taskQueue, workflowId: <jobId>, args:[spec] })` → a `WorkflowHandle` in `starting` — a long-running Workflow orchestrating a HEARTBEATING Activity that hosts the process (the `0` agent loop + PTY for `console`, the re-bake for `rebake`) |
| `status(id)` | `handle.describe()` → a `WorkflowExecutionStatus` (RUNNING/COMPLETED/FAILED/CANCELED/TERMINATED/TIMED_OUT/CONTINUED_AS_NEW) → `DurableJobState` + readiness |
| `attach(id)` | a relay-bound `DurableChannel`: **the KEY NUANCE** — Temporal is a durable orchestration engine, NOT a native byte stream, so the channel's byte transport binds to the platform relay (`DurableChannel.publishUrl` = the relay publish endpoint; the Worker→relay publish leg), uplink stdin/control rides Temporal SIGNALS (`handle.signal('input', data)`), outbound state via QUERIES (`handle.query`) |
| `end(id,r)` | `handle.terminate(reason)` (hard) / `handle.cancel()` (graceful) |

`TemporalWorkflowHandle` → `DurableJobHandle`: `workflowId` → `id`; the `WorkflowExecutionStatus` →
`state`/`endedReason` (RUNNING/CONTINUED_AS_NEW → `running`; COMPLETED → `ended`/`completed`;
FAILED/TIMED_OUT → `ended`/`crashed`; CANCELED/TERMINATED → `ended`/`closed`); `runner: 'temporal'`;
`ready` once the Workflow + its hosting Activity are up. The `TemporalRunnerManifest` (above) is the
static `ever` block. `runner:'temporal'`, all `kinds`.

The contract's `start`/`status`/`attach`/`end` + the byte/event channel fit Temporal with no change —
and because Temporal binds the byte transport to the relay (not a native stream), it proves the seam is
not Rivet-shaped (it fits a non-byte-stream orchestration backend too). See research D10.

### Trigger.dev — the platform's EXISTING hosted default, now behind the ref

| Seam method | Trigger.dev (`triggerdev-runner.ts`) |
|---|---|
| `start(spec)` | `tasks.trigger(AGENT_CONSOLE_TASK_ID, payload)` |
| `status(id)` | `runs.retrieve(runId)` → `runStatusToState` → `DurableJobState` |
| `attach(id)` | `sessionRelayUrl(...)` binds onto the channel's `publishUrl` (the durable relay attach leg) |
| `end(id,r)` | `runs.cancel(runId)` |

`runner:'triggerdev'`, `kind:'console'`. ADDITIVE adoption — the platform's existing `ConsoleRunner`
becomes one provider behind the ref (FR-012).

### AgentOS-session (054) — dual-use note

AgentOS (rivet-dev/agentos, Apache-2.0) MAY additionally serve as an in-process execution HOST running
the `0` console agent inside a sandboxed AgentOS VM session (PTY + session) — `runner:'agentos-session'`,
`kinds:['console']`. This is an execution-host variant, NOT durable distributed orchestration; a
`@ever-zero/plugin-runner-agentos-session` is left to 054 (the contract already fits it). The primary
durable-orchestration providers stay Rivet/Temporal/Trigger.dev.

---

## Relationship summary

- `DurableExecutionProviderRef` → exactly ONE `DurableExecutionProvider` per environment (winner > creds-free `process` default).
- `DurableExecutionProvider.start(DurableJobSpec)` → `DurableJobHandle`; `.attach(id)` → `DurableChannel` (carrying `DurableMessage`s).
- `DurableJobSpec.dataRepo` → a `DataRepoRef` POINTER (by reference; never copied).
- A 035 `Session`/`Schedule` (hosted) → a `DurableJobSpec.kind:'task'` on the selected 055 backend (composition, not duplication).
- A 031 re-bake → a `DurableJobSpec.kind:'rebake'` durable job on the selected backend.
- The 048 "Durable runner" `DashboardPage` → resolves `DurableExecutionProviderRef` via `PageContext.resolve` → renders `DurableRunnerStatus` (value-free) or the honest empty state.
- The platform `ConsoleRunner` → expressible as a `kind:'console'` `DurableExecutionProvider`; the platform `relayUrl` binds via `DurableChannel.publishUrl`.
- The Temporal provider (`@ever-zero/plugin-runner-temporal`) → a `WorkflowHandle` maps to a `DurableJobHandle`; its `attach` channel binds the byte transport to the platform relay via `DurableChannel.publishUrl` (Temporal is an orchestration engine, not a native byte stream) + Signals for uplink stdin.

## Invariants

- **INV-1**: Exactly one provider wins `DurableExecutionProviderRef`; with no `runner:` selection the creds-free `process` default (`DEFAULT_DURABLE_RUNNER`) wins (FR-001/FR-005/FR-006).
- **INV-2**: `DEFAULT_DURABLE_RUNNER` is creds-free and is NEVER opt-in (`isOptInDurableRunner(DEFAULT_DURABLE_RUNNER) === false`; every other token is opt-in); the local default's `attach` pipe has `publishUrl === undefined` (FR-006/NFR-001).
- **INV-3**: No core field is a relay URL except the OPTIONAL `DurableChannel.publishUrl` (FR-007/NFR-001).
- **INV-4**: `DurableJobSpec` and `DurableJobHandle` carry NO secret value and NO project content; `dataRepo` is by reference (P1/NFR-004/NFR-006).
- **INV-5**: A job that ends only because a request timed out is a defect; `ended` requires an explicit `end` or a real terminal state (NFR-007).
- **INV-6**: Job output stays `Untrusted` until §58; the channel never executes bytes; no iframe (FR-011/P6).
- **INV-7**: 055 does NOT re-declare 035's `sessions`/`schedules`; a hosted session/schedule rides 055 as `kind:'task'` (FR-009).
- **INV-8**: Every provider's `provides`/`needs`/`kinds`/`selectionKey` is readable from its static manifest without executing it (NFR-009).
- **INV-9**: The `runner:` selection + options are declarative `ever.yml`; swapping a backend is a reviewable, reversible diff (P1/P10/FR-010).
