/**
 * @ever-zero/deploy-node — the framework-owned revalidation RECEIVER (CR-4, 031 FR-011/FR-013, §15.3 d).
 *
 * The data-repo watch flow has two halves: the host-independent DECISION (`@ever-zero/runtime`'s
 * `decide()` — already shared, never forked) and the per-target TRANSPORT (this plugin's
 * `watch-edge.ts`). What was MISSING is the HTTP RECEIVER that a standalone runtime / a Worker mounts
 * so an inbound `POST /__ever/revalidate` actually reaches the transport's in-place `invalidateKeys`
 * (the `WatchEdge` interface had `decide`/`revalidate`/`triggerRebake`/`invalidateKeys` but no
 * `handleWebhook`/`mountReceiver`). Without it, on a VPS/Worker no endpoint ever calls
 * `invalidateKeys`, so a content push can revalidate nothing in place.
 *
 * The 401/400/200 decision is FRAMEWORK-OWNED and host-INDEPENDENT — `handleRevalidateRequest`:
 *   - reads the BYPASS token from the `x-ever-revalidate-token` header and compares it (timing-safe)
 *     to the expected token resolved BY NAME → `401` on mismatch/absence (FR-013: only an
 *     authenticated push may purge);
 *   - parses the `RevalidateAction` body → `400` when the purge is empty (no tags AND no paths) —
 *     a content edit must yield a PRECISE purge, never a blanket one (FR-007);
 *   - otherwise returns `200 { revalidated: true, count }` and the parsed precise keys for the caller
 *     to invalidate in place via the resolved transport.
 *
 * This handler is PURE (no IO, no network, no secret resolution) — the token is passed in already
 * resolved, the keys are returned for the caller to apply. The `createNodeRevalidateReceiver` factory
 * wraps it with the actual `edge.invalidateKeys(...)` side effect + secret resolution so `serve.ts`
 * can mount it. Mirrors the host-independent discipline of the shared decision (NFR-001): the SAME
 * `handleRevalidateRequest` shape is used by the node/cf/vercel receivers so the 401/400/200 policy is
 * never re-implemented divergently (a referential-identity guard in each plugin holds them in lock-step).
 *
 * Trace: 031 FR-007/011/013/014, NFR-002/007; §15.3 c/d; revalidate-route.contract.md.
 */

import type { CacheDriverChoice } from "./deploy-target.js";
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
 * NOT resolve secrets, touch the network, or mutate a cache — it only decides the response + (on 200)
 * surfaces the precise action. The caller (`createNodeRevalidateReceiver` / the CF Worker route / the
 * emitted Vercel function) resolves the token and applies the keys.
 *
 * @param headers the inbound request headers (case-insensitive lookup of the token header).
 * @param body the raw request body bytes or a pre-parsed value (a JSON `RevalidateAction`).
 * @param opts the expected bypass token.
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
  //     (FR-007). An empty purge is rejected with 400 rather than silently purging everything.
  if (action === undefined || (action.tags.length === 0 && action.paths.length === 0)) {
    return { status: 400, body: { error: "empty-revalidate" } };
  }

  const count = action.tags.length + action.paths.length;
  return { status: 200, body: { revalidated: true, count }, action };
}

/** Map a validated precise revalidate action to the concrete cache keys to delete (data tags + route paths). */
export function keysForAction(action: RevalidateAction): string[] {
  // Tags are already `data:<key>` from the shared decision; paths become `route:<path>` cache keys —
  // byte-identical to the edge's own `keysForAction` so the receiver purges exactly the edge's keys.
  return [...action.tags, ...action.paths.map((p) => `route:${p}`)];
}

/** A mounted receiver: a function from an inbound request to the contract response (+ side effect). */
export interface NodeRevalidateReceiver {
  /**
   * Handle one inbound `POST /__ever/revalidate`: verify the token, validate the body, and — on a
   * `200` — invalidate the precise keys IN PLACE via the resolved transport (`edge.invalidateKeys`).
   * Returns the contract status + JSON body. NEVER throws for a bad token/body (those are 401/400).
   */
  handle(
    headers: Record<string, string | string[] | undefined>,
    body: Uint8Array | string | unknown,
  ): Promise<{ status: RevalidateStatus; body: RevalidateResponseBody }>;
}

/** Dependencies for a mounted Node receiver — the transport edge, the secret, the driver. */
export interface NodeRevalidateReceiverDeps {
  /** The resolved transport edge whose `invalidateKeys` purges Redis/disk in place (§15.3 d). */
  readonly edge: Pick<WatchEdge, "invalidateKeys">;
  /** Resolve the bypass token BY NAME (never a value from ever.yml — FR-014, Principle 9). */
  readonly secrets: { resolve(name: string): Promise<string> };
  /** The bypass-token secret NAME the receiver compares the request header against. */
  readonly bypassTokenRef: string;
  /** The cache driver in effect on this deploy (disk `fs` default; `redis` when configured). */
  readonly cacheDriver: CacheDriverChoice;
}

/**
 * Build a Node revalidation receiver bound to a resolved transport edge (CR-4). On each inbound
 * request it resolves the bypass token BY NAME, runs the framework-owned `handleRevalidateRequest`,
 * and — only on a `200` — calls `edge.invalidateKeys(keysForAction(action), cacheDriver)` to purge
 * the precise Redis/disk keys IN PLACE (no build, no redeploy — the next request re-renders, NFR-002).
 *
 * Mounting is OPT-IN (see `serve.ts`): default-off keeps the booted server byte-identical for callers
 * that do not enable the data-repo watch receiver (additive — NFR-001).
 */
export function createNodeRevalidateReceiver(
  deps: NodeRevalidateReceiverDeps,
): NodeRevalidateReceiver {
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

      // Apply the precise keys IN PLACE only on an authenticated, precise request (200).
      if (decision.status === 200 && decision.action && deps.edge.invalidateKeys) {
        await deps.edge.invalidateKeys(keysForAction(decision.action), deps.cacheDriver);
      }

      return { status: decision.status, body: decision.body };
    },
  };
}

// --- internal helpers (pure) ---------------------------------------------------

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
  // Compare byte lengths first (different lengths are never equal); then XOR-accumulate over the
  // longer length so the loop count does not depend on the matching prefix.
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}
