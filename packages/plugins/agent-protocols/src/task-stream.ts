/** 068 FR-008. One bounded SSE response, no follow-up requests or automatic reconnection. */
import { check, identifier, message, object, ProtocolError, rpcResult } from "./task-wire.js";

async function* events(response: Response, signal: AbortSignal) {
  const mime = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (response.status !== 200 || response.redirected || !response.body || mime !== "text/event-stream") {
    void response.body?.cancel().catch(() => undefined);
    throw new ProtocolError(response.status === 401 || response.status === 403 ? "denied" : "unavailable");
  }
  const reader = response.body.getReader();
  const close = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", close, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const lines: string[] = [];
  let bytes = 0, count = 0, size = 0, reads = 0;
  let line = "", cr = false;
  try {
    for (;;) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) {
        decoder.decode();
        // A task stream has to settle explicitly. EOF never confirms an answer.
        throw new ProtocolError("unavailable");
      }
      bytes += chunk.value.byteLength;
      check(bytes <= 1_048_576 && ++reads <= 32_768);
      for (const c of decoder.decode(chunk.value, { stream: true })) {
        if (cr && c === "\n") { cr = false; continue; }
        cr = c === "\r";
        if (!cr && c !== "\n") {
          check(++size <= 131_072);
          line += c;
          continue;
        }
        if (!line) {
          size = 0;
          if (!lines.length) continue;
          const data = lines.join("\n");
          lines.length = 0;
          check(++count <= 512 && Buffer.byteLength(data) <= 131_072);
          yield JSON.parse(data) as unknown;
        } else {
          // Ignore comments and transport hints. An event ID cannot authorize a reconnect.
          if (line === "data" || line.startsWith("data:")) {
            check(lines.length < 1024);
            lines.push(line.slice(line[5] === " " ? 6 : 5));
          }
          line = "";
        }
      }
    }
  } finally {
    signal.removeEventListener("abort", close);
    close();
    reader.releaseLock();
  }
}

class Artifacts {
  readonly #parts = new Map<string, { value: string; last: boolean }>();
  #bytes = 0;

  record(value: unknown, append: unknown = false, last: unknown = false) {
    check(typeof append === "boolean" && typeof last === "boolean");
    const artifact = object(value);
    const id = identifier(artifact.artifactId);
    const previous = this.#parts.get(id);
    check(!append || (previous && !previous.last));
    const chunk = message(artifact.parts, true);
    const content = (append ? previous!.value : "") + chunk;
    this.#bytes += Buffer.byteLength(content) - Buffer.byteLength(previous?.value ?? "");
    this.#parts.set(id, { value: content, last });
    check(this.#parts.size <= 16 && this.#bytes + this.#parts.size - 1 <= 16_384);
  }

  complete() {
    return Array.from(this.#parts.values(), ({ value }) => ({ parts: [{ text: value }] }));
  }
}

/** Yield snapshots, keeping all partial artifacts and provider detail off the application stream. */
export async function* taskFrames(response: Response, id: string, signal: AbortSignal) {
  let first = true;
  let taskId = "", contextId = "";
  const artifacts = new Artifacts();
  for await (const event of events(response, signal)) {
    signal.throwIfAborted();
    const result = rpcResult(event, id);
    check(["task", "message", "statusUpdate", "artifactUpdate"].filter(k => k in result).length === 1);
    if (first) {
      const task = object(result.task);
      first = false;
      taskId = identifier(task.id);
      contextId = identifier(task.contextId);
      if (task.artifacts != null) {
        check(Array.isArray(task.artifacts) && task.artifacts.length <= 16);
        for (const item of task.artifacts) artifacts.record(item);
      }
      yield task;
      continue;
    }
    const update = object("artifactUpdate" in result ? result.artifactUpdate : result.statusUpdate);
    check(update.taskId === taskId && update.contextId === contextId);
    if ("artifactUpdate" in result) {
      artifacts.record(update.artifact, update.append, update.lastChunk);
      continue;
    }
    const status = object(update.status);
    yield { id: taskId, contextId, status,
      ...(status.state === "TASK_STATE_COMPLETED" && { artifacts: artifacts.complete() }) };
  }
}
