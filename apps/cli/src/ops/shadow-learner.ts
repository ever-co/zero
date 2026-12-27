/**
 * ops/shadow-learner — the LIVE leg of `0 shadow <url>` (FR-023/FR-024; feature 014).
 *
 * `0 shadow` fronts a live origin as a TRANSPARENT proxy and learns an Ever Zero copy from its real traffic
 * OFF the hot path. The proxy/parity runtime is the @ever-zero/shadow plugin (feature 014); this module is
 * the creds-free LEARNER the verb can drive directly: given a set of observed routes (the traffic
 * sample), it FETCHES each from the origin, records a byte-faithful Ever Zero copy, and classifies the route
 * so a cut-over touches NON-MUTATION (read) routes ONLY — mutation/side-effecting routes are never
 * auto-promoted (FR-024). The classifier is shared with `0 shadow promote` ({@link isMutationRoute}).
 *
 * NO vendor SDK and NO credential: a single `fetch` per route (injectable, so a loopback origin server
 * — CLI fake F6 — stands in for the real store). Nothing is written to the data repo here (Principle 1);
 * the learned copies are returned in memory so the verb / a test can assert what was learned + cut over.
 */

import { isMutationRoute } from "../commands/shadow/promote.js";

/** A byte-faithful Ever Zero copy learned from one origin route (what the shadow would serve once promoted). */
export interface LearnedRoute {
  /** The route path (origin-relative), e.g. `/products`. */
  readonly route: string;
  /** The origin response status the copy mirrors. */
  readonly status: number;
  /** The origin response content-type (so the cut-over serves a byte-faithful copy). */
  readonly contentType: string;
  /** The learned body bytes (the Ever Zero copy of the origin response). */
  readonly body: string;
  /** True iff this route is a mutation/side-effecting route (never auto cut over, FR-024). */
  readonly mutation: boolean;
}

/** The outcome of a shadow learning pass: every learned copy + the cut-over decision per route. */
export interface ShadowLearnResult {
  /** The origin that was fronted. */
  readonly origin: string;
  /** Every route learned (read + mutation), in observation order. */
  readonly learned: readonly LearnedRoute[];
  /** The NON-MUTATION routes cut over to the Ever Zero copy (origin retained as fallback). */
  readonly cutover: readonly string[];
  /** The mutation routes EXCLUDED from cut-over (kept on the origin, FR-024). */
  readonly excludedMutations: readonly string[];
}

/** Options for {@link learnFromTraffic}. */
export interface ShadowLearnOptions {
  /** The live origin URL to front (http/https), e.g. `http://127.0.0.1:<port>`. */
  readonly origin: string;
  /** The observed traffic sample: the route paths to learn from (origin-relative). */
  readonly routes: readonly string[];
  /** Injected fetch (tests pass a loopback-bound fetch); defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
  /** Abort a per-route probe after this many ms (defaults to 10s). */
  readonly timeoutMs?: number;
}

/**
 * Learn an Ever Zero copy from the origin's REAL traffic and decide the transparent cut-over.
 *
 * For each observed route: FETCH it from the origin (off the hot path — the visitor keeps getting the
 * origin response), record a byte-faithful copy, and classify it. A NON-MUTATION route is cut over to
 * the learned copy (origin retained as fallback); a mutation route is recorded but EXCLUDED from the
 * cut-over (FR-024). A route that fails to fetch is skipped (it stays on the origin) — learning never
 * blocks the proxy. Pure w.r.t. the data repo: the copies are returned, not written.
 */
export async function learnFromTraffic(opts: ShadowLearnOptions): Promise<ShadowLearnResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const base = new URL(opts.origin);

  const learned: LearnedRoute[] = [];
  const cutover: string[] = [];
  const excludedMutations: string[] = [];

  for (const route of opts.routes) {
    const url = new URL(route, base).toString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let copy: LearnedRoute | null = null;
    try {
      const res = await doFetch(url, { method: "GET", headers: { accept: "*/*" }, signal: controller.signal });
      copy = {
        route,
        status: res.status,
        contentType: res.headers.get("content-type") ?? "application/octet-stream",
        body: await res.text(),
        mutation: isMutationRoute(route),
      };
    } catch {
      copy = null; // a failed probe stays on the origin; learning is best-effort, off the hot path.
    } finally {
      clearTimeout(timer);
    }
    if (copy === null) continue;
    learned.push(copy);
    // Cut over NON-MUTATION routes only (transparent proxy, FR-024). Mutations stay on the origin.
    if (copy.mutation) excludedMutations.push(route);
    else cutover.push(route);
  }

  return { origin: opts.origin, learned, cutover, excludedMutations };
}
