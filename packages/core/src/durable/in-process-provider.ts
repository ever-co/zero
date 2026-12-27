/**
 * The creds-free IN-PROCESS durable provider floor — the `process` default's in-memory job host.
 * @ever-zero/core · packages/core/src/durable/in-process-provider.ts
 *
 * Feature 055-durable-execution-providers. FR-006 (the DEFAULT provider is the creds-free local
 * `process` runner; its `attach` returns an in-process pipe — no socket, no hosted publish leg,
 * `publishUrl` undefined), NFR-001 (transport-agnostic), NFR-007 (durable across request
 * boundaries — a job ends ONLY on explicit `end` or a real terminal state, never a timeout).
 * Constitution P8/P9 (swappable; zero credentials).
 *
 * This is the dependency-free FLOOR: a pure in-memory job table + linked in-process pipes. It runs
 * no child process itself — @ever-zero/runtime's `process` runner builds ON it, adding the
 * child-process job body (the spawn floor) while reusing these exact channel semantics for
 * non-command jobs. The kernel binds THIS floor when no plugin wins and no host injected a fuller
 * `process` runner, so `DurableExecutionProviderRef` ALWAYS resolves creds-free (FR-001, I1).
 *
 * The `jobChannel(id)` accessor is the HOST-side (additive, non-seam) surface: the local default
 * fans out a single shared in-process stream (the shipped CL-3 default), and the host wiring that
 * actually RUNS the job body (e.g. the `0 ui` console surface pumping a PTY) reads/writes the job
 * side through it. Nothing here executes received bytes (P6, FR-011).
 */

import {
  assertSupportedDurableKind,
  DEFAULT_DURABLE_RUNNER,
  type DurableExecutionProvider,
  type DurableJobHandle,
  type DurableJobKind,
  type DurableJobSpec,
  type DurableJobState,
} from "./durable-execution.js";
import {
  createInProcessDurablePipe,
  type DurableChannel,
  type DurableEndedReason,
  type InProcessDurablePipe,
} from "./durable-channel.js";

/** The job kinds the creds-free local default hosts — ALL of them (FR-002/FR-006). */
export const IN_PROCESS_DURABLE_KINDS: readonly DurableJobKind[] = ["console", "rebake", "task"];

/** One in-memory durable job (module-private bookkeeping — content-free, I5). */
interface InProcessJob {
  readonly spec: DurableJobSpec;
  readonly pipe: InProcessDurablePipe;
  state: DurableJobState;
  endedReason?: DurableEndedReason;
}

/**
 * The in-process `process` provider surface: the seam PLUS the host-facing `jobChannel` accessor
 * (additive — the seam itself is unchanged; a consumer typed against `DurableExecutionProvider`
 * sees exactly the four methods).
 */
export interface InProcessDurableProvider extends DurableExecutionProvider {
  readonly runner: typeof DEFAULT_DURABLE_RUNNER;
  /** The JOB-side end of a job's in-process pipe — the surface the host's job body pumps. */
  jobChannel(id: string): DurableChannel | undefined;
}

/** Options for {@link createInProcessDurableProvider} (tests/hosts — all optional, creds-free). */
export interface InProcessDurableProviderOptions {
  /** Override the kinds advertised (default: ALL — {@link IN_PROCESS_DURABLE_KINDS}). */
  readonly kinds?: readonly DurableJobKind[];
  /** Job-id factory (default: `<ref>-<n>` monotonic — stable and collision-free in one process). */
  readonly jobId?: (spec: DurableJobSpec) => string;
}

/**
 * Build the creds-free in-memory `process` floor (FR-006). ZERO credentials, ZERO configuration:
 * `start` registers the job and returns a handle already `running`/ready (an in-process job needs
 * no remote provisioning round-trip); `attach` returns the viewer end of the in-process pipe;
 * `end` closes the pipe and records the terminal reason. A job NEVER ends on its own (NFR-007,
 * CL-4 shipped default: no automatic teardown) — `ended` requires an explicit `end`.
 */
export function createInProcessDurableProvider(
  options: InProcessDurableProviderOptions = {},
): InProcessDurableProvider {
  const kinds = options.kinds ?? IN_PROCESS_DURABLE_KINDS;
  const jobs = new Map<string, InProcessJob>();
  let seq = 0;
  const nextId = options.jobId ?? ((spec: DurableJobSpec) => `${spec.ref}-${++seq}`);

  function handleOf(id: string, job: InProcessJob): DurableJobHandle {
    return {
      id,
      runner: DEFAULT_DURABLE_RUNNER,
      // `ready` gates attach (FR-005): an in-process job is ready as soon as it is running.
      ready: job.state === "running",
      state: job.state,
      ...(job.endedReason !== undefined ? { endedReason: job.endedReason } : {}),
    };
  }

  function mustGet(id: string): InProcessJob {
    const job = jobs.get(id);
    if (job === undefined) {
      throw new Error(`unknown durable job "${id}" (never started on the in-process runner)`);
    }
    return job;
  }

  return {
    runner: DEFAULT_DURABLE_RUNNER,
    kinds,
    async start(spec: DurableJobSpec): Promise<DurableJobHandle> {
      assertSupportedDurableKind({ runner: DEFAULT_DURABLE_RUNNER, kinds }, spec.kind); // FR-002 honesty
      const id = nextId(spec);
      const job: InProcessJob = { spec, pipe: createInProcessDurablePipe(id), state: "running" };
      jobs.set(id, job);
      return handleOf(id, job);
    },
    async status(id: string): Promise<DurableJobHandle> {
      // Bookkeeping only (I5); reports `running` across any request boundary — the in-memory job
      // has NO timeout path at all (NFR-007, I6).
      return handleOf(id, mustGet(id));
    },
    async attach(id: string): Promise<DurableChannel> {
      // The viewer end of the in-process pipe: no socket, `publishUrl` undefined (I2/I3).
      return mustGet(id).pipe.viewer;
    },
    async end(id: string, reason: DurableEndedReason): Promise<void> {
      const job = jobs.get(id);
      if (job === undefined || job.state === "ended") return; // idempotent (FR-004)
      job.state = "ended";
      job.endedReason = reason;
      job.pipe.close(reason);
    },
    jobChannel(id: string): DurableChannel | undefined {
      return jobs.get(id)?.pipe.job;
    },
  };
}
