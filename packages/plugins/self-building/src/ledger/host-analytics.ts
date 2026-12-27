/**
 * @ever-zero/plugin-self-building — host access-log → DemandEvent normalizer (028 FR-015 / NFR-007).
 *
 * spec-028 FR-015 + NFR-007 require demand to normalize from the deployment's OWN request log AND an
 * OPTIONAL host analytics / access-log source into the ONE in-repo demand summary shape. The runtime
 * already emits {@link DemandEvent}s from its own serve path; this is the SECOND source: a parser for
 * the de-facto-standard Combined / Common Log Format (CLF/Combined) access log a reverse proxy, CDN,
 * or VPS host emits, normalized into the SAME {@link DemandEvent} stream the request-log path produces
 * — so a host-sourced event folds into the demand ledger ({@link foldEvents}) and the traffic rollup
 * ({@link foldTraffic}) IDENTICALLY to a runtime-sourced one (the "one summary shape" invariant).
 *
 * Mapping (§8.1):
 *  - a `404` (or any `4xx`/`5xx` "no route served") line → a `route-miss` UNMET-demand event;
 *  - any other (a served 2xx/3xx) line → a `resolved-hit` supply event carrying method/status/bytes
 *    meta (the traffic side reads `meta.cost`/`meta.tier` when present; an access log carries neither
 *    tier nor cost, so only request COUNT + method/status are folded — a partial event, never poison).
 *
 * The request path is the SAME `normalizeIntent` the runtime's own harvest uses (re-exported via
 * ../contracts), so a path with PII (an email / id in the query) is scrubbed to the request SHAPE
 * identically to the request-log source; the offline rollup re-scrubs authoritatively (FR-016).
 *
 * Hardening (NFR-006): a malformed / unparseable line is SKIPPED, never throws — an untrusted log
 * file can hold junk, and a fire-and-forget ingest must not crash the offline pass. Deterministic +
 * creds-free: pure parsing over the supplied lines; no network, model, or DB.
 *
 * SCOPE (decision-free slice, per the verified P2 plan): the generic CLF/Combined format is a fixed,
 * de-facto standard — shipped here. WHICH specific analytics VENDOR APIs (Cloudflare zone analytics,
 * a VPS provider's metrics API, …) to also support is an open decision (028); a vendor adapter
 * slots in later behind the same {@link DemandEvent} output by mapping its line/record shape, without
 * changing the ledger/rollup that consume the events.
 */

import { normalizeIntent } from '../contracts.js';
import { routeMiss } from '@ever-zero/runtime';
import type { DemandEvent } from '../contracts.js';

/** What a single parsed access-log line yields before it becomes a {@link DemandEvent}. */
export interface AccessLogRecord {
  /** the HTTP method (GET/POST/…), upper-cased; `undefined` when the request line was unparseable. */
  readonly method?: string;
  /** the request path (the raw target, pre-normalization) — the demand SHAPE source. */
  readonly path: string;
  /** the HTTP status code the host returned (e.g. 200, 404). */
  readonly status: number;
  /** the response size in bytes, when the log carries it (`-` in the log ⇒ `undefined`). */
  readonly bytes?: number;
  /** the request timestamp as an ISO-8601 string, when parseable from the log's `[…]` field. */
  readonly at?: string;
}

/** Options for {@link normalizeAccessLog}. */
export interface AccessLogOptions {
  /**
   * The clock the events are stamped with WHEN a line carries no parseable timestamp. Defaults to
   * `Date.now`. (A line WITH a `[dd/Mon/yyyy:HH:MM:SS ±zzzz]` field uses that, parsed to ISO.)
   */
  readonly now?: () => Date;
  /**
   * The status at/above which a request counts as a `route-miss` (an unmet demand signal) rather than
   * a `resolved-hit`. Default `400` — every 4xx/5xx is treated as "the host did not serve a route for
   * this path". Set to e.g. `404` to treat ONLY not-found as a miss and fold other errors as hits.
   */
  readonly missStatusFloor?: number;
}

/** The default status floor at/above which a line is a `route-miss` (every 4xx/5xx). */
export const DEFAULT_MISS_STATUS_FLOOR = 400;

// ---------------------------------------------------------------------------
// CLF / Combined line parsing
// ---------------------------------------------------------------------------

/**
 * Parse ONE Common/Combined Log Format line into an {@link AccessLogRecord}, or `undefined` when the
 * line is blank, a comment, or does not match the format (it is then SKIPPED upstream, never thrown).
 *
 * Common Log Format:
 *   `host ident authuser [day/Mon/year:HH:MM:SS ±zzzz] "METHOD path HTTP/x.y" status bytes`
 * Combined adds a trailing `"referer" "user-agent"`, which this tolerates (only the fields above are
 * read). `bytes` may be `-` (⇒ `undefined`). A request line that is not the `"METHOD path PROTO"`
 * triple still yields the status if the rest matches, with `method`/`path` best-effort.
 */
export function parseClfLine(line: string): AccessLogRecord | undefined {
  if (typeof line !== 'string') return undefined;
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.startsWith('#')) return undefined;

  // [timestamp] — the bracketed CLF date; optional (best-effort → ISO).
  const tsMatch = trimmed.match(/\[([^\]]+)\]/);
  const at = tsMatch?.[1] ? parseClfDate(tsMatch[1]) : undefined;

  // "METHOD path PROTO" — the quoted request line. The path (group 2) is the load-bearing field; a
  // line with no parseable request target carries no demand SHAPE and is skipped.
  const reqMatch = trimmed.match(/"([A-Z]+)\s+(\S+)\s+HTTP\/[0-9.]+"/);
  const method = reqMatch?.[1];
  const path = reqMatch?.[2];

  // status + bytes — the two whitespace-separated tokens AFTER the quoted request line. Anchor on the
  // closing quote of the request line so we never read a status out of the path or the user-agent.
  const afterReq = reqMatch ? trimmed.slice(trimmed.indexOf(reqMatch[0]) + reqMatch[0].length) : '';
  const statusBytesMatch = afterReq.match(/^\s+(\d{3})\s+(\d+|-)/);

  if (!path || !statusBytesMatch) {
    // Fallback: a non-standard line that still has `"…path…" 404 …` — try a looser status pull so a
    // slightly-off log still contributes, but require a 3-digit status to avoid false positives.
    const looseStatus = trimmed.match(/"\s*\S*\s*"\s+(\d{3})\b/) ?? trimmed.match(/\s(\d{3})\s/);
    const looseToken = looseStatus?.[1];
    if (!path || !looseToken) return undefined;
    const status = Number(looseToken);
    if (!Number.isInteger(status)) return undefined;
    return { ...(method ? { method } : {}), path, status, ...(at ? { at } : {}) };
  }

  const status = Number(statusBytesMatch[1]);
  if (!Number.isInteger(status)) return undefined;
  const bytesToken = statusBytesMatch[2];
  const bytes = bytesToken === '-' ? undefined : Number(bytesToken);

  return {
    ...(method ? { method } : {}),
    path,
    status,
    ...(bytes !== undefined && Number.isFinite(bytes) ? { bytes } : {}),
    ...(at ? { at } : {}),
  };
}

/** Month abbreviations → 0-based index, for the CLF `dd/Mon/yyyy` date field. */
const MONTHS: Readonly<Record<string, number>> = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};

/**
 * Parse a CLF date field `dd/Mon/yyyy:HH:MM:SS ±zzzz` into an ISO-8601 string, or `undefined` when it
 * does not match (the caller then falls back to the injected clock). Never throws.
 */
function parseClfDate(raw: string): string | undefined {
  const m = raw.match(/^(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2})\s*([+-]\d{4})?$/);
  if (!m) return undefined;
  const [, dd, mon, yyyy, hh, mm, ss, tz] = m;
  const month = MONTHS[mon as keyof typeof MONTHS];
  if (month === undefined) return undefined;
  const offset = tz ? `${tz.slice(0, 3)}:${tz.slice(3)}` : 'Z';
  const iso = `${yyyy}-${String(month + 1).padStart(2, '0')}-${dd}T${hh}:${mm}:${ss}${offset}`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

// ---------------------------------------------------------------------------
// Record → DemandEvent
// ---------------------------------------------------------------------------

/**
 * Turn ONE parsed {@link AccessLogRecord} into a {@link DemandEvent}, using the SAME `normalizeIntent`
 * the runtime's own harvest uses so a host-sourced intent is the identical SHAPE a request-log-sourced
 * one would be. A miss-status line → a `route-miss`; otherwise a `resolved-hit` with method/status/
 * bytes meta. Returns `undefined` when the record has no usable path (skipped upstream).
 */
export function recordToDemandEvent(
  record: AccessLogRecord,
  options: AccessLogOptions = {},
): DemandEvent | undefined {
  if (typeof record.path !== 'string' || record.path.length === 0) return undefined;
  const now = options.now ?? (() => new Date());
  const at = record.at ?? now().toISOString();
  const missFloor = options.missStatusFloor ?? DEFAULT_MISS_STATUS_FLOOR;

  if (Number.isFinite(record.status) && record.status >= missFloor) {
    // A 4xx/5xx (no route served) → an UNMET demand signal, normalized identically to the runtime's
    // own `routeMiss` (same `normalizeIntent`, so the host source folds into the demand ledger the
    // same way the request-log source does).
    return routeMiss(record.path, at);
  }

  // A served (2xx/3xx) request → a supply-side `resolved-hit`. An access log carries no render tier
  // or generation cost, so only the request COUNT (implicit, default 1 in the traffic fold) plus the
  // method/status/bytes observability meta are recorded — a partial event the traffic rollup folds
  // without poisoning its tier/cost aggregates (missing fields are skipped, never coerced to zero).
  const meta: Record<string, unknown> = {
    source: 'access-log',
    status: record.status,
  };
  if (record.method !== undefined) meta['method'] = record.method;
  if (record.bytes !== undefined) meta['bytes'] = record.bytes;

  return {
    kind: 'resolved-hit',
    intent: normalizeIntent(record.path),
    at,
    meta,
  };
}

/**
 * Normalize a stream of host access-log LINES (Common/Combined Log Format) into the {@link DemandEvent}
 * stream the demand ledger + traffic rollup consume. The SECOND demand source (FR-015 / NFR-007),
 * folding into the SAME one summary shape as the runtime's own request-log harvest.
 *
 * Each line is parsed ({@link parseClfLine}) and mapped ({@link recordToDemandEvent}); an unparseable
 * or path-less line is SKIPPED, never thrown (NFR-006), so a junk line in an untrusted log file never
 * breaks the ingest. Order is preserved (the events come out in line order).
 *
 * @param lines an iterable of raw access-log lines (a file read split on `\n`, a stream, an array)
 * @param options clock for timestamp-less lines + the miss-status floor
 */
export function normalizeAccessLog(
  lines: Iterable<string>,
  options: AccessLogOptions = {},
): DemandEvent[] {
  const events: DemandEvent[] = [];
  for (const line of lines) {
    const record = parseClfLine(line);
    if (!record) continue; // malformed / blank / comment — skip, never crash (NFR-006).
    const event = recordToDemandEvent(record, options);
    if (event) events.push(event);
  }
  return events;
}
