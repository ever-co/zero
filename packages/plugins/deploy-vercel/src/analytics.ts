/**
 * @ever-zero/deploy-vercel — optional Vercel-analytics ingest (FR-011, §8.1).
 *
 * The in-repo committed traffic log is the DEFAULT signal on every target. This adapter is a pure
 * *enrichment*: it pulls Vercel's native Web Analytics at deploy time and normalises each row into
 * the SAME in-repo `TrafficSummary` row shape, so the runtime's prebake logic is identical regardless
 * of host. The runtime — never this target — owns the merge + the prebake decision (FR-010).
 *
 * When no analytics token is granted, or the API is unreachable, ingest returns `[]` and the
 * runtime keeps prebaking from the in-repo log (graceful fallback — §8.1, spec edge case).
 *
 * ## Pinned to the documented `vercel.analytics.v2` schema
 *
 * Vercel does NOT expose a public REST endpoint that returns pre-aggregated page-view *counts*; the
 * one documented, stable analytics-data contract is the **Web Analytics Drains** payload
 * (https://vercel.com/docs/drains/reference/analytics), `schema: "vercel.analytics.v2"`. Each record
 * is a SINGLE event — a `pageview` or a custom `event` — carrying a `path`/`route`, a millisecond
 * `timestamp`, and an `eventType`; it has NO per-route `count`. So this adapter consumes that exact
 * documented shape and AGGREGATES the pageview events itself: it groups by route (preferring the
 * `route` *pattern* — e.g. `/blog/[slug]` — over the raw `path`, falling back to `path`), counts the
 * pageviews per route as `demand`, and takes the most-recent `timestamp` as `recency`. Custom
 * (`event`) records and non-pageview rows are ignored for demand. The committed traffic log fills the
 * remaining `TrafficRow` fields (`tierHits`, `genCost`) at merge time.
 */

import type { DeployContext, TrafficIngestAdapter, TrafficRow } from "./contract.js";

/** Host the adapter is allowed to reach; must be declared in the plugin `needs.network` (FR-014). */
export const VERCEL_ANALYTICS_HOST = "api.vercel.com";
/** Secret NAME (never a value) the adapter resolves through the secrets provider (Principle 9). */
export const VERCEL_TOKEN_SECRET = "VERCEL_TOKEN";
/** The documented Web Analytics payload schema this adapter understands (drains reference). */
export const VERCEL_ANALYTICS_SCHEMA = "vercel.analytics.v2" as const;
/**
 * The Web Analytics export resource on the Vercel REST API, versioned `v1` like the rest of the API.
 * The live retrieval is the documented Web Analytics export (the same `vercel.analytics.v2` records a
 * drain receives); it is token-gated and never reached creds-free.
 */
export const VERCEL_ANALYTICS_PATH = "/v1/web/analytics/events" as const;

/**
 * One documented Vercel Web Analytics event (`schema: "vercel.analytics.v2"`). Only the fields this
 * adapter reads are modelled; every other documented field (geo, device, sdk, …) is ignored. This is
 * the REAL drains-reference shape, NOT a guessed `{ path, count }` row.
 */
export interface VercelAnalyticsEvent {
  /** `"pageview"` contributes to route demand; `"event"` (custom events) is ignored for demand. */
  readonly eventType?: string;
  /** Route PATTERN for the page, e.g. `/blog/[slug]` — preferred grouping key when present. */
  readonly route?: string;
  /** Concrete URL path the event was recorded on, e.g. `/blog/hello` — fallback grouping key. */
  readonly path?: string;
  /** Unix ms when the event was recorded (drains reference: a `number`). */
  readonly timestamp?: number;
}

/** A grouping key + the most-recent timestamp seen for it; the running aggregate per route. */
interface RouteAggregate {
  route: string;
  demand: number;
  recency: number | undefined;
}

/**
 * Normalise ONE documented analytics event into a partial in-repo `TrafficSummary` row. A single
 * pageview event is exactly one hit, so `demand` is `1`; `recency` is the event's own `timestamp`
 * when present. The route grouping key prefers the `route` PATTERN over the concrete `path` (so
 * `/blog/[slug]` aggregates, not one row per slug), falling back to `path`. Non-pageview / route-less
 * events return `undefined` (nothing to attribute). Keeping this `Partial<TrafficRow>` is the
 * contract (FR-011); the runtime fills/merges `genCost`/`tierHits` from its own log.
 */
export function normalizeVercelPoint(e: VercelAnalyticsEvent): Partial<TrafficRow> | undefined {
  // Only page views carry route demand; an absent eventType is treated as a pageview (the common,
  // historical case) so legacy payloads still enrich.
  if (e.eventType !== undefined && e.eventType !== "pageview") return undefined;
  const route = routeKeyOf(e);
  if (route === undefined) return undefined;
  const row: Partial<TrafficRow> = { route, demand: 1 };
  if (typeof e.timestamp === "number") row.recency = e.timestamp;
  return row;
}

/** The grouping key for an event: the `route` pattern if present, else the concrete `path`. */
function routeKeyOf(e: VercelAnalyticsEvent): string | undefined {
  if (typeof e.route === "string" && e.route.length > 0) return e.route;
  if (typeof e.path === "string" && e.path.length > 0) return e.path;
  return undefined;
}

/**
 * Fold a stream of documented analytics events into one `Partial<TrafficRow>` PER route: pageviews
 * are summed into `demand` and the latest `timestamp` becomes `recency`. Order-independent and
 * deterministic — output rows are sorted by route — so the same event set always yields the same
 * enrichment (NFR-001/NFR-002). This is the real aggregation the per-event drains schema requires.
 */
export function aggregateAnalyticsEvents(
  events: readonly VercelAnalyticsEvent[],
): Array<Partial<TrafficRow>> {
  const byRoute = new Map<string, RouteAggregate>();
  for (const event of events) {
    const row = normalizeVercelPoint(event);
    if (!row || row.route === undefined) continue;
    const existing = byRoute.get(row.route);
    if (existing) {
      existing.demand += row.demand ?? 0;
      if (row.recency !== undefined) {
        existing.recency = existing.recency === undefined
          ? row.recency
          : Math.max(existing.recency, row.recency);
      }
    } else {
      byRoute.set(row.route, {
        route: row.route,
        demand: row.demand ?? 0,
        recency: row.recency,
      });
    }
  }
  return [...byRoute.values()]
    .sort((a, b) => a.route.localeCompare(b.route))
    .map((agg) => {
      const out: Partial<TrafficRow> = { route: agg.route, demand: agg.demand };
      if (agg.recency !== undefined) out.recency = agg.recency;
      return out;
    });
}

/**
 * The optional `TrafficIngestAdapter` the Vercel target exposes. Pulls host analytics and maps them
 * into the in-repo summary row shape. Vercel analytics need no custom domain (unlike CF zone
 * analytics), so `requiresCustomDomain` is omitted.
 */
export const vercelAnalyticsIngest: TrafficIngestAdapter = {
  hostSource: "vercel-analytics",
  async ingest(ctx: DeployContext): Promise<Array<Partial<TrafficRow>>> {
    // Resolve the token BY NAME through the secrets provider; never read from ever.yml (Principle 9).
    // Absence/failure is non-fatal: fall back to the in-repo log so prebake keeps working (§8.1).
    let token: string;
    try {
      token = await ctx.secrets.resolve(VERCEL_TOKEN_SECRET);
    } catch {
      return [];
    }
    if (!token) return [];

    const events = await fetchVercelAnalytics(token, ctx.env);
    return aggregateAnalyticsEvents(events);
  },
};

/**
 * Fetch native Vercel Web Analytics events. Uses the web-standard `fetch` (available on Node ≥ 24 /
 * Fluid Compute) against the declared host only (least-privilege — must match `needs.network`). The
 * request targets the documented `v1` Web Analytics export resource; the response is parsed as the
 * documented `vercel.analytics.v2` event payload (a JSON array of events, or `{ data: [...] }`).
 *
 * Defensive by construction: any non-OK status or unexpected payload yields `[]` so the in-repo log
 * remains the source — the live host call is the ONLY token-gated part (NFR-001, §8.1).
 */
async function fetchVercelAnalytics(token: string, env: string): Promise<VercelAnalyticsEvent[]> {
  try {
    const url = new URL(`https://${VERCEL_ANALYTICS_HOST}${VERCEL_ANALYTICS_PATH}`);
    // Filter to the deploying environment's events (Vercel scopes analytics per environment).
    url.searchParams.set("environment", env);
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const body: unknown = await res.json();
    return coerceAnalyticsEvents(body);
  } catch {
    // Network denied/unreachable → in-repo log remains the source (graceful fallback, §8.1).
    return [];
  }
}

/**
 * Defensively coerce an unknown JSON payload into the documented event shape (no trust, FR-011).
 * Accepts both the bare array and the `{ data: [...] }` envelope. Each row is validated against the
 * documented `vercel.analytics.v2` fields this adapter reads; rows missing BOTH a `route` and a
 * `path` (nothing to attribute) are dropped.
 */
export function coerceAnalyticsEvents(body: unknown): VercelAnalyticsEvent[] {
  const rows =
    body && typeof body === "object" && Array.isArray((body as { data?: unknown }).data)
      ? (body as { data: unknown[] }).data
      : Array.isArray(body)
        ? body
        : [];
  const out: VercelAnalyticsEvent[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const route = typeof r["route"] === "string" ? r["route"] : undefined;
    const path = typeof r["path"] === "string" ? r["path"] : undefined;
    // A row that names no route AND no path can never be attributed to a route → drop it.
    if (route === undefined && path === undefined) continue;
    out.push({
      ...(typeof r["eventType"] === "string" ? { eventType: r["eventType"] } : {}),
      ...(route !== undefined ? { route } : {}),
      ...(path !== undefined ? { path } : {}),
      ...(typeof r["timestamp"] === "number" ? { timestamp: r["timestamp"] } : {}),
    });
  }
  return out;
}
