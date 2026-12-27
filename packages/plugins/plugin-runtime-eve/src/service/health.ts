/**
 * @ever-zero/plugin-runtime-eve · service/health.ts — gate "ready" on the real `/eve/v1` health (043).
 *
 * Role: the honest readiness probe shared by supervise + attach. It gates "ready" on the REAL
 *   `/eve/v1` health/info via {@link EveClientApi.health}; it NEVER fabricates a URL or a ready state.
 *   A service that is unreachable/unhealthy returns a typed {@link EveReadiness} `unreachable`/
 *   `unhealthy` result (honest-seams) — the caller fails loud, it never pretends.
 *
 * FR/CON: FR-006 (gate ready on real health), FR-007 (attach probes; never fabricates), honest-seams
 *   (unreachable ⇒ typed result, never a faked ready). Constitution P8/P9.
 *
 * THIS UNIT (U4 — service): T023 lands the bounded poll. `client.health()` returning `{ ok: true }`
 *   ⇒ `ready` (echoing the SAME baseUrl probed); `{ ok: false }` exhausting the budget ⇒ `unhealthy`;
 *   `health()` THROWING (transport down) ⇒ `unreachable` with the transport reason. The poll is
 *   bounded by `maxAttempts` and honours an aborted `signal` (no infinite wait).
 */

import type { EveClientApi } from "./eve-client.js";

/** The typed readiness outcome (honest — never a fabricated ready). */
export type EveReadiness =
  | { readonly state: "ready"; readonly baseUrl: string }
  | { readonly state: "unhealthy"; readonly baseUrl: string; readonly reason: string }
  | { readonly state: "unreachable"; readonly baseUrl: string; readonly reason: string };

/** Options for {@link waitForHealthy}: bounded retries against the real `/eve/v1` health route. */
export interface WaitForHealthyOptions {
  /** The `/eve/v1` origin being probed (the supervised port or the attach base URL). */
  readonly baseUrl: string;
  /** Max attempts before reporting unreachable/unhealthy (default {@link DEFAULT_MAX_ATTEMPTS}). */
  readonly maxAttempts?: number;
  /** Delay between attempts in ms (default {@link DEFAULT_INTERVAL_MS}). */
  readonly intervalMs?: number;
  /** Cancellation. An already-aborted (or mid-poll aborted) signal ends the poll early. */
  readonly signal?: AbortSignal;
}

/** The default readiness budget (bounded — a never-healthy service must fail loud, not hang). */
export const DEFAULT_MAX_ATTEMPTS = 60;
/** The default delay between health probes, in ms. */
export const DEFAULT_INTERVAL_MS = 500;

/** Resolve after `ms`, rejecting early if `signal` aborts (so an aborted poll never sleeps fully). */
function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    if (signal !== undefined) signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Extract a human-readable reason from an unknown thrown value (diagnostics; never a credential). */
function reasonOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

/**
 * Poll `client.health()` until ready or the budget is exhausted, returning a typed {@link EveReadiness}.
 * `ready` echoes the SAME `baseUrl` probed (no fabricated URL). A persistently-`{ ok: false }` service
 * reports `unhealthy`; a transport that THROWS reports `unreachable` (honest-seams). An aborted signal
 * ends the poll early with `unreachable` (the caller cancelled — nothing is fabricated).
 */
export async function waitForHealthy(
  client: EveClientApi,
  options: WaitForHealthyOptions,
): Promise<EveReadiness> {
  const { baseUrl, signal } = options;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;

  let lastReason = "service did not become healthy within the readiness budget";
  let lastState: "unhealthy" | "unreachable" = "unhealthy";

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (signal?.aborted) {
      return { state: "unreachable", baseUrl, reason: "readiness poll aborted before ready" };
    }
    try {
      const health = await client.health();
      if (health.ok) return { state: "ready", baseUrl };
      lastState = "unhealthy";
      lastReason = "/eve/v1 health reported not-ok";
    } catch (err) {
      lastState = "unreachable";
      lastReason = reasonOf(err);
    }
    // Don't sleep after the final attempt.
    if (attempt < maxAttempts - 1) await delay(intervalMs, signal);
    if (signal?.aborted) {
      return { state: "unreachable", baseUrl, reason: "readiness poll aborted before ready" };
    }
  }

  return lastState === "unreachable"
    ? { state: "unreachable", baseUrl, reason: lastReason }
    : { state: "unhealthy", baseUrl, reason: lastReason };
}
