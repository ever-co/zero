/**
 * @ever-zero/deploy-vercel — the framework-owned revalidation RECEIVER (CR-3/CR-4, 031 FR-012/FR-013, §62).
 *
 * On Vercel the watch edge POSTs the precise tags/paths to Ever Zero's OWN Build-Output-API ISR route
 * `/__ever/revalidate` (`watch-edge.ts`), but until now NOTHING served that path — `planBuildOutput`
 * emitted the render function + static heads but no `functions/__ever/revalidate.func`, so the edge's
 * revalidate POST hit a 404. This module supplies the FRAMEWORK-OWNED 401/400/200 receiver decision
 * AND the source of the Build-Output function that runs it.
 *
 * The 401/400/200 decision (`handleRevalidateRequest`) is host-INDEPENDENT and IDENTICAL to
 * deploy-node's / deploy-cloudflare's receiver (the §15.3 "same decision, different transport"
 * discipline applied to the receiver). It is PURE: it does NOT resolve secrets or revalidate anything
 * — the token is passed in already resolved, the precise action surfaced on a 200. The emitted Vercel
 * function (`renderRevalidateEntrySource`) is a tiny Node handler that: reads the
 * `x-ever-revalidate-token` header, compares it to the bypass token from `process.env[<bypassRef>]`
 * (resolved BY NAME — FR-014), runs the same guard, and returns the contract response. The actual
 * stale-marking is delegated to the host ISR/tag primitive; the token check + body validation
 * are framework-owned regardless.
 *
 * Trace: 031 FR-007/012/013/014, NFR-002/007; §62; revalidate-route.contract.md (T026/T049).
 */

import type { RevalidateAction } from "./watch-contract.js";

/** The header the revalidation route reads the BYPASS token from (revalidate-route.contract.md). */
export const REVALIDATE_TOKEN_HEADER = "x-ever-revalidate-token" as const;

/** The HTTP statuses the framework-owned receiver returns (the only three outcomes — contract). */
export type RevalidateStatus = 401 | 400 | 200;

/** The body the receiver returns on each outcome (a small JSON object — never echoes the token). */
export type RevalidateResponseBody =
  | { readonly error: "unauthorized" } // 401 — token mismatch/absent (FR-013)
  | { readonly error: "empty-revalidate" } // 400 — no tags AND no paths (FR-007)
  | { readonly revalidated: true; readonly count: number }; // 200 — precise purge accepted

/** The pure decision result: the HTTP status + body, plus (on 200) the precise action applied. */
export interface RevalidateDecision {
  readonly status: RevalidateStatus;
  readonly body: RevalidateResponseBody;
  /** The validated precise action — present ONLY on a `200`. */
  readonly action?: RevalidateAction;
}

/** Inputs to the pure handler: the expected (already-resolved) bypass token. */
export interface HandleRevalidateOptions {
  readonly expectedToken: string;
}

/**
 * The FRAMEWORK-OWNED, host-independent 401/400/200 revalidation decision (CR-3). PURE: it does NOT
 * resolve secrets or revalidate anything — it only decides the response + (on 200) surfaces the
 * precise action. The emitted Vercel function resolves the token from the env (by name) and delegates
 * the stale-marking to the host ISR/tag primitive.
 */
export function handleRevalidateRequest(
  headers: Record<string, string | string[] | undefined>,
  body: Uint8Array | string | unknown,
  opts: HandleRevalidateOptions,
): RevalidateDecision {
  const provided = readHeader(headers, REVALIDATE_TOKEN_HEADER);
  if (
    opts.expectedToken.length === 0 ||
    provided === undefined ||
    !timingSafeEqual(provided, opts.expectedToken)
  ) {
    return { status: 401, body: { error: "unauthorized" } };
  }

  const action = parseRevalidateAction(body);
  if (action === undefined || (action.tags.length === 0 && action.paths.length === 0)) {
    return { status: 400, body: { error: "empty-revalidate" } };
  }

  const count = action.tags.length + action.paths.length;
  return { status: 200, body: { revalidated: true, count }, action };
}

// --- internal helpers (pure) — IDENTICAL to deploy-node's receiver (same framework decision) -------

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

function timingSafeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}
