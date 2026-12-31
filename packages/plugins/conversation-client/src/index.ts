/** 067 FR-003–005. Each store belongs to one signed-in reader and one mounted thread. */
import { ConversationError, operationKey, projectView } from "./transport.js";
import type { Answer, ConversationTransport, ConversationView } from "./transport.js";

export { actionTransport, ConversationError } from "./transport.js";
export type { ActionTransportOptions, Answer, ConversationTransport, ConversationView, ProgressCard, Prompt } from "./transport.js";

export type ConversationState =
  | { readonly status: "idle" }
  | ({ readonly operation: string } & (ConversationView |
      { readonly status: "sending" | "detached" | ConversationError["code"] }));

export interface ConversationStore {
  getSnapshot(): ConversationState;
  subscribe(listener: () => void): () => void;
  send(message: string, operation?: string): Promise<void>;
  upload?(message: string, files: readonly File[], operation?: string): Promise<void>;
  resume(operation: string): Promise<void>;
  respond(answer: Answer, key?: string): Promise<void>;
  steer?(message: string, key?: string): Promise<void>;
  cancel(key?: string): Promise<void>;
  detach(): void;
  dispose(): void;
}

type Execute = (signal: AbortSignal) => Promise<ConversationView>;
const idle: ConversationState = Object.freeze({ status: "idle" });

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
}

export function createConversationStore(
  transport: ConversationTransport, { pollMs = 750 }: { pollMs?: number } = {},
): ConversationStore {
  if (!Number.isSafeInteger(pollMs) || pollMs < 100 || pollMs > 60_000) throw new RangeError("Invalid poll interval");
  const listeners = new Set<() => void>();
  let state: ConversationState = idle;
  let active: AbortController | undefined;
  let closed = false;

  function publish(next: ConversationState) {
    state = Object.freeze(next);
    for (const listener of [...listeners]) {
      try { listener(); } catch { /* A view failure cannot change the delivery. */ }
    }
  }
  function stop() {
    const old = active;
    active = undefined;
    old?.abort();
  }
  const check = () => { if (closed) throw new ConversationError("unavailable"); };

  async function run(operation: string, execute: Execute, sending = false) {
    check();
    operationKey(operation);
    stop();
    const owner = new AbortController();
    const { signal } = owner;
    active = owner;
    const show = (next: ConversationView) => {
      if (active === owner) publish({ operation, ...next });
    };
    const read = transport.view?.bind(transport);
    publish({ operation, status: "sending" });

    // A provider can publish a replacement preview while the question is in flight.
    // Only the command response or an explicit reconnect may settle this observation.
    async function previews() {
      while (read && !signal.aborted) {
        await pause(pollMs, signal);
        if (signal.aborted) return;
        try {
          const view = projectView(await read(operation, signal));
          if (view.status === "running") show(view);
          else if (view.status !== "missing") return;
        } catch { return; }
      }
    }

    async function observe() {
      try {
        if (signal.aborted) return;
        const task = execute(signal);
        if (sending && read) void previews();
        let result = projectView(await task);
        if (signal.aborted) return;
        if (sending && read && result.status === "awaiting-input") {
          result = projectView(await read(operation, signal));
        }
        show(result);
        while (read && result.status === "running" && !signal.aborted) {
          await pause(pollMs, signal);
          if (signal.aborted) return;
          result = projectView(await read(operation, signal));
          show(result);
        }
      } catch (error) {
        if (active === owner) publish({
          operation, status: error instanceof ConversationError ? error.code : "unavailable",
        });
      } finally {
        if (active === owner) stop();
      }
    }

    await Promise.race([observe(), new Promise<void>(resolve => {
      if (signal.aborted) resolve();
      else signal.addEventListener("abort", () => resolve(), { once: true });
    })]);
  }

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      check();
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async send(message, operation = crypto.randomUUID()) {
      if (active || state.status === "awaiting-input") throw new ConversationError("conflict");
      await run(operation, signal => transport.send(operation, message, signal), true);
    },
    ...(transport.upload && {
      async upload(message: string, files: readonly File[], operation: string = crypto.randomUUID()) {
        if (active || state.status === "awaiting-input") throw new ConversationError("conflict");
        const selected = [...files];
        await run(operation, signal => transport.upload!(operation, message, selected, signal), true);
      },
    }),
    async resume(operation) {
      if (!transport.view) throw new ConversationError("unavailable");
      await run(operation, signal => transport.view!(operation, signal));
    },
    async respond(answer, key = crypto.randomUUID()) {
      if (!transport.respond) throw new ConversationError("unavailable");
      if (state.status !== "awaiting-input" || !state.prompts.some(p => p.id === answer.interactionId)) {
        throw new ConversationError("conflict");
      }
      const { operation } = state;
      await run(operation, signal => transport.respond!(operation, answer, operationKey(key), signal), true);
    },
    ...(transport.steer && transport.view && {
      async steer(message: string, key: string = crypto.randomUUID()) {
        if (state.status !== "running" || !state.canSteer || key === state.operation) {
          throw new ConversationError("conflict");
        }
        const { operation } = state;
        operationKey(key);
        await run(operation, signal => transport.steer!(operation, message, key, signal), true);
      },
    }),
    async cancel(key = crypto.randomUUID()) {
      if (!transport.cancel) throw new ConversationError("unavailable");
      if (state.status !== "running" || !state.canCancel) throw new ConversationError("conflict");
      const { operation } = state;
      await run(operation, signal => transport.cancel!(operation, operationKey(key), signal));
    },
    detach() {
      if (!active || state.status === "idle") return;
      const { operation } = state;
      stop();
      publish({ status: "detached", operation });
    },
    dispose() {
      if (closed) return;
      closed = true;
      stop();
      publish(idle);
      listeners.clear();
    },
  };
}
