/**
 * Spawn the Ink agent loop (§39) as a local process for a project, exposing its lifecycle + a
 * bidirectional byte stream (the PTY).
 *
 * This module ONLY spawns/attaches — it does NOT implement the Ink agent loop itself (that is the
 * `0 console` agentic TUI, feature 006). The browser is only the screen; the model does NOT run in
 * the browser (FR-003). The byte stream is relayed to a WebSocket by `./relay.ts`.
 *
 * A true PTY (pseudo-terminal) gives wterm real selection/copy/find. `node-pty` is the production
 * backend (Appendix L.4); to keep this OPTIONAL plugin's deps light and avoid pinning node-pty's
 * native build, the PTY is an injectable PORT with a `child_process`-backed fallback (pipes, no TTY
 * sizing). TODO(M2): provide a node-pty-backed `PtySpawner` for full TTY fidelity — deferred:
 * node-pty is a native optional dependency deliberately kept out of this light plugin; the
 * `child_process` PtySpawner fallback (no TTY sizing) is the default until a host opts into node-pty.
 */
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';

/** Lifecycle of the spawned agent-loop process, mirrored into `StreamedConsoleSession.status`. */
export type PtyStatus = 'starting' | 'live' | 'exited' | 'crashed';

/** A bidirectional byte channel to the agent-loop process (the PTY surface the relay pumps). */
export interface PtyHandle {
  readonly projectName: string;
  /** OS process id of the agent loop (0 if not yet/never spawned). */
  readonly pid: number;
  status(): PtyStatus;
  /** Write input bytes (keystrokes) to the process. */
  write(data: Uint8Array | string): void;
  /** Subscribe to output bytes from the process. Returns an unsubscribe fn. */
  onData(listener: (chunk: Uint8Array) => void): () => void;
  /** Subscribe to a terminal lifecycle change. Returns an unsubscribe fn. */
  onStatus(listener: (status: PtyStatus) => void): () => void;
  /** Resize the terminal (cols × rows) — no-op on the pipe fallback. */
  resize(cols: number, rows: number): void;
  /** Terminate the process. */
  kill(signal?: NodeJS.Signals): void;
}

/** A terminal lifecycle state from which no further transition is possible. */
const TERMINAL_STATUSES = new Set<PtyStatus>(['exited', 'crashed']);

/** Does this status mean the process has terminated (cleanly or not)? */
export function isTerminalPtyStatus(status: PtyStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}

/** What to run for a project. The command is resolved by the caller (feature 006 owns the loop). */
export interface PtySpawnOptions {
  readonly projectName: string;
  /** Executable to spawn (e.g. the `0` CLI). */
  readonly command: string;
  /** Arguments (e.g. `['console', projectName]`). */
  readonly args?: string[];
  /** Working directory for the process (typically the project's data-repo checkout). */
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
}

/** A port so a node-pty backend can replace the `child_process` fallback without touching callers. */
export interface PtySpawner {
  spawn(opts: PtySpawnOptions): PtyHandle;
}

/** The default, dependency-free spawner: `child_process` pipes (no real TTY sizing). */
export const childProcessSpawner: PtySpawner = {
  spawn(opts: PtySpawnOptions): PtyHandle {
    return new ChildProcessPty(opts);
  },
};

class ChildProcessPty implements PtyHandle {
  readonly projectName: string;
  #pid = 0;
  #status: PtyStatus = 'starting';
  #lastError: Error | undefined;
  readonly #bus = new EventEmitter();
  readonly #child: ReturnType<typeof spawn>;

  constructor(opts: PtySpawnOptions) {
    if (!opts.command || typeof opts.command !== 'string') {
      throw new TypeError('PtySpawnOptions.command must be a non-empty string (the executable to run).');
    }
    this.projectName = opts.projectName;
    // The relay typically attaches a single socket, but reconnects/diagnostics can add listeners;
    // remove the default 10-listener cap so a long-lived session never logs a spurious leak warning.
    this.#bus.setMaxListeners(0);
    this.#child = spawn(opts.command, opts.args ?? [], {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.#pid = this.#child.pid ?? 0;

    const emitData = (chunk: Buffer): void => {
      this.#setStatus('live');
      this.#bus.emit('data', new Uint8Array(chunk));
    };
    this.#child.stdout?.on('data', emitData);
    this.#child.stderr?.on('data', emitData);

    this.#child.on('spawn', () => this.#setStatus('live'));
    this.#child.on('error', (err) => {
      // Capture the spawn/runtime error (e.g. ENOENT for a missing executable) for diagnostics.
      this.#lastError = err instanceof Error ? err : new Error(String(err));
      this.#setStatus('crashed');
    });
    this.#child.on('exit', (code, signal) => {
      // Non-zero exit or a kill signal is a crash; a clean 0 exit is a normal exit.
      this.#setStatus(code === 0 && signal == null ? 'exited' : 'crashed');
    });
  }

  get pid(): number {
    return this.#pid;
  }

  /** The last spawn/runtime error observed (e.g. ENOENT), if any — for diagnostics. */
  get lastError(): Error | undefined {
    return this.#lastError;
  }

  status(): PtyStatus {
    return this.#status;
  }

  write(data: Uint8Array | string): void {
    // After the process has exited/crashed there is no stdin to write to — drop quietly.
    if (TERMINAL_STATUSES.has(this.#status)) return;
    this.#child.stdin?.write(data);
  }

  onData(listener: (chunk: Uint8Array) => void): () => void {
    this.#bus.on('data', listener);
    return () => this.#bus.off('data', listener);
  }

  onStatus(listener: (status: PtyStatus) => void): () => void {
    this.#bus.on('status', listener);
    return () => this.#bus.off('status', listener);
  }

  resize(_cols: number, _rows: number): void {
    // No-op on the pipe fallback; a node-pty backend implements real resize. TODO(M2).
  }

  kill(signal?: NodeJS.Signals): void {
    this.#child.kill(signal);
  }

  #setStatus(next: PtyStatus): void {
    // Never regress out of a terminal state.
    if (TERMINAL_STATUSES.has(this.#status)) return;
    if (this.#status === next) return;
    this.#status = next;
    this.#bus.emit('status', next);
  }
}
