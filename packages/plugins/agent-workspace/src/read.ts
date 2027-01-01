/** 069 FR-007. A host selects logical names. Sources enforce isolation and upstream limits. */
import { snapshot, validText, WorkspaceError, type Entry } from "./snapshot.js";

export interface TextSource {
  readFile(options: { path: string; signal: AbortSignal }): PromiseLike<ReadableStream<Uint8Array> | null>;
}

export interface Selection {
  readonly paths: readonly string[];
  readonly signal: AbortSignal;
  /** Must cover every selected name and the current binding. */
  authorize(paths: readonly string[]): boolean | Promise<boolean>;
}

async function observe<T>(task: Promise<T>, signal: AbortSignal) {
  let stop!: () => void;
  try {
    return await Promise.race([task, new Promise<never>((_, reject) => {
      stop = () => reject(new WorkspaceError("closed"));
      if (signal.aborted) stop();
      else signal.addEventListener("abort", stop, { once: true });
    })]);
  } finally { signal.removeEventListener("abort", stop); }
}

async function read(source: TextSource, path: string, signal: AbortSignal, budget: number) {
  const opening = Promise.resolve(source.readFile({ path, signal }));
  let stream: ReadableStream<Uint8Array> | null;
  try { stream = await observe(opening, signal); }
  catch {
    void opening.then(s => s?.cancel()).catch(() => undefined);
    throw new WorkspaceError(signal.aborted ? "closed" : "storage");
  }
  if (!stream) throw new WorkspaceError("storage");
  const reader = stream.getReader();
  const data = new Uint8Array(Math.min(16_384, budget));
  let offset = 0, chunks = 0;
  try {
    for (;;) {
      if (signal.aborted) throw new WorkspaceError("closed");
      const next = await observe(reader.read(), signal);
      if (next.done) break;
      if (!(next.value instanceof Uint8Array) || ++chunks > 16_384 || offset + next.value.length > data.length) {
        throw new WorkspaceError("limit");
      }
      data.set(next.value, offset);
      offset += next.value.length;
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error instanceof WorkspaceError ? error : new WorkspaceError("storage");
  } finally { reader.releaseLock(); }
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data.subarray(0, offset));
    if (!validText(text)) throw new WorkspaceError("invalid");
    return { text, bytes: offset };
  } catch { throw new WorkspaceError("invalid"); }
}

export async function readWorkspaceFiles(source: TextSource, selection: Selection): Promise<readonly Entry[]> {
  const { signal, paths } = selection;
  if (!Array.isArray(paths) || !paths.length || paths.length > 128) throw new WorkspaceError("invalid");
  const names = Object.freeze([...snapshot(paths.map(path => ({ path, text: "" }))).keys()]);
  async function check() {
    if (signal.aborted) throw new WorkspaceError("closed");
    let allowed;
    try { allowed = await observe(Promise.resolve(selection.authorize(names)), signal); }
    catch { allowed = false; }
    if (signal.aborted) throw new WorkspaceError("closed");
    if (allowed !== true) throw new WorkspaceError("denied");
  }

  let budget = 262_144;
  const entries: Entry[] = [];
  try {
    for (const path of names) {
      await check();
      const { text, bytes } = await read(source, path, signal, budget);
      budget -= bytes;
      entries.push({ path, text });
    }
    await check();
    return entries;
  } catch (error) {
    if (signal.aborted) throw new WorkspaceError("closed");
    throw error instanceof WorkspaceError ? error : new WorkspaceError("storage");
  }
}
