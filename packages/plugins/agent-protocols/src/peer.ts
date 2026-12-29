/** 068 FR-001–002. Bind an approved JSON-RPC endpoint to private text tasks. */
import { createHash, randomUUID } from "node:crypto";
import { brandUntrusted, type Untrusted } from "@ever-zero/core";

export interface TaskRef {
  readonly id: string;
  readonly context: string;
  /** Detect accidental cross-account and cross-endpoint reuse. Never a credential. */
  readonly binding: string;
}

export type TaskRequest =
  | { readonly action: "start"; readonly messageId: string; readonly text: string }
  | { readonly action: "answer"; readonly task: TaskRef; readonly messageId: string; readonly text: string }
  | { readonly action: "get" | "cancel"; readonly task: TaskRef };

export interface RemoteTask {
  readonly ref: TaskRef;
  readonly status: "queued" | "working" | "input" | "sign-in" | "completed" | "failed" | "cancelled" | "rejected";
  readonly text?: Untrusted<string>;
}

export interface TaskPeer {
  request(input: TaskRequest, signal?: AbortSignal): Promise<RemoteTask>;
}

export interface TaskAccess {
  readonly application: string;
  readonly tenant: string;
  readonly principal: string;
  credential(signal: AbortSignal): Promise<string>;
}

export interface RemoteAgent {
  /** Exact, host-selected destination. Never accept a model-supplied URL. */
  readonly endpoint: string;
  readonly loopback?: boolean;
  readonly timeoutMs?: number;
  /** Resolve the current caller and check the whole operation, including the task itself. */
  authorize(endpoint: string, input: TaskRequest, signal: AbortSignal): Promise<TaskAccess | undefined>;
  readonly fetch?: typeof fetch;
}

export class ProtocolError extends Error {
  constructor(readonly code: "configuration" | "denied" | "unavailable" | "invalid" | "aborted") {
    super(`Agent protocol failed (${code}).`);
    this.name = "ProtocolError";
  }
}

function check(condition: unknown, code: ProtocolError["code"] = "invalid"): asserts condition {
  if (!condition) throw new ProtocolError(code);
}
function object(value: unknown): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}
function identifier(value: unknown): string {
  check(typeof value === "string" && value.trim() && Buffer.byteLength(value) <= 1024 &&
    !/[\u0000-\u001f\u007f\ud800-\udfff]/u.test(value));
  return value;
}
function text(value: unknown, limit: number) {
  check(typeof value === "string" && value.trim() && Buffer.byteLength(value) <= limit &&
    !/[\u0000\ud800-\udfff]/u.test(value));
  return value;
}
function message(parts: unknown) {
  check(Array.isArray(parts) && parts.length && parts.length <= 64);
  return text(parts.map(part => {
    const item = object(part);
    check(typeof item.text === "string" && !("data" in item || "raw" in item || "url" in item));
    return item.text;
  }).join(""), 16_384);
}
function binding(endpoint: string, access: TaskAccess, id: string, context: string) {
  return createHash("sha256").update(JSON.stringify([
    "a2a:1.0", endpoint, identifier(access.application), identifier(access.tenant),
    identifier(access.principal), id, context,
  ])).digest("hex");
}

const statuses = new Map<string, RemoteTask["status"]>([
  ["TASK_STATE_SUBMITTED", "queued"], ["TASK_STATE_WORKING", "working"],
  ["TASK_STATE_INPUT_REQUIRED", "input"], ["TASK_STATE_AUTH_REQUIRED", "sign-in"],
  ["TASK_STATE_COMPLETED", "completed"], ["TASK_STATE_FAILED", "failed"],
  ["TASK_STATE_CANCELED", "cancelled"], ["TASK_STATE_REJECTED", "rejected"],
]);

function project(task: Record<string, unknown>, endpoint: string, access: TaskAccess, expected?: TaskRef): RemoteTask {
  const id = identifier(task.id);
  const context = identifier(task.contextId);
  check(!expected || (id === expected.id && context === expected.context));
  const state = object(task.status);
  const status = statuses.get(identifier(state.state));
  check(status);
  let reply: string | undefined;
  if (status === "input") reply = message(object(state.message).parts);
  if (status === "completed" && task.artifacts != null) {
    check(Array.isArray(task.artifacts) && task.artifacts.length <= 16);
    if (task.artifacts.length) {
      reply = text(task.artifacts.map(a => message(object(a).parts)).join("\n"), 16_384);
    }
  }
  const ref = Object.freeze({ id, context, binding: binding(endpoint, access, id, context) });
  return Object.freeze({ ref, status, ...(reply && { text: brandUntrusted(reply) }) });
}

async function json(response: Response, signal: AbortSignal): Promise<Record<string, unknown>> {
  if (!response.ok || response.redirected || !response.body ||
      response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    await response.body?.cancel();
    throw new ProtocolError(response.status === 401 || response.status === 403 ? "denied" : "unavailable");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      check(size <= 131_072 && chunks.length < 4096);
      chunks.push(value);
    }
    return object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))));
  } finally { await reader.cancel().catch(() => undefined); }
}

async function guarded<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  let stop!: () => void;
  try {
    signal.throwIfAborted();
    const cancelled = new Promise<never>((_, reject) => {
      stop = () => reject(new ProtocolError("aborted"));
      signal.addEventListener("abort", stop, { once: true });
    });
    return await Promise.race([work(), cancelled]);
  } catch (error) {
    if (signal.aborted) throw new ProtocolError("aborted");
    if (error instanceof ProtocolError) throw error;
    throw new ProtocolError("unavailable");
  } finally {
    if (stop) signal.removeEventListener("abort", stop);
  }
}

function snapshot(input: TaskRequest): TaskRequest {
  const { action } = input;
  if (action === "start") return Object.freeze({
    action, messageId: identifier(input.messageId), text: text(input.text, 8192),
  });
  check(action === "answer" || action === "get" || action === "cancel");
  const task = Object.freeze({
    id: identifier(input.task.id), context: identifier(input.task.context), binding: identifier(input.task.binding),
  });
  return action === "answer"
    ? Object.freeze({ action, task, messageId: identifier(input.messageId), text: text(input.text, 8192) })
    : Object.freeze({ action, task });
}

/** Only negotiate the interface configured by the host. A card cannot redirect a credential. */
export async function connectTaskPeer(host: RemoteAgent, caller?: AbortSignal): Promise<TaskPeer> {
  const { timeoutMs = 30_000, fetch: send = fetch } = host;
  const authorize = host.authorize.bind(host);
  check(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 300_000, "configuration");
  const deadline = (cancel?: AbortSignal) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    return cancel ? AbortSignal.any([cancel, timeout]) : timeout;
  };
  let target: URL;
  try { target = new URL(host.endpoint); } catch { throw new ProtocolError("configuration"); }
  check(!target.username && !target.password && !target.search && !target.hash &&
    (target.protocol === "https:" || (host.loopback === true && target.protocol === "http:" &&
     target.hostname === "127.0.0.1")), "configuration");
  const endpoint = target.href;
  const options = { redirect: "error", credentials: "omit", cache: "no-store" } as const;
  const probe = deadline(caller);
  await guarded(probe, async () => {
    const card = await json(await send(new URL("/.well-known/agent-card.json", target), {
      ...options, signal: probe, headers: { Accept: "application/json" },
    }), probe);
    check(Array.isArray(card.supportedInterfaces) && card.supportedInterfaces.some(item =>
      item?.url === endpoint && item.protocolVersion === "1.0" && item.protocolBinding === "JSONRPC"));
  });

  return Object.freeze({
    async request(input: TaskRequest, cancel?: AbortSignal) {
      const signal = deadline(cancel);
      return guarded(signal, async () => {
        const payload = snapshot(input);
        const ref = "task" in payload ? payload.task : undefined;
        const access = await authorize(endpoint, payload, signal);
        check(access, "denied");
        const actor = binding(endpoint, access, "", "");
        if (ref) check(binding(endpoint, access, ref.id, ref.context) === ref.binding, "denied");
        signal.throwIfAborted();
        const token = await access.credential(signal);
        signal.throwIfAborted();
        check(typeof token === "string" && /^[\x21-\x7e]{1,8192}$/.test(token), "denied");
        const confirmed = await authorize(endpoint, payload, signal);
        check(confirmed && binding(endpoint, confirmed, "", "") === actor, "denied");
        signal.throwIfAborted();
        const id = randomUUID();
        const operation = "messageId" in payload ? {
          method: "SendMessage",
          params: {
            message: {
              messageId: payload.messageId, role: "ROLE_USER", parts: [{ text: payload.text }],
              ...(ref && { taskId: ref.id, contextId: ref.context }),
            },
            configuration: { historyLength: 0 },
          },
        } : {
          method: payload.action === "get" ? "GetTask" : "CancelTask",
          params: { id: payload.task.id, ...(payload.action === "get" && { historyLength: 0 }) },
        };
        const rpc = await json(await send(endpoint, {
          ...options, signal, method: "POST",
          headers: {
            "Content-Type": "application/json", Accept: "application/json",
            "A2A-Version": "1.0", Authorization: "Bearer " + token,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id, ...operation }),
        }), signal);
        check(rpc.jsonrpc === "2.0" && rpc.id === id);
        check(!("error" in rpc), "unavailable");
        const result = object(rpc.result);
        const current = await authorize(endpoint, payload, signal);
        check(current && binding(endpoint, current, "", "") === actor, "denied");
        signal.throwIfAborted();
        return project(operation.method === "SendMessage" ? object(result.task) : result, endpoint, current, ref);
      });
    },
  });
}
