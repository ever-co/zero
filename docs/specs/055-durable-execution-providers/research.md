# Phase 0 — Research: Pluggable durable execution (`DurableExecutionProviderRef`)

Each decision is written **Decision / Rationale / Alternatives considered**, citing the platform
`ConsoleRunner` precedent (the
hosted console), a design § (§67/§68/§69/§71.6), feature 035-runtime-provider, feature
031-remote-watch-deploy, feature 048-ui-surface-contributions, or a Constitution principle. Genuine
gaps are threaded as `[NEEDS CLARIFICATION]` and routed to Governance (spec Clarifications).

---

## D1 — Lift the platform `ConsoleRunner` into the framework, generalized beyond the console

**Decision:** Mint a framework `DurableExecutionProviderRef = defineToken<DurableExecutionProvider>('ever.durable-execution')` whose contract is the GENERALIZED lift of the platform `ConsoleRunner` (`start`/`status`/`attach`/`end` + `JobHandle` + a channel), with `DurableJobSpec.kind: 'console' | 'rebake' | 'task' | (string&{})`.

**Rationale:** The platform `ConsoleRunner` header already states the rule: "the framework MUST NOT assume Trigger.dev; swappable; the same console MUST run locally as a plain process." But the seam lives in the platform, so the framework's own durable jobs (the 031 re-bake jobs, future tasks) have no swap point and the `triggerdev-runner` is the de-facto wired backend. Lifting a generalized version into `@ever-zero/core` makes "which backend hosts long-lived jobs" a single, declarative `ever.yml runner:` selection (Principle 8). Generalizing the `kind` lets the console, re-bakes, and tasks share that selection (FR-002).

**Alternatives considered:** (a) Leave it platform-only — rejected: the framework re-bake jobs have no seam and the lift the platform header demands never happens. (b) A console-only framework ref (`ever.hosted-console`) — rejected: under-general; re-bakes would need a parallel ref. (c) Fold it into 035's runtime seam — rejected (see D4).

---

## D2 — The channel is a bidirectional byte/event pipe, NOT a relay URL

**Decision:** `attach(id)` returns a `DurableChannel` with `send(msg)` / `onMessage(listener)` / `onClose(listener)` over a `DurableMessage` (a `bytes` chunk OR a tagged `event`), plus an OPTIONAL `publishUrl` for the hosted publish leg. The local default's `publishUrl` is `undefined`.

**Rationale:** The hosted platform's `AttachedChannel` carries a `relayUrl` because a serverless route cannot hold a socket — but that is a PLATFORM transport detail. A framework core seam must stay transport-agnostic (NFR-001): the local `process` default uses an in-process pipe (no socket), and a hosted provider maps the channel onto its own transport (the platform relay's `POST <relay>/<id>/publish` + `wss://<relay>/<id>` legs) via `publishUrl`. The `bytes | event` union lets a console PTY stream and a structured re-bake progress event ride the same channel. The wire codec (the platform relay's base64-over-JSON) is the provider adapter's swap point, not a core concern.

**Alternatives considered:** (a) Put `relayUrl` in the core like the platform `AttachedChannel` — rejected: couples `@ever-zero/core` to a WebSocket relay transport, breaking the local in-process default. (b) Bytes-only channel — rejected: re-bake/task jobs emit structured events, not just terminal bytes. (c) A new framework relay service — rejected: out of scope; the platform owns its relay (021).

---

## D3 — The creds-free local `process` runner is the default; backends are opt-in

**Decision:** Bind the local in-process `process` runner — as the default `provides[DurableExecutionProviderRef]`. With no `ever.yml runner:` selection it wins; `0 ui` / the CLI run durable jobs in-process with ZERO credentials. `DEFAULT_DURABLE_RUNNER = 'process'`; Rivet/Temporal/Trigger.dev are in `OPT_IN_DURABLE_RUNNERS`.

**Rationale:** OSS-only-defaults (project rule) + the existing local console default: the hosted platform's process runner is already the creds-free local proof that the `ConsoleRunner` interface is not vendor-locked, and it returns a `LoopbackChannel` over the SAME frame contract. Lifting it as the framework default makes the zero-config local experience work with no env (FR-006).

**Alternatives considered:** (a) Require a `runner:` selection — rejected: breaks the zero-config promise and the OSS default. (b) Make the default a no-op stub — rejected: the local console/re-bake must actually run, not pretend.

---

## D4 — 055 is orthogonal to 035-runtime-provider; a hosted session/schedule rides 055 as `kind:'task'`

**Decision:** Keep `DurableExecutionProviderRef` (055) and `AgentRuntimeRef` (035) as separate, independently-selected refs (`runner:` vs `runtime:`). 055 declares NO `sessions`/`schedules` facets. A 035 durable `Session`/`Schedule` that must be HOSTED rides 055 as a `DurableJobSpec.kind:'task'` carrying the session/schedule ref in `payload`.

**Rationale:** 035's `AgentRuntime` models HOW the agent runs — lifecycle + the request-path `AgentProvider` facet + optional durable `sessions`/`schedules` facets (see `contracts/runtime-provider.ts`). 055 models WHICH backend hosts long-lived JOBS. These are different axes: a project may run the native runtime (035) but host its console + re-bakes on Rivet (055). Conflating them would double-own durable sessions and force the runtime to know about the job host. The composition point is narrow and explicit: a hosted 035 session is a 055 `task` job.

**Alternatives considered:** (a) Fold durable execution into 035's session facet — rejected: a console/re-bake is not an agent session, and re-bakes have no 035 runtime at all. (b) Make 035 depend on 055 — rejected: couples the two refs; they must select independently. (c) Duplicate `sessions`/`schedules` in 055 — rejected: violates additive/no-duplication and 035 ownership.

---

## D5 — Backend mappings: Rivet (built), Temporal (designed-for), Trigger.dev (existing default), AgentOS-session (dual-use note)

**Decision:** Document the actor/workflow mapping for each named backend; BUILD only the Rivet provider (`@ever-zero/plugin-runner-rivet`). The seam contract MUST already fit all four.

- **Rivet** (rivet-dev/rivet, Apache-2.0; OSS, self-host single Rust binary / Docker w/ Postgres/fs/FoundationDB; RivetKit TS SDK; durable Queues + Workflows w/ auto-retries + Scheduling + WebSocket streaming + Inspector). Mapping (`contracts/runner-rivet.ts`): `start` → `actor.getOrCreate(jobId)` + `connect()` (a durable workflow/queue-backed actor); `status` → the actor/workflow run state; `attach` → the actor's WebSocket event stream adapted to a `DurableChannel` (maps CLEANLY); `end` → `terminate`/complete. `needs { net:[the Rivet endpoint host], secrets:['RIVET_TOKEN'] }` — the bearer credential by name; the Rivet ENDPOINT is NON-SECRET config (the `net` host + the `ever.yml` `runners.rivet.endpoint` option, readable without execution), NOT a secret, since a manifest read without execution cannot resolve a secret-only value (NFR-006/NFR-009). Manifest: `provides:['ever.durable-execution']`, `category:'runner'`, `kind:'provider'`, `selectionKey:'runner'`, `selectionId:'rivet'`.
- **Temporal** (temporalio/temporal, MIT — now a SHIPPED provider `@ever-zero/plugin-runner-temporal`, parallel to Rivet; full mapping + the orchestration-vs-transport relay-binding nuance promoted to **D10** and `contracts/runner-temporal.ts`). Mapping summary: `start` → `client.workflow.start(jobWorkflow, { taskQueue, workflowId, args:[spec] })` (a long-running Workflow + a heartbeating Activity hosting the process); `status` → `handle.describe()` → a `WorkflowExecutionStatus`; `attach` → a relay-bound `DurableChannel` (Temporal is an orchestration engine, not a native byte stream, so the byte transport binds to the platform relay via `publishUrl` + Signals for stdin); `end` → `handle.terminate`/`handle.cancel`. The contract's `start`/`status`/`attach`/`end` + the byte/event channel fit this without change — proving the seam is not Rivet-shaped (it fits a non-byte-stream backend too). See D10.
- **Trigger.dev** (the platform's EXISTING hosted default — `triggerdev-runner.ts`). It already satisfies the platform `ConsoleRunner`; expressing it behind `DurableExecutionProviderRef` with `runner:'triggerdev'`, `kind:'console'` is the ADDITIVE adoption (FR-012). Noted as the current hosted default; its `tasks.trigger` / `runs.retrieve` / `runs.cancel` map to `start` / `status` / `end`, and its relay attach (`sessionRelayUrl`) binds onto the channel's `publishUrl`.
- **AgentOS-session** (OPTIONAL, ties to 054). AgentOS can ALSO serve as an in-process execution HOST that runs the `0` console agent INSIDE a sandboxed AgentOS VM session (PTY + session) — an execution-host variant (`kinds:['console']`), NOT durable distributed orchestration. Noted as a DUAL use; a `@ever-zero/plugin-runner-agentos-session` is left to 054. The primary durable-orchestration providers are Rivet/Temporal/Trigger.dev.

**Rationale:** Proving the seam fits ≥3 real distributed backends + the local default + a sandbox-session host keeps the contract honest and vendor-neutral (Principle 8). Building only Rivet now bounds scope while the documented Temporal mapping forces the contract to stay general.

**Alternatives considered:** (a) Build all four — rejected: scope. (b) Skip the Temporal design — rejected: without it the contract risks being Rivet-shaped. (c) Model AgentOS as a first-class durable provider here — rejected (see D9 / spec Clarifications).

---

## D6 — Even OSS Rivet is OPT-IN, never auto-selected

**Decision:** Rivet is a member of `OPT_IN_DURABLE_RUNNERS` despite being Apache-2.0 OSS; it is selected ONLY when `runner: rivet` is in `ever.yml` AND the plugin is installed.

**Rationale:** The durable-execution DEFAULT is the creds-free IN-PROCESS `process` runner. A distributed orchestrator — even an OSS one — requires a backend the user provisions (a Rivet endpoint + token); auto-selecting it the moment its plugin is installed would surprise the zero-config default and require env that does not exist. The OSS-only-defaults rule governs default SELECTION (the default must be creds-free OSS), which `process` already satisfies; it does not require auto-promoting every OSS backend. This is the same posture as the server-sandbox seam (the OSS QuickJS/SES backends are OSS opt-ins, not the default — `node:vm` is).

**Alternatives considered:** (a) Auto-select Rivet when installed — rejected: surprises the default, needs un-provisioned env. (b) Put Rivet in a "commercial-opt-in" list — rejected: Rivet is OSS; the opt-in list here is about default-selection, not licensing (distinct from the sandbox seam's `COMMERCIAL_OPT_IN_SERVER_SANDBOX_BACKENDS`).

---

## D7 — Job output stays `Untrusted` until §58; the channel never executes bytes

**Decision:** Render/job output obtained through any provider's channel reuses the `@ever-zero/core` `Untrusted<T>` brand and clears the §58 policy gate (016) before it is trusted. The `DurableChannel` is a byte/event pipe that NEVER executes received data; no iframe appears anywhere.

**Rationale:** Principle 6 boundary — the seam must add no trusted/bypass path. A durable job (especially a hosted one running model-influenced work) must not be implicitly trusted. The channel is a transport, not an executor.

**Alternatives considered:** Trusting a provider's output because it ran "server-side" — rejected: violates Principle 6; the gate is non-negotiable.

---

## D8 — Selected-but-missing runner fails loud (working decision)

**Decision:** An `ever.yml runner:` naming a backend whose plugin is absent fails at boot with a clear, typed selection error naming the missing plugin — distinct from a resolution-time not-provisioned error — and NEVER silently falls back to `process`.

**Rationale:** Masking a misconfiguration (the user explicitly chose Rivet) by silently running in-process is worse than a clear failure: the user would think their durable jobs are distributed when they are not. Mirrors the kernel's fail-loud one-winner discipline (`resolve-runtime.ts`).

**Alternatives considered:** (a) Silent fallback to `process` with a warning — `[NEEDS CLARIFICATION]`, routed to Governance. (b) An opt-in `--allow-process-fallback` — deferred. Shipped default is hard-fail behind a seam.

---

## D9 — The AgentOS-session host (054) is a dual-use note, not the primary durable orchestrator

**Decision:** Document AgentOS (rivet-dev/agentos, Apache-2.0) as a POSSIBLE in-process execution-host variant — running the `0` console agent inside a sandboxed AgentOS VM session (`kinds:['console']`) — but leave a `@ever-zero/plugin-runner-agentos-session` to 054. The primary durable-orchestration providers are Rivet/Temporal/Trigger.dev.

**Rationale:** The AgentOS-session use is sandboxed-session HOSTING (PTY + session), not durable distributed orchestration. Modeling it as a first-class durable provider here would mis-scope 054 and blur the seam's purpose (hosting long-lived jobs on a swappable backend). The contract already fits a `runner:'agentos-session'` / `kinds:['console']` provider, so 054 can add one without a contract change.

**Alternatives considered:** (a) First-class AgentOS durable provider in 055 — rejected: mis-scopes 054, conflates session-hosting with orchestration. (b) Omit the note entirely — rejected: the dual use is real and the contract should be shown to fit it. `[NEEDS CLARIFICATION]` on the exact ownership, routed to Governance.

---

## D10 — Temporal provider mapping (SHIPPED, parallel to Rivet; orchestration-vs-transport relay binding)

**Decision:** Promote Temporal from a "designed-for, planned" provider to a SHIPPED opt-in provider — `@ever-zero/plugin-runner-temporal` (`runner: temporal`) with its own contract `contracts/runner-temporal.ts` (FR-007a) — exactly parallel to Rivet. Map the seam's four methods onto Temporal's workflow model: `start` → `client.workflow.start(jobWorkflow, { taskQueue, workflowId: <jobId>, args:[spec] })` → a `WorkflowHandle` in `starting` (the job body runs in a WORKER: a long-running Workflow orchestrating a HEARTBEATING Activity that hosts the process — the `0` agent loop + PTY for `kind:'console'`, the re-bake for `kind:'rebake'`); `status` → `handle.describe()` → a `WorkflowExecutionStatus` (RUNNING/COMPLETED/FAILED/CANCELED/TERMINATED/TIMED_OUT/CONTINUED_AS_NEW) → `DurableJobState` + readiness; `attach` → a relay-bound `DurableChannel`; `end` → `handle.terminate(reason)` (hard) or `handle.cancel()` (graceful). The credential is BY NAME — `TEMPORAL_API_KEY` (Temporal Cloud bearer) OR the mTLS cert/key NAME(s) for self-host-with-TLS; the server ADDRESS (`host:port`) + NAMESPACE + TASK_QUEUE are NON-SECRET `ever.yml` config (`runners.temporal.{address,namespace,taskQueue}`) + the manifest `net` host. A blank credential ⇒ ABSENT; a local no-TLS `temporal server start-dev` needs no credential.

**THE ORCHESTRATION-VS-TRANSPORT NUANCE (load-bearing).** Unlike Rivet (whose native WebSocket event stream maps CLEANLY onto the bidirectional channel), Temporal is a durable ORCHESTRATION/LIFECYCLE engine, NOT a native byte-stream transport. So the channel's BYTE transport BINDS TO THE PLATFORM RELAY (`apps/relay`): the Worker hosting the agent publishes stdout frames to the relay (`DurableChannel.publishUrl` = the relay publish endpoint), inbound stdin/control rides Temporal SIGNALS (`channel.send` → `handle.signal('input', data)`) and/or the relay, and outbound state rides QUERIES (`handle.query`). This is exactly what the TRANSPORT-AGNOSTIC seam (D2) permits — Temporal supplies the durable lifecycle (start/retry/heartbeat/terminate) while the byte stream is bound by the platform adapter; the relay URL is the channel's OPTIONAL `publishUrl`, never a core field (NFR-001). A long-lived console session is thus a long-running Workflow (ZERO compute when idle) + a heartbeating Activity hosting the PTY, durably RESUMED from the Event History on Worker restart.

**Rationale:** Temporal's "execute effectively once and to completion, regardless of whether it takes seconds or years" + zero-compute-when-idle is the archetypal durable host for the hosted console + re-bake jobs; shipping it (not just designing for it) gives a second real distributed backend behind the ref and forces the contract to fit a backend that is NOT a byte stream — exercising the transport-agnostic `publishUrl`/Signals binding that Rivet's clean WS mapping does not stress. Temporal is OPT-IN (in `OPT_IN_DURABLE_RUNNERS`) NOT default — even though it is MIT OSS and a local dev server needs no credential — because a distributed orchestrator requires a user-provisioned Temporal Service + a Worker process hosting the job code; the creds-free in-process `process` runner stays the zero-config default (the OSS-only-defaults rule is about default SELECTION, not licensing — same posture as D6 for Rivet).

**Alternatives considered:** (a) Leave Temporal "designed-for" only (the prior D5 posture) — superseded: shipping it proves the seam against a non-byte-stream backend and gives users a managed/Cloud option today. (b) Force a native Temporal byte stream (avoid the relay) — rejected: Temporal has no native bidirectional byte transport; Signals/Queries are control/state, not a stdout pipe, so the relay binding is the honest mapping, not a workaround. (c) Make the relay a core field — rejected: violates NFR-001/D2 (the relay URL is one `publishUrl` binding, never a core seam field). (d) Auto-select Temporal when its plugin is installed — rejected: needs un-provisioned env (a Service + a Worker), surprises the default.

## Open clarifications (routed to Governance)

- **CL-1 (D8):** missing-runner — hard-fail vs `process` fallback with a warning. Shipped: hard, typed selection error.
- **CL-2 (D5/Edge):** the backend's own access-token bootstrap (chicken-and-egg). Shipped: secrets-provider-only, never chained through the backend being bootstrapped.
- **CL-3 (D2/Edge):** re-attach/resume (replay scrollback?) + concurrent-viewer fan-out. Shipped: the provider's concern; local default = a single shared in-process stream; the platform relay's scrollback is one hosted answer.
- **CL-4 (Edge):** idle/teardown — when a durable job stops on its own. Shipped: no automatic teardown; explicit `end` or a real terminal state only.
- **CL-5:** AgentOS-session host ownership — a 055 `runner:'agentos-session'` provider vs purely a 054 concern. Shipped: dual-use note; the package is left to 054.
- **CL-6 (FR-013):** the "Durable runner" page empty-state copy. Shipped: "no durable backend resolved — `process` default in use", behind the page's `emptyText` seam.
