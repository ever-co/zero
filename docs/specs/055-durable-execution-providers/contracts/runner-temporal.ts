/**
 * Contract: Temporal durable-execution provider — `@ever-zero/plugin-runner-temporal`
 * Feature: 055-durable-execution-providers · Grounding: §69 (durable, long-lived background jobs),
 *   §31/§32 (one-winner provider refs selected by token in `ever.yml`), the
 *   `git-github`/`git-gitlab`/`deploy-vercel`/`plugin-runtime-eve`/`runner-rivet` precedent (a NAMED
 *   integration file MAY name its target; the core seam file stays generic). FR-007a (Temporal), FR-008,
 *   FR-011, NFR-004..NFR-006. Constitution: P1 (data repo read BY REFERENCE), P6 (output `Untrusted`
 *   until the gate), P8/P9 (swappable, runtime-installable, least-privilege, secrets by name).
 *
 * SCOPE. This is one of the two files in this feature (alongside `./runner-rivet.ts`) where naming the
 *   Temporal backend is permitted, and ONLY here, inside clearly-scoped sections. The core seam
 *   (./durable-execution-seam.ts) stays vendor-neutral. This contract describes the OSS opt-in Temporal
 *   provider plugin — its manifest, its workflow→job mapping, and the structural shape it binds to
 *   `DurableExecutionProviderRef`. It mirrors `./runner-rivet.ts` exactly: Temporal is promoted from a
 *   "designed-for, planned" provider to a SHIPPED provider, parallel to Rivet.
 *
 * TEMPORAL (temporalio/temporal, MIT). An OSS, self-hostable durable-EXECUTION platform: a Go server
 *   (the "Temporal Service" / "Temporal Server") backed by a database (Postgres / MySQL / Cassandra).
 *   Self-host: `temporal server start-dev` (a single dev binary) or docker-compose; managed = Temporal
 *   Cloud. The TS SDK is `@temporalio/{client,worker,workflow,activity}`. Durable-execution model:
 *   workflow state is persisted as an Event History; on failure the Workflow Execution RESUMES from the
 *   last recorded event — "execute effectively once and to completion, regardless of whether it takes
 *   seconds or years." A suspended/waiting Workflow Execution consumes ZERO compute. Primitives:
 *   Workflows (long-running, reentrant, resumable orchestration), Activities (discrete ops run by
 *   Workers; can heartbeat), Workers (your hosted processes that run the workflow/activity code), Task
 *   Queues (Service↔Worker coordination), Signals (external→running-execution inbound events), Queries
 *   (read execution state), Updates (modify + return), Namespaces (isolation). It is OSS but OPT-IN here
 *   (NOT a default): the durable-execution DEFAULT is the creds-free in-process `process` runner
 *   (./durable-execution-seam.ts `DEFAULT_DURABLE_RUNNER`); a distributed orchestrator requires a backend
 *   the user provisions (a Temporal Service the user runs/provisions + a Worker hosting the job code), so
 *   even an OSS one is never the zero-config default (the OSS-only-defaults rule is about default
 *   SELECTION, not licensing).
 *
 * WORKFLOW → DURABLE-JOB MAPPING (FR-007a). The seam's four methods map onto Temporal's workflow model:
 *   - `start(spec)`  → `client.workflow.start(jobWorkflow, { taskQueue, workflowId: <jobId>, args: [spec] })`
 *                      → a `WorkflowHandle` (state `starting`). The job body runs in a WORKER: a long-
 *                      running Workflow orchestrates a HEARTBEATING Activity that hosts the actual process
 *                      (the `0` agent loop + PTY for `kind:'console'`, or the re-bake for `kind:'rebake'`).
 *   - `status(id)`   → `handle.describe()` → a `WorkflowExecutionStatus`
 *                      (RUNNING / COMPLETED / FAILED / CANCELED / TERMINATED / TIMED_OUT /
 *                      CONTINUED_AS_NEW) → `DurableJobState` + readiness.
 *   - `attach(id)`   → a `DurableChannel`. *** KEY NUANCE (the load-bearing design point): Temporal is a
 *                      durable ORCHESTRATION/LIFECYCLE engine, NOT a native byte-stream transport (unlike
 *                      Rivet's WebSocket). So the channel's BYTE transport BINDS TO THE PLATFORM RELAY
 *                      (apps/relay): the Worker hosting the agent publishes stdout frames to the relay
 *                      (`DurableChannel.publishUrl` = the relay publish endpoint); inbound stdin/control
 *                      rides Temporal SIGNALS (`channel.send` → `handle.signal('input', data)`) and/or the
 *                      relay; outbound state via QUERIES (`handle.query`). This is exactly what the
 *                      TRANSPORT-AGNOSTIC seam allows — Temporal supplies durable lifecycle (start / retry
 *                      / heartbeat / terminate) while the byte stream is bound by the platform adapter. ***
 *   - `end(id,r)`    → `handle.terminate(reason)` (hard) or `handle.cancel()` (graceful).
 *
 * LONG-LIVED CONSOLE SESSION. A long-running Workflow (zero compute when idle) + a heartbeating Activity
 *   hosting the PTY; stdin via Signals, stdout via the Worker→relay, state via Queries, liveness via the
 *   Activity heartbeat; durable RESUME from the Event History on Worker restart.
 *
 * Illustrative TypeScript, not an implementation. Self-contained / vendorable: the seam types are
 * re-declared minimally below so this file stands alone (authoritative copy: ./durable-execution-seam.ts).
 */

// --- minimal self-contained mirror of the seam (authoritative: ./durable-execution-seam.ts) ---
export type DurableJobKind = 'console' | 'rebake' | 'task' | (string & {});
export type DurableJobState = 'starting' | 'running' | 'ended';
export type DurableEndedReason = 'completed' | 'crashed' | 'closed';
export type DurableRunnerToken = 'process' | 'rivet' | 'temporal' | 'triggerdev' | (string & {});
export interface DataRepoRef {
  readonly host: 'github' | 'gitlab' | 'generic' | (string & {});
  readonly owner: string;
  readonly name: string;
}
export interface DurableJobSpec {
  readonly kind: DurableJobKind;
  readonly ref: string;
  readonly payload?: Readonly<Record<string, unknown>>;
  readonly dataRepo?: DataRepoRef;
}
export interface DurableJobHandle {
  readonly id: string;
  readonly runner: DurableRunnerToken;
  readonly ready: boolean;
  readonly state: DurableJobState;
  readonly endedReason?: DurableEndedReason;
}
export type DurableMessage =
  | { readonly kind: 'bytes'; readonly data: Uint8Array }
  | { readonly kind: 'event'; readonly name: string; readonly data?: Readonly<Record<string, unknown>> };
export interface DurableChannel {
  readonly id: string;
  readonly bidirectional: true;
  send(data: DurableMessage): void;
  onMessage(listener: (msg: DurableMessage) => void): () => void;
  onClose(listener: (reason: DurableEndedReason) => void): () => void;
  readonly publishUrl?: string;
}
export interface DurableExecutionProvider {
  readonly runner: DurableRunnerToken;
  readonly kinds: readonly DurableJobKind[];
  start(spec: DurableJobSpec): Promise<DurableJobHandle>;
  status(id: string): Promise<DurableJobHandle>;
  attach(id: string): Promise<DurableChannel>;
  end(id: string, reason: DurableEndedReason): Promise<void>;
}

// ---------------------------------------------------------------------------
// FR-007a / NFR-005 — the manifest (`package.json` `ever` block) the kernel reads
// WITHOUT executing the plugin (§73.2). Least privilege; secrets by name (P9).
// ---------------------------------------------------------------------------

/**
 * The static descriptor the Temporal plugin advertises in its `ever` manifest, so the kernel / a UI
 * (FR-013) / a SaaS census can reason about it pre-install. `selectionKey: 'runner'` is the `ever.yml`
 * block; `provides: ['ever.durable-execution']` binds the seam ref; `needs` is least-privilege —
 * the Temporal server ADDRESS host under `net` and the credential NAME under `secrets` (resolved by
 * name, never inlined, P9).
 *
 * ADDRESS/NAMESPACE/TASK_QUEUE vs CREDENTIAL — config, not secret (NFR-006, INVARIANT T2). The Temporal
 *   server ADDRESS (`host:port`), the NAMESPACE, and the TASK_QUEUE are NON-SECRET config: they are the
 *   manifest-static `net` host AND declarative `ever.yml` `runners.temporal.{address,namespace,taskQueue}`
 *   options — readable without execution (§73.2/NFR-009). They are NOT `secret`s, because a manifest read
 *   without execution cannot resolve a value that only exists behind a secret (exactly like Rivet's
 *   endpoint). The ONLY secret is the connection credential, resolved BY NAME through the secrets
 *   provider — `TEMPORAL_API_KEY` (the Temporal Cloud bearer) OR the mTLS cert/key NAME(s) for a
 *   self-hosted-with-TLS server. A blank/absent credential ⇒ ABSENT, never an empty credential on the
 *   wire. A LOCAL self-hosted no-TLS dev server (`temporal server start-dev`) needs NO credential — but
 *   Temporal is STILL opt-in (the creds-free in-process `process` runner is the zero-config default).
 */
export interface TemporalRunnerManifest {
  readonly name: '@ever-zero/plugin-runner-temporal';
  readonly ever: {
    /** Binds the durable-execution seam ref (FR-001/FR-007a). */
    readonly provides: readonly ['ever.durable-execution'];
    /** UI/census category + kind (mirrors the secrets/deploy/runner plugin manifest shape). */
    readonly category: 'runner';
    readonly kind: 'provider';
    /** The `ever.yml` selection block this provider is chosen by (`runner: temporal`). */
    readonly selectionKey: 'runner';
    /** The `runner:` selection value a user writes in `ever.yml`. */
    readonly selectionId: 'temporal';
    /** The job kinds this provider hosts (FR-002). Temporal's workflow model serves all kinds. */
    readonly kinds: readonly DurableJobKind[];
    /** Least-privilege grant (P9, NFR-004). */
    readonly needs: {
      /**
       * Egress to the Temporal server ADDRESS host — the NON-SECRET address, declared statically here
       * AND as the `ever.yml` `runners.temporal.address` option (readable without execution,
       * §73.2/NFR-009). The NAMESPACE + TASK_QUEUE are likewise non-secret `ever.yml` config.
       */
      readonly net: readonly string[];
      /**
       * Secret NAME only — `TEMPORAL_API_KEY` (the Temporal Cloud bearer), resolved by name through the
       * secrets provider, never a value (P9). A self-host-with-TLS deployment lists the mTLS cert/key
       * NAME(s) here instead; a local no-TLS dev server lists none. The address/namespace/taskQueue are
       * NON-SECRET config (above), so they are NOT listed here.
       */
      readonly secrets: readonly ['TEMPORAL_API_KEY'];
    };
  };
}

/** The shipped manifest value (illustrative). */
export declare const temporalRunnerManifest: TemporalRunnerManifest;

// ---------------------------------------------------------------------------
// FR-007a — the Temporal provider binding `DurableExecutionProviderRef`.
// ---------------------------------------------------------------------------

/**
 * The Temporal implementation of {@link DurableExecutionProvider} (FR-007a). `runner: 'temporal'`. Its
 * methods map onto Temporal's workflow model (see the header WORKFLOW → DURABLE-JOB MAPPING). The secret
 * credential (`TEMPORAL_API_KEY` / the mTLS key NAME) is acquired BY NAME through the secrets provider at
 * boot (P9); the NON-SECRET address/namespace/taskQueue come from the `ever.yml`
 * `runners.temporal.{address,namespace,taskQueue}` options / `net` host (not a secret). A blank/absent
 * credential is treated as ABSENT and the provider reports not-provisioned, never sends an empty
 * credential (NFR-006) — except a local no-TLS dev server, which needs no credential. Job output stays
 * `Untrusted` until the §58 gate clears it (P6, FR-011); the attach channel's byte stream binds to the
 * platform relay (the KEY NUANCE) and never executes received bytes.
 */
export interface TemporalDurableExecutionProvider extends DurableExecutionProvider {
  readonly runner: 'temporal';
}

/** The shipped provider value (illustrative). */
export declare const temporalDurableExecutionProvider: TemporalDurableExecutionProvider;

// ---------------------------------------------------------------------------
// The workflow-mapping seam (how `attach` binds the relay + Signals to a channel).
// ---------------------------------------------------------------------------

/**
 * The minimal subset of the `@temporalio/client` surface the provider uses — a STRUCTURAL type (not an
 * import of the SDK) so this contract typechecks with `@temporalio/*` ABSENT (the package-presence half
 * of the provisioning gate, mirroring `./runner-rivet.ts`'s structural `RivetActorSurface` and the
 * platform `triggerdev-runner`'s structural `TriggerSdk`). The real `WorkflowClient` object is loaded at
 * runtime only when the plugin is installed + selected.
 */
export interface TemporalClientSurface {
  /** The workflow namespace surface — starts a durable Workflow Execution (→ `start`). */
  readonly workflow: {
    /** Start a durable Workflow keyed by `workflowId` on a `taskQueue` (→ `start`). */
    start(
      workflowType: string,
      opts: { readonly taskQueue: string; readonly workflowId: string; readonly args?: readonly unknown[] },
    ): Promise<TemporalWorkflowHandle>;
    /** Re-attach a handle to an already-running Workflow Execution by id (→ `attach`/`status`/`end`). */
    getHandle(workflowId: string): TemporalWorkflowHandle;
  };
}
export interface TemporalWorkflowHandle {
  /** The Workflow Execution id (the durable job id). */
  readonly workflowId: string;
  /** Describe the Workflow Execution → its `WorkflowExecutionStatus` (→ `status`). */
  describe(): Promise<{ readonly status?: { readonly name?: string } }>;
  /**
   * Send an inbound Signal to the running Workflow Execution (← `DurableChannel.send`): stdin/control
   * rides Temporal Signals (the KEY NUANCE — Temporal is not a native byte stream).
   */
  signal(signalName: string, ...args: readonly unknown[]): Promise<void>;
  /** Read execution state via a Query (outbound non-stream state for `status`/the status page). */
  query<T = unknown>(queryName: string, ...args: readonly unknown[]): Promise<T>;
  /** Terminate the Workflow Execution (→ `end`, hard). */
  terminate(reason?: string): Promise<void>;
  /** Cancel the Workflow Execution (→ `end`, graceful). */
  cancel(): Promise<void>;
}

/**
 * Adapt a live {@link TemporalWorkflowHandle} into a transport-agnostic {@link DurableChannel}
 * (FR-007a). *** THE KEY NUANCE *** — unlike Rivet's WebSocket, Temporal is a durable
 * ORCHESTRATION/LIFECYCLE engine, NOT a native byte-stream transport. So the channel BINDS ITS BYTE
 * TRANSPORT TO THE PLATFORM RELAY: `relayPublishUrl` becomes the channel's {@link DurableChannel.publishUrl}
 * (the Worker hosting the agent publishes downlink stdout frames to the relay; the viewer reads them off
 * the same relay channel id). Inbound uplink (`DurableChannel.send`) rides Temporal SIGNALS
 * (`handle.signal('input', data)`) and/or the relay; `onClose` fires from the Workflow Execution's
 * terminal status. Temporal supplies the durable lifecycle (start / retry / heartbeat / terminate); the
 * relay supplies the byte stream — exactly what the transport-agnostic seam allows. `relayPublishUrl`
 * is REQUIRED for a hosted Temporal provider (the byte transport has no other binding); a `process`-
 * style in-process binding does not apply to a distributed Worker.
 */
export declare function adaptTemporalToChannel(
  id: string,
  handle: TemporalWorkflowHandle,
  relayPublishUrl: string,
): DurableChannel;

// INVARIANTS (covered by contract tests):
// T1. `temporalRunnerManifest.ever.provides` is exactly `['ever.durable-execution']` and
//     `selectionKey` is `'runner'` with `selectionId: 'temporal'`, so `runner: temporal` in `ever.yml`
//     selects it (FR-007a).
// T2. `needs.secrets` lists ONLY the connection credential BY NAME (`TEMPORAL_API_KEY`, or the mTLS
//     key NAME(s) for self-host-with-TLS); the NON-SECRET address/namespace/taskQueue are the
//     manifest-static `needs.net` host + the `ever.yml` `runners.temporal.{address,namespace,taskQueue}`
//     options, NOT secrets (a manifest read without execution cannot resolve a secret-only value);
//     nothing else is granted (least privilege — P9, NFR-004, NFR-006).
// T3. Temporal is OPT-IN — absent its plugin OR an unselected `runner:`, the creds-free `process` default
//     wins; Temporal is NEVER auto-selected (it is in `OPT_IN_DURABLE_RUNNERS`), even though it is OSS
//     (MIT) and a local dev server needs no credential (NFR-005, the rule is about default SELECTION).
// T4. `start`/`status`/`attach`/`end` map onto `workflow.start` / `describe` / the relay-bound channel +
//     Signals / `terminate|cancel`; `attach` returns a `DurableChannel` (a byte/event pipe), NOT a raw
//     relay URL — the relay URL is the channel's OPTIONAL `publishUrl` binding, never a core field
//     (FR-007a, NFR-001 — the KEY NUANCE).
// T5. A blank/absent credential ⇒ ABSENT (typed not-provisioned), never an empty credential sent on the
//     wire (NFR-006). A missing address/namespace is a non-secret config error, distinct from an absent
//     secret. A local no-TLS dev server needs no credential — but Temporal stays opt-in.
// T6. The Workflow run's bytes (published through the relay) stay `Untrusted` — the adapted channel never
//     executes received data; output passes through the §58 gate before it is trusted (P6, FR-011).
