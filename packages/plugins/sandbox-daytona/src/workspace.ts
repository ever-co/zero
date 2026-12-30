/** 072 FR-009. The client exposes files only. It never inherits a process grant. */
import { Readable } from "node:stream";
import { DaytonaFileNotFoundError, type Sandbox } from "@daytonaio/sdk";
import { SessionFailure, type WorkspaceConnection } from "@ever-zero/sandbox-hosted/sessions";

const root = "/workspace";
const limit = 8 * 1024 * 1024;

function file(value: string) {
  if (typeof value !== "string" || !value || Buffer.byteLength(value) > 4096 ||
      /[\u0000-\u001f\u007f\\\ud800-\udfff]/u.test(value)) throw new SessionFailure("invalid");
  const path = value.startsWith("/") ? value : root + "/" + value;
  if (!path.startsWith(root + "/") || path.split("/").slice(1).some(part => !part || part === "." || part === "..")) {
    throw new SessionFailure("policy");
  }
  return path;
}

export function workspace(
  box: Sandbox, release: () => Promise<void>, parent?: AbortSignal,
): WorkspaceConnection {
  const local = new AbortController();
  let closing: Promise<void> | undefined;
  async function run<T>(caller: AbortSignal | undefined, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const signals = [local.signal, AbortSignal.timeout(30_000)];
    if (caller) signals.push(caller);
    if (parent) signals.push(parent);
    const signal = AbortSignal.any(signals);
    try {
      signal.throwIfAborted();
      const value = await fn(signal);
      signal.throwIfAborted();
      return value;
    } catch (error) {
      if (signal.aborted) throw new SessionFailure("cancelled");
      throw error instanceof SessionFailure ? error : new SessionFailure("unavailable");
    }
  }
  return {
    workspaceRoot: root,
    readFile({ path, signal }) {
      return run(signal, async active => {
        let stream: Readable;
        try {
          stream = await box.fs.downloadFileStream(file(path), { signal: active, timeout: 30 });
        } catch (error) {
          if (error instanceof DaytonaFileNotFoundError) return null;
          throw error;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        try {
          for await (const chunk of stream) {
            active.throwIfAborted();
            if (!(chunk instanceof Uint8Array)) throw new SessionFailure("unavailable");
            size += chunk.byteLength;
            if (size > limit) throw new SessionFailure("limit");
            chunks.push(Buffer.from(chunk));
          }
          return Buffer.concat(chunks, size);
        } finally { stream.destroy(); }
      });
    },
    writeFiles({ files, signal }) {
      return run(signal, async active => {
        if (!Array.isArray(files) || files.length > 1024) throw new SessionFailure("limit");
        let size = 0;
        const seen = new Set<string>();
        // Detach every buffer before the first remote call. Validate the entire batch.
        const items = Array.from(files, entry => {
          const path = file(entry.path);
          if (!(entry.content instanceof Uint8Array) || seen.has(path)) throw new SessionFailure("invalid");
          seen.add(path);
          size += entry.content.byteLength;
          if (size > limit) throw new SessionFailure("limit");
          return { path, content: Buffer.from(entry.content) };
        });
        for (const { path, content } of items) {
          active.throwIfAborted();
          await box.fs.uploadFileStream(Readable.from([content]), path, { signal: active, timeout: 30 });
        }
      });
    },
    async removePath({ path, recursive, force, signal }) {
      await run(signal, async () => {
        if (recursive) throw new SessionFailure("policy");
        try { await box.fs.deleteFile(file(path), false); }
        catch (error) { if (!force || !(error instanceof DaytonaFileNotFoundError)) throw error; }
      });
    },
    async spawn() { throw new SessionFailure("policy"); },
    close() {
      local.abort();
      return closing ??= release().catch(() => { throw new SessionFailure("unavailable"); });
    },
  };
}
