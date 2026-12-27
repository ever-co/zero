/**
 * @ever-zero/deploy-cloudflare — the framework-owned revalidation RECEIVER (CR-4, 031 FR-011/FR-013, §15.3 c).
 *
 * The data-repo watch flow has two halves: the host-independent DECISION (`@ever-zero/runtime`'s
 * `decide()` — already shared, never forked) and the per-target TRANSPORT (this plugin's
 * `watch-edge.ts`). The CF edge already HAS the in-place Workers-KV `invalidateKeys`; what was MISSING
 * is the HTTP RECEIVER the WORKER mounts so an inbound `POST /__ever/revalidate` actually reaches it.
 * Without it, on a Worker no `fetch` branch ever calls `invalidateKeys`, so a content push purges
 * nothing in place.
 *
 * The 401/400/200 decision (`handleRevalidateRequest`) is FRAMEWORK-OWNED and host-INDEPENDENT — its
 * shape is IDENTICAL to deploy-node's / deploy-vercel's receiver (the §15.3 "same decision, different
 * transport" discipline applied to the receiver; a referential-contract test in each plugin holds them
 * in lock-step). It is PURE: it does NOT resolve secrets, touch the network, or mutate KV — the token
 * is passed in already resolved, the keys are returned for the caller to apply. The
 * `createCloudflareRevalidateReceiver` factory wraps it with the actual `edge.invalidateKeys(...)` KV
 * purge + secret resolution; `routeRevalidateRequest` adapts it to a Worker `fetch` `Request`→`Response`.
 *
 * Trace: 031 FR-007/011/013/014, NFR-002/007; §15.3 c; revalidate-route.contract.md.
 */

import type { CacheDriverChoice } from "./contract.js";
import { CLOUDFLARE_INVALIDATION_DRIVER } from "./watch-edge.js";
import type { RevalidateAction, WatchEdge } from "./watch-contract.js";

/** The header the revalidation receiver reads the BYPASS token from (revalidate-route.contract.md). */
export const REVALIDATE_TOKEN_HEADER = "x-ever-revalidate-token" as const;

/** The HTTP statuses the framework-owned receiver returns (the only three outcomes — contract). */
export type RevalidateStatus = 401 | 400 | 200;

/** The body the receiver returns on each outcome (a small JSON object — never echoes the token). */
export type RevalidateResponseBody =
  | { readonly error: "unauthorized" } // 401 — token mismatch/absent (FR-013)
  | { readonly error: "empty-revalidate" } // 400 — no tags AND no paths (FR-007)
  | { readonly revalidated: true; readonly count: number }; // 200 — precise purge accepted

/** The pure decision result: the HTTP status + body, plus (on 200) the precise action to apply. */
export interface RevalidateDecision {
  readonly status: RevalidateStatus;
  readonly body: RevalidateResponseBody;
  /** The validated precise action — present ONLY on a `200` so the caller can invalidate in place. */
  readonly action?: RevalidateAction;
}

/** Inputs to the pure handler: the expected (already-resolved) bypass token. */
export interface HandleRevalidateOptions {
  /** The bypass token the receiver compares the request header against (resolved BY NAME upstream). */
  readonly expectedToken: string;
}

/**
 * The FRAMEWORK-OWNED, host-independent 401/400/200 revalidation decision (CR-3/CR-4). PURE: it does
 * NOT resolve secrets, touch the network, or mutate KV — it only decides the response + (on 200)
 * surfaces the precise action. The caller (`createCloudflareRevalidateReceiver` / the Worker route)
 * resolves the token and applies the keys.
 */
export function handleRevalidateRequest(
  headers: Record<string, string | string[] | undefined>,
  body: Uint8Array | string | unknown,
  opts: HandleRevalidateOptions,
): RevalidateDecision {
  // (1) AUTH — the bypass token must be present AND match (timing-safe). Absent/empty expected token
  //     is a misconfiguration that must NOT authenticate anything, so it also yields 401 (fail-closed).
  const provided = readHeader(headers, REVALIDATE_TOKEN_HEADER);
  if (
    opts.expectedToken.length === 0 ||
    provided === undefined ||
    !timingSafeEqual(provided, opts.expectedToken)
  ) {
    return { status: 401, body: { error: "unauthorized" } };
  }

  // (2) PARSE — the body must be a JSON RevalidateAction. A malformed body is an empty (→ 400) purge,
  //     never a silent pass; we never throw out of the receiver for a bad body (defensive — NFR-007).
  const action = parseRevalidateAction(body);

  // (3) PRECISION — a content edit MUST yield a precise purge (≥1 tag or path), never a blanket one
  //     (FR-007). An empty purge is rejected with 400 rather than silently purging the whole KV.
  if (action === undefined || (action.tags.length === 0 && action.paths.length === 0)) {
    return { status: 400, body: { error: "empty-revalidate" } };
  }

  const count = action.tags.length + action.paths.length;
  return { status: 200, body: { revalidated: true, count }, action };
}

/** Map a validated precise revalidate action to the concrete KV keys to delete (data tags + route paths). */
export function keysForAction(action: RevalidateAction): string[] {
  // Tags are already `data:<key>` from the shared decision; paths become `route:<path>` cache keys —
  // byte-identical to the edge's own `keysForAction` so the receiver purges exactly the edge's keys.
  return [...action.tags, ...action.paths.map((p) => `route:${p}`)];
}

/** A mounted CF receiver: handle one inbound request → the contract response (+ in-place KV purge). */
export interface CloudflareRevalidateReceiver {
  handle(
    headers: Record<string, string | string[] | undefined>,
    body: Uint8Array | string | unknown,
  ): Promise<{ status: RevalidateStatus; body: RevalidateResponseBody }>;
}

/** Dependencies for a mounted CF receiver — the transport edge, the secret, the driver. */
export interface CloudflareRevalidateReceiverDeps {
  /** The resolved transport edge whose `invalidateKeys` purges Workers KV in place (§15.3 c). */
  readonly edge: Pick<WatchEdge, "invalidateKeys">;
  /** Resolve the bypass token BY NAME (never a value from ever.yml — FR-014, Principle 9). */
  readonly secrets: { resolve(name: string): Promise<string> };
  /** The bypass-token secret NAME the receiver compares the request header against. */
  readonly bypassTokenRef: string;
  /** The cache driver in effect on this deploy (Workers KV — `cf-kv`). */
  readonly cacheDriver?: CacheDriverChoice;
}

/**
 * Build a Cloudflare revalidation receiver bound to a resolved transport edge (CR-4). On each inbound
 * request it resolves the bypass token BY NAME, runs the framework-owned `handleRevalidateRequest`,
 * and — only on a `200` — calls `edge.invalidateKeys(keysForAction(action), cf-kv)` to purge the
 * precise Workers-KV keys IN PLACE (no vendor build; the next request re-renders + repopulates KV).
 */
export function createCloudflareRevalidateReceiver(
  deps: CloudflareRevalidateReceiverDeps,
): CloudflareRevalidateReceiver {
  const driver = deps.cacheDriver ?? CLOUDFLARE_INVALIDATION_DRIVER;
  return {
    async handle(headers, body) {
      // Resolve the expected token BY NAME (Principle 9). A resolver failure ⇒ no token ⇒ 401
      // (fail-closed): a broken secret store must never authenticate a purge.
      let expectedToken = "";
      try {
        expectedToken = await deps.secrets.resolve(deps.bypassTokenRef);
      } catch {
        expectedToken = "";
      }

      const decision = handleRevalidateRequest(headers, body, { expectedToken });

      if (decision.status === 200 && decision.action && deps.edge.invalidateKeys) {
        await deps.edge.invalidateKeys(keysForAction(decision.action), driver);
      }

      return { status: decision.status, body: decision.body };
    },
  };
}

/**
 * Adapt the receiver to a Worker `fetch` handler: route `POST /__ever/revalidate` to the receiver and
 * return a real `Response`; return `undefined` for any other method/path so the Worker's main handler
 * keeps serving the app (a thin route branch — the bake already emits the Worker). Web-standard
 * `Request`/`Response` only (no node built-ins), so it runs inside the Workers runtime.
 */
export async function routeRevalidateRequest(
  request: { method: string; url: string; headers: { get(name: string): string | null }; text(): Promise<string> },
  receiver: CloudflareRevalidateReceiver,
  route = "/__ever/revalidate",
): Promise<{ status: number; body: string } | undefined> {
  const path = new URL(request.url).pathname;
  if (request.method !== "POST" || path !== route) return undefined;
  const token = request.headers.get(REVALIDATE_TOKEN_HEADER) ?? undefined;
  const headers: Record<string, string | undefined> = { [REVALIDATE_TOKEN_HEADER]: token };
  const raw = await request.text();
  const result = await receiver.handle(headers, raw);
  return { status: result.status, body: JSON.stringify(result.body) };
}

// --- internal helpers (pure) — IDENTICAL to deploy-node's receiver (same framework decision) -------

/** Case-insensitive single-value header read (folds an array to its first value). */
function readHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      const v = headers[key];
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

/**
 * Parse a `RevalidateAction` from a raw body (bytes / string / already-parsed object), returning
 * `undefined` when it is not a usable action. NEVER throws — a malformed body is treated as an empty
 * purge (→ 400) rather than crashing the receiver (defensive, NFR-007).
 */
function parseRevalidateAction(body: Uint8Array | string | unknown): RevalidateAction | undefined {
  let value: unknown = body;
  if (body instanceof Uint8Array) {
    try {
      value = JSON.parse(new TextDecoder().decode(body));
    } catch {
      return undefined;
    }
  } else if (typeof body === "string") {
    try {
      value = JSON.parse(body);
    } catch {
      return undefined;
    }
  }
  if (value === null || typeof value !== "object") return undefined;
  const obj = value as Record<string, unknown>;
  const tags = Array.isArray(obj.tags) ? obj.tags.filter((t): t is string => typeof t === "string") : [];
  const paths = Array.isArray(obj.paths)
    ? obj.paths.filter((p): p is string => typeof p === "string")
    : [];
  const dataVersion = typeof obj.dataVersion === "string" ? obj.dataVersion : "";
  return { kind: "revalidate", tags, paths, dataVersion };
}

/**
 * Constant-time string comparison so a token check does not leak length/prefix via timing. Compares
 * over a fixed number of iterations regardless of where the first mismatch is.
 */
function timingSafeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}
