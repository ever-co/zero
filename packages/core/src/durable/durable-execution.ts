/**
 * Durable-execution seam — the swappable durable JOB/COMPUTE HOST contract (055).
 * @ever-zero/core · packages/core/src/durable/durable-execution.ts
 *
 * Feature 055-durable-execution-providers (contracts/durable-execution-seam.ts, vendored).
 * Grounding: §67/§68/§71.6 (the `0` agent loop runs as a process wherever the dashboard runs —
 * locally, or a remote/background job when hosted), §69 (durable, long-lived background jobs),
 * §31/§32 (one-winner provider refs selected by token in `ever.yml`, resolved once at boot).
 * FR-001..FR-006, FR-009, FR-010, FR-014; NFR-001..NFR-008. Constitution: P1 (the `runner:`
 * selection is declarative `ever.yml`; the data repo is read BY REFERENCE, never copied into the
 * host), P2 (the durable host is a swappable backend, NOT the request handler), P4 (the durable job
 * is the EXCEPTION path — re-bakes/console — never the request hot path), P6 (job output stays
 * `Untrusted` until the §58 gate), P8 (everything swappable behind a typed interface), P9 (plugins
 * selected by token, least privilege, secrets BY NAME).
 *
 * GENERALIZED beyond the console (FR-002): `DurableJobSpec.kind` is an open union so the seam
 * serves the hosted agent console (021's de-facto `ConsoleRunner` origin), the 031 re-bake jobs,
 * and future durable tasks. ADDITIVE (NFR-002): this EXTENDS the existing seam family — the
 * server-sandbox seam (`ServerSandbox`/`SandboxProvider`, ../policy/sandbox.ts, 026) is a SIBLING
 * (a sandbox bounds ONE cleared run; a durable provider hosts a LONG-LIVED job) and 035's
 * `AgentRuntime` (../runtime, `AgentRuntimeRef`) is ORTHOGONAL (HOW the agent runs vs WHICH backend
 * hosts long-lived jobs) — neither is redefined here.
 *
 * RELATION TO 035 (FR-009, I8): a 035 durable `Session`/`Schedule` MAY ride ON a 055 backend when
 * hosted — modeled ONLY as a `DurableJobSpec.kind:'task'` carrying the session/schedule ref in
 * `payload`. 055 neither owns nor re-declares the 035 `sessions`/`schedules` facets; the two refs
 * are selected independently in `ever.yml` (`runtime:` vs `runner:`).
 *
 * NATIVE phrasing only — no product/runner name appears in this core file: the opt-in runner
 * tokens are enumerated ONLY in their own scoped integration packages (FR-008).
 */

import type { DurableChannel, DurableEndedReason } from "./durable-channel.js";

/**
 * The kind of durable job. GENERALIZED beyond the console (FR-002): the open union admits future
 * durable units without a contract change.
 *   - `console` : a hosted `0` agent console + PTY (the hosted-console case; the de-facto origin).
 *   - `rebake`  : a re-bake / re-materialize job (031) — a durable job, NOT the hot path (P4).
 *   - `task`    : a generic durable task (may carry a 035 session/schedule ref — see RELATION TO 035).
 */
export type DurableJobKind = "console" | "rebake" | "task" | (string & {});

/**
 * The user's OWN data repo, read BY REFERENCE (P1, NFR-003/NFR-004): the provider clones/reads this
 * Git repo to run the job; it MUST NOT copy content into the durable host and MUST NOT commit
 * code/artifacts back to it. Generic host union — never a vendor lock. (Named `DurableDataRepoRef`
 * because @ever-zero/core's existing `DataRepoRef` (../data-repo.ts) is the PATH-scoped fact reference —
 * a different, pre-existing seam this feature must not redefine; the two are siblings.)
 */
export interface DurableDataRepoRef {
  readonly host: "github" | "gitlab" | "generic" | (string & {});
  readonly owner: string;
  readonly name: string;
}

/**
 * What a caller hands a provider to START a durable job (FR-003). Addresses/handles ONLY — the data
 * repo is read BY REFERENCE; secrets are referenced BY NAME in the plugin manifest, never inlined
 * here (P9, NFR-006). `payload` carries job-kind-specific, CONTENT-FREE parameters (e.g. a route
 * set for `rebake`, a session id for `task`) — never a secret VALUE or project CONTENT (I4).
 */
export interface DurableJobSpec {
  /** The job kind (open union — FR-002). */
  readonly kind: DurableJobKind;
  /** The project/job reference this job is bound to (e.g. a project slug). Opaque to the core. */
  readonly ref: string;
  /** Job-kind-specific, content-free parameters. NEVER a secret value or project content (NFR-006). */
  readonly payload?: Readonly<Record<string, unknown>>;
  /** The user's OWN data repo, read BY REFERENCE (P1) — never copied, never written back. */
  readonly dataRepo?: DurableDataRepoRef;
}

/** The lifecycle state of a durable job (FR-004). `starting` → `running` → `ended`. */
export type DurableJobState = "starting" | "running" | "ended";

// `DurableEndedReason` is owned by ./durable-channel.ts (the channel's onClose carries it too);
// re-exported below so the seam reads as one surface.
export type { DurableEndedReason };

/**
 * The runner token that produced a handle — a token, NOT a hard-wired vendor (NFR-005). A GENERIC
 * OPEN UNION: it names ONLY the creds-free NATIVE default (`process`, FR-006) and stays open so ANY
 * opt-in provider reports its real token without a core change and without this file ever naming a
 * backend (the opt-in tokens live ONLY in their scoped integration packages — FR-008).
 */
export type DurableRunnerToken =
  | "process" // the creds-free local/in-process NATIVE default (FR-006) — always available, zero credentials
  | (string & {}); // any opt-in provider's own token — named ONLY in its scoped integration package

/**
 * An opaque, CONTENT-FREE handle to a durable job (FR-004, I5). Bookkeeping ONLY — no project
 * content, no secret value, no stream bytes cross here (bytes ride the {@link DurableChannel}).
 * The generalized lift of the platform console runner's `JobHandle`/session shape.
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

/**
 * What a `DurableExecutionProviderRef` implementation satisfies — the swappable durable JOB/COMPUTE
 * HOST (FR-001/FR-003). Exactly ONE wins per environment (FR-005); the creds-free LOCAL default
 * ({@link DEFAULT_DURABLE_RUNNER}, `process`) wins when nothing is selected (FR-006).
 *
 * HARD CONSTRAINTS the implementation MUST satisfy:
 *   - The job is durable + long-lived; a job that ends only because a request timed out is a
 *     defect (NFR-007, I6) — `ended` requires an explicit `end` or a real terminal job state.
 *   - No project content is copied into the host; the data repo is read BY REFERENCE (P1, I4).
 *   - Job output stays `Untrusted` until the §58 policy gate clears it; the channel never executes
 *     received bytes (P6, FR-011, I7).
 *   - Secrets are referenced BY NAME in the plugin manifest, resolved under least privilege (P9);
 *     a blank credential is ABSENT (typed not-provisioned), never an empty token on the wire.
 */
export interface DurableExecutionProvider {
  /** Identifies the concrete runner (e.g. `'process'`, or an opt-in provider's own token). */
  readonly runner: DurableRunnerToken;
  /**
   * The job kinds this provider can host (FR-002). Honest, introspectable — an unsupported kind is
   * reported ({@link UnsupportedDurableJobKindError}), never faked or silently no-oped.
   */
  readonly kinds: readonly DurableJobKind[];
  /** Provision (or reuse) the durable job and return a handle in `starting` (FR-003/FR-005). */
  start(spec: DurableJobSpec): Promise<DurableJobHandle>;
  /** Look up a job's current state (e.g. readiness before attach) — bookkeeping only (FR-004). */
  status(id: string): Promise<DurableJobHandle>;
  /**
   * Attach a bidirectional channel to the running job once ready (FR-007). Assumes the caller has
   * passed its host's authorization (the host's attach predicate is the host's concern, not the
   * core seam's). Returns a {@link DurableChannel} — a byte/event pipe, NOT a relay URL.
   */
  attach(id: string): Promise<DurableChannel>;
  /** End a job explicitly (FR-004). Idempotent. Idle/teardown policy is the provider's (CL-4). */
  end(id: string, reason: DurableEndedReason): Promise<void>;
}

/** The stable token id of the durable-execution seam (mirrors `DurableExecutionProviderRef.id`). */
export const DURABLE_EXECUTION_TOKEN_ID = "ever.durable-execution";

/**
 * The LOCKED creds-free default runner (FR-006; OSS-only-defaults). `'process'` — the local
 * in-process runner: it runs the durable job IN-PROCESS with ZERO credentials, and its `attach`
 * returns an IN-PROCESS pipe (no socket, no hosted publish leg). Any opt-in provider swaps in ONLY
 * when its token is selected in `ever.yml` + its plugin is installed; the default NEVER widens off
 * `process`. Surfaced as data so a resolver/test can assert the default is creds-free (I1/I2).
 */
export const DEFAULT_DURABLE_RUNNER: DurableRunnerToken = "process";

/**
 * The RULE that governs opt-in runners — value-free and product-neutral (NFR-005, I2). EVERY runner
 * token other than the creds-free NATIVE default is OPT-IN ONLY: selected ONLY when a deployment
 * explicitly names its token in `ever.yml` AND installs the plugin; NONE may be auto-selected. This
 * holds even for an OSS opt-in backend — a distributed orchestrator requires a backend the user
 * provisions, so it is never the zero-config default (the rule is about default SELECTION, not
 * licensing). The core enumerates NO product token: `isOptInDurableRunner` expresses the rule
 * STRUCTURALLY — anything that is not the native default is opt-in.
 */
export const isOptInDurableRunner = (runner: DurableRunnerToken): boolean =>
  runner !== DEFAULT_DURABLE_RUNNER;

/**
 * The declarative selection of the active durable backend — the `ever.yml` `runner:` block
 * (FR-010, I9). A token (matched against a plugin's name tokens) + an optional runner-scoped
 * options block (NON-SECRET config only — e.g. an endpoint host, a queue name). Reaches the kernel
 * through the existing declarative-selection waterfall — the kernel never opens `ever.yml`; secrets
 * are referenced BY NAME only (P1, P9). Omit it entirely → the creds-free `process` runner wins.
 */
export interface DurableRunnerSelection {
  /** The runner token (e.g. `@ever-zero/plugin-runner-<x>` / `ever-plugin-runner-<x>` / `<x>`). */
  readonly token: string;
  /** Optional runner-scoped options threaded to the provider at boot (non-secret config only). */
  readonly options?: Readonly<Record<string, unknown>>;
}

/**
 * Typed "this provider does not host that job kind" failure (FR-002 honesty; the edge case
 * "a console-only provider is asked for a rebake"). Thrown by providers (and the kernel's durable
 * registry) instead of a silent no-op — the unsupported kind is REPORTED, never faked.
 */
export class UnsupportedDurableJobKindError extends Error {
  readonly reason = "unsupported-kind" as const;
  readonly kind: DurableJobKind;
  readonly runner: DurableRunnerToken;
  readonly kinds: readonly DurableJobKind[];
  constructor(runner: DurableRunnerToken, kind: DurableJobKind, kinds: readonly DurableJobKind[]) {
    super(
      `durable runner "${runner}" does not host job kind "${kind}" — it advertises [${kinds.join(", ")}] ` +
        `(FR-002: an unsupported kind is reported honestly, never silently no-oped)`,
    );
    this.name = "UnsupportedDurableJobKindError";
    this.runner = runner;
    this.kind = kind;
    this.kinds = kinds;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Typed "the selected durable backend is not provisioned" failure (NFR-006 / the FR-014 sibling):
 * the provider's own credential/SDK is ABSENT at use time — an actionable configuration gap, not a
 * bug, and DISTINCT from the boot-time selection error a selected-but-missing PLUGIN raises. A
 * blank/whitespace credential is treated as ABSENT (never sent as an empty token on the wire).
 */
export class DurableNotProvisionedError extends Error {
  readonly reason = "not-provisioned" as const;
  readonly runner: DurableRunnerToken;
  constructor(runner: DurableRunnerToken, detail: string) {
    super(`durable runner "${runner}" is not provisioned — ${detail}`);
    this.name = "DurableNotProvisionedError";
    this.runner = runner;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Guard a `start(spec)` against the provider's advertised `kinds` (FR-002). Shared by the shipped
 * providers and the kernel durable registry so kind-honesty is enforced in ONE place.
 */
export function assertSupportedDurableKind(
  provider: Pick<DurableExecutionProvider, "runner" | "kinds">,
  kind: DurableJobKind,
): void {
  if (!provider.kinds.includes(kind)) {
    throw new UnsupportedDurableJobKindError(provider.runner, kind, provider.kinds);
  }
}
