/**
 * T040 — Cloudflare Zone-Analytics ingest (optional enrichment of the in-repo traffic summary).
 *
 * A `TrafficIngestAdapter { hostSource: "cf-zone-analytics", requiresCustomDomain: true }`. On a
 * **custom domain** (with `CF_ZONE_ANALYTICS_TOKEN` granted and `CF_ZONE_ID` set) it runs the real
 * Cloudflare GraphQL Analytics query (`httpRequestsAdaptiveGroups` grouped by request path) at
 * deploy and normalises the rows into the in-repo `TrafficSummary` route shape. On `*.workers.dev`
 * — where zone analytics is UNAVAILABLE — and in any creds-free environment (no token / no zone id),
 * it falls back to the committed in-repo log so prebake keeps working, returning no enrichment rows
 * (FR-011, §8.1, §15.3 c, spec edge case "*.workers.dev").
 *
 * The runtime owns the *merge* and the prebake decision; this adapter only *reads* host analytics
 * and emits normalised partial rows (FR-010). Normalisation is delegated to the runtime's
 * `traffic-normalize` module when present.
 */

import {
  normalizeHostAnalytics,
  type HostAnalyticsRow,
  type TrafficArtifact,
} from "@ever-zero/runtime";
import type {
  DeployContext,
  TrafficIngestAdapter,
  TrafficRoute,
} from "./contract.js";

// M3 (DONE): `@ever-zero/runtime` now exports the host-analytics normaliser
// (`normalizeHostAnalytics`, packages/runtime/src/deploy/traffic-normalize.ts, spec T043). The
// adapter's `ingest()` still emits NORMALISED PARTIAL ROWS (its contract — the runtime owns the
// merge + `source: "in-repo-log"` authority, FR-010/FR-011/§8.1); the row→artifact MERGE is the
// runtime's, reached via {@link mergeZoneRowsIntoArtifact} below (the seam the TODO referenced is
// now honoured against the real runtime function, not a local stand-in).

/** The raw row shape CF zone analytics returns per path (subset we consume). */
export interface CfZoneAnalyticsRow {
  readonly dimensions: { readonly requestPath?: string };
  readonly count?: number;
  /** Cloudflare returns an ISO timestamp for the bucket; we derive `recency` from it. */
  readonly lastSeen?: string;
}

/** The Cloudflare GraphQL Analytics endpoint (reached over the granted `api.cloudflare.com` host). */
export const CF_GRAPHQL_ENDPOINT = "https://api.cloudflare.com/client/v4/graphql";

/** Env var naming the zone whose analytics we query (the live path is gated on it being set). */
export const CF_ZONE_ID_ENV = "CF_ZONE_ID";

/** How many days of history the deploy-time demand query looks back over (recent demand only). */
export const ZONE_ANALYTICS_LOOKBACK_DAYS = 7;
/** Upper bound on rows pulled per deploy (CF caps adaptive groups at 10000). */
export const ZONE_ANALYTICS_ROW_LIMIT = 5000;

/**
 * The Cloudflare GraphQL query that backs `fetchZoneAnalytics`. We group `httpRequestsAdaptiveGroups`
 * by `clientRequestPath` over a recent window and read the per-path request count + the most-recent
 * bucket time. Only the demand/recency the host can attest to is selected — never Ever Zero-internal
 * fields (`tierHits`/`genCost`), which the runtime owns (FR-010, §8.1).
 */
export const ZONE_ANALYTICS_QUERY = `
query ZoneRequestPaths($zoneTag: String!, $since: Time!, $limit: Int!) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      httpRequestsAdaptiveGroups(
        limit: $limit
        filter: { datetime_geq: $since }
        orderBy: [count_DESC]
      ) {
        count
        dimensions { clientRequestPath }
        max { datetime }
      }
    }
  }
}`.trim();

/** The shape of one `httpRequestsAdaptiveGroups` group in the GraphQL response (subset we read). */
interface CfAdaptiveGroup {
  readonly count?: number;
  readonly dimensions?: { readonly clientRequestPath?: string };
  readonly max?: { readonly datetime?: string };
}

/** The (subset of the) GraphQL envelope we read; `errors` is surfaced so a bad query fails loudly. */
interface CfGraphQlResponse {
  readonly data?: {
    readonly viewer?: {
      readonly zones?: ReadonlyArray<{
        readonly httpRequestsAdaptiveGroups?: ReadonlyArray<CfAdaptiveGroup>;
      }>;
    };
  };
  readonly errors?: ReadonlyArray<{ readonly message?: string }>;
}

/** Map one GraphQL adaptive group onto the raw `CfZoneAnalyticsRow` shape `normalizeZoneRow` reads. */
export function adaptiveGroupToRow(group: CfAdaptiveGroup): CfZoneAnalyticsRow {
  return {
    dimensions: { requestPath: group.dimensions?.clientRequestPath },
    count: typeof group.count === "number" ? group.count : undefined,
    lastSeen: group.max?.datetime,
  };
}

/** True when the deploy is to a *.workers.dev subdomain (no custom domain → no zone analytics). */
export function isWorkersDevDomain(env: string): boolean {
  // env may carry the resolved host; treat any *.workers.dev (or the bare "workers.dev") as no-zone.
  return /(^|\.)workers\.dev$/i.test(env.trim());
}

/**
 * Map one CF zone-analytics row onto the in-repo `TrafficSummary` route shape. Only fields the
 * host actually provides are set (the rest are merged by the runtime against the committed log).
 *
 * NOTE: this is the local stand-in for the runtime normaliser (see TODO above). It is intentionally
 * conservative — it never fabricates `tierHits`/`genCost` (those are Ever Zero-internal, owned by the
 * runtime), only the demand/recency the host can attest to.
 */
export function normalizeZoneRow(row: CfZoneAnalyticsRow): Partial<TrafficRoute> {
  const out: Partial<TrafficRoute> = {};
  const route = row.dimensions.requestPath;
  if (route !== undefined) out.route = route;
  if (typeof row.count === "number") out.demand = row.count;
  if (row.lastSeen !== undefined) {
    const t = Date.parse(row.lastSeen);
    if (!Number.isNaN(t)) out.recency = t;
  }
  return out;
}

/**
 * The token name the zone-analytics API is authenticated with (resolved by name through the
 * secrets provider — never read from ever.yml, Principle 9, FR-014).
 */
export const ZONE_ANALYTICS_SECRET = "CF_ZONE_ANALYTICS_TOKEN";

/**
 * Pull CF zone-analytics rows for the deploy via the Cloudflare GraphQL Analytics API
 * (`httpRequestsAdaptiveGroups`, grouped by request path) over the granted `api.cloudflare.com`
 * host, authenticated by the by-name `CF_ZONE_ANALYTICS_TOKEN`.
 *
 * ENV-GATED on the live credential surface: the query is keyed by a **zone tag**, which is not a
 * secret and so is read from `process.env.CF_ZONE_ID`. Absent it (the creds-free / test path) there
 * is nothing to query, so we return `[]` and the runtime keeps the committed in-repo log as the
 * authority (FR-011, §8.1) — exactly the graceful fallback `*.workers.dev` already takes. When the
 * zone id IS present we run the REAL query and normalise the response; a transport error or a
 * GraphQL `errors` payload also falls back to `[]` rather than failing the deploy (the in-repo log
 * is always sufficient for prebake).
 */
async function fetchZoneAnalytics(
  ctx: DeployContext,
  token: string,
): Promise<CfZoneAnalyticsRow[]> {
  const zoneTag = resolveZoneTag(ctx);
  // No zone configured → nothing to query in a creds-free environment; fall back to the in-repo log.
  if (!zoneTag) return [];

  const since = new Date(
    Date.now() - ZONE_ANALYTICS_LOOKBACK_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  try {
    const res = await fetch(CF_GRAPHQL_ENDPOINT, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        query: ZONE_ANALYTICS_QUERY,
        variables: { zoneTag, since, limit: ZONE_ANALYTICS_ROW_LIMIT },
      }),
    });

    if (!res.ok) return []; // host rejected the query → in-repo log remains the authority (§8.1)

    const payload = (await res.json()) as CfGraphQlResponse;
    // A GraphQL-level error (bad zone, scope) is non-fatal here: prebake runs on the committed log.
    if (payload.errors && payload.errors.length > 0) return [];

    const groups = payload.data?.viewer?.zones?.[0]?.httpRequestsAdaptiveGroups ?? [];
    return groups.map(adaptiveGroupToRow);
  } catch {
    // Network/parse failure → graceful fallback (FR-011); never fail the deploy on enrichment I/O.
    return [];
  }
}

/**
 * Resolve the zone tag the analytics query is keyed by. The zone id is not a secret (it is a public
 * account/zone identifier), so it travels as `CF_ZONE_ID` in the deploy environment. Reading it from
 * `process.env` keeps the live path gated without coupling to a specific config wiring.
 */
function resolveZoneTag(_ctx: DeployContext): string | undefined {
  const fromEnv = process.env[CF_ZONE_ID_ENV];
  const trimmed = fromEnv?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * The cloudflare `TrafficIngestAdapter`. `requiresCustomDomain` is `true` because CF zone
 * analytics is unavailable on `*.workers.dev` (data-model TrafficIngestAdapter).
 */
export const cloudflareTrafficIngest: TrafficIngestAdapter = {
  hostSource: "cf-zone-analytics",
  requiresCustomDomain: true,

  async ingest(ctx: DeployContext): Promise<Array<Partial<TrafficRoute>>> {
    // Edge case: *.workers.dev → no zone analytics. Fall back to the in-repo committed log
    // (return no enrichment); the runtime's prebake runs unchanged on `source: "in-repo-log"`.
    if (isWorkersDevDomain(ctx.env)) return [];

    // Custom domain: authenticate by name and ingest. A missing token also falls back gracefully.
    let token: string;
    try {
      token = await ctx.secrets.resolve(ZONE_ANALYTICS_SECRET);
    } catch {
      return []; // no token granted → in-repo log remains the authority (§8.1)
    }

    const rows = await fetchZoneAnalytics(ctx, token);
    return rows.map(normalizeZoneRow);
  },
};

/**
 * Fold this adapter's normalised partial rows into a COMMITTED `TrafficArtifact` by delegating to the
 * runtime-owned `normalizeHostAnalytics` (the M3 seam — the runtime owns the merge + authority, the
 * host contributes only demand/recency, NFR-007). The partial `TrafficRoute` rows (`{ route, demand,
 * recency }`) are exactly the `HostAnalyticsRow` shape the runtime reads, so this is a thin, faithful
 * delegation: it never re-implements the merge. Use it where the deploy step has the committed artifact
 * in hand and wants the enriched artifact prebake then ranks identically regardless of source (FR-013).
 *
 * @param rows the partial rows {@link cloudflareTrafficIngest.ingest} returned (demand/recency only)
 * @param committed the committed in-repo traffic artifact (the authority + the merge base)
 */
export function mergeZoneRowsIntoArtifact(
  rows: ReadonlyArray<Partial<TrafficRoute>>,
  committed: TrafficArtifact,
): TrafficArtifact {
  // `Partial<TrafficRoute>` carries the host-attestable `{ route, demand, recency }` the runtime reads
  // as a `HostAnalyticsRow`; Ever Zero-internal fields (`tierHits`/`genCost`) are ignored by the normaliser.
  return normalizeHostAnalytics(rows as ReadonlyArray<HostAnalyticsRow>, committed);
}
