/**
 * 058 FR-004, 059 FR-001/005. Bind one host-owned conversation to a private
 * server action. The client's body cannot name a provider, session or tool.
 */
import type { ConversationControls } from "@ever-zero/core";
import { createServerAction, type ActionContext, type ServerAction } from "./handler.js";

type Message = { readonly message: string };

export interface ConversationAction extends Omit<ServerAction<Message>, "input" | "execute"> {
  /** Stable application-owned binding ID. Rotate on session or provider change. */
  readonly binding: string;
  /** Must resolve only a session authorized for this exact actor and binding. */
  readonly resolve: (actor: ActionContext) => Promise<ConversationControls | undefined>;
  /** Persist the receipt in the actor's private journal, never in the response. */
  readonly accepted: (actor: ActionContext, receipt: string) => void | Promise<void>;
}

const input: ServerAction<Message>["input"] = {
  "~standard": {
    vendor: "ever-zero", version: 1,
    validate(value) {
      if (value && typeof value === "object" && !Array.isArray(value) &&
          Object.keys(value).length === 1 && Object.hasOwn(value, "message") && "message" in value &&
          typeof value.message === "string" && value.message.trim() &&
          new TextEncoder().encode(value.message).length <= 8192 && !/[\ud800-\udfff]/u.test(value.message)) {
        return { value: { message: value.message } };
      }
      return { issues: [{ message: "Expected a message." }] };
    },
  },
};

/** Recheck access in authenticate on every request, including replay. */
export function createConversationAction(options: ConversationAction): (request: Request) => Promise<Response> {
  const { binding, ledger, resolve, accepted, action, url } = options;
  if (!binding?.trim() || binding.length > 256) throw new TypeError("Invalid conversation binding");
  return createServerAction<Message>({
    ...options,
    input,
    ledger: {
      run(op) {
        return ledger.run({ ...op, scope: JSON.stringify([binding, op.scope]) });
      },
    },
    async execute({ message }, actor) {
      const session = await resolve(actor);
      if (!session) return { ok: false, reason: "forbidden" };
      const key = JSON.stringify([url, action, binding, actor.tenantId, actor.principalId, actor.idempotencyKey]);
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
      const reply = await session.send(message, {
        policy: "queue",
        idempotencyKey: Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join(""),
        onAccepted: id => accepted(actor, id),
      });
      return {
        ok: true,
        data: {
          status: reply.status,
          ...(reply.status === "completed" && typeof reply.text === "string" ? { text: reply.text } : {}),
        },
      };
    },
  });
}
