/**
 * Host-owned JSON actions (§7, §10, 058 FR-004). No route, executable or grant is registered
 * by a data repo or generated markup. A mutation never goes through the render cache.
 */
import type { StandardSchemaV1 } from "@standard-schema/spec";
import { authorizeAction, type ActionIdentity } from "./authorize.js";
import { failure, type ActionLedger, type ActionRecord } from "./ledger.js";

export interface ActionAudit {
  readonly tenantId: string;
  readonly principalId: string;
  readonly action: string;
  readonly invocationId: string;
}

export interface ActionContext extends ActionAudit {
  readonly idempotencyKey: string;
}

export type ActionOutcome =
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly reason: "conflict" | "not-found" | "rejected" | "forbidden" };

type MaybeAsync<T> = T | Promise<T>;

export interface ServerAction<Input> {
  /** Fixed, canonical URL without credentials, fragment or query. Never derive it from a Host header. */
  readonly url: string;
  readonly action: string;
  readonly input: StandardSchemaV1<unknown, Input>;
  readonly ledger: ActionLedger;
  readonly authenticate: (request: Request) => MaybeAsync<ActionIdentity | null>;
  readonly verifyCsrf: (token: string, actor: ActionIdentity, request: Request) => MaybeAsync<boolean>;
  /** Must complete before mutation. Receives no token, body or idempotency key. */
  readonly audit: (event: ActionAudit) => MaybeAsync<void>;
  readonly execute: (input: Input, context: ActionContext) => MaybeAsync<ActionOutcome>;
  /** Use Runtime.invalidate with host-selected routes, tags or versions. */
  readonly invalidate: (input: Input, scope: Pick<ActionContext, "tenantId" | "principalId" | "action">) => MaybeAsync<void>;
}

const BODY_LIMIT = 65_536;
const JSON_TYPE = /^application\/json(?:[ \t]*;[ \t]*charset=(?:utf-8|"utf-8"))?$/i;
const BUSINESS_STATUS = { conflict: 409, "not-found": 404, rejected: 422, forbidden: 403 } as const;

export async function readBody(request: Request, limit = BODY_LIMIT): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const bytes = new Uint8Array(limit);
  let length = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) return bytes.subarray(0, length);
      if (length + part.value.byteLength > limit) {
        void reader.cancel().catch(() => {});
        return undefined;
      }
      bytes.set(part.value, length);
      length += part.value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}

function response(request: Request, record: ActionRecord): Response {
  const headers = new Headers({
    "cache-control": "private, no-store",
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
    vary: "Origin, Cookie, Authorization",
  });
  if (record.status === 405) headers.set("allow", "POST");
  return new Response(request.method === "HEAD" ? null : record.body, { status: record.status, headers });
}

/** Bind one exact endpoint. Call this once at host boot, sharing the ledger across requests. */
export function createServerAction<Input>(options: ServerAction<Input>): (request: Request) => Promise<Response> {
  const target = new URL(options.url);
  const { action, input: schema, ledger, authenticate, verifyCsrf, audit, execute, invalidate } = options;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname);
  if ((target.protocol !== "https:" && !(target.protocol === "http:" && local)) ||
      target.href !== target.origin + target.pathname || !/^[a-z][a-z0-9._-]{0,63}$/.test(action)) {
    throw new TypeError("Invalid server action URL or action name");
  }

  async function handle(request: Request): Promise<ActionRecord> {
    if (request.url !== target.href) return failure(404, "not-found");
    if (request.method !== "POST") return failure(405, "method");
    const origin = request.headers.get("origin");
    if (origin !== target.origin) return failure(403, "forbidden");
    if (!JSON_TYPE.test(request.headers.get("content-type") ?? "") || request.headers.has("content-encoding")) {
      return failure(415, "media-type");
    }
    const identity = await authenticate(request);
    if (!identity) return failure(401, "unauthenticated");
    if (!Array.isArray(identity.grants)) return failure(403, "action-denied");
    const actor = Object.freeze({
      tenantId: identity.tenantId, principalId: identity.principalId, grants: Object.freeze([...identity.grants]),
    });
    const csrf = request.headers.get("x-csrf-token");
    const idempotencyKey = request.headers.get("idempotency-key");
    const decision = authorizeAction({
      method: request.method, origin, expectedOrigin: target.origin, action, identity: actor, idempotencyKey,
      csrfVerified: !!csrf && await verifyCsrf(csrf, actor, request),
    });
    if (decision !== 200) return failure(decision, "action-denied");
    if (!idempotencyKey) return failure(400, "missing-key");

    const bytes = await readBody(request);
    if (!bytes) return failure(413, "body-too-large");
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      return failure(400, "invalid-json");
    }
    const parsed = await schema["~standard"].validate(raw);
    if (parsed.issues) return failure(422, "invalid-input");

    const { tenantId, principalId } = actor;
    const scope = JSON.stringify([target.href, action, tenantId, principalId, idempotencyKey]);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const fingerprint = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const event = Object.freeze({ tenantId, principalId, action, invocationId: crypto.randomUUID() });
    const context = Object.freeze({ ...event, idempotencyKey });

    return ledger.run({
      scope,
      fingerprint,
      async mutate() {
        try {
          await audit(event);
        } catch {
          return failure(503, "audit-unavailable");
        }
        try {
          const outcome = await execute(parsed.value, context);
          if (!outcome.ok) return failure(BUSINESS_STATUS[outcome.reason], outcome.reason);
          const body = JSON.stringify({ data: outcome.data });
          if (new TextEncoder().encode(body).length > BODY_LIMIT) throw new RangeError();
          return { status: 200, body, invalidate: true };
        } catch {
          // A backend could have committed before it failed. Preserve the receipt and refresh views.
          return { ...failure(500, "mutation-indeterminate"), invalidate: true };
        }
      },
      async invalidate() {
        await invalidate(parsed.value, { tenantId, principalId, action });
      },
    });
  }

  return async (request) => {
    try {
      return response(request, await handle(request));
    } catch {
      return response(request, failure(500, "action-unavailable"));
    }
  };
}
