/** 067 FR-001, FR-006. No UI, provider, server or session credential in the browser contract. */
export interface Prompt {
  readonly id: string;
  readonly kind: "question" | "approval" | "sign-in" | "budget";
  readonly prompt: string;
  readonly options: readonly { readonly id: string; readonly label: string }[];
  readonly allowFreeform: boolean;
}
export type Answer = { interactionId: string } & (
  { optionId: string; text?: never } | { text: string; optionId?: never }
);
export type ConversationView =
  | { readonly status: "running"; readonly preview?: string; readonly canCancel: boolean; readonly canSteer?: boolean }
  | { readonly status: "completed"; readonly text?: string }
  | { readonly status: "awaiting-input"; readonly prompts: readonly Prompt[] }
  | { readonly status: "cancelled" | "failed" | "missing" };

export type ProgressCard =
  | { readonly status: "missing" }
  | { readonly status: "available"; readonly label: string; readonly completed: number; readonly total: number };

export interface ConversationTransport {
  card?(operation: string, signal: AbortSignal): Promise<ProgressCard>;
  send(operation: string, message: string, signal: AbortSignal): Promise<ConversationView>;
  upload?(operation: string, message: string, files: readonly File[], signal: AbortSignal): Promise<ConversationView>;
  view?(operation: string, signal: AbortSignal): Promise<ConversationView>;
  steer?(operation: string, message: string, key: string, signal: AbortSignal): Promise<ConversationView>;
  cancel?(operation: string, key: string, signal: AbortSignal): Promise<ConversationView>;
  respond?(operation: string, answer: Answer, key: string, signal: AbortSignal): Promise<ConversationView>;
}

export class ConversationError extends Error {
  constructor(readonly code: "denied" | "conflict" | "invalid" | "unavailable") {
    super(code);
    this.name = "ConversationError";
  }
}

function invalid(): never { throw new ConversationError("invalid"); }
function object(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  return invalid();
}
function value(raw: unknown, limit: number, blank = false) {
  if (typeof raw !== "string" || (!blank && !raw.trim()) || raw.length > limit || /[\0\ud800-\udfff]/u.test(raw)) invalid();
  return raw;
}
function prompt(raw: unknown): Prompt {
  const { id, kind, prompt, options, allowFreeform } = object(raw);
  if ((kind !== "question" && kind !== "approval" && kind !== "sign-in" && kind !== "budget") ||
      !Array.isArray(options) || options.length > 32 || typeof allowFreeform !== "boolean" ||
      (allowFreeform && kind !== "question")) return invalid();
  const choices = options.map(item => {
    const { id, label } = object(item);
    return Object.freeze({ id: value(id, 128), label: value(label, 512) });
  });
  if (new Set(choices.map(c => c.id)).size !== choices.length) invalid();
  return Object.freeze({
    id: value(id, 256), kind, prompt: value(prompt, 4096), options: Object.freeze(choices), allowFreeform,
  });
}

/** Pick a closed shape, including for injected transports. Presentation strings are untrusted. */
export function projectView(raw: unknown): ConversationView {
  const { status, preview, text, canCancel, canSteer, prompts = [] } = object(raw);
  switch (status) {
    case "completed": return Object.freeze({ status, ...(text !== undefined && { text: value(text, 65_536, true) }) });
    case "running": return Object.freeze({
      status, canCancel: canCancel === true, ...(canSteer === true && { canSteer: true }), ...(preview !== undefined && { preview: value(preview, 16_384, true) }),
    });
    case "awaiting-input": {
      if (!Array.isArray(prompts) || prompts.length > 16) invalid();
      const items = prompts.map(prompt);
      if (new Set(items.map(item => item.id)).size !== items.length) invalid();
      return Object.freeze({ status, prompts: Object.freeze(items) });
    }
    case "missing": case "failed": case "cancelled": return Object.freeze({ status });
    default: return invalid();
  }
}

export function operationKey(value: string) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/.test(value)) invalid();
  return value;
}

function projectCard(raw: unknown): ProgressCard {
  const { status, label, completed, total } = object(raw);
  if (status === "missing") return Object.freeze({ status });
  if (status !== "available" || typeof label !== "string" || label.length > 256 ||
      /^[\s\u0085]*$/u.test(label) || /[\0-\x1f\x7f\u0085\u2028\u2029\ud800-\udfff]/u.test(label) ||
      new TextEncoder().encode(label).length > 256 || typeof completed !== "number" ||
      !Number.isInteger(completed) || typeof total !== "number" || !Number.isInteger(total) ||
      total < 1 || total > 1_000_000_000 || completed < 0 || completed > total) return invalid();
  return Object.freeze({ status, label, completed, total });
}

async function body(response: Response): Promise<unknown> {
  if (!response.body) invalid();
  const reader = response.body.getReader();
  const content = new Uint8Array(65_536);
  let length = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      if (part.value.byteLength > content.length - length) {
        void reader.cancel().catch(() => {});
        invalid();
      }
      content.set(part.value, length);
      length += part.value.byteLength;
    }
  } finally { reader.releaseLock(); }
  try {
    const raw = object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content.subarray(0, length))));
    return Object.hasOwn(raw, "data") ? raw.data : raw;
  } catch { return invalid(); }
}

export interface ActionTransportOptions {
  /** An exact same-origin action URL. The host chooses the mounted session. */
  readonly url: string;
  readonly csrf: (signal: AbortSignal) => string | Promise<string>;
  readonly fetch?: (request: Request) => Promise<Response>;
  readonly controls?: readonly ("view" | "card" | "cancel" | "respond" | "upload" | "steer")[];
}

/** Cookie authentication stays in the browser. Refresh CSRF for each observation and command. */
export function actionTransport(options: ActionTransportOptions): ConversationTransport {
  const { csrf, fetch: send = request => fetch(request), controls = [] } = options;
  const target = new URL(options.url, globalThis.location?.origin);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname);
  if ((globalThis.location && globalThis.location.origin !== target.origin) ||
      (target.protocol !== "https:" && !(target.protocol === "http:" && local)) ||
      target.href !== target.origin + target.pathname || target.pathname.endsWith("/")) invalid();
  const request = async (path: string, data: object, key: string, signal: AbortSignal, files?: readonly File[]) => {
    try {
      signal.throwIfAborted();
      operationKey(key);
      let payload: BodyInit;
      const headers = new Headers({ "idempotency-key": key });
      if (files) {
        if (files.length < 1 || files.length > 8) return invalid();
        const form = new FormData();
        form.append("message", value((data as { message: string }).message, 8192));
        let remaining = 2_097_152;
        for (const file of files) {
          if (!(file instanceof File) || !file.name || !file.type || !file.size || file.size > remaining) return invalid();
          remaining -= file.size;
          form.append("file", file);
        }
        payload = form;
      } else {
        headers.set("content-type", "application/json");
        payload = JSON.stringify(data);
      }
      const token = await csrf(signal);
      headers.set("x-csrf-token", value(token, 4096));
      signal.throwIfAborted();
      const result = await send(new Request(target.href + path, {
        method: "POST", body: payload, signal, headers,
        cache: "no-store", credentials: "same-origin", mode: "same-origin", redirect: "error", referrerPolicy: "same-origin",
      }));
      if (result.redirected || result.status !== 200 ||
          result.headers.get("content-type")?.split(";")[0]?.toLowerCase().trim() !== "application/json") {
        void result.body?.cancel().catch(() => {});
        if (result.status === 401 || result.status === 403) throw new ConversationError("denied");
        if (result.status === 409) throw new ConversationError("conflict");
        if ([400, 413, 415, 422].includes(result.status)) invalid();
        throw new ConversationError("unavailable");
      }
      const parsed = await body(result);
      signal.throwIfAborted();
      return parsed;
    } catch (error) {
      if (error instanceof ConversationError) throw error;
      throw new ConversationError("unavailable");
    }
  };
  const post = async (...args: Parameters<typeof request>) => projectView(await request(...args));
  return {
    ...(controls.includes("card") && {
      card: async (op: string, signal: AbortSignal) =>
        projectCard(await request("/card", { operation: operationKey(op) }, crypto.randomUUID(), signal)),
    }),
    send: (op, message, signal) => post("", { message: value(message, 8192) }, op, signal),
    ...(controls.includes("upload") && {
      upload: (op, message, files, signal) => post("", { message }, op, signal, files),
    }),
    ...(controls.includes("view") && {
      view: (op, signal) => post("/view", { operation: operationKey(op) }, crypto.randomUUID(), signal),
    }),
    ...(controls.includes("steer") && controls.includes("view") && {
      steer: (op, message, key, signal) => post("/steer", {
        operation: operationKey(op), message: value(message, 8192),
      }, key, signal),
    }),
    ...(controls.includes("cancel") && {
      cancel: (op, key, signal) => post("/cancel", { operation: operationKey(op) }, key, signal),
    }),
    ...(controls.includes("respond") && {
      respond: (op, answer, key, signal) => post("/respond", {
        operation: operationKey(op), interactionId: answer.interactionId, text: answer.text, optionId: answer.optionId,
      }, key, signal),
    }),
  };
}
