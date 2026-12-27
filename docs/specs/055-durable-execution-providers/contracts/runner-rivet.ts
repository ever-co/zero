/**
 * Contract: Rivet durable-execution provider — `@ever-zero/plugin-runner-rivet`
 * Feature: 055-durable-execution-providers · Grounding: §69 (durable, long-lived background jobs),
 *   §31/§32 (one-winner provider refs selected by token in `ever.yml`), the
 *   `git-github`/`git-gitlab`/`deploy-vercel`/`plugin-runtime-eve` precedent (a NAMED integration file
 *   MAY name its target; the core seam file stays generic). FR-007 (Rivet), FR-011, NFR-004..NFR-006.
 *   Constitution: P1 (data repo read BY REFERENCE), P6 (output `Untrusted` until the gate), P8/P9
 *   (swappable, runtime-installable, least-privilege, secrets by name).
 *
 * SCOPE. This is the ONE file in this feature where naming the Rivet backend is permitted, and ONLY
 *   here, inside clearly-scoped sections. The core seam (./durable-execution-seam.ts) stays vendor-
 *   neutral. This contract describes the OSS opt-in Rivet provider plugin — its manifest, its
 *   actor→job mapping, and the structural shape it binds to `DurableExecutionProviderRef`.
 *
 * RIVET (rivet-dev/rivet, Apache-2.0). An OSS, self-hostable durable-execution backend: a single Rust
 *   binary / Docker image backed by Postgres / filesystem / FoundationDB. It exposes an ACTOR model
 *   (the RivetKit TS SDK), durable Queues + Workflows with auto-retries, Scheduling, WebSocket
 *   streaming, and an Inspector. It is OSS but OPT-IN here (NOT a default): the durable-execution
 *   DEFAULT is the creds-free in-process `process` runner (./durable-execution-seam.ts
 *   `DEFAULT_DURABLE_RUNNER`); a distributed orchestrator requires a backend the user provisions, so
 *   even an OSS one is never the zero-config default (OSS-only-defaults rule is about default
 *   SELECTION, not licensing).
 *
 * ACTOR → DURABLE-JOB MAPPING (FR-007). The seam's four methods map onto Rivet's actor model:
 *   - `start(spec)`  → `actor.getOrCreate(key)` + `connect()` — a durable, workflow/queue-backed actor
 *                      keyed by the job id; the actor body runs the job (e.g. the `0` agent loop + PTY
 *                      for `kind:'console'`, or a re-bake for `kind:'rebake'`). Returns a handle in
 *                      `starting` (FR-005).
 *   - `status(id)`   → the actor / workflow run state → `DurableJobState` + readiness.
 *   - `attach(id)`   → the actor's WebSocket event stream, adapted to a `DurableChannel` (uplink
 *                      `send` → the actor's inbound events; downlink `onMessage` ← the actor's
 *                      streamed events). Rivet's WS stream maps CLEANLY onto the bidirectional channel.
 *   - `end(id,r)`    → terminate / complete the actor + its workflow.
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
// FR-007 / NFR-005 — the manifest (`package.json` `ever` block) the kernel reads
// WITHOUT executing the plugin (§73.2). Least privilege; secrets by name (P9).
// ---------------------------------------------------------------------------

/**
 * The static descriptor the Rivet plugin advertises in its `ever` manifest, so the kernel / a UI
 * (FR-013) / a SaaS census can reason about it pre-install. `selectionKey: 'runner'` is the `ever.yml`
 * block; `provides: ['ever.durable-execution']` binds the seam ref; `needs` is least-privilege —
 * the Rivet ENDPOINT host under `net` and the access-token NAME under `secrets` (resolved by name,
 * never inlined, P9).
 *
 * ENDPOINT vs TOKEN — config, not secret (NFR-006, INVARIANT R2). The Rivet ENDPOINT is NON-SECRET
 *   config: it is the manifest-static `net` host AND a declarative `ever.yml` `runners.rivet.endpoint`
 *   option — readable without execution (§73.2/NFR-009). The ENDPOINT is NOT a `secret`, because a
 *   manifest read without execution cannot resolve a value that only exists behind a secret. The ONLY
 *   secret is `RIVET_TOKEN` (the bearer credential), resolved BY NAME through the secrets provider; a
 *   blank/absent token ⇒ ABSENT, never an empty token on the wire. (A deployment MAY still publish the
 *   endpoint as an env var for convenience, but the seam treats it as non-secret config, not a
 *   `needs.secrets` entry — so `net` and `ever.yml` can carry it statically.)
 */
export interface RivetRunnerManifest {
  readonly name: '@ever-zero/plugin-runner-rivet';
  readonly ever: {
    /** Binds the durable-execution seam ref (FR-001/FR-007). */
    readonly provides: readonly ['ever.durable-execution'];
    /** UI/census category + kind (mirrors the secrets/deploy plugin manifest shape). */
    readonly category: 'runner';
    readonly kind: 'provider';
    /** The `ever.yml` selection block this provider is chosen by (`runner: rivet`). */
    readonly selectionKey: 'runner';
    /** The `runner:` selection value a user writes in `ever.yml`. */
    readonly selectionId: 'rivet';
    /** The job kinds this provider hosts (FR-002). Rivet's actor model serves all kinds. */
    readonly kinds: readonly DurableJobKind[];
    /** Least-privilege grant (P9, NFR-004). */
    readonly needs: {
      /**
       * Egress to the Rivet endpoint host — the NON-SECRET endpoint, declared statically here AND as
       * the `ever.yml` `runners.rivet.endpoint` option (readable without execution, §73.2/NFR-009).
       */
      readonly net: readonly string[];
      /**
       * Secret NAME only — `RIVET_TOKEN`, resolved by name through the secrets provider, never a value
       * (P9). The endpoint is NON-SECRET config (above), so it is NOT listed here.
       */
      readonly secrets: readonly ['RIVET_TOKEN'];
    };
  };
}

/** The shipped manifest value (illustrative). */
export declare const rivetRunnerManifest: RivetRunnerManifest;

// ---------------------------------------------------------------------------
// FR-007 — the Rivet provider binding `DurableExecutionProviderRef`.
// ---------------------------------------------------------------------------

/**
 * The Rivet implementation of {@link DurableExecutionProvider} (FR-007). `runner: 'rivet'`. Its
 * methods map onto Rivet's actor model (see the header ACTOR → DURABLE-JOB MAPPING). The secret
 * `RIVET_TOKEN` is acquired BY NAME through the secrets provider at boot (P9); the NON-SECRET endpoint
 * comes from the `ever.yml` `runners.rivet.endpoint` option / `net` host (not a secret). A blank/absent
 * `RIVET_TOKEN` is treated as ABSENT and the provider reports not-provisioned, never sends an empty
 * token (NFR-006). Job output stays `Untrusted` until the §58 gate clears it (P6, FR-011);
 * the actor's WebSocket stream is adapted to a {@link DurableChannel} that never executes received
 * bytes.
 */
export interface RivetDurableExecutionProvider extends DurableExecutionProvider {
  readonly runner: 'rivet';
}

/** The shipped provider value (illustrative). */
export declare const rivetDurableExecutionProvider: RivetDurableExecutionProvider;

// ---------------------------------------------------------------------------
// The actor-mapping seam (how `attach` adapts Rivet's WS stream to a channel).
// ---------------------------------------------------------------------------

/**
 * The minimal subset of the RivetKit actor surface the provider uses — a STRUCTURAL type (not an
 * import of the SDK) so this contract typechecks with the SDK ABSENT (the package-presence half of
 * the provisioning gate, mirroring the platform `triggerdev-runner`'s structural `TriggerSdk`). The
 * real RivetKit object is loaded at runtime only when the plugin is installed + selected.
 */
export interface RivetActorSurface {
  /** Get-or-create a durable actor keyed by the job id (→ `start`). */
  getOrCreate(key: string, opts?: Readonly<Record<string, unknown>>): Promise<RivetActorHandle>;
}
export interface RivetActorHandle {
  /** Open the actor's bidirectional WebSocket event stream (→ `attach`, adapted to a `DurableChannel`). */
  connect(): Promise<RivetActorConnection>;
  /** The actor / workflow run state (→ `status`). */
  state(): Promise<{ readonly status?: string }>;
  /** Terminate / complete the actor + its workflow (→ `end`). */
  terminate(reason: DurableEndedReason): Promise<void>;
}
export interface RivetActorConnection {
  /** Send an uplink event/byte chunk to the actor (← `DurableChannel.send`). */
  send(data: DurableMessage): void;
  /** Subscribe to downlink events/byte chunks from the actor (→ `DurableChannel.onMessage`). */
  onMessage(listener: (msg: DurableMessage) => void): () => void;
  /** Fires once when the actor stream closes (→ `DurableChannel.onClose`). */
  onClose(listener: (reason: DurableEndedReason) => void): () => void;
}

/**
 * Adapt a live {@link RivetActorConnection} (Rivet's WS stream) into a transport-agnostic
 * {@link DurableChannel} (FR-007). This is the load-bearing mapping that proves Rivet's WebSocket
 * streaming "maps CLEANLY" onto the seam: the actor's bidirectional event stream IS the channel. A
 * hosted deployment MAY also expose the actor's publish endpoint as the channel's optional
 * `publishUrl` so a separate worker leg can publish downlink frames.
 */
export declare function adaptRivetConnectionToChannel(
  id: string,
  conn: RivetActorConnection,
  publishUrl?: string,
): DurableChannel;

// INVARIANTS (covered by contract tests):
// R1. `rivetRunnerManifest.ever.provides` is exactly `['ever.durable-execution']` and
//     `selectionKey` is `'runner'` with `selectionId: 'rivet'`, so `runner: rivet` in `ever.yml`
//     selects it (FR-007).
// R2. `needs.secrets` lists ONLY `RIVET_TOKEN` BY NAME (the bearer credential); the NON-SECRET Rivet
//     endpoint is the manifest-static `needs.net` host + the `ever.yml` `runners.rivet.endpoint`
//     option, NOT a secret (a manifest read without execution cannot resolve a secret-only value);
//     nothing else is granted (least privilege — P9, NFR-004, NFR-006).
// R3. Rivet is OPT-IN — absent its plugin OR an unselected `runner:`, the creds-free `process` default
//     wins; Rivet is NEVER auto-selected (it is in `OPT_IN_DURABLE_RUNNERS`) (NFR-005).
// R4. `start`/`status`/`attach`/`end` map onto `getOrCreate+connect` / `state` / the WS stream /
//     `terminate`; `attach` returns a `DurableChannel` (a byte/event pipe), NOT a raw relay URL (FR-007).
// R5. A blank/absent `RIVET_TOKEN` ⇒ ABSENT (typed not-provisioned), never an empty token sent on the
//     wire (NFR-006). A missing endpoint is a non-secret config error, distinct from an absent secret.
// R6. The actor stream's bytes stay `Untrusted` — the adapted channel never executes received data;
//     output passes through the §58 gate before it is trusted (P6, FR-011).
