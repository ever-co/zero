/** 059 FR-018 and FR-022. Optional completion policies on an authenticated root session. */
import { isChannel } from "eve/channels";
import { applicationDataName, applicationValue, type ApplicationValue } from "@ever-zero/core";
import { defineHook, type HookContext, type HookDefinition } from "eve/hooks";

export interface Completion {
  readonly sessionId: string;
  readonly principal: string;
  readonly issuer?: string;
  readonly subject?: string;
  /** One-based, including earlier human and automated turns. */
  readonly turn: number;
}

interface CompletionPolicy {
  /** An authored channel definition or the built-in HTTP transport. */
  readonly channel: Parameters<typeof isChannel>[1] | "http";
  readonly authenticator: string;
  /** Check current permission for the selected operation. Do not rely on the original reader grant. */
  authorize(completion: Completion, signal: AbortSignal): boolean | Promise<boolean>;
}

export interface FollowUpOptions extends CompletionPolicy {
  readonly throughTurn: number;
  /** Reviewed application text. Never interpolate caller, tool or model data. */
  readonly message: string;
}

function valid(value: string, limit = 512) {
  return typeof value === "string" && !/^[\s\u0085]*$/u.test(value) &&
    !/[\0\ud800-\udfff]/u.test(value) && Buffer.byteLength(value) <= limit;
}

/** Export the returned definition from the selected service's agent/hooks directory. */
export function followUpHook(options: FollowUpOptions): HookDefinition<"turn.settled"> {
  const { throughTurn, message } = options;
  if (!Number.isInteger(throughTurn) || throughTurn < 1 || throughTurn > 100 || !valid(message, 8192)) {
    throw new Error("Invalid service follow-up policy");
  }
  // The provider decides admission after the step. Never fall back to a second send.
  return onCompletion(options, throughTurn, ctx => { ctx.continue(message); });
}

export interface DataHookOptions extends CompletionPolicy {
  readonly kind: string;
  readonly id?: string;
  readonly scope: "session" | "turn";
  project(input: Completion): ApplicationValue | undefined;
  validate(value: ApplicationValue): boolean;
}

/** Publish a small, approved application value on the selected service timeline. */
export function sessionDataHook(options: DataHookOptions): HookDefinition<"turn.settled"> {
  const { kind, id, scope } = options;
  if (!applicationDataName(kind) || (id !== undefined && !applicationDataName(id)) ||
      (scope !== "session" && scope !== "turn") || typeof options.project !== "function" ||
      typeof options.validate !== "function") throw new Error("Invalid application data policy");
  const project = options.project.bind(options), validate = options.validate.bind(options);
  return onCompletion(options, Number.MAX_SAFE_INTEGER, (ctx, input) => {
    const raw = project(input);
    if (raw === undefined) return;
    const value = applicationValue(raw);
    if (validate(structuredClone(value)) === true) ctx.emitData(kind, value, { scope, ...(id && { id }) });
  });
}

function onCompletion(
  options: CompletionPolicy, before: number, apply: (ctx: HookContext<"turn.settled">, input: Completion) => void,
): HookDefinition<"turn.settled"> {
  const { channel, authenticator } = options;
  if (!valid(authenticator) || typeof options.authorize !== "function" ||
      !(channel === "http" || (channel && typeof channel === "object"))) {
    throw new Error("Invalid service follow-up policy");
  }
  const authorize = options.authorize.bind(options);
  return defineHook({
    events: {
      async "turn.settled"(event, ctx) {
        try {
          const { session, turn } = ctx;
          const { current, initiator, steeredBy } = session.auth;
          if (event.data.outcome !== "completed" || !turn || turn.status !== "settled" ||
              event.scope?.taskId !== undefined || (event.scope?.turnId !== undefined && event.scope.turnId !== turn.id) ||
              !valid(session.id) || !valid(turn.id) || turn.id !== session.turn.id || turn.id !== event.data.turnId ||
              ctx.parentSessionId !== undefined || session.parent || session.schedule || session.predecessor ||
              (channel === "http" ? ctx.channel.kind !== "http" : !isChannel(ctx.channel, channel))) return;
          const { sequence } = session.turn;
          if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence + 1 >= before ||
              !current || !initiator || steeredBy?.length || current.principalType !== "user" ||
              !valid(current.principalId) || current.authenticator !== authenticator ||
              (current.issuer !== undefined && !valid(current.issuer)) ||
              (current.subject !== undefined && !valid(current.subject)) ||
              initiator.authenticator !== authenticator || initiator.principalType !== "user" ||
              initiator.principalId !== current.principalId || initiator.issuer !== current.issuer ||
              initiator.subject !== current.subject) return;
          const input: Completion = Object.freeze({
            sessionId: session.id, principal: current.principalId, turn: sequence + 1,
            ...(current.issuer !== undefined && { issuer: current.issuer }),
            ...(current.subject !== undefined && { subject: current.subject }),
          });
          const controller = new AbortController();
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            const timeout = new Promise<false>(resolve => {
              timer = setTimeout(() => { resolve(false); controller.abort(); }, 5000);
            });
            if (await Promise.race([authorize(input, controller.signal), timeout]) !== true) return;
          } finally {
            clearTimeout(timer);
          }
          apply(ctx, input);
        } catch {
          // A failed optional policy must not expose host diagnostics or invalidate the reply.
        }
      },
    },
  });
}
