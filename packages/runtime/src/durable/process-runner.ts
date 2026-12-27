/**
 * The creds-free local `process` durable runner — the 055 seam's shipped DEFAULT provider.
 * @ever-zero/runtime · packages/runtime/src/durable/process-runner.ts
 *
 * Feature 055-durable-execution-providers (contracts/durable-execution-seam.ts). FR-006 (the
 * DEFAULT provider is the creds-free local `process` runner: durable jobs run IN-PROCESS/AS LOCAL CHILD PROCESSES with ZERO credentials;
 * `attach` returns an in-process pipe — no socket, no hosted publish leg, `publishUrl` undefined),
 * FR-002 (hosts ALL kinds: console/rebake/task), NFR-001 (transport-agnostic channel), NFR-007
 * (a job ends ONLY on explicit `end` or a real terminal process state — never a request timeout).
 * Constitution P6 (bytes are carried, never executed — output stays `Untrusted` until §58),
 * P8/P9 (the swappable default; zero credentials, zero `needs`).
 *
 * TWO job bodies behind ONE provider:
 *   - a spec whose `payload.command` names an executable (e.g. the `0` agent loop for a
 *     `kind:'console'` job) SPAWNS a local child process via an injectable spawner PORT —
 *     `child_process` pipes by default, mirroring the ui plugin's console `PtySpawner`
 *     (`childProcessSpawner`) floor: stdout/stderr bytes flow DOWN the channel, `send`t bytes
 *     flow INTO stdin, process exit closes the channel (`completed` on exit 0, `crashed` else);
 *   - a spec WITHOUT a command is a pure in-memory job hosted on @ever-zero/core's in-process floor
 *     (`createInProcessDurableProvider`) — the host wiring pumps the job side via `jobChannel`.
 *
 * The kernel's resolve chain binds this runner through `KernelOptions.durableProvider` (the CLI's
 * kernel-bridge injects it), with @ever-zero/core's in-memory floor as the always-present fallback —
 * either way the `process` default is creds-free and NEVER opt-in (I2).
 *
 * TODO(055 CL-3/CL-4): re-attach/fan-out is the shared in-process stream; no automatic idle
 *   teardown (a job ends only on explicit `end` or real process exit); routed to Governance.
 */

import { spawn } from "node:child_process";
import {
  assertSupportedDurableKind,
  createInProcessDurablePipe,
  createInProcessDurableProvider,
  DEFAULT_DURABLE_RUNNER,
  IN_PROCESS_DURABLE_KINDS,
  type DurableChannel,
  type DurableEndedReason,
  type DurableExecutionProvider,
  type DurableJobHandle,
  type DurableJobKind,
  type DurableJobSpec,
  type DurableJobState,
  type InProcessDurablePipe,
} from "@ever-zero/core";

/** What the process runner spawns for a command-carrying job (content-free addresses only). */
export interface ProcessJobCommand {
  /** Executable to spawn (e.g. the `0` CLI). */
  readonly command: string;
  /** Arguments (e.g. `['console', projectName]`). */
  readonly args?: readonly string[];
  /** Working directory (typically the project's data-repo checkout). */
  readonly cwd?: string;
  /** Environment for the child (defaults to the parent env — still zero REQUIRED creds). */
  readonly env?: Record<string, string | undefined>;
}

/** A spawned child surface — the injectable PORT (mirrors the ui plugin's `PtySpawner` port). */
export interface SpawnedProcess {
  /** OS process id (0 if never spawned). */
  readonly pid: number;
  /** Write input bytes to the process stdin. */
  write(data: Uint8Array): void;
  /** Subscribe to stdout+stderr bytes. Returns unsubscribe. */
  onData(listener: (chunk: Uint8Array) => void): () => void;
  /** Fires once when the process terminates. `clean` = exit code 0, no kill signal. */
  onExit(listener: (clean: boolean) => void): () => void;
  /** Terminate the process. */
  kill(): void;
}

/** The spawner port so a PTY-backed host can replace the pipe floor without touching callers. */
export interface ProcessSpawner {
  spawn(cmd: ProcessJobCommand): SpawnedProcess;
}

/** The default, dependency-free spawner: `child_process` pipes (no TTY sizing — the floor). */
export const childProcessSpawner: ProcessSpawner = {
  spawn(cmd: ProcessJobCommand): SpawnedProcess {
    const child = spawn(cmd.command, [...(cmd.args ?? [])], {
      cwd: cmd.cwd,
      env: (cmd.env ?? process.env) as NodeJS.ProcessEnv,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const dataListeners = new Set<(chunk: Uint8Array) => void>();
    const exitListeners = new Set<(clean: boolean) => void>();
    let exited = false;
    const emitData = (chunk: Buffer): void => {
      for (const l of [...dataListeners]) l(new Uint8Array(chunk));
    };
    child.stdout?.on("data", emitData);
    child.stderr?.on("data", emitData);
    const emitExit = (clean: boolean): void => {
      if (exited) return;
      exited = true;
      for (const l of [...exitListeners]) l(clean);
      exitListeners.clear();
      dataListeners.clear();
    };
    child.on("error", () => emitExit(false)); // e.g. ENOENT — a crash, never a silent hang
    child.on("exit", (code, signal) => emitExit(code === 0 && signal == null));
    return {
      pid: child.pid ?? 0,
      write(data: Uint8Array): void {
        if (exited) return; // no stdin after exit — drop quietly (mirrors the ui PtySpawner)
        child.stdin?.write(data);
      },
      onData(listener) {
        dataListeners.add(listener);
        return () => dataListeners.delete(listener);
      },
      onExit(listener) {
        if (exited) {
          listener(false);
          return () => {};
        }
        exitListeners.add(listener);
        return () => exitListeners.delete(listener);
      },
      kill(): void {
        child.kill();
      },
    };
  },
};

/** Options for {@link createProcessDurableProvider} (all optional — the default is creds-free). */
export interface ProcessDurableProviderOptions {
  /** The spawner port (default: `child_process` pipes; a PTY-backed host swaps in here). */
  readonly spawner?: ProcessSpawner;
  /** Override the kinds advertised (default: ALL — console/rebake/task). */
  readonly kinds?: readonly DurableJobKind[];
}

/** One spawned durable job (module-private bookkeeping — content-free, I5). */
interface SpawnedJob {
  readonly pipe: InProcessDurablePipe;
  readonly proc: SpawnedProcess;
  state: DurableJobState;
  endedReason?: DurableEndedReason;
}

/** Read the optional `payload.command` block of a spec (content-free addresses only, I4). */
function commandOf(spec: DurableJobSpec): ProcessJobCommand | undefined {
  const raw = spec.payload?.["command"];
  if (typeof raw !== "string" || raw.length === 0) return undefined;
  const args = spec.payload?.["args"];
  const cwd = spec.payload?.["cwd"];
  return {
    command: raw,
    ...(Array.isArray(args) ? { args: args.filter((a): a is string => typeof a === "string") } : {}),
    ...(typeof cwd === "string" ? { cwd } : {}),
  };
}

/**
 * Build the creds-free local `process` provider (FR-006) — the shipped zero-config default the
 * CLI/`0 ui` bind so durable jobs run locally with NO credentials. Command-carrying jobs spawn a
 * REAL local child process bridged onto the in-process channel; command-less jobs are pure
 * in-memory (delegated to @ever-zero/core's floor). `publishUrl` is `undefined` on every channel (I2).
 */
export function createProcessDurableProvider(
  options: ProcessDurableProviderOptions = {},
): DurableExecutionProvider {
  const spawner = options.spawner ?? childProcessSpawner;
  const kinds = options.kinds ?? IN_PROCESS_DURABLE_KINDS;
  // Command-less jobs ride the core in-memory floor (same runner token, same channel semantics).
  const inMemory = createInProcessDurableProvider({ kinds });
  const spawned = new Map<string, SpawnedJob>();
  let seq = 0;

  function handleOf(id: string, job: SpawnedJob): DurableJobHandle {
    return {
      id,
      runner: DEFAULT_DURABLE_RUNNER,
      ready: job.state === "running",
      state: job.state,
      ...(job.endedReason !== undefined ? { endedReason: job.endedReason } : {}),
    };
  }

  return {
    runner: DEFAULT_DURABLE_RUNNER,
    kinds,
    async start(spec: DurableJobSpec): Promise<DurableJobHandle> {
      assertSupportedDurableKind({ runner: DEFAULT_DURABLE_RUNNER, kinds }, spec.kind); // FR-002
      const cmd = commandOf(spec);
      if (cmd === undefined) return inMemory.start(spec); // the pure in-memory body
      const id = `${spec.ref}-p${++seq}`;
      const pipe = createInProcessDurablePipe(id);
      const proc = spawner.spawn(cmd);
      const job: SpawnedJob = { pipe, proc, state: "running" };
      spawned.set(id, job);
      // Downlink: child stdout/stderr bytes → the channel (carried, NEVER executed — P6).
      proc.onData((chunk) => pipe.job.send({ kind: "bytes", data: chunk }));
      // Uplink: viewer `send` bytes → child stdin (events other than bytes are host-level control).
      pipe.job.onMessage((msg) => {
        if (msg.kind === "bytes") proc.write(msg.data);
      });
      // Real terminal state: process exit ends the job (NFR-007 — the ONLY non-explicit ending).
      proc.onExit((clean) => {
        if (job.state === "ended") return;
        job.state = "ended";
        job.endedReason = clean ? "completed" : "crashed";
        pipe.close(job.endedReason);
      });
      return handleOf(id, job);
    },
    async status(id: string): Promise<DurableJobHandle> {
      const job = spawned.get(id);
      if (job === undefined) return inMemory.status(id);
      // Content-free bookkeeping; reports `running` across any request boundary (NFR-007, I6).
      return handleOf(id, job);
    },
    async attach(id: string): Promise<DurableChannel> {
      const job = spawned.get(id);
      if (job === undefined) return inMemory.attach(id);
      // The viewer end of the in-process pipe: no socket, `publishUrl` undefined (I2/I3).
      return job.pipe.viewer;
    },
    async end(id: string, reason: DurableEndedReason): Promise<void> {
      const job = spawned.get(id);
      if (job === undefined) return inMemory.end(id, reason);
      if (job.state === "ended") return; // idempotent (FR-004)
      job.state = "ended";
      job.endedReason = reason;
      job.proc.kill();
      job.pipe.close(reason);
    },
  };
}
