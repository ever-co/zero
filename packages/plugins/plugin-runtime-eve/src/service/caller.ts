/**
 * 059 FR-001/005. Per-request authentication for a shared service. The health
 * client is never used for user traffic. Bind user scope before creating a
 * session, and resolve a new credential for each actual SDK request.
 */
import { createHash } from "node:crypto";
import type { EveClientApi } from "./eve-client.js";
import { loadEveClient } from "./eve-client.js";

export interface EveCaller {
  readonly application: string;
  readonly tenant: string;
  readonly principal: string;
}

export interface EveCallerAuth {
  /** Return current verified identity, e.g. from request-local storage. */
  scope(): EveCaller;
  /** Check authorization and return a scoped, short-lived bearer. No default. */
  authorize(caller: EveCaller, sessionId?: string): Promise<string | undefined>;
  /** Trusted transport, e.g. for an in-process gateway. */
  readonly fetch?: typeof fetch;
}

const denied = () => new Error("Session authorization unavailable.");

function identity(auth: EveCallerAuth): EveCaller {
  try {
    const { application, tenant, principal } = auth.scope();
    for (const id of [application, tenant, principal]) {
      if (typeof id !== "string" || !id.trim() || id.length > 512 || /[\ud800-\udfff]/u.test(id)) throw denied();
    }
    return Object.freeze({ application, tenant, principal });
  } catch {
    throw denied();
  }
}

export function checkServiceOrigin(baseUrl: string): URL {
  const url = new URL(baseUrl);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (!(url.protocol === "https:" || (local && url.protocol === "http:")) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error("Expected an HTTPS or loopback service origin.");
  }
  return url;
}

export function callerClient(baseUrl: string, auth: EveCallerAuth, probe: EveClientApi): EveClientApi {
  const { origin } = checkServiceOrigin(baseUrl);
  const transport = auth.fetch ?? globalThis.fetch;
  return {
    health: () => probe.health(),
    async createSession(id, signal) {
      signal?.throwIfAborted();
      const scope = identity(auth);
      const sameOwner = () => {
        const current = identity(auth);
        return scope.application === current.application && scope.tenant === current.tenant &&
          scope.principal === current.principal;
      };
      let sessionId = id;
      const client = await loadEveClient({
        baseUrl, tenantId: createHash("sha256").update(JSON.stringify([baseUrl, scope])).digest("hex"),
        async fetch(input, init) {
          const reject = () => Response.json({ code: "forbidden", error: "Access denied" }, { status: 403 });
          const target = new URL(input instanceof Request ? input.url : String(input));
          let token: string | undefined;
          try {
            if (target.origin !== origin || target.username || target.password || !sameOwner()) return reject();
            token = await auth.authorize(scope, sessionId);
            if (!sameOwner() || typeof token !== "string" || token.length > 16384 ||
                !/^[a-zA-Z0-9._~+\/-]+=*$/.test(token)) return reject();
          } catch {
            return reject();
          }
          const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
          headers.set("authorization", "Bearer " + token);
          return transport(input, { ...init, headers, redirect: "error", credentials: "omit" });
        },
      });
      const session = await client.createSession(id, signal);
      if (!sameOwner()) throw denied();
      sessionId = session.id;
      return {
        ...session,
        owner() {
          if (!sameOwner()) throw denied();
          return scope;
        },
      };
    },
  };
}
