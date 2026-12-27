/**
 * A creds-free fake TTY pair for mounting a REAL Ink app in tests WITHOUT a terminal and WITHOUT
 * `ink-testing-library` (not a dependency here).
 *
 * Ink's internal root (`ink/build/components/App.js`) reads keystrokes by: requiring `stdin.isTTY`,
 * calling `setRawMode(true)` + `setEncoding('utf8')` + `ref()`, then listening to the `readable`
 * event and draining `stdin.read()` — emitting each chunk on its internal event emitter, which is
 * exactly what `useInput` consumes. So this fake stdin is an object-less `EventEmitter` that:
 *   - reports `isTTY: true` (so raw mode is "supported"),
 *   - no-ops `setRawMode`/`setEncoding`/`ref`/`unref`/`pause`/`resume`,
 *   - queues pushed chunks and serves them via `read()` while emitting `readable`.
 * `write(s)` simulates a keystroke (or pasted run): it queues `s` and fires `readable`, which Ink
 * drains synchronously into `useInput` → the buffered input line.
 *
 * The fake stdout is a writable-ish sink capturing the rendered frames so a test can assert the
 * terminal output WITHOUT a real screen (Ink writes ANSI frames to `stdout.write`).
 */

import { EventEmitter } from "node:events";

export interface FakeStdin extends EventEmitter {
  isTTY: true;
  setRawMode(mode: boolean): this;
  setEncoding(enc: string): this;
  read(): string | null;
  ref(): this;
  unref(): this;
  pause(): this;
  resume(): this;
  /** Simulate the user typing: queue `data` and fire `readable` so Ink drains it into useInput. */
  write(data: string): void;
}

export function makeFakeStdin(): FakeStdin {
  const emitter = new EventEmitter() as FakeStdin;
  const queue: string[] = [];
  emitter.isTTY = true;
  emitter.setRawMode = () => emitter;
  emitter.setEncoding = () => emitter;
  emitter.ref = () => emitter;
  emitter.unref = () => emitter;
  emitter.pause = () => emitter;
  emitter.resume = () => emitter;
  emitter.read = () => (queue.length > 0 ? queue.shift()! : null);
  emitter.write = (data: string) => {
    queue.push(data);
    // Ink's `handleReadable` drains `read()` until it returns null, on each `readable`.
    emitter.emit("readable");
  };
  return emitter;
}

export interface FakeStdout extends EventEmitter {
  /** ANSI frames Ink rendered, in order. */
  readonly frames: string[];
  columns: number;
  rows: number;
  write(data: string): boolean;
  /** The most recent frame Ink wrote (its last full-screen render). */
  lastFrame(): string;
}

export function makeFakeStdout(): FakeStdout {
  const sink = new EventEmitter() as FakeStdout;
  const frames: string[] = [];
  // Ink reads `.columns`/`.rows`, writes frames via `.write`, and (re)subscribes to `resize` via
  // `.on`/`.off` (already present on EventEmitter). No real TTY needed.
  Object.defineProperty(sink, "frames", { value: frames, enumerable: true });
  sink.columns = 100;
  sink.rows = 40;
  sink.write = (data: string): boolean => {
    frames.push(data);
    return true;
  };
  sink.lastFrame = (): string => (frames.length > 0 ? frames[frames.length - 1]! : "");
  return sink;
}

/** Let queued microtasks (React effects + Ink's reconciler flush) settle. */
export async function flush(times = 4): Promise<void> {
  for (let i = 0; i < times; i++) {
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  }
}
