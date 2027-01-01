/**
 * 058 FR-004, 059 FR-001/005. Bind one host-owned conversation to a private
 * server action. The client's body cannot name a provider, session or tool.
 */
import type { ConversationControls, ConversationFile } from "@ever-zero/core";
import { limits, parseConversationForm, type UploadLimits } from "./uploads.js";
import type { ActionIdentity } from "./authorize.js";
import { createServerAction, readBody, type ActionContext, type ServerAction } from "./handler.js";

type Message = { readonly message: string };

export interface ConversationUploads extends UploadLimits {
  /** Accept hidden CSRF and retry keys from a server-rendered form. Off by default. */
  readonly html?: boolean;
  /** Check ownership, retention and actual content on every submission, including replay. */
  verify(actor: ActionIdentity, files: readonly ConversationFile[], signal: AbortSignal): boolean | Promise<boolean>;
}

export interface ConversationAction extends Omit<ServerAction<Message>, "input" | "execute"> {
  /** Requires both the send grant and a separate "<action>.upload" grant. */
  readonly uploads?: ConversationUploads;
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

async function hash(data: Uint8Array) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(data)));
  return Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
}

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

/** A send and a correction share a key space within one private binding. */
export function deliveryKey({ url, action, binding }: ConversationAction, actor: ActionContext) {
  return hash(encode([url, action, binding, actor.tenantId, actor.principalId, actor.idempotencyKey]));
}

function bindMessage(options: ConversationAction, files: readonly ConversationFile[] = []) {
  const { binding, ledger, resolve, accepted } = options;
  return createServerAction<Message>({
    ...options,
    input,
    ledger: {
      async run(op) {
        const scope = JSON.stringify([binding, op.scope]);
        if (!files.length) return ledger.run({ ...op, scope });
        const descriptors = await Promise.all(files.map(async file =>
          [file.filename, file.mediaType, await hash(file.data)]));
        const fingerprint = await hash(encode(["upload.v1", op.fingerprint, descriptors]));
        return ledger.run({ ...op, scope, fingerprint });
      },
    },
    async execute({ message }, actor) {
      const send = {
        policy: "queue" as const,
        idempotencyKey: await deliveryKey(options, actor),
        onAccepted: (id: string) => accepted(actor, id),
      };
      const session = await resolve(actor);
      if (!session) return { ok: false, reason: "forbidden" };
      const attachment = session.attachments;
      if (files.length && (!attachment || files.some(f => !attachment.mediaTypes.includes(f.mediaType)))) {
        return { ok: false, reason: "forbidden" };
      }
      const reply = files.length
        ? await attachment!.send(message, files, send)
        : await session.send(message, send);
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

function reject(status: number) {
  return Response.json({ error: "upload-unavailable" }, { status, headers: {
    "cache-control": "private, no-store", vary: "Origin, Cookie, Authorization", "x-content-type-options": "nosniff",
  } });
}

/** Recheck access in authenticate on every request, including replay. */
export function createConversationAction(options: ConversationAction): (request: Request) => Promise<Response> {
  const { binding, uploads, url, action } = options;
  if (!binding?.trim() || binding.length > 256) throw new TypeError("Invalid conversation binding");
  const ordinary = bindMessage(options);
  if (!uploads) return ordinary;
  const policy = limits(uploads);
  const target = new URL(url);
  if (typeof uploads.verify !== "function") throw new TypeError("Expected an upload verifier");
  return async request => {
    const type = request.headers.get("content-type") ?? "";
    if (!/^multipart\/form-data;/i.test(type) || request.method !== "POST" ||
        request.url !== target.href || request.headers.has("content-encoding")) return ordinary(request);
    if (request.headers.get("origin") !== target.origin) return reject(403);
    try {
      const initial = await options.authenticate(request);
      if (!initial) return reject(401);
      const { tenantId, principalId } = initial;
      if (!initial.grants.includes(action)) return reject(403);
      const bytes = await readBody(request, policy.maxBytes + 32_768);
      if (!bytes) return reject(413);
      const parsed = parseConversationForm(type, bytes, policy);
      if (!parsed) return reject(422);
      const { files, proof, message } = parsed;
      const headers = new Headers(request.headers);
      if (proof) {
        if (uploads.html !== true || headers.has("x-csrf-token") || headers.has("idempotency-key") ||
            !/^[\x21-\x7e]+$/.test(proof.csrf) || !/^[a-zA-Z0-9._:-]{1,128}$/.test(proof.key)) return reject(400);
        headers.set("x-csrf-token", proof.csrf);
        headers.set("idempotency-key", proof.key);
      }
      headers.delete("content-length");
      headers.set("content-type", "application/json");
      const normalized = new Request(target, {
        method: "POST", headers, body: JSON.stringify({ message }), signal: request.signal,
      });
      // Keep the original Fetch request for host identity and CSRF resolvers. Never take
      // authority from multipart fields or expose bytes to an invalidation callback.
      const current = async () => {
        if (request.signal.aborted) return null;
        const actor = await options.authenticate(request);
        return !request.signal.aborted && actor && tenantId === actor.tenantId && principalId === actor.principalId &&
          actor.grants.includes(action) && (!files.length || actor.grants.includes(action + ".upload")) ? actor : null;
      };
      const send = bindMessage({
        ...options,
        authenticate: async () => initial,
        async verifyCsrf(token, actor) {
          if (!await options.verifyCsrf(token, actor, request) || !await current()) return false;
          if (files.length && await uploads.verify(actor, structuredClone(files), request.signal) !== true) return false;
          return !!await current();
        },
        async resolve(actor) {
          const session = await options.resolve(actor);
          return await current() ? session : undefined;
        },
      }, files);
      const result = await send(normalized);
      if (result.ok && !await current()) {
        void result.body?.cancel().catch(() => undefined);
        return reject(403);
      }
      return result;
    } catch { return reject(503); }
  };
}
