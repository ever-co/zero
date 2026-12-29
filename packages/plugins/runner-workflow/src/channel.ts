/**
 * Bidirectional durable messages over two namespaced run streams (§69, 055 FR-007, FR-011).
 * The workflow owns stream closure. A viewer can detach independently of the durable job.
 */
import type { DurableChannel, DurableEndedReason, DurableMessage } from "@ever-zero/core";
import { WORKFLOW_INPUT, WORKFLOW_OUTPUT, workflowHandle, type WorkflowJobRun } from "./sdk.js";

export interface WorkflowChannel extends DurableChannel {
  /** Next absolute output index, suitable for reconnecting without replaying prior frames. */
  readonly cursor: number;
  sendAsync(message: DurableMessage): Promise<void>;
  dispose(): void;
}

export interface WorkflowChannelOptions {
  readonly startIndex?: number;
  readonly pollMs?: number;
  readonly onTransportError?: (op: "read" | "write" | "status") => void;
}

function isMessage(value: unknown): value is DurableMessage {
  if (!value || typeof value !== "object" || !("kind" in value)) return false;
  if (value.kind === "bytes") return "data" in value && value.data instanceof Uint8Array;
  return value.kind === "event" && "name" in value && typeof value.name === "string" &&
    (!("data" in value) || value.data === undefined ||
      (value.data !== null && typeof value.data === "object" && !Array.isArray(value.data)));
}

export function workflowChannel(run: WorkflowJobRun, options: WorkflowChannelOptions = {}): WorkflowChannel {
  let cursor = options.startIndex ?? 0;
  if (!Number.isSafeInteger(cursor) || cursor < 0) throw new RangeError("Invalid output cursor");
  const pollMs = options.pollMs ?? 2000;
  if (!Number.isSafeInteger(pollMs) || pollMs < 1 || pollMs > 2_147_483_647) {
    throw new RangeError("Invalid workflow status interval");
  }
  const frames = new Set<(message: DurableMessage) => void>();
  const closes = new Set<(reason: DurableEndedReason) => void>();
  const stream = run.getReadable({ namespace: WORKFLOW_OUTPUT, startIndex: cursor });
  const reader = stream.getReader();
  let end: DurableEndedReason | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let reading = false;
  let exhausted = false;
  let writing = Promise.resolve();

  function close(reason: DurableEndedReason): void {
    if (end) return;
    end = reason;
    clearTimeout(timer);
    void reader.cancel().catch(() => undefined);
    frames.clear();
    for (const listener of closes) listener(reason);
    closes.clear();
  }

  // Runs can stop while an unclosed stream waits forever. Drain the durable tail
  // before closing, and never treat a transient status failure as a job crash.
  async function checkStatus(): Promise<void> {
    if (end) return;
    try {
      const reason = workflowHandle(run.runId, await run.status).endedReason;
      if (reason && (!reading || exhausted || cursor > await stream.getTailIndex())) close(reason);
    } catch {
      options.onTransportError?.("status");
    }
    if (!end) schedule();
  }
  function schedule(): void {
    timer = setTimeout(() => { void checkStatus(); }, pollMs);
    timer.unref();
  }

  async function receive(): Promise<void> {
    try {
      while (!end) {
        const { done, value } = await reader.read();
        if (end) return;
        if (done) {
          exhausted = true;
          return;
        }
        if (!isMessage(value)) throw new TypeError("Invalid workflow frame");
        for (const listener of frames) listener(value);
        cursor++;
      }
    } catch {
      options.onTransportError?.("read");
      close("closed");
    }
  }

  async function sendAsync(message: DurableMessage): Promise<void> {
    if (end) throw new Error("Channel is closed");
    if (!isMessage(message)) throw new TypeError("Invalid workflow frame");
    // Serialize writes from this viewer. Never close the shared input stream or
    // retry an ambiguous append, which could duplicate a non-idempotent input.
    const copy = structuredClone(message);
    const delivery = writing.then(async () => {
      if (end) throw new Error("Channel is closed");
      const writer = run.getWritable({ namespace: WORKFLOW_INPUT }).getWriter();
      try {
        await writer.write(copy);
      } finally {
        writer.releaseLock();
      }
    });
    writing = delivery.catch(() => undefined);
    return delivery;
  }

  schedule();
  return {
    id: run.runId,
    bidirectional: true,
    get cursor() { return cursor; },
    sendAsync,
    send(message) {
      if (end) return;
      void sendAsync(message).catch(() => {
        options.onTransportError?.("write");
        close("closed");
      });
    },
    onMessage(listener) {
      if (end) return () => {};
      frames.add(listener);
      if (!reading) {
        reading = true;
        void receive();
      }
      return () => { frames.delete(listener); };
    },
    onClose(listener) {
      if (end) {
        listener(end);
        return () => {};
      }
      closes.add(listener);
      return () => { closes.delete(listener); };
    },
    dispose() { close("closed"); },
  };
}
