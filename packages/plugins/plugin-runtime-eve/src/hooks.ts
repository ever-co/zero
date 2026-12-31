/** 059 FR-018. Optional inline continuation on an authenticated root session. */
import { isChannel } from "eve/channels";
import { defineHook, type HookDefinition } from "eve/hooks";

export interface Completion {
  readonly sessionId: string;
  readonly principal: string;
  readonly issuer?: string;
  readonly subject?: string;
  /** One-based, including earlier human and automated turns. */
  readonly turn: number;
}

export interface FollowUpOptions {
  /** An authored channel definition or the built-in HTTP transport. */
  readonly channel: Parameters<typeof isChannel>[1] | "http";
  readonly authenticator: string;
  readonly throughTurn: number;
  /** Reviewed application text. Never interpolate caller, tool or model data. */
  readonly message: string;
  /** Check current permission to start a new turn. Do not rely on the original reader grant. */
  authorize(completion: Completion, signal: AbortSignal): boolean | Promise<boolean>;
}

function valid(value: string, limit = 512) {
  return typeof value === "string" && !/^[\s\u0085]*$/u.test(value) &&
    !/[\0\ud800-\udfff]/u.test(value) && Buffer.byteLength(value) <= limit;
}

/** Export the returned definition from the selected service's agent/hooks directory. */
export function followUpHook(options: FollowUpOptions): HookDefinition<"turn.settled"> {
  const { channel, authenticator, throughTurn, message } = options;
  if (!Number.isInteger(throughTurn) || throughTurn < 1 || throughTurn > 100 ||
      !valid(message, 8192) || !valid(authenticator) || typeof options.authorize !== "function" ||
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
          if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence + 1 >= throughTurn ||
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
          // The provider decides admission after the step. Never fall back to a second send.
          ctx.continue(message);
        } catch {
          // A failed optional policy must not expose host diagnostics or invalidate the reply.
        }
      },
    },
  });
}
