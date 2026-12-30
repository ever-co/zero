/** 072 FR-003. The VM isolates commands. Path validation limits the convenience file API. */
import { CommandExitError, FileNotFoundError, FileType, type Sandbox } from "e2b";
import {
  SessionFailure, type RemoteProcess, type WorkspaceConnection,
} from "@ever-zero/sandbox-hosted/sessions";

export const workspaceRoot = "/home/user/workspace";
const skills = "/home/user/.agents/skills";
const fileLimit = 8 * 1024 * 1024;
const processLimit = 1024 * 1024;
const timeoutMs = 30_000;

function path(value: string, directory = false) {
  if (typeof value !== "string" || !value || Buffer.byteLength(value) > 4096 ||
      /[\u0000-\u001f\u007f\\\ud800-\udfff]/u.test(value))
    throw new SessionFailure("invalid");
  const absolute = value.startsWith("/") ? value : workspaceRoot + "/" + value;
  if (directory && (absolute === workspaceRoot || absolute === workspaceRoot + "/.")) return workspaceRoot;
  if ((!absolute.startsWith(workspaceRoot + "/") && !absolute.startsWith(skills + "/")) ||
      absolute.split("/").slice(1).some(part => !part || part === "." || part === ".."))
    throw new SessionFailure("policy");
  return absolute;
}

function safeError(error: unknown, signal: AbortSignal) {
  return signal.aborted ? new SessionFailure("cancelled") :
    error instanceof SessionFailure ? error : new SessionFailure("unavailable");
}

async function guarded<T>(signal: AbortSignal, call: () => Promise<T>) {
  try {
    signal.throwIfAborted();
    return await call();
  } catch (error) {
    throw safeError(error, signal);
  }
}

function channel() {
  let sink!: ReadableStreamDefaultController<Uint8Array>;
  let active = true;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { sink = controller; },
    cancel() { active = false; },
  });
  return {
    stream,
    push(bytes: Uint8Array) { if (active) sink.enqueue(bytes); },
    finish(error?: SessionFailure) {
      if (!active) return;
      active = false;
      if (error) sink.error(error);
      else sink.close();
    },
  };
}

type Command = Parameters<WorkspaceConnection["spawn"]>[0];

async function execute(instance: Sandbox, input: Command, caller: AbortSignal): Promise<RemoteProcess> {
  const { command, env, stdin } = input;
  const cwd = path(input.workingDirectory, true);
  const vars = Object.entries(env);
  if (!command.trim() || command.includes("\0") || Buffer.byteLength(command) > 65536 ||
      vars.length > 128 || vars.some(([k,v]) => !/^[a-zA-Z_][a-zA-Z_0-9]{0,127}$/.test(k) ||
        typeof v !== "string" || v.includes("\0") || Buffer.byteLength(v) > 8192))
    throw new SessionFailure("invalid");
  const stdout = channel(), stderr = channel();
  const stopped = new AbortController();
  const signal = AbortSignal.any([caller, stopped.signal]);
  let output = 0, written = 0;
  let failure: SessionFailure | undefined;
  function stop(code: "cancelled" | "limit") {
    failure ??= new SessionFailure(code);
    stopped.abort();
  }
  const receive = (dest: ReturnType<typeof channel>) => (chunk: string) => {
    if (signal.aborted) return;
    output += Buffer.byteLength(chunk);
    if (output > processLimit) return stop("limit");
    dest.push(Buffer.from(chunk));
  };
  const handle = await instance.commands.run(command, {
    cwd, envs: { ...env }, background: true, stdin, retainOutput: false, timeoutMs, signal,
    onStdout: receive(stdout), onStderr: receive(stderr),
  }).catch(error => { throw failure ?? safeError(error, signal); });

  let killing: Promise<void> | undefined;
  function kill() {
    killing ??= handle.kill().then(() => {}).catch(() => { throw new SessionFailure("unavailable"); });
    return killing;
  }
  let onAbort!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => {
      failure ??= new SessionFailure("cancelled");
      void kill().catch(() => {});
      reject(failure);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  const result = handle.wait().catch(error => {
    if (error instanceof CommandExitError) return { exitCode: error.exitCode };
    throw failure ?? safeError(error, signal);
  });
  const done = Promise.race([cancelled, result]).then(({ exitCode }) => {
    if (failure) throw failure;
    return { exitCode };
  }).catch(error => {
    failure ??= safeError(error, signal);
    throw failure;
  }).finally(() => {
    signal.removeEventListener("abort", onAbort);
    stdout.finish(failure);
    stderr.finish(failure);
    void handle.disconnect().catch(() => {});
  });
  // Consumers may drain both channels before calling wait().
  void done.catch(() => {});
  return {
    pid: handle.pid, stdout: stdout.stream, stderr: stderr.stream,
    stdin: stdin ? new WritableStream<Uint8Array>({
      async write(data) {
        written += data.byteLength;
        if (written > processLimit) {
          stop("limit");
          throw failure;
        }
        await guarded(signal, () => handle.sendStdin(data, { signal }));
      },
      close: () => guarded(signal, () => handle.closeStdin({ signal })),
      abort: () => stop("cancelled"),
    }) : undefined,
    wait: () => done,
    async kill() { stop("cancelled"); await kill(); },
  };
}

export function workspace(instance: Sandbox, build?: AbortSignal): WorkspaceConnection {
  const closed = new AbortController();
  const lifetime = build ? AbortSignal.any([build, closed.signal]) : closed.signal;
  function active(signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(timeoutMs);
    return AbortSignal.any(signal ? [lifetime, timeout, signal] : [lifetime, timeout]);
  }
  return {
    workspaceRoot,
    readFile(input) {
      const signal = active(input.signal);
      return guarded(signal, async () => {
        const stream = await instance.files.read(path(input.path), { format: "stream", signal })
          .catch(error => { if (error instanceof FileNotFoundError) return null; throw error; });
        if (!stream) return null;
        const reader = stream.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          while (true) {
            const item = await reader.read();
            signal.throwIfAborted();
            if (item.done) return Buffer.concat(chunks, size);
            size += item.value.byteLength;
            if (size > fileLimit) throw new SessionFailure("limit");
            chunks.push(item.value);
          }
        } finally { await reader.cancel().catch(() => {}); }
      });
    },
    writeFiles(input) {
      const signal = active(input.signal);
      return guarded(signal, async () => {
        if (input.files.length > 1024) throw new SessionFailure("limit");
        let size = 0;
        const entries = input.files.map(file => {
          size += file.content.byteLength;
          if (size > fileLimit) throw new SessionFailure("limit");
          return { path: path(file.path), data: file.content };
        });
        if (entries.length) await instance.files.write(entries, { signal });
      });
    },
    removePath(input) {
      const signal = active(input.signal);
      return guarded(signal, async () => {
        const name = path(input.path);
        try {
          if (!input.recursive && (await instance.files.getInfo(name, { signal })).type === FileType.DIR)
            throw new SessionFailure("policy");
          await instance.files.remove(name, { signal });
        } catch (error) {
          if (!input.force || !(error instanceof FileNotFoundError)) throw error;
        }
      });
    },
    async spawn(input) {
      const signal = active(input.signal);
      if (signal.aborted) throw new SessionFailure("cancelled");
      return execute(instance, input, signal);
    },
    async close() { closed.abort(); },
  };
}
