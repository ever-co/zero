/**
 * Contract: Durable-execution seam — `DurableExecutionProviderRef`
 * Feature: 055-durable-execution-providers · Grounding: §67/§68/§71.6 (the `0` agent loop runs as
 *   a process "wherever the dashboard runs — locally, or a remote / background job when hosted"; the
 *   browser is "only the screen"), §69 (durable, long-lived background jobs), §31/§32 (one-winner
 *   provider refs selected by token in `ever.yml`, resolved once at boot). FR-001..FR-014,
 *   NFR-001..NFR-009. Constitution: P1 (facts not code — the data repo is read BY REFERENCE, never
 *   copied into the durable host), P2 (the Agent is the request handler; the durable host is a
 *   swappable backend, not the handler), P4 (cache-first — re-bake jobs ride this seam, not the hot
 *   path), P6 (job output stays `Untrusted` until the §58 gate clears it; the channel is a byte/event
 *   pipe, never an iframe), P8 (everything swappable behind a typed interface — the durable backend
 *   that hosts long-lived jobs is exactly such an interface), P9 (plugins selected by token, resolved
 *   once at boot under a least-privilege manifest, secrets by name).
 *
 * WHAT THIS IS. Today NO framework seam exists for "run a durable, long-lived background job + attach
 *   a bidirectional output stream". The hosted platform's `ConsoleRunner`
 *   (in the hosted platform) is the de-facto seam —
 *   `start`/`status`/`attach`/`end` + `JobHandle` + `AttachedChannel{relayUrl}` — and its own header
 *   states the framework MUST NOT assume any one hosted backend; the runner is swappable, and the same
 *   console MUST run locally as a plain process. This contract LIFTS a GENERALIZED, TRANSPORT-AGNOSTIC version of that seam into
 *   the framework so the durable backend (the hosted agent console, the re-bake jobs of
 *   031-remote-watch-deploy, and future durable tasks) is a swappable plugin instead of hard-wired.
 *
 * GENERALIZATION beyond the console (FR-002): `DurableJobSpec.kind` is `'console' | 'rebake' | 'task'
 *   | (string & {})` so the seam serves any long-lived background unit, not just the console. The
 *   channel is a bidirectional BYTE/EVENT pipe (`send`/`onMessage`/`onClose`) — NOT a relay URL. The
 *   core stays transport-agnostic (NFR-001): the LOCAL default uses an in-process pipe; a hosted
 *   PLATFORM adapter maps the channel onto its own relay publish/attach legs (the platform's
 *   `AttachedChannel.relayUrl` becomes one binding of this channel, never a core field).
 *
 * RELATION TO 035-runtime-provider (FR-009 — orthogonal, do NOT duplicate). 035's `AgentRuntime`
 *   (`AgentRuntimeRef`) models the AGENT runtime — HOW the agent runs (lifecycle + the request-path
 *   `AgentProvider` facet + optional durable SESSIONS / SCHEDULES facets). 055 is the durable JOB /
 *   COMPUTE HOST — WHICH backend runs long-lived background jobs. They compose: a 035 durable
 *   `Session` or `Schedule` MAY ride ON a 055 backend when hosted (a `DurableJobSpec.kind:'task'`
 *   carrying a session/schedule ref), but 055 neither owns nor re-declares the 035 facets. See the
 *   `// RELATION TO 035` note at the bottom.
 *
 * ADDITIVE (NFR-002, project rule). This EXTENDS the existing seam family; it removes nothing. The
 *   platform `ConsoleRunner` is expressible as a `DurableExecutionProvider` with `kind:'console'`
 *   (the platform's existing hosted runner and its local in-process runner become two providers behind
 *   this ref — the hosted one named ONLY in its scoped integration section). The existing server-sandbox seam (`ServerSandbox` / `SandboxProvider` /
 *   `ServerSandboxBackend`, `@ever-zero/core/src/policy/sandbox.ts`) is a SIBLING and is NOT redefined here:
 *   a sandbox bounds ONE cleared run; a durable provider hosts a LONG-LIVED job. A provider MAY run
 *   its job body inside a `ServerSandbox`, but the two seams stay distinct.
 *
 * Illustrative TypeScript, not an implementation. The shipped contract lives in `@ever-zero/core` with the
 * selection token re-exported through `@ever-zero/plugin` (minted with `defineToken<T>` like every ref).
 * NATIVE phrasing only — no product/runner name appears in this core file.
 * Self-contained / vendorable.
 *
 * SHIPPED-NAME NOTE (vendored-contract reconciliation): the realized seam splits the channel types
 * (`DurableChannel`/`DurableMessage`/`DurableEndedReason`/`createInProcessDurablePipe`) into
 * `packages/core/src/durable/durable-channel.ts`, and the `DataRepoRef` shown below ships as
 * `DurableDataRepoRef` — renamed because `@ever-zero/core` already exports a different, path-scoped
 * `DataRepoRef` from `data-repo.ts`. This contract uses the shipped `DurableDataRepoRef` name.
 */

// ---------------------------------------------------------------------------
// Reused, already-real types (shown only so the seam is self-contained).
// These are NOT introduced by this feature.
// ---------------------------------------------------------------------------

/**
 * A pointer to the user's OWN data repo, read BY REFERENCE (P1, NFR-004). The provider clones/reads
 * this Git repo to run the job; it MUST NOT copy content into the durable host and MUST NOT commit
 * code/artifacts back to it. Generic host union (mirrors the platform `DataRepoRef`, widened so a
 * gitlab/generic host is valid) — never a vendor lock. Shipped as `DurableDataRepoRef` (renamed to
 * avoid a clash with the pre-existing path-scoped `DataRepoRef` in `@ever-zero/core/src/data-repo.ts`).
 */
export interface DurableDataRepoRef {
  readonly host: 'github' | 'gitlab' | 'generic' | (string & {});
  readonly owner: string;
  readonly name: string;
}

/** Phantom-typed token; the `T` is erased at runtime (`plugin/src/tokens.ts`). */
export type ProviderRef<T> = { readonly id: string; readonly __t?: T };

// ---------------------------------------------------------------------------
// FR-002 / FR-003 — the durable JOB description (generalized beyond the console).
// ---------------------------------------------------------------------------

/**
 * The kind of durable job. GENERALIZED beyond the console (FR-002): the open union admits future
 * durable units without a contract change.
 *   - `console` : a hosted `0` agent console + PTY (the hosted-console case; the de-facto origin).
 *   - `rebake`  : a re-bake / re-materialize job (031-remote-watch-deploy) — a durable job, NOT the hot path (P4).
 *   - `task`    : a generic durable task (may carry a 035 session/schedule ref it hosts; see RELATION TO 035).
 */
export type DurableJobKind = 'console' | 'rebake' | 'task' | (string & {});

/**
 * What a caller hands a provider to START a durable job (FR-003). Addresses/handles ONLY — the data
 * repo is read BY REFERENCE (NFR-004); secrets are referenced BY NAME in the plugin manifest, never
 * inlined here (P9, NFR-006). `payload` carries job-kind-specific, content-free parameters
 * (e.g. a route set for `rebake`, a session id for `task`) — it MUST NOT carry secret VALUES or
 * project CONTENT.
 */
export interface DurableJobSpec {
  /** The job kind (open union — FR-002). */
  readonly kind: DurableJobKind;
  /** The project/job reference this job is bound to (e.g. a project slug). Opaque to the core. */
  readonly ref: string;
  /** Job-kind-specific, content-free parameters. NEVER a secret value or project content (NFR-006). */
  readonly payload?: Readonly<Record<string, unknown>>;
  /** The user's OWN data repo, read BY REFERENCE (P1, NFR-004) — never copied, never written back. */
  readonly dataRepo?: DurableDataRepoRef;
}

// ---------------------------------------------------------------------------
// FR-004 — the durable JOB HANDLE (lifecycle bookkeeping, content-free).
// ---------------------------------------------------------------------------

/** The lifecycle state of a durable job (FR-004). `starting` → `running` → `ended`. */
export type DurableJobState = 'starting' | 'running' | 'ended';

/** Why a job ended (set iff `state === 'ended'`). Distinguishes clean completion from a crash/close. */
export type DurableEndedReason = 'completed' | 'crashed' | 'closed';

/**
 * The runner token that produced a handle — a token, NOT a hard-wired vendor (NFR-005). This is a
 * GENERIC OPEN UNION: it names ONLY the creds-free NATIVE default (`process`, FR-006) and stays open
 * (`string & {}`) so ANY opt-in provider reports its real token without a core change and without this
 * file ever naming a backend. The opt-in runner tokens are enumerated ONLY in their own scoped
 * integration sections (FR-008) — the per-provider integration contract(s) in this feature, and the
 * provider mappings in `data-model.md` / `research.md` — never here in the core seam.
 */
export type DurableRunnerToken =
  | 'process' // the creds-free local/in-process NATIVE default (FR-006) — always available, zero credentials
  | (string & {}); // any opt-in provider's own token — named ONLY in its scoped integration section (FR-008)

/**
 * An opaque, content-free handle to a durable job (FR-004). Bookkeeping ONLY — no project content,
 * no secret value, no stream bytes cross here (the bytes ride the {@link DurableChannel}). Mirrors the
 * platform `HostedConsoleSession`/`JobHandle` shape, generalized.
 */
export interface DurableJobHandle {
  /** Stable id of the durable job. The SAME id a viewer attaches on (channel-id match — FR-007). */
  readonly id: string;
  /** Which runner produced this handle (a token — NFR-005). */
  readonly runner: DurableRunnerToken;
  /** True once the job is up and ready to stream — gates `attach` (FR-005). */
  readonly ready: boolean;
  /** Lifecycle state (FR-004). */
  readonly state: DurableJobState;
  /** Required when `state === 'ended'` — distinguishes completed / crashed / closed (FR-004). */
  readonly endedReason?: DurableEndedReason;
}

// ---------------------------------------------------------------------------
// FR-007 — the bidirectional byte/event CHANNEL (NOT a relay URL).
// ---------------------------------------------------------------------------

/**
 * A bidirectional byte/event stream handle (FR-007). This is the TRANSPORT-AGNOSTIC core of the seam:
 * it is NOT a relay URL. `send` writes uplink bytes/events to the job; `onMessage` yields downlink
 * bytes/events from the job; `onClose` fires once with the terminal reason. The LOCAL default
 * ({@link DEFAULT_DURABLE_RUNNER}, `process`) implements this as an in-process pipe (no socket). A
 * hosted PLATFORM adapter maps this channel onto its OWN relay publish/attach legs — the platform's
 * `AttachedChannel.relayUrl` is one BINDING of this channel, never a field of the core seam (NFR-001).
 *
 * PUBLISH-LEG NOTE (hosted streaming, optional). A hosted provider whose job runs in a separate
 * process/VM exposes an OPTIONAL {@link DurableChannel.publishUrl} so the job's worker leg can publish
 * downlink frames to the same channel id (the hosted platform's `POST <relay>/<id>/publish` leg). The local
 * default leaves it `undefined` (in-process pipe, no publish leg). The core NEVER mandates a URL.
 */
export interface DurableChannel {
  /** The job id this channel is bound to (channel-id match with {@link DurableJobHandle.id}). */
  readonly id: string;
  /** Always `true` — the channel is bidirectional (uplink + downlink). */
  readonly bidirectional: true;
  /** Write an uplink byte chunk / event to the job (e.g. stdin, a resize event, a control message). */
  send(data: DurableMessage): void;
  /** Subscribe to downlink byte chunks / events from the job. Returns an unsubscribe handle. */
  onMessage(listener: (msg: DurableMessage) => void): () => void;
  /** Fires ONCE when the channel closes, carrying the terminal reason (FR-004). Returns unsubscribe. */
  onClose(listener: (reason: DurableEndedReason) => void): () => void;
  /**
   * OPTIONAL hosted publish leg (the worker→host uplink for downlink frames). Present iff the provider
   * runs the job out-of-process and needs a publish endpoint (e.g. a relay). A `ws(s)://`/`http(s)://`
   * surface the provider's worker publishes to; the local in-process default omits it (NFR-001).
   */
  readonly publishUrl?: string;
}

/**
 * A single message on a {@link DurableChannel}. A byte chunk OR a typed event — transport-agnostic, so
 * a console PTY stream (bytes) and a structured job event (e.g. a rebake progress event) ride the same
 * channel. Byte payloads cross as `Uint8Array`; structured events as a tagged record. The provider
 * adapter (e.g. the platform relay's base64-over-JSON codec) owns wire encoding — the SWAP point.
 */
export type DurableMessage =
  | { readonly kind: 'bytes'; readonly data: Uint8Array }
  | { readonly kind: 'event'; readonly name: string; readonly data?: Readonly<Record<string, unknown>> };

// ---------------------------------------------------------------------------
// FR-001 / FR-005 — the DurableExecutionProvider contract (the primary seam).
// ---------------------------------------------------------------------------

/**
 * What a `DurableExecutionProviderRef` implementation satisfies — the swappable durable JOB/COMPUTE
 * HOST (FR-001). Exactly ONE wins per environment; the creds-free LOCAL default
 * ({@link DEFAULT_DURABLE_RUNNER}, `process`) wins when nothing is selected (FR-006). A provider may
 * declare which job kinds it supports (`kinds`) so a caller can reason pre-start.
 *
 * HARD CONSTRAINTS the implementation MUST satisfy:
 *   - The job is durable + long-lived; a job that ends only because a request timed out is a defect (NFR-007).
 *   - No project content is copied into the host; the data repo is read BY REFERENCE (P1, NFR-004).
 *   - Job output stays `Untrusted` until the §58 policy gate clears it; the channel never executes code (P6).
 *   - Secrets are referenced BY NAME in the plugin manifest, resolved once at boot under least privilege (P9).
 */
export interface DurableExecutionProvider {
  /** Identifies the concrete runner (e.g. `'process'`, or an opt-in provider's own token). A token, NOT hard-wired (NFR-005). */
  readonly runner: DurableRunnerToken;
  /**
   * The job kinds this provider can host (FR-002). A provider MAY support a subset (e.g. a console-only
   * provider lists `['console']`); the local default supports all kinds. Honest, introspectable — an
   * unsupported kind is reported, never faked.
   */
  readonly kinds: readonly DurableJobKind[];

  /** Provision (or reuse) the durable job and return a handle in `starting` (FR-003/FR-005). */
  start(spec: DurableJobSpec): Promise<DurableJobHandle>;

  /** Look up a job's current state (e.g. to learn readiness before attach) — bookkeeping only (FR-004). */
  status(id: string): Promise<DurableJobHandle>;

  /**
   * Attach a bidirectional channel to the running job once ready (FR-007). The caller MUST have passed
   * its host's authorization first — this method assumes authorization is done (the platform's
   * `mayAttach` predicate is the host's concern, not the core seam's). Returns a {@link DurableChannel}
   * — a byte/event pipe, NOT a relay URL. The local default returns an in-process pipe.
   */
  attach(id: string): Promise<DurableChannel>;

  /** End a job explicitly (FR-004). Idempotent. Idle/teardown policy is the provider's (see Clarifications). */
  end(id: string, reason: DurableEndedReason): Promise<void>;
}

// ---------------------------------------------------------------------------
// FR-006 — the creds-free LOCAL DEFAULT (the `process` runner).
// ---------------------------------------------------------------------------

/**
 * The LOCKED creds-free default runner (FR-006; OSS-only-defaults rule). `'process'` — the local
 * in-process runner: it runs the durable
 * job (e.g. the `0` agent loop) IN-PROCESS with ZERO credentials, and its `attach` returns an
 * IN-PROCESS pipe (no socket, no relay). So the CLI / `0 ui` run durable jobs locally with no env. Any
 * opt-in provider swaps in ONLY when its token is selected in `ever.yml` + its plugin is installed
 * (the opt-in tokens are enumerated in their own integration sections, never here); the default NEVER
 * widens off `process`. Surfaced as data so a resolver/test can assert the default is creds-free and is
 * NEVER one of the opt-in runners.
 */
export const DEFAULT_DURABLE_RUNNER: DurableRunnerToken = 'process';

/**
 * The RULE that governs opt-in runners — value-free and product-neutral. EVERY runner token other than
 * the creds-free NATIVE default (`DEFAULT_DURABLE_RUNNER`, `process`) is OPT-IN ONLY: selected ONLY
 * when a deployment explicitly names its token in `ever.yml` AND installs the plugin (NFR-005); NONE
 * may be auto-selected as a default. This holds even for an OSS opt-in backend — a distributed
 * orchestrator (even an OSS one) requires a backend the user provisions, so it is never the zero-config
 * default (the rule is about default-SELECTION, not licensing).
 *
 * The core enumerates NO product token: the named opt-in tokens live ONLY in their scoped integration
 * sections (the per-provider integration contract(s) of this feature and the provider mappings in
 * `data-model.md` / `research.md`).
 * `isOptInDurableRunner` expresses the rule structurally — anything that is not the NATIVE default is
 * opt-in — so a resolver/test can assert "the default is creds-free and is NEVER an opt-in runner"
 * without this core file ever naming a backend.
 */
export const isOptInDurableRunner = (runner: DurableRunnerToken): boolean =>
  runner !== DEFAULT_DURABLE_RUNNER;

/**
 * The declarative selection of the active durable backend — the `ever.yml` `runner:` block (FR-010).
 * A token (matched against a plugin's name tokens) + an optional runner-scoped options block (e.g. an
 * endpoint host, a queue name). Reaches the kernel through the existing declarative-selection
 * waterfall — the kernel never opens `ever.yml`; secrets are referenced BY NAME only (P1, P9). Omit it
 * entirely → the creds-free `process` runner wins (FR-006).
 */
export interface DurableRunnerSelection {
  /** The runner token (e.g. `@ever-zero/plugin-runner-<x>` / `ever-plugin-runner-<x>` / `<x>`). */
  readonly token: string;
  /** Optional runner-scoped options threaded to the provider at boot (non-secret config only). */
  readonly options?: Readonly<Record<string, unknown>>;
}

// ---------------------------------------------------------------------------
// FR-013 — UI status surface (the active runner), contributed via 048.
// ---------------------------------------------------------------------------

/**
 * A small, value-free descriptor of the ACTIVE durable backend, so a status surface can show it
 * (FR-013). Contributed as a page via feature 048's `UiSurfacePoint`
 * (`definePoint<UiSurfaceContribution>('ever.ui-surface')`) and resolves its provider through 048's
 * `PageContext.resolve(DurableExecutionProviderRef)` / `PageDataResolver` seam — NOT the whole-
 * workspace `ctx.data`. Carries the runner token + the supported kinds + a creds-free flag; NEVER a
 * secret value or an endpoint credential (NFR-006). With no provider bound it degrades to 048's honest
 * empty state (`table.emptyText`), never a hard "not provisioned" error. The contributing page uses
 * ONLY existing catalog kinds + the five 048-added kinds (048 FR-012 enumerates these as exactly
 * `nav`, `table`, `key-value`, `log-stream`, `metric`); the page uses only the `nav`/`key-value`/
 * `table` subset and introduces NO new kind.
 */
export interface DurableRunnerStatus {
  /** The active runner token (e.g. `'process'`, or an opt-in provider's own token). */
  readonly runner: DurableRunnerToken;
  /** Whether the active runner is the creds-free default (`true` for `process`). */
  readonly credsFree: boolean;
  /** The job kinds the active runner hosts (FR-002). */
  readonly kinds: readonly DurableJobKind[];
  /** Non-secret, addressable endpoint label (e.g. `'in-process'` or a host) — NEVER a credential. */
  readonly endpointLabel?: string;
}

// ---------------------------------------------------------------------------
// Token mint (PROPOSED) — identical ceremony to every existing ref.
// ---------------------------------------------------------------------------

/**
 * Minted exactly like every existing ref via `defineToken<T>(id)` — a phantom-typed `ProviderRef<T>`
 * (`plugin/src/tokens.ts`). Winner-take-all per ref; selected by the `ever.yml` `runner:` token;
 * resolved ONCE at boot. The creds-free `process` default wins when no `runner:` is selected (FR-006).
 *
 *   import { defineToken } from '@ever-zero/plugin';
 *   export const DurableExecutionProviderRef =
 *     defineToken<DurableExecutionProvider>('ever.durable-execution');
 *
 * Additive (FR-012): existing tokens — `AgentRuntimeRef`, `DeployTargetRef`, etc. — are unchanged.
 * This is ORTHOGONAL to `AgentRuntimeRef` (035): that selects HOW the agent runs; this selects WHICH
 * backend hosts long-lived jobs (see `// RELATION TO 035`).
 */
export declare const DurableExecutionProviderRef: ProviderRef<DurableExecutionProvider>;

// RELATION TO 035 (orthogonal — do NOT duplicate 035's facets).
//   035 `AgentRuntime` (`AgentRuntimeRef`): the AGENT runtime — lifecycle + the request-path
//     `AgentProvider` facet + OPTIONAL durable `sessions` / `schedules` facets (HOW the agent runs).
//   055 `DurableExecutionProvider` (`DurableExecutionProviderRef`): the durable JOB/COMPUTE HOST
//     (WHICH backend runs long-lived background jobs). A 035 durable `Session` or `Schedule` MAY ride
//     ON a 055 backend when hosted — modeled as a `DurableJobSpec.kind:'task'` carrying the session/
//     schedule ref in `payload` — but 055 NEITHER owns NOR re-declares the 035 facets. The two refs
//     are selected independently in `ever.yml` (`runtime:` vs `runner:`).
//
// RELATION TO the server-sandbox seam (sibling, NOT redefined). `ServerSandbox` / `SandboxProvider`
//   / `ServerSandboxBackend` (`@ever-zero/core/src/policy/sandbox.ts`, 026) bound ONE cleared run; a
//   `DurableExecutionProvider` hosts a LONG-LIVED job. A provider MAY run its job body inside a
//   `ServerSandbox`, but neither seam subsumes the other (NFR-002, additive).

// INVARIANTS (covered by contract tests):
// I1. Exactly ONE provider wins `DurableExecutionProviderRef` per environment; with no `ever.yml`
//     `runner:` selection the creds-free `DEFAULT_DURABLE_RUNNER` (`process`) wins (FR-001, FR-006).
// I2. `DEFAULT_DURABLE_RUNNER` is creds-free and is NEVER opt-in — `isOptInDurableRunner(DEFAULT_DURABLE_RUNNER)`
//     is `false`, and every other token is opt-in; the local default's `attach` returns an in-process
//     pipe with `publishUrl === undefined` (FR-006, NFR-001).
// I3. The core seam is TRANSPORT-AGNOSTIC: no `DurableChannel` field is a relay URL except the OPTIONAL
//     `publishUrl`, which the local default omits; the hosted platform's `relayUrl` is a host binding, never a
//     core field (FR-007, NFR-001).
// I4. `DurableJobSpec` carries NO secret value and NO project content; `dataRepo` is read BY REFERENCE
//     and never copied/written back (P1, NFR-004, NFR-006).
// I5. `DurableJobHandle` is content-free bookkeeping; project content and stream bytes never cross it
//     (they ride the `DurableChannel`) (FR-004, NFR-004).
// I6. A job that ends only because a request/HTTP call timed out is a defect — handles report `running`
//     across request boundaries; `ended` requires an explicit `end` or a real terminal job state (NFR-007).
// I7. Job output stays `Untrusted<…>` until the §58 gate clears it; the seam exposes NO API that marks
//     job output trusted and the channel never executes received bytes (P6, FR-011).
// I8. 055 does NOT re-declare 035's `sessions`/`schedules` facets; a hosted 035 session/schedule rides
//     a 055 backend ONLY as a `DurableJobSpec.kind:'task'` payload (FR-009).
// I9. The `runner:` selection + all provider options are declarative `ever.yml` (never `ever.config.ts`);
//     selecting/swapping a backend is a reviewable, reversible diff (P1, P10, FR-010, NFR-008).
